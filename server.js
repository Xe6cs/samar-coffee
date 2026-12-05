/* خادم موقع سَمر + لوحة التحكم + الإحصاءات.
   يعمل بـ Node.js فقط (بدون مكتبات خارجية):  node server.js  */
'use strict';

const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const ADMIN = path.join(ROOT, 'admin');
const DATA = path.join(ROOT, 'data');
const UPLOADS = path.join(PUBLIC, 'uploads');
const BACKUPS = path.join(DATA, 'backups');
const CONTENT_FILE = path.join(DATA, 'content.json');
const SETTINGS_FILE = path.join(DATA, 'settings.json');
const PORT = Number(process.env.PORT) || 3000;
const MAX_BACKUPS = 40;

const DEFAULTS = require('./src/defaults');
const { render, SECTION_NAMES } = require('./src/render');
const analytics = require('./src/analytics');

for (const d of [DATA, UPLOADS, BACKUPS]) fs.mkdirSync(d, { recursive: true });
analytics.init(path.join(DATA, 'analytics'));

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

/* ---------- settings ---------- */
let settings;
function loadSettings() {
  try { settings = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')); } catch (e) { settings = {}; }
  let changed = false;
  if (!settings.adminKey) { settings.adminKey = randomKey(22); changed = true; }
  if (typeof settings.openAdmin !== 'boolean') { settings.openAdmin = false; changed = true; }
  if (changed) writeJsonAtomic(SETTINGS_FILE, settings);
}
loadSettings();
const adminOpen = () => settings.openAdmin || process.env.OPEN_ADMIN === '1';

/* ---------- content ---------- */
let content;
let pageCache = null;
const assetVersion = Date.now().toString(36);
function loadContent() {
  let saved = null;
  try { saved = JSON.parse(fs.readFileSync(CONTENT_FILE, 'utf8')); } catch (e) { /* first run */ }
  if (!saved) { saved = clone(DEFAULTS); writeJsonAtomic(CONTENT_FILE, saved); }
  content = deepMerge(clone(DEFAULTS), saved);
  pageCache = null;
}
loadContent();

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
function page() {
  if (!pageCache) pageCache = render(content, { assetVersion });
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
const notFound = res => send(res, 404, '<!doctype html><meta charset="utf-8"><title>غير موجود</title><p style="font-family:sans-serif;text-align:center;margin-top:20vh" dir="rtl">الصفحة غير موجودة</p>', 'text/html; charset=utf-8');

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('الحجم أكبر من المسموح'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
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

function isLocal(req) {
  const a = req.socket.remoteAddress || '';
  return !req.headers['x-forwarded-for'] && (a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1');
}
function keyOk(k) {
  const a = Buffer.from(String(k || '')), b = Buffer.from(settings.adminKey);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function adminAuthorized(req) { return adminOpen() || keyOk(req.headers['x-admin-key']); }

/* ---------- rate limit for tracking ---------- */
const buckets = new Map();
function allowTrack(req) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const now = Date.now();
  const b = buckets.get(ip) || { n: 0, t: now };
  if (now - b.t > 60000) { b.n = 0; b.t = now; }
  b.n++;
  buckets.set(ip, b);
  if (buckets.size > 5000) buckets.clear();
  return b.n <= 150;
}

/* ---------- admin page ---------- */
async function serveAdminPage(res) {
  let html = await fsp.readFile(path.join(ADMIN, 'index.html'), 'utf8');
  const boot = { key: settings.adminKey, open: adminOpen(), version: assetVersion };
  html = html.replace('/*__BOOT__*/', 'window.ADMIN_BOOT=' + JSON.stringify(boot) + ';').replace(/__V__/g, assetVersion);
  send(res, 200, html, 'text/html; charset=utf-8', { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' });
}

/* ---------- media ---------- */
const IMG_SIG = [
  { ext: '.jpg', test: b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: '.png', test: b => b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { ext: '.webp', test: b => b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP' },
  { ext: '.gif', test: b => b.slice(0, 4).toString() === 'GIF8' }
];
async function listMedia() {
  const used = JSON.stringify(content);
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

/* ---------- backups ---------- */
async function listBackups() {
  const files = (await fsp.readdir(BACKUPS)).filter(f => /^content-[\w-]+\.json$/.test(f)).sort().reverse();
  return Promise.all(files.map(async f => {
    const st = await fsp.stat(path.join(BACKUPS, f));
    return { name: f, size: st.size, mtime: st.mtimeMs, reason: (f.match(/-(restore|reset|import)\.json$/) || [])[1] || 'save' };
  }));
}

/* ---------- admin API ---------- */
async function adminApi(req, res, parts, url) {
  if (!adminAuthorized(req)) return json(res, 401, { error: 'غير مصرّح' });
  const [a, b, c] = parts;
  const M = req.method;

  if (a === 'content' && M === 'GET') {
    return json(res, 200, { content, sectionNames: SECTION_NAMES });
  }
  if (a === 'content' && M === 'PUT') {
    const body = await readJson(req, 3 * 1024 * 1024);
    saveContent(body.content);
    return json(res, 200, { ok: true, content, savedAt: Date.now() });
  }
  if (a === 'defaults' && M === 'GET') return json(res, 200, { content: DEFAULTS });
  if (a === 'preview' && M === 'POST') {
    const body = await readJson(req, 3 * 1024 * 1024);
    const draft = deepMerge(clone(DEFAULTS), body.content || {});
    return send(res, 200, render(draft, { preview: true, assetVersion }), 'text/html; charset=utf-8', { 'Cache-Control': 'no-store' });
  }
  if (a === 'media' && M === 'GET') return json(res, 200, { items: await listMedia() });
  if (a === 'media' && M === 'POST') {
    const body = await readJson(req, 12 * 1024 * 1024);
    return json(res, 200, await saveUpload(body));
  }
  if (a === 'media' && M === 'DELETE') {
    const name = path.basename(String(url.searchParams.get('name') || ''));
    if (!name || !/\.(jpe?g|png|webp|gif)$/i.test(name)) return json(res, 400, { error: 'اسم غير صالح' });
    await fsp.unlink(path.join(UPLOADS, name)).catch(() => {});
    return json(res, 200, { ok: true });
  }
  if (a === 'analytics' && !b && M === 'GET') {
    const order = (content.layout || []).filter(s => s.visible !== false).map(s => s.id);
    return json(res, 200, await analytics.aggregate(url.searchParams.get('range') || '7d', order));
  }
  if (a === 'analytics' && b === 'export' && M === 'GET') {
    const csv = await analytics.exportCsv(url.searchParams.get('range') || '30d');
    return send(res, 200, csv, 'text/csv; charset=utf-8', { 'Content-Disposition': 'attachment; filename="samar-visits.csv"', 'Cache-Control': 'no-store' });
  }
  if (a === 'analytics' && M === 'DELETE') { await analytics.clearAll(); return json(res, 200, { ok: true }); }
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
  if (a === 'export-html' && M === 'GET') {
    const html = render(content, { assetVersion, staticExport: true });
    return send(res, 200, html, 'text/html; charset=utf-8', { 'Content-Disposition': 'attachment; filename="index.html"', 'Cache-Control': 'no-store' });
  }
  return json(res, 404, { error: 'غير موجود' });
}

/* ---------- router ---------- */
async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const p = decodeURIComponent(url.pathname);
  const M = req.method;

  if ((p === '/' || p === '/index.html') && (M === 'GET' || M === 'HEAD')) {
    return send(res, 200, page(), 'text/html; charset=utf-8', { 'Cache-Control': 'no-cache' });
  }
  if (p === '/robots.txt') return send(res, 200, 'User-agent: *\nDisallow: /admin\nDisallow: /api/\n');
  if (p === '/favicon.ico') { res.writeHead(302, { Location: (content.meta && content.meta.favicon) || '/assets/img/favicon.svg' }); return res.end(); }
  if (p.startsWith('/assets/') && M === 'GET') return serveStatic(res, PUBLIC, p.slice(1), /\.(css|js)$/.test(p) ? 'no-cache' : 'public, max-age=86400');
  if (p.startsWith('/uploads/') && M === 'GET') return serveStatic(res, PUBLIC, p.slice(1), 'public, max-age=31536000, immutable');

  if (p === '/api/track' && M === 'POST') {
    if (!allowTrack(req)) return send(res, 429, '');
    try {
      const buf = await readBody(req, 4096);
      analytics.ingest(buf.toString('utf8'), req.headers['user-agent']);
    } catch (e) { /* ignore */ }
    return send(res, 204, '');
  }

  if (p.startsWith('/admin-static/') && M === 'GET') {
    const rel = p.slice('/admin-static/'.length);
    if (rel === 'icons.js') return serveStatic(res, path.join(ROOT, 'src'), 'icons.js');
    return serveStatic(res, ADMIN, rel);
  }
  if (p === '/admin' || p === '/admin/') {
    if (adminOpen()) return serveAdminPage(res);
    if (isLocal(req)) { res.writeHead(302, { Location: '/admin/' + settings.adminKey }); return res.end(); }
    return notFound(res);
  }
  if (p.startsWith('/admin/')) {
    const key = p.slice('/admin/'.length).replace(/\/$/, '');
    if (keyOk(key)) return serveAdminPage(res);
    return notFound(res);
  }
  if (p.startsWith('/api/admin/')) {
    const parts = p.slice('/api/admin/'.length).split('/').filter(Boolean);
    return adminApi(req, res, parts, url);
  }
  return notFound(res);
}

const server = http.createServer((req, res) => {
  handle(req, res).catch(err => {
    console.error(err);
    if (!res.headersSent) json(res, err.status || 500, { error: err.message || 'خطأ في الخادم' });
    else res.end();
  });
});

server.on('error', err => {
  if (err.code === 'EADDRINUSE') console.error(`\n✗ المنفذ ${PORT} مستخدم. أغلق النسخة الأخرى أو شغّل: set PORT=3001 && node server.js\n`);
  else console.error(err);
  process.exit(1);
});

server.listen(PORT, () => {
  const base = 'http://localhost:' + PORT;
  const adminUrl = base + '/admin/' + settings.adminKey;
  console.log('\n  ☕  سَمر | Samar');
  console.log('  الموقع:        ' + base);
  console.log('  لوحة التحكم:   ' + (adminOpen() ? base + '/admin' : adminUrl));
  console.log('  (على هذا الجهاز يكفي فتح ' + base + '/admin)\n');
  try { fs.writeFileSync(path.join(DATA, 'ADMIN-LINK.txt'), 'رابط لوحة التحكم (احفظه ولا تشاركه):\n' + adminUrl + '\n\nعلى نفس الجهاز يكفي: ' + base + '/admin\nبعد النشر استبدل http://localhost:' + PORT + ' بعنوان موقعك.\n'); } catch (e) { /* ignore */ }
  if (process.argv.includes('--open')) {
    const cmd = process.platform === 'win32' ? `start "" "${base}/admin"` : process.platform === 'darwin' ? `open "${base}/admin"` : `xdg-open "${base}/admin"`;
    require('child_process').exec(cmd);
  }
});
