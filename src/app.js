/* خادم موقع سَمر + لوحة التحكم + الإحصاءات.
   وضع الملفات: node server.js
   وضع قاعدة البيانات المحلية (PowerShell):
     $env:CONTENT_SOURCE = 'db'; $env:DATABASE_URL = 'postgres://...'
     node server.js */
'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');

const ROOT = process.env.LAMBDA_TASK_ROOT ||
  (process.env.NETLIFY === 'true' ? process.cwd() : path.resolve(__dirname, '..'));
const PUBLIC = path.join(ROOT, 'public');
const ADMIN = path.join(ROOT, 'admin');
const DATA = path.join(ROOT, 'data');
const UPLOADS = path.join(PUBLIC, 'uploads');
const BACKUPS = path.join(DATA, 'backups');
const CONTENT_FILE = path.join(DATA, 'content.json');
const SETTINGS_FILE = path.join(DATA, 'settings.json');
const PORT = Number(process.env.PORT) || 3000;
const MAX_BACKUPS = 40;

/* Content source must be explicit. Unset/empty keeps the historical file
   mode; only "file" and "db" are accepted. Anything else aborts before the
   server opens its port, so a typo can never fall back to file-mode admin
   privileges by surprise. */
const CONTENT_SOURCE = process.env.CONTENT_SOURCE;
const DB_PROFILE = process.env.SAMAR_DB_PROFILE || 'local';
const SITE_ROLE = process.env.SAMAR_DB_ROLE;
const restrictedDb = DB_PROFILE !== 'local';
let publicOrigin;
if (SITE_ROLE === 'admin' && restrictedDb && (DB_PROFILE === 'cloud' || process.env.SAMAR_PUBLIC_ORIGIN)) {
  const configured = process.env.SAMAR_PUBLIC_ORIGIN;
  try {
    const origin = new URL(configured);
    if (origin.protocol === 'https:' && origin.origin === configured) publicOrigin = configured;
  } catch { /* validated below */ }
  if (!publicOrigin) throw new Error('SAMAR_PUBLIC_ORIGIN يجب أن يكون أصل HTTPS للموقع العام');
}
let remoteDatabase = false;
if (process.env.DATABASE_URL) {
  try {
    remoteDatabase = !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(process.env.DATABASE_URL).hostname);
  } catch {
    throw new Error('عنوان اتصال PostgreSQL غير صالح');
  }
}
if ((restrictedDb || remoteDatabase || process.env.LAMBDA_TASK_ROOT || process.env.SUPABASE_PROJECT_REF || process.env.MEDIA_STORAGE_DRIVER === 'supabase') &&
    CONTENT_SOURCE !== 'db') {
  throw new Error('اتصال Samar المقيد يتطلب CONTENT_SOURCE=db');
}
if ((restrictedDb || process.env.LAMBDA_TASK_ROOT) && !['web', 'admin'].includes(SITE_ROLE)) {
  throw new Error('خادم HTTP يتطلب دور web أو admin');
}
if (![undefined, '', 'file', 'db'].includes(CONTENT_SOURCE)) {
  console.error('✗ قيمة CONTENT_SOURCE غير معروفة: ' + JSON.stringify(CONTENT_SOURCE));
  console.error('  استخدم "db" أو "file" أو اترك المتغير غير مضبوط.');
  process.exit(1);
}
const DB_MODE = CONTENT_SOURCE === 'db';

const DEFAULTS = require('./defaults');
const { render, SECTION_NAMES } = require('./render');
const { createAnalytics } = require('./analytics');
const { createSiteStatus } = require('./site-status');
const { renderMaintenancePage } = require('./maintenance-page');
const db = require('./db');
const auth = require('./auth');
const contentStore = require('./content-store');
const mediaService = require('./media/media-service');
const builtinLibrary = require('./media/builtin-library');
const mediaStorage = require('./media/storage');
const { ensureRuntimeReady } = require('./runtime-readiness');

/* File mode needs its local folders. Database mode must run on a read-only
   application bundle, so nothing is created inside the project unless the
   file-mode settings/backups paths are actually used. Media storage paths are
   configured separately through MEDIA_* variables. */
if (!DB_MODE) for (const d of [DATA, UPLOADS, BACKUPS]) fs.mkdirSync(d, { recursive: true });
const siteStatus = createSiteStatus({ dbMode: DB_MODE, file: path.join(DATA, 'site-status.json') });
const analytics = createAnalytics(DB_MODE
  ? { db }
  : { dir: process.env.ANALYTICS_DIR || path.join(DATA, 'analytics') });
const PUBLIC_PAGES = new Set(['/', '/index.html']);

/* ---------- utils ---------- */
const clone = o => JSON.parse(JSON.stringify(o));
const isObj = o => o && typeof o === 'object' && !Array.isArray(o);
function deepMerge(base, over) {
  if (!isObj(base) || !isObj(over)) return over === undefined ? base : over;
  const out = Object.assign({}, base);
  for (const k of Object.keys(over)) out[k] = isObj(base[k]) && isObj(over[k]) ? deepMerge(base[k], over[k]) : over[k];
  return out;
}
function randomKey(n) {
  const chars = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(n);
  let s = '';
  for (let i = 0; i < n; i++) s += chars[bytes[i] % chars.length];
  return s;
}
function writeJsonAtomic(file, obj) {
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, file);
}
function stamp() { return new Date().toISOString().replace(/[:.]/g, '-'); }

/* ---------- settings (file mode only) ---------- */
let settings = { adminKey: '', openAdmin: false };
function loadSettings() {
  try { settings = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')); } catch (e) { settings = {}; }
  let changed = false;
  if (!settings.adminKey) { settings.adminKey = randomKey(22); changed = true; }
  if (typeof settings.openAdmin !== 'boolean') { settings.openAdmin = false; changed = true; }
  if (changed) writeJsonAtomic(SETTINGS_FILE, settings);
}
if (!DB_MODE) loadSettings();
const adminOpen = () => !DB_MODE && (settings.openAdmin || process.env.OPEN_ADMIN === '1');

/* ---------- content ---------- */
let content;
let pageCache = null;
let pageCacheRevision = null;
function computeAssetVersion() {
  if (process.env.ASSET_VERSION) return String(process.env.ASSET_VERSION);
  if (process.env.COMMIT_REF) return String(process.env.COMMIT_REF).slice(0, 12);
  const files = [
    'public/assets/css/style.css',
    'public/assets/js/main.js',
    'public/assets/js/track.js'
  ];
  const h = crypto.createHash('sha256');
  for (const file of files) {
    try { h.update(fs.readFileSync(path.join(ROOT, file))); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      h.update(file);
    }
  }
  return h.digest('hex').slice(0, 12);
}
const assetVersion = computeAssetVersion();

function loadContent() {
  let saved = null;
  try { saved = JSON.parse(fs.readFileSync(CONTENT_FILE, 'utf8')); } catch (e) { /* first run */ }
  if (!saved) { saved = clone(DEFAULTS); writeJsonAtomic(CONTENT_FILE, saved); }
  content = deepMerge(clone(DEFAULTS), saved);
  pageCache = null;
  pageCacheRevision = null;
}
if (!DB_MODE) loadContent();

async function currentContent() {
  if (!DB_MODE) return content;
  return (await contentStore.getPublished()).document;
}
function clearPageCache() {
  pageCache = null;
  pageCacheRevision = null;
  contentStore.invalidate();
}

function backupCurrent(reason) {
  if (!fs.existsSync(CONTENT_FILE)) return;
  const name = 'content-' + stamp() + (reason ? '-' + reason : '') + '.json';
  fs.copyFileSync(CONTENT_FILE, path.join(BACKUPS, name));
  const files = fs.readdirSync(BACKUPS).filter(f => f.endsWith('.json')).sort();
  while (files.length > MAX_BACKUPS) fs.unlinkSync(path.join(BACKUPS, files.shift()));
}
function saveContent(next, reason) {
  if (!isObj(next)) throw new Error('محتوى غير صالح');
  backupCurrent(reason);
  writeJsonAtomic(CONTENT_FILE, next);
  loadContent();
}
async function page() {
  if (!DB_MODE) {
    if (!pageCache) pageCache = render(content, { assetVersion });
    return pageCache;
  }
  /* A second process may publish between two requests. Checking the small
     revision row on every HTML request costs one cheap query and makes the
     cache correct across instances without a restart. */
  const published = await contentStore.getPublished();
  const revision = published.revision;
  if (!pageCache || pageCacheRevision !== revision) {
    pageCache = render(published.document, { assetVersion });
    pageCacheRevision = revision;
  }
  return pageCache;
}

/* ---------- http helpers ---------- */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2'
};
function send(res, status, body, type, extra) {
  res.writeHead(status, Object.assign({
    'Content-Type': type || 'text/plain; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'strict-origin-when-cross-origin'
  }, extra || {}));
  res.end(body);
}
const json = (res, status, obj) => send(res, status, JSON.stringify(obj), 'application/json; charset=utf-8', { 'Cache-Control': 'no-store' });
const notFound = res => send(res, 404, '<!doctype html><meta charset="utf-8"><title>غير موجود</title><p style="font-family:sans-serif;text-align:center;margin-top:20vh" dir="rtl">الصفحة غير موجودة</p>', 'text/html; charset=utf-8', { 'Cache-Control': 'no-store' });

function sendMaintenance(res, options) {
  const opts = options || {};
  const unavailable = opts.kind === 'unavailable';
  return send(res, 503, renderMaintenancePage({
    kind: unavailable ? 'unavailable' : 'maintenance',
    title: unavailable ? 'الموقع غير متاح مؤقتاً' : 'الموقع تحت الصيانة',
    message: opts.message,
    note: opts.note
  }), 'text/html; charset=utf-8', {
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    Pragma: 'no-cache',
    Expires: '0',
    'Retry-After': String(opts.retryAfter || 300),
    'X-Robots-Tag': 'noindex, nofollow'
  });
}

function maintenanceUnavailable(res, err) {
  console.error('Site status unavailable:', (err && (err.code || err.message)) || 'unknown');
  return sendMaintenance(res, {
    kind: 'unavailable',
    message: 'تعذّر تحميل الموقع مؤقتاً. نعمل على معالجة المشكلة، يرجى المحاولة بعد قليل.',
    retryAfter: 60
  });
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('الحجم أكبر من المسموح'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('aborted', () => reject(Object.assign(new Error('انقطع الاتصال أثناء الرفع'), { status: 400, code: 'upload_aborted' })));
    req.on('error', reject);
  });
}
async function readJson(req, limit) {
  const buf = await readBody(req, limit);
  try { return JSON.parse(buf.toString('utf8')); } catch (e) { throw Object.assign(new Error('JSON غير صالح'), { status: 400 }); }
}

async function serveStatic(res, baseDir, rel, cache) {
  const file = path.normalize(path.join(baseDir, rel));
  if (!file.startsWith(baseDir + path.sep)) return notFound(res);
  try {
    const st = await fsp.stat(file);
    if (!st.isFile()) return notFound(res);
    const data = await fsp.readFile(file);
    send(res, 200, data, MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', { 'Cache-Control': cache || 'no-cache' });
  } catch (e) { notFound(res); }
}

function sendAsset(res, asset, buffer, options) {
  const opts = options || {};
  const extra = {
    'Cache-Control': opts.cache || 'public, max-age=31536000, immutable',
    'Content-Length': String(buffer.length),
    'X-Content-Type-Options': 'nosniff'
  };
  if (asset && asset.sha256) extra.ETag = '"' + asset.sha256 + '"';
  if (opts.download) extra['Content-Disposition'] = 'inline; filename="' + encodeURIComponent(asset && asset.original_name ? asset.original_name : 'image') + '"';
  if (res.req && res.req.method === 'HEAD') {
    res.writeHead(200, Object.assign({ 'Content-Type': (asset && asset.mime_type) || 'application/octet-stream' }, extra));
    return res.end();
  }
  send(res, 200, buffer, (asset && asset.mime_type) || 'application/octet-stream', extra);
}

function isLocal(req) {
  const a = req.socket.remoteAddress || '';
  return !req.headers['x-forwarded-for'] && (a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1');
}
function keyOk(k) {
  if (DB_MODE || !settings.adminKey) return false;
  const a = Buffer.from(String(k || '')), b = Buffer.from(settings.adminKey);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function adminAuthorized(req) {
  if (DB_MODE) return false;
  return adminOpen() || keyOk(req.headers['x-admin-key']);
}

/* ---------- rate limit for tracking ---------- */
const buckets = new Map();
let bucketMinute;
function allowTrack(req) {
  // Volatile rate limits, separate from stored analytics. Do not trust a
  // request-supplied forwarding header as a network address.
  const minute = Math.floor(Date.now() / 60000);
  if (minute !== bucketMinute) { buckets.clear(); bucketMinute = minute; }
  const address = req.socket.remoteAddress;
  const count = (buckets.get(address) || 0) + 1;
  if (count > 150 || (!buckets.has(address) && buckets.size >= 5000)) return false;
  buckets.set(address, count);
  return true;
}

function isPublicTrack(req) {
  const { referer, origin, host, authorization, 'x-admin-key': adminKey, 'sec-fetch-site': site } = req.headers;
  if (!referer || !host || authorization || adminKey || (site && site !== 'same-origin')) return false;
  let page;
  try { page = new URL(referer); } catch (_) { return false; }
  return (page.protocol === 'http:' || page.protocol === 'https:') &&
    page.host === host.toLowerCase() && (!origin || origin === page.origin) && PUBLIC_PAGES.has(page.pathname);
}

/* ---------- admin page ---------- */
async function serveAdminPage(res) {
  let html = await fsp.readFile(path.join(ADMIN, 'index.html'), 'utf8');
  const boot = DB_MODE
    ? { mode: 'db', version: assetVersion }
    : { mode: 'file', key: settings.adminKey, open: adminOpen(), version: assetVersion };
  html = html.replace('__PUBLIC_SITE__', () => (publicOrigin || '') + '/');
  html = html.replace('/*__BOOT__*/', 'window.ADMIN_BOOT=' + JSON.stringify(boot) + ';').replace(/__V__/g, assetVersion);
  send(res, 200, html, 'text/html; charset=utf-8', { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' });
}

/* ---------- media (unchanged mechanics, now works with DB content too) ---------- */
const IMG_SIG = [
  { ext: '.jpg', test: b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: '.png', test: b => b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { ext: '.webp', test: b => b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP' },
  { ext: '.gif', test: b => b.slice(0, 4).toString() === 'GIF8' }
];
const BUILTIN_FILE = path.join(DATA, 'builtin-media.json');
function fileBuiltinState() {
  try {
    const state = JSON.parse(fs.readFileSync(BUILTIN_FILE, 'utf8'));
    if (Number.isSafeInteger(state.builtinRevision) && Array.isArray(state.builtinTrash)) return state;
  } catch (e) {
    if (e.code === 'ENOENT') return builtinLibrary.empty();
  }
  throw db.httpError(503, 'builtin_library_unavailable', 'تعذّر قراءة حالة مكتبة الصور');
}

async function listMedia() {
  const used = JSON.stringify(await currentContent());
  const out = [];
  const add = async (dir, urlBase, builtin) => {
    let files = [];
    try { files = await fsp.readdir(dir); } catch (e) { return; }
    for (const f of files) {
      if (!/\.(jpe?g|png|webp|gif|svg)$/i.test(f) || f === 'samar-mark.svg') continue;
      const st = await fsp.stat(path.join(dir, f));
      const url = urlBase + f;
      out.push({ url, name: f, size: st.size, mtime: st.mtimeMs, builtin, used: used.split('"' + url + '"').length - 1 });
    }
  };
  await add(UPLOADS, '/uploads/', false);
  await add(path.join(PUBLIC, 'assets', 'img'), '/assets/img/', true);
  return out.sort((a, b) => (a.builtin - b.builtin) || (b.mtime - a.mtime));
}
async function saveUpload(body) {
  const m = /^data:image\/[a-z+.-]+;base64,(.+)$/i.exec(String(body.data || ''));
  if (!m) throw Object.assign(new Error('صيغة الصورة غير مدعومة'), { status: 400 });
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length > 8 * 1024 * 1024) throw Object.assign(new Error('حجم الصورة أكبر من 8 ميغابايت'), { status: 413 });
  const sig = IMG_SIG.find(s => s.test(buf));
  if (!sig) throw Object.assign(new Error('الملف ليس صورة JPG أو PNG أو WebP أو GIF'), { status: 400 });
  const base = String(body.name || 'image').replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'image';
  const name = base + '-' + randomKey(6).toLowerCase() + sig.ext;
  await fsp.writeFile(path.join(UPLOADS, name), buf);
  return { url: '/uploads/' + name, name, size: buf.length };
}

/* ---------- backups (file mode) ---------- */
async function listBackups() {
  const files = (await fsp.readdir(BACKUPS)).filter(f => /^content-[\w-]+\.json$/.test(f)).sort().reverse();
  return Promise.all(files.map(async f => {
    const st = await fsp.stat(path.join(BACKUPS, f));
    return { name: f, size: st.size, mtime: st.mtimeMs, reason: (f.match(/-(restore|reset|import)\.json$/) || [])[1] || 'save' };
  }));
}

/* ---------- admin API ---------- */
function requireWrite(user) {
  if (!auth.canWrite(user)) throw db.httpError(403, 'forbidden', 'هذه العملية تحتاج صلاحية مالك أو محرر');
}
function requireOwner(user) {
  auth.requireRole(user, ['owner'], 'هذه العملية للمالك فقط');
}

function operationFingerprint(payload) {
  return db.sha256(db.canonical(payload));
}

async function adminApi(req, res, parts, url) {
  const [a, b, c] = parts;
  const M = req.method;
  let user = null;

  if (DB_MODE) {
    try {
      user = await auth.authenticate(req);
    } catch (e) {
      if (db.isUnavailable(e)) {
        return json(res, 503, { error: 'قاعدة البيانات غير متاحة مؤقتاً', code: 'db_unavailable' });
      }
      return json(res, e.status || 401, { error: e.message, code: e.code });
    }
  } else if (!adminAuthorized(req)) {
    return json(res, 401, { error: 'غير مصرّح' });
  }

  /* common endpoints */
  if (a === 'me' && M === 'GET') {
    return json(res, 200, { mode: DB_MODE ? 'db' : 'file', user });
  }
  if (a === 'status' && !b && M === 'GET') {
    const current = await siteStatus.get();
    return json(res, 200, Object.assign({}, current, {
      mode: DB_MODE ? 'db' : 'file',
      canManage: DB_MODE ? !!(user && user.role === 'owner') : true
    }));
  }
  if (a === 'status' && !b && M === 'POST') {
    if (DB_MODE) requireOwner(user);
    const body = await readJson(req, 64 * 1024);
    const action = String(body.action || '');
    const expectedRevision = Number(body.expectedRevision);
    const message = body.message == null ? '' : String(body.message);
    const operationId = String(body.operationId || '');
    const requestHash = operationFingerprint({
      type: 'site_' + action,
      userId: user ? user.id : null,
      expectedRevision,
      message: action === 'start' ? '' : message.trim()
    });
    const outcome = await siteStatus.set({
      action,
      message,
      expectedRevision,
      userId: user ? user.id : null,
      operationId,
      requestHash
    });
    return json(res, outcome.httpStatus, outcome.body);
  }
  if (a === 'defaults' && M === 'GET') return json(res, 200, { content: DEFAULTS });
  if (a === 'preview' && M === 'POST') {
    const body = await readJson(req, 3 * 1024 * 1024);
    const draft = deepMerge(clone(DEFAULTS), body.content || {});
    const previewDocument = DB_MODE ? await mediaService.decorateForPreview(draft) : draft;
    return send(res, 200, render(previewDocument, { preview: true, assetVersion }), 'text/html; charset=utf-8', { 'Cache-Control': 'no-store' });
  }
  if (DB_MODE && a === 'media' && b === 'upload-intent' && M === 'POST') {
    requireWrite(user);
    const body = await readJson(req, 32 * 1024);
    return json(res, 200, await mediaService.createUploadIntent(body, user));
  }
  if (DB_MODE && a === 'media' && b === 'upload-complete' && M === 'POST') {
    requireWrite(user);
    const body = await readJson(req, 64 * 1024);
    const uploadId = String(body.uploadId || '');
    if (!/^[0-9a-f-]{36}$/i.test(uploadId)) return json(res, 400, { error: 'uploadId غير صالح', code: 'invalid_upload' });
    const outcome = await mediaService.completeUpload({ uploadId, userId: user.id });
    return json(res, outcome.httpStatus, outcome.body);
  }
  if (DB_MODE && a === 'media' && b && c === 'preview' && (M === 'GET' || M === 'HEAD')) {
    if (!/^[0-9a-f-]{36}$/i.test(b)) return json(res, 400, { error: 'معرّف غير صالح' });
    const found = await mediaService.readPreviewAsset(b);
    if (!found) return json(res, 404, { error: 'الصورة غير موجودة' });
    return sendAsset(res, found.asset, found.buffer, { cache: 'private, no-store' });
  }
  if (a === 'media' && M === 'GET') {
    if (DB_MODE) return json(res, 200, await mediaService.listMedia());
    return json(res, 200, builtinLibrary.list(await listMedia(), fileBuiltinState()));
  }
  if (a === 'media' && b === 'builtin' && M !== 'GET') {
    if (M !== 'POST' || parts.length !== 3 || !['trash', 'restore'].includes(c)) {
      return json(res, 400, { error: 'الصور الأصلية لا تدعم الحذف النهائي', code: 'invalid_builtin_action' });
    }
    if (DB_MODE) requireWrite(user);
    const batch = builtinLibrary.request(c, await readJson(req, 64 * 1024), user && user.id);
    if (DB_MODE) {
      const outcome = await mediaService.changeBuiltinLibrary(batch);
      return json(res, outcome.httpStatus, outcome.body);
    }
    const items = await listMedia();
    const state = fileBuiltinState();
    if (state.operationId === batch.operationId) {
      if (state.requestHash !== batch.requestHash) throw db.httpError(409, 'operation_id_reused', 'الطلب مختلف');
      const { requestHash, ...receipt } = state;
      return json(res, 200, { ...receipt, replay: true });
    }
    const next = builtinLibrary.change(items, state, batch);
    writeJsonAtomic(BUILTIN_FILE, { ...next, requestHash: batch.requestHash });
    return json(res, 200, next);
  }
  if (a === 'media' && !b && M === 'POST') {
    if (DB_MODE) {
      requireWrite(user);
      const body = await readJson(req, 14 * 1024 * 1024);
      return json(res, 200, await mediaService.upload(body, user));
    }
    const body = await readJson(req, 12 * 1024 * 1024);
    return json(res, 200, await saveUpload(body));
  }
  if (DB_MODE && a === 'media' && b && c && M === 'POST' && (c === 'trash' || c === 'restore' || c === 'purge')) {
    requireWrite(user);
    if (c === 'purge') requireOwner(user);
    const body = await readJson(req, 64 * 1024);
    const operationId = String(body.operationId || '');
    const requestHash = operationFingerprint({ type: 'media-' + c, userId: user.id, assetId: b });
    const outcome = c === 'trash'
      ? await mediaService.trashAsset({ assetId: b, operationId, requestHash, userId: user.id })
      : c === 'restore'
        ? await mediaService.restoreAsset({ assetId: b, operationId, requestHash, userId: user.id })
        : await mediaService.purgeAsset({ assetId: b, operationId, requestHash, userId: user.id });
    return json(res, outcome.httpStatus, outcome.body);
  }
  if (DB_MODE && a === 'media' && b && !c && M === 'DELETE') {
    requireOwner(user);
    const operationId = String(url.searchParams.get('operationId') || '');
    const requestHash = operationFingerprint({ type: 'media-purge', userId: user.id, assetId: b });
    const outcome = await mediaService.purgeAsset({ assetId: b, operationId, requestHash, userId: user.id });
    return json(res, outcome.httpStatus, outcome.body);
  }
  if (!DB_MODE && a === 'media' && M === 'DELETE') {
    const name = path.basename(String(url.searchParams.get('name') || ''));
    if (!name || !/\.(jpe?g|png|webp|gif)$/i.test(name)) return json(res, 400, { error: 'اسم غير صالح' });
    await fsp.unlink(path.join(UPLOADS, name)).catch(() => {});
    return json(res, 200, { ok: true });
  }
  if (a === 'analytics' && !b && M === 'GET') {
    return json(res, 200, await analytics.aggregate(url.searchParams.get('range')));
  }
  if (a === 'analytics' && b === 'export' && !c && M === 'GET') {
    const csv = await analytics.exportCsv(url.searchParams.get('range'));
    return send(res, 200, csv, 'text/csv; charset=utf-8', { 'Content-Disposition': 'attachment; filename="samar-activity.csv"', 'Cache-Control': 'no-store' });
  }
  if (a === 'analytics' && !b && M === 'DELETE') {
    if (DB_MODE) requireOwner(user);
    else if (adminOpen() || !keyOk(req.headers['x-admin-key'])) {
      return json(res, 403, { error: 'المسح متاح فقط عند دخول المالك بالرابط السري', code: 'forbidden' });
    }
    const body = await readJson(req, 1024);
    if (body?.confirmation !== 'مسح الإحصاءات') {
      return json(res, 400, { error: 'تأكيد مسح الإحصاءات مطلوب', code: 'confirmation_required' });
    }
    await analytics.clearAll();
    return json(res, 200, { ok: true });
  }
  if (a === 'export-html' && M === 'GET') {
    const html = render(await currentContent(), { assetVersion, staticExport: true });
    return send(res, 200, html, 'text/html; charset=utf-8', { 'Content-Disposition': 'attachment; filename="index.html"', 'Cache-Control': 'no-store' });
  }

  /* ---------- database mode ---------- */
  if (DB_MODE) {
    if (a === 'draft' && !b && M === 'GET') {
      const includePublished = url.searchParams.get('includePublished') === '1';
      const snapshot = await contentStore.getDraft(includePublished);
      if (includePublished) snapshot.sectionNames = SECTION_NAMES;
      const docForPreview = snapshot.draft || snapshot.content;
      if (docForPreview) snapshot.previewUrls = await mediaService.previewUrlsForDocument(docForPreview);
      return json(res, 200, snapshot);
    }
    if (a === 'draft' && !b && M === 'PUT') {
      requireWrite(user);
      const body = await readJson(req, 3 * 1024 * 1024);
      const expectedDraftRevision = body.expectedDraftRevision;
      const operationId = String(body.operationId || '');
      const fingerprint = operationFingerprint({
        type: 'draft_save', userId: user.id, expectedDraftRevision, content: body.content
      });
      const outcome = await contentStore.saveDraft({
        content: body.content,
        expectedDraftRevision,
        userId: user.id,
        operationId,
        requestHash: fingerprint
      });
      return json(res, outcome.httpStatus, outcome.body);
    }
    if (a === 'draft' && !b && M === 'DELETE') {
      requireWrite(user);
      const body = await readJson(req, 64 * 1024);
      const expectedDraftRevision = body.expectedDraftRevision;
      const operationId = String(body.operationId || '');
      const fingerprint = operationFingerprint({
        type: 'draft_discard', userId: user.id, expectedDraftRevision
      });
      const outcome = await contentStore.discardDraft({
        expectedDraftRevision,
        userId: user.id,
        operationId,
        requestHash: fingerprint
      });
      return json(res, outcome.httpStatus, outcome.body);
    }
    if (a === 'content' && M === 'GET') {
      const published = await contentStore.getPublished();
      return json(res, 200, {
        mode: 'db',
        content: published.document,
        sectionNames: SECTION_NAMES,
        revision: published.revision,
        checksum: published.checksum,
        publishedVersionId: published.versionId,
        publishedVersionNo: published.versionNo
      });
    }
    if (a === 'content' && M === 'PUT') {
      requireWrite(user);
      const body = await readJson(req, 3 * 1024 * 1024);
      const expectedRevision = Number(body.expectedRevision);
      const operationId = String(body.operationId || '');
      const { draftRevision } = body;
      const fingerprintInput = { type: 'publish', userId: user.id, expectedRevision, content: body.content };
      if (draftRevision !== undefined) fingerprintInput.draftRevision = draftRevision;
      const fingerprint = operationFingerprint(fingerprintInput);
      const outcome = await contentStore.publishDocument({
        content: body.content,
        expectedRevision,
        draftRevision,
        userId: user.id,
        operationId,
        requestHash: fingerprint
      });
      if (outcome.httpStatus === 200) clearPageCache();
      return json(res, outcome.httpStatus, outcome.body);
    }
    if (a === 'restore' && M === 'POST') {
      requireWrite(user);
      const body = await readJson(req, 1024 * 1024);
      const expectedRevision = Number(body.expectedRevision);
      const operationId = String(body.operationId || '');
      const versionId = String(body.versionId || '');
      const fingerprint = operationFingerprint({ type: 'restore', userId: user.id, expectedRevision, versionId });
      const outcome = await contentStore.restoreVersion({
        versionId, expectedRevision, userId: user.id, operationId, requestHash: fingerprint
      });
      if (outcome.httpStatus === 200) clearPageCache();
      return json(res, outcome.httpStatus, outcome.body);
    }
    if (a === 'versions' && !b && M === 'GET') {
      return json(res, 200, await contentStore.listVersions({
        limit: url.searchParams.get('limit'),
        historyOnly: url.searchParams.get('scope') === 'history',
        before: url.searchParams.get('before')
      }));
    }
    if (a === 'versions' && !c && M === 'DELETE') {
      requireOwner(user);
      const body = await readJson(req, 64 * 1024);
      const operationId = String(body.operationId || '');
      const request = b ? { versionId: b.toLowerCase() } : {
        expectedRevision: body.expectedRevision, expectedCount: body.expectedCount, confirmation: body.confirmation
      };
      const fingerprint = operationFingerprint({
        type: b ? 'version_delete' : 'history_clear', userId: user.id, ...request
      });
      const outcome = await contentStore.deleteVersions({
        ...request, userId: user.id, operationId, requestHash: fingerprint
      });
      return json(res, outcome.httpStatus, outcome.body);
    }
    if (a === 'versions' && b && !c && M === 'GET') {
      const version = await contentStore.getVersion(b);
      if (!version) return json(res, 404, { error: 'النسخة غير موجودة' });
      return json(res, 200, { version: { id: version.id, versionNo: Number(version.version_no), reason: version.reason, checksum: version.checksum, createdAt: version.created_at, content: version.document } });
    }
    if (a === 'operations' && M === 'GET') {
      return json(res, 200, { items: await contentStore.listOperations(url.searchParams.get('limit')) });
    }
    if (a === 'import' && M === 'POST') {
      requireOwner(user);
      const body = await readJson(req, 3 * 1024 * 1024);
      const content = body.content || body;
      const expectedRevision = Number(body.expectedRevision);
      const operationId = String(body.operationId || '');
      const fingerprint = operationFingerprint({ type: 'import', userId: user.id, expectedRevision, content });
      const outcome = await contentStore.publishDocument({
        content, expectedRevision, userId: user.id, operationId, requestHash: fingerprint,
        reason: 'import', operationType: 'import'
      });
      if (outcome.httpStatus === 200) clearPageCache();
      return json(res, outcome.httpStatus, outcome.body);
    }
    if (a === 'reset' && M === 'POST') {
      requireOwner(user);
      const body = await readJson(req, 1024 * 1024);
      const expectedRevision = Number(body.expectedRevision);
      const operationId = String(body.operationId || '');
      const fingerprint = operationFingerprint({ type: 'reset', userId: user.id, expectedRevision });
      const outcome = await contentStore.publishDocument({
        content: clone(DEFAULTS), expectedRevision, userId: user.id, operationId, requestHash: fingerprint,
        reason: 'reset', operationType: 'reset'
      });
      if (outcome.httpStatus === 200) clearPageCache();
      return json(res, outcome.httpStatus, outcome.body);
    }
    if (a === 'settings' && M === 'GET') {
      return json(res, 200, {
        mode: 'db', openAdmin: false, envOpen: false,
        user: user ? { email: user.email, displayName: user.displayName, role: user.role } : null
      });
    }
    if (a === 'settings' && (M === 'PUT' || M === 'POST')) {
      return json(res, 410, { error: 'إعدادات الرابط السري غير متاحة في وضع قاعدة البيانات', code: 'legacy_auth_disabled' });
    }
    if (a === 'backups') {
      return json(res, 410, { error: 'استخدم /api/admin/versions في وضع قاعدة البيانات', code: 'versions_api' });
    }
    return json(res, 404, { error: 'غير موجود' });
  }

  /* ---------- file mode (existing behaviour) ---------- */
  if (a === 'content' && M === 'GET') {
    return json(res, 200, { content, sectionNames: SECTION_NAMES });
  }
  if (a === 'content' && M === 'PUT') {
    const body = await readJson(req, 3 * 1024 * 1024);
    saveContent(body.content);
    return json(res, 200, { ok: true, content, savedAt: Date.now() });
  }
  if (a === 'backups' && !b && M === 'GET') return json(res, 200, { items: await listBackups() });
  if (a === 'backups' && b && M === 'GET') {
    const name = path.basename(b);
    try { return json(res, 200, { content: JSON.parse(await fsp.readFile(path.join(BACKUPS, name), 'utf8')) }); }
    catch (e) { return json(res, 404, { error: 'النسخة غير موجودة' }); }
  }
  if (a === 'backups' && b && c === 'restore' && M === 'POST') {
    const name = path.basename(b);
    let data;
    try { data = JSON.parse(await fsp.readFile(path.join(BACKUPS, name), 'utf8')); } catch (e) { return json(res, 404, { error: 'النسخة غير موجودة' }); }
    saveContent(data, 'restore');
    return json(res, 200, { ok: true, content });
  }
  if (a === 'reset' && M === 'POST') { saveContent(clone(DEFAULTS), 'reset'); return json(res, 200, { ok: true, content }); }
  if (a === 'import' && M === 'POST') {
    const body = await readJson(req, 3 * 1024 * 1024);
    if (!isObj(body.content)) return json(res, 400, { error: 'ملف غير صالح' });
    saveContent(deepMerge(clone(DEFAULTS), body.content), 'import');
    return json(res, 200, { ok: true, content });
  }
  if (a === 'settings' && M === 'GET') return json(res, 200, { adminKey: settings.adminKey, openAdmin: adminOpen(), envOpen: process.env.OPEN_ADMIN === '1' });
  if (a === 'settings' && M === 'PUT') {
    const body = await readJson(req, 10000);
    if (typeof body.openAdmin === 'boolean') settings.openAdmin = body.openAdmin;
    writeJsonAtomic(SETTINGS_FILE, settings);
    return json(res, 200, { ok: true, openAdmin: adminOpen() });
  }
  if (a === 'settings' && b === 'rotate' && M === 'POST') {
    settings.adminKey = randomKey(22);
    writeJsonAtomic(SETTINGS_FILE, settings);
    return json(res, 200, { ok: true, adminKey: settings.adminKey });
  }
  return json(res, 404, { error: 'غير موجود' });
}

/* ---------- router ---------- */
async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const p = decodeURIComponent(url.pathname);
  const M = req.method;
  const readPage = M === 'GET' || M === 'HEAD';
  const adminHome = SITE_ROLE === 'admin' && restrictedDb && p === '/' && readPage;
  const publicPage = !adminHome && PUBLIC_PAGES.has(p) && readPage;
  if (SITE_ROLE === 'web' &&
      /^\/(?:admin(?:\/|$)|admin-static(?:\/|$)|api\/(?:admin|auth|media)(?:\/|$)|media\/preview(?:\/|$))/.test(p)) {
    return notFound(res);
  }

  if (publicOrigin && publicPage) {
    res.writeHead(302, { Location: publicOrigin + p, 'Cache-Control': 'no-store' });
    return res.end();
  }
  if (publicOrigin && p === '/api/track') return notFound(res);
  if (DB_MODE) {
    try { await ensureRuntimeReady(); }
    catch (err) {
      if (publicPage && err.code === 'runtime_not_ready') return maintenanceUnavailable(res, err);
      throw err;
    }
  }

  if (publicPage) {
    let currentStatus;
    try {
      currentStatus = await siteStatus.get(true);
    } catch (err) {
      /* Never fall back to cached/old menu content when the status cannot be
         confirmed. Visitors get a temporary 503 page instead. */
      return maintenanceUnavailable(res, err);
    }
    if (currentStatus.status === 'stopped') {
      return sendMaintenance(res, { message: currentStatus.effectiveMessage, retryAfter: 300 });
    }
    let html;
    try { html = await page(); }
    catch (err) {
      if (DB_MODE && (db.isUnavailable(err) || err.status === 503)) return maintenanceUnavailable(res, err);
      throw err;
    }
    return send(res, 200, html, 'text/html; charset=utf-8', { 'Cache-Control': 'no-cache' });
  }
  if (p === '/robots.txt') {
    return send(res, 200, SITE_ROLE === 'admin' ? 'User-agent: *\nDisallow: /\n' : 'User-agent: *\nDisallow: /admin\nDisallow: /api/\n');
  }
  if (p === '/favicon.ico') {
    const active = await currentContent();
    res.writeHead(302, { Location: (active.meta && active.meta.favicon) || '/assets/img/favicon.svg' });
    return res.end();
  }
  if (p.startsWith('/assets/') && M === 'GET') return serveStatic(res, path.join(PUBLIC, 'assets'), p.slice('/assets/'.length), /\.(css|js)$/.test(p) ? 'no-cache' : 'public, max-age=86400');
  if (DB_MODE && p.startsWith('/media/preview/') && (M === 'GET' || M === 'HEAD')) {
    const assetId = p.slice('/media/preview/'.length);
    if (!/^[0-9a-f-]{36}$/i.test(assetId)) return notFound(res);
    if (!mediaService.verifyPreview(assetId, url.searchParams.get('exp'), url.searchParams.get('sig'))) {
      return send(res, 403, 'رابط المعاينة منتهٍ أو غير صالح', 'text/plain; charset=utf-8', { 'Cache-Control': 'no-store' });
    }
    const found = await mediaService.readPreviewAsset(assetId);
    if (!found) return notFound(res);
    return sendAsset(res, found.asset, found.buffer, { cache: 'private, no-store' });
  }
  if (p.startsWith('/uploads/') && (M === 'GET' || M === 'HEAD')) {
    const key = p.slice('/uploads/'.length);
    if (DB_MODE) {
      /* The database decides visibility. A private draft object is never
         served just because its key is known; only published_at unlocks the
         public URL. The preview route above is the signed admin alternative. */
      let safe = null;
      try { safe = mediaStorage.safeKey(key); } catch (e) { return notFound(res); }
      const found = await mediaService.readPublicAsset(safe);
      if (!found) return notFound(res);
      return sendAsset(res, found.asset, found.buffer, { cache: 'public, max-age=300, must-revalidate' });
    }
    return serveStatic(res, UPLOADS, key, 'public, max-age=31536000, immutable');
  }

  if (p === '/api/health' && M === 'GET') {
    if (!DB_MODE) return json(res, 200, { ok: true, mode: 'file' });
    const started = Date.now();
    const identity = await db.identity();
    const revision = await contentStore.currentRevision();
    const storageHealth = await mediaStorage.storage().health();
    return json(res, storageHealth.ok ? 200 : 503, {
      ok: storageHealth.ok,
      mode: 'db',
      environment: identity ? identity.environment : null,
      instanceId: identity ? identity.instanceId : null,
      revision,
      storage: { ok: storageHealth.ok, driver: storageHealth.driver },
      checkedMs: Date.now() - started
    });
  }

  if (p === '/api/track' && M === 'OPTIONS') {
    return send(res, 204, '', 'text/plain; charset=utf-8', { 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Cache-Control': 'no-store' });
  }
  if (p === '/api/track' && M === 'POST') {
    if (!isPublicTrack(req)) return json(res, 403, { code: 'track_origin_denied' });
    if (!allowTrack(req)) return json(res, 429, { error: 'طلبات كثيرة، حاول لاحقاً', code: 'rate_limited' });
    /* A stopped site serves no tracking script; ignore direct/replayed calls
       without persisting dead analytics rows. */
    let publicStatus;
    try { publicStatus = await siteStatus.get(true); }
    catch { return send(res, 503, ''); }
    if (publicStatus.status === 'stopped') {
      return send(res, 204, '', 'text/plain; charset=utf-8', { 'Cache-Control': 'no-store' });
    }
    const body = await readJson(req, 16384);
    const batch = Array.isArray(body?.events) || Array.isArray(body);
    const events = batch ? (body.events || body) : [body];
    if (!events.length || events.length > 20) return json(res, 400, { code: 'invalid_batch_size' });
    const results = [];
    try {
      if ((await currentContent()).tracking?.enabled === false) return send(res, 204, '');
      for (const ev of events) {
        try {
          results.push({ ok: await analytics.ingest(ev, req.headers['user-agent']) });
        } catch (err) {
          console.error('Analytics write failed:', err.code || 'storage_error');
          results.push({ ok: false, retryable: true });
        }
      }
    } catch (err) {
      console.error('Analytics write failed:', err.code || 'storage_error');
      return json(res, 503, { code: 'analytics_unavailable' });
    }
    if (results.every(result => result.retryable)) return json(res, 503, { code: 'analytics_unavailable' });
    if (batch) return json(res, 200, { ok: results.every(result => result.ok), results });
    if (!results[0].ok) return json(res, 400, { code: 'bad_event' });
    return send(res, 204, '', 'text/plain; charset=utf-8', { 'Cache-Control': 'no-store' });
  }
  if (p === '/api/auth/security-mail' && M === 'POST') {
    if (!DB_MODE || SITE_ROLE !== 'admin' || DB_PROFILE !== 'cloud') return notFound(res);
    const batch = await require('./security-mail').dispatch(req.headers.authorization, () => readJson(req, 2048));
    return json(res, batch.status, batch.status === 200 ? { messages: batch.messages } : { ok: false });
  }
  if (p === '/api/auth/login' && M === 'POST') {
    if (!DB_MODE) return json(res, 404, { error: 'تسجيل الدخول غير متاح في وضع الملفات' });
    try {
      const body = await readJson(req, 10000);
      return json(res, 200, await auth.login(body.email, body.password));
    } catch (e) {
      if (DB_PROFILE === 'cloud' && SITE_ROLE === 'admin' && e.code === 'invalid_login' && e.status === 401) {
        await require('./security-mail').recordFailure();
      }
      if (db.isUnavailable(e) || (restrictedDb && !e.status)) throw e;
      return json(res, e.status || 401, { error: e.message, code: e.code || 'invalid_login' });
    }
  }
  if (p === '/api/auth/logout' && M === 'POST') {
    if (!DB_MODE) return notFound(res);
    try {
      const match = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization || ''));
      if (match) await auth.logout(match[1].trim());
    } catch (e) {
      if (db.isUnavailable(e)) throw e;
    }
    return json(res, 200, { ok: true });
  }
  if (DB_MODE && p.startsWith('/api/media/upload/') && M === 'PUT') {
    // The capability authorizes raw staging in the local storage simulator.
    const token = p.slice('/api/media/upload/'.length);
    if (!/^[A-Za-z0-9_-]{32,120}$/.test(token)) {
      return json(res, 404, { error: 'رابط رفع غير صالح', code: 'upload_not_found' });
    }
    const tooLarge = () => json(res, 413, { error: 'حجم الصورة أكبر من المسموح', code: 'image_too_large' });
    if (Number(req.headers['content-length']) > mediaService.MAX_UPLOAD) return tooLarge();
    try {
      const buffer = await readBody(req, mediaService.MAX_UPLOAD + 1);
      if (buffer.length > mediaService.MAX_UPLOAD) return tooLarge();
      return json(res, 200, await mediaService.receiveUpload(token, buffer, req.headers['content-type']));
    } catch (e) {
      return json(res, e.status || 500, { error: e.message, code: e.code || 'upload_failed' });
    }
  }
  if (p.startsWith('/admin-static/') && M === 'GET') {
    const rel = p.slice('/admin-static/'.length);
    if (rel === 'icons.js') return serveStatic(res, path.join(ROOT, 'src'), 'icons.js');
    return serveStatic(res, ADMIN, rel);
  }
  if (adminHome || p === '/admin' || p === '/admin/') {
    if (DB_MODE || adminOpen()) return serveAdminPage(res);
    if (isLocal(req)) {
      res.writeHead(302, { Location: '/admin/' + settings.adminKey, 'Cache-Control': 'no-store' });
      return res.end();
    }
    return notFound(res);
  }
  if (p.startsWith('/admin/')) {
    if (DB_MODE) return notFound(res);
    const key = p.slice('/admin/'.length).replace(/\/$/, '');
    return keyOk(key) ? serveAdminPage(res) : notFound(res);
  }
  if (p.startsWith('/api/admin/')) {
    const parts = p.slice('/api/admin/'.length).split('/').filter(Boolean);
    return adminApi(req, res, parts, url);
  }
  return notFound(res);
}

function handleError(req, res, err) {
  const unavailable = db.isUnavailable(err);
  if (restrictedDb) console.error('Samar request failed:', err.code || 'server_error');
  else if (unavailable) console.error('DB unavailable:', err.message);
  else console.error(err);
  if (!res.headersSent) {
    json(res, unavailable ? 503 : (err.status || 500), unavailable
      ? { error: 'تعذر الوصول إلى قاعدة البيانات حالياً', code: 'db_unavailable' }
      : { error: restrictedDb && !err.status ? 'حدث خطأ في الخادم' : err.message || 'حدث خطأ في الخادم', code: err.code });
  } else {
    res.end();
  }
}
async function startServer(server, port = PORT) {
  if (DB_MODE) {
    mediaStorage.storage();
    await ensureRuntimeReady();
    const published = await contentStore.getPublished();
    console.log('\n  ☕  سَمر | Samar — وضع قاعدة البيانات المحلي');
    console.log('  النسخة المنشورة: v' + published.versionNo + ' (revision ' + published.revision + ')');
    console.log('  التخزين: ' + mediaStorage.storage().driver);
  }
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, () => { server.off('error', reject); resolve(); });
  });
  const base = 'http://localhost:' + port;
  console.log('\n  ☕  سَمر | Samar');
  console.log('  الموقع:        ' + base);
  if (DB_MODE) {
    console.log('  لوحة التحكم:   ' + base + '/admin  (دخول بالبريد وكلمة المرور)');
    console.log('  المحتوى:        PostgreSQL (وضع db)');
  } else {
    const adminUrl = base + '/admin/' + settings.adminKey;
    console.log('  لوحة التحكم:   ' + (adminOpen() ? base + '/admin' : adminUrl));
    console.log('  (افتح الرابط تلقائياً بزيارة ' + base + '/admin)');
    try { fs.writeFileSync(path.join(DATA, 'ADMIN-LINK.txt'), 'رابط لوحة التحكم (محلي على هذا الجهاز):\n' + adminUrl + '\n\nافتح من المتصفح نفسه: ' + base + '/admin\nأو شغّل الموقع بـ http://localhost:' + port + ' وليست الصفحة.\n'); } catch (e) { /* ignore */ }
  }
  console.log('');
  if (process.argv.includes('--open')) {
    const cmd = process.platform === 'win32' ? `start "" "${base}/admin"` : process.platform === 'darwin' ? `open "${base}/admin"` : `xdg-open "${base}/admin"`;
    require('child_process').exec(cmd);
  }
  if (DB_MODE && !restrictedDb && mediaStorage.storage().driver !== 'supabase') {
    const index = process.env.MEDIA_INDEX_ON_BOOT === '1';
    mediaService.ensureMediaReady({ index, reconcileLimit: Number(process.env.MEDIA_RECONCILE_LIMIT) || 200 })
      .then(result => {
        console.log('  جاهزية الوسائط (تشغيل): indexed=' + result.created.length +
          ' scanned=' + result.scanned + ' published=' + result.published.length +
          ' recovered=' + result.recovered.length + ' cleaned=' + result.cleaned.length +
          ' materialized=' + result.materialized.length);
        if (!result.ok) console.error('Media maintenance has pending work:', JSON.stringify(result.pending));
      })
      .catch(err => console.error('Media startup maintenance failed (server stays up): ' + err.message));
  }
}
module.exports = { handle, handleError, startServer, close: db.close, isRestrictedDb: () => restrictedDb };
