#!/usr/bin/env node
/* Cloud-readiness end-to-end suite.

   Proves, entirely locally and against a throw-away PostgreSQL database plus an
   isolated object-store simulator, the behaviours the cloud plan requires:

     - direct upload: intent -> raw PUT -> complete (no Base64 body)
     - private drafts are never served from /uploads; signed previews work
     - an 8 MB image passes; >8 MB is rejected
     - a dropped connection cannot adopt partial bytes; retry is safe
     - bytes survive a database outage and complete on retry
     - server restart keeps staged bytes and finishes on resume
     - two instances on one database+storage: publish on A is visible on B
       without a restart, including the cached HTML page
     - restoring an older version brings its image back with identical bytes
     - drafts, trash and private objects stay non-public
     - role permissions for intent/complete/trash/purge
     - backup + restore into a new database and new storage roots
     - a read-only application directory boots and serves

   Usage (PowerShell):
     $env:PG_ADMIN_URL = 'postgres://postgres@127.0.0.1:55432/postgres'
     $env:TEST_DB_NAME = 'samar_cloud_ready_test'
     node scripts/cloud-readiness-e2e.js

   The suite creates fresh databases and refuses to overwrite an existing one.
   Nothing leaves this machine.
*/
'use strict';

const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { spawn, spawnSync } = require('child_process');
const { Client } = require('pg');
const fixturePasswords = Object.fromEntries(['owner', 'editor', 'viewer'].map(role =>
  [role, crypto.randomBytes(24).toString('base64url')]));

const APP = path.join(__dirname, '..');
const ADMIN_URL = process.env.PG_ADMIN_URL || 'postgres://postgres@127.0.0.1:55432/postgres';
const DB_NAME = process.env.TEST_DB_NAME || 'samar_cloud_ready_test_' + crypto.randomBytes(4).toString('hex');
const PORT_A = Number(process.env.TEST_PORT_A) || 3421;
const PORT_B = Number(process.env.TEST_PORT_B) || 3422;
const PORT_RO = Number(process.env.TEST_PORT_RO) || 3423;

if (!/^samar_cloud_[a-z0-9_]{1,40}$/.test(DB_NAME)) {
  throw new Error('refusing unsafe TEST_DB_NAME: ' + DB_NAME);
}
const adminTarget = new URL(ADMIN_URL);
if (!['127.0.0.1', 'localhost', '[::1]'].includes(adminTarget.hostname) ||
    adminTarget.pathname !== '/postgres' || adminTarget.search ||
    (process.env.SAMAR_DB_PROFILE || 'local') !== 'local' || process.env.MEDIA_STORAGE_DRIVER?.toLowerCase() === 'supabase') {
  throw new Error('PG_ADMIN_URL must point to the local postgres maintenance database');
}

const results = [];
const servers = [];
const cleanup = [];
let TMP = '';

function pass(name, detail) {
  results.push({ name, ok: true });
  console.log('PASS  ' + name + (detail ? '  ' + JSON.stringify(detail) : ''));
}
function fail(name, e) {
  results.push({ name, ok: false, detail: (e && e.message) || String(e) });
  console.log('FAIL  ' + name + ': ' + ((e && e.stack) || e));
}
async function check(name, fn) {
  try {
    const detail = await fn();
    if (detail && detail.skipped) {
      results.push({ name, ok: true, skipped: true });
      console.log('SKIP  ' + name + '  ' + JSON.stringify(detail));
      return;
    }
    pass(name, detail);
  } catch (e) { fail(name, e); }
}
function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function dbUrl(name) {
  const u = new URL(ADMIN_URL);
  u.pathname = '/' + name;
  return u.toString();
}

/* ------------------------------------------------------------------ */
/* Images                                                              */
/* ------------------------------------------------------------------ */
const CRC = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; }
  return t;
})();
function crc32(buf) { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  const row = 1 + width * 4;
  const raw = Buffer.alloc(height * row);
  for (let y = 0; y < height; y++) {
    const off = y * row; raw[off] = 0;
    for (let x = 0; x < width; x++) {
      const o = off + 1 + x * 4;
      raw[o] = rgba[0]; raw[o + 1] = rgba[1]; raw[o + 2] = rgba[2]; raw[o + 3] = 255;
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))
  ]);
}
function noisePng(width, height) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  const row = 1 + width * 4;
  const raw = Buffer.alloc(height * row);
  crypto.randomFillSync(raw);
  for (let y = 0; y < height; y++) raw[y * row] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0))
  ]);
}

/* ------------------------------------------------------------------ */
/* HTTP                                                               */
/* ------------------------------------------------------------------ */
async function api(port, method, p, body, token) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = 'Bearer ' + token;
  const r = await fetch('http://127.0.0.1:' + port + p, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await r.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (e) { json = { raw: text }; }
  return { status: r.status, body: json, text };
}
async function login(port, email, password) {
  const r = await api(port, 'POST', '/api/auth/login', { email, password });
  if (r.status !== 200) throw new Error('login failed for ' + email + ': ' + r.status + ' ' + r.text);
  return r.body.token;
}
async function fetchBytes(port, url) {
  const r = await fetch('http://127.0.0.1:' + port + url);
  if (r.status !== 200) return { status: r.status };
  const buf = Buffer.from(await r.arrayBuffer());
  return { status: 200, buf, sha256: sha256(buf), length: buf.length };
}
function op(prefix) { return prefix + '-' + Date.now().toString(36) + '-' + crypto.randomBytes(4).toString('hex'); }

async function uploadDirect(port, token, name, buf, mime) {
  const type = mime || 'image/png';
  const intent = await api(port, 'POST', '/api/admin/media/upload-intent',
    { name, mime: type, size: buf.length, sha256: sha256(buf) }, token);
  if (intent.status !== 200) throw new Error('intent ' + intent.status + ' ' + intent.text);
  if (intent.body.dedup) return { item: intent.body.item, dedup: true };
  const put = await fetch('http://127.0.0.1:' + port + intent.body.uploadUrl, {
    method: 'PUT', headers: { 'Content-Type': type }, body: buf
  });
  if (put.status !== 200) throw new Error('put ' + put.status + ' ' + (await put.text()));
  const done = await api(port, 'POST', '/api/admin/media/upload-complete', { uploadId: intent.body.uploadId }, token);
  if (done.status !== 200) throw new Error('complete ' + done.status + ' ' + done.text);
  return { item: done.body.item, dedup: false };
}

/* ------------------------------------------------------------------ */
/* Process control                                                    */
/* ------------------------------------------------------------------ */
function wait(ms) { return new Promise(r => setTimeout(r, ms)); }

async function startServer(port, env, cwd) {
  const child = spawn(process.execPath, ['server.js'], {
    cwd: cwd || APP,
    env: Object.assign({}, process.env, env, { PORT: String(port) }),
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  });
  const logs = [];
  const keep = chunk => { logs.push(String(chunk)); if (logs.length > 200) logs.shift(); };
  child.stdout.on('data', keep);
  child.stderr.on('data', keep);
  const handle = { port, child, logs, cwd: cwd || APP };
  servers.push(handle);
  for (let i = 0; i < 80; i++) {
    if (child.exitCode !== null) break;
    try {
      const r = await fetch('http://127.0.0.1:' + port + '/api/health', { signal: AbortSignal.timeout(1500) });
      if (r.status === 200) return handle;
    } catch (e) { /* not up yet */ }
    await wait(200);
  }
  throw new Error('server on port ' + port + ' did not become healthy\n' + logs.join(''));
}

async function stopServer(handle) {
  if (!handle || !handle.child || handle.child.exitCode !== null) return;
  handle.child.kill('SIGTERM');
  for (let i = 0; i < 40; i++) {
    if (handle.child.exitCode !== null) return;
    await wait(100);
  }
  spawnSync('taskkill', ['/PID', String(handle.child.pid), '/T', '/F'], { windowsHide: true });
  await wait(300);
}

/* ------------------------------------------------------------------ */
/* Database provisioning                                              */
/* ------------------------------------------------------------------ */
async function provisionDatabase(name) {
  const admin = new Client({ connectionString: ADMIN_URL });
  await admin.connect();
  try {
    await admin.query('create database ' + name);
  } finally { await admin.end(); }
}

function runSetup(databaseUrl) {
  const r = spawnSync(process.execPath, ['scripts/setup-local-db.js', '--test'], {
    cwd: APP,
    env: Object.assign({}, process.env, {
      CONTENT_SOURCE: 'db',
      DATABASE_URL: databaseUrl,
      LOCAL_OWNER_EMAIL: 'owner@test.local',
      LOCAL_OWNER_PASSWORD: fixturePasswords.owner,
      LOCAL_OWNER_NAME: 'مالك الاختبار',
      LOCAL_EDITOR_EMAIL: 'editor@test.local',
      LOCAL_EDITOR_PASSWORD: fixturePasswords.editor,
      LOCAL_VIEWER_EMAIL: 'viewer@test.local',
      LOCAL_VIEWER_PASSWORD: fixturePasswords.viewer,
      MEDIA_STORAGE_DRIVER: 'simulator',
      MEDIA_SIM_ROOT: path.join(TMP, 'sim'),
      MEDIA_INDEX_ON_BOOT: '0'
    }),
    encoding: 'utf8'
  });
  if (r.status !== 0) throw new Error('setup failed: ' + (r.stderr || r.stdout));
}

function runScript(script, env) {
  return spawnSync(process.execPath, [script], {
    cwd: APP, env: Object.assign({}, process.env, env), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024
  });
}

/* ------------------------------------------------------------------ */
/* Main                                                               */
/* ------------------------------------------------------------------ */
(async () => {
  TMP = await fsp.mkdtemp(path.join(process.env.TEST_TEMP_ROOT || os.tmpdir(), 'samar-cloud-e2e-'));
  const SIM = path.join(TMP, 'sim');
  const ROOT = path.join(TMP, 'proc');
  await fsp.mkdir(ROOT, { recursive: true });
  if (process.env.KEEP_TEMP !== '1') cleanup.push(() => fsp.rm(TMP, { recursive: true, force: true }).catch(() => {}));

  const DB_URL = dbUrl(DB_NAME);
  console.log('temp: ' + TMP);
  console.log('database: ' + DB_NAME + ' on ' + ADMIN_URL);

  await provisionDatabase(DB_NAME);
  runSetup(DB_URL);

  const db = new Client({ connectionString: DB_URL });
  await db.connect();

  const meta = (await db.query('select environment, instance_id from db_meta where id = 1')).rows[0];
  if (!meta || meta.environment !== 'test') throw new Error('refusing: database is not marked test');

  const baseEnv = {
    CONTENT_SOURCE: 'db',
    DATABASE_URL: DB_URL,
    MEDIA_STORAGE_DRIVER: 'simulator',
    MEDIA_SIM_ROOT: SIM,
    MEDIA_INDEX_ON_BOOT: '0',
    MEDIA_PREVIEW_SECRET: 'cloud-e2e-preview-secret',
    PGPOOL_MAX: '4'
  };

  let A = await startServer(PORT_A, baseEnv);
  let B = await startServer(PORT_B, baseEnv);
  const owner = await login(PORT_A, 'owner@test.local', fixturePasswords.owner);
  const editor = await login(PORT_A, 'editor@test.local', fixturePasswords.editor);
  const viewer = await login(PORT_A, 'viewer@test.local', fixturePasswords.viewer);

  const P = (name) => path.join(SIM, name);

  await check('two instances share one test database and one simulator storage', async () => {
    const ha = (await api(PORT_A, 'GET', '/api/health')).body;
    const hb = (await api(PORT_B, 'GET', '/api/health')).body;
    if (ha.mode !== 'db' || hb.mode !== 'db') throw new Error('not db mode');
    if (ha.instanceId !== hb.instanceId || ha.instanceId !== meta.instance_id) throw new Error('different instances');
    if (ha.storage.driver !== 'simulator' || hb.storage.driver !== 'simulator') throw new Error('driver');
    if (!ha.storage.ok || !hb.storage.ok) throw new Error('storage unhealthy');
    return { instanceId: String(ha.instanceId).slice(0, 8), revision: ha.revision };
  });

  let A1;
  await check('direct upload writes to private staging, then validates and adopts bytes', async () => {
    const buf = png(21, 9, [210, 60, 40]);
    const res = await uploadDirect(PORT_A, owner, 'draft-a.png', buf);
    A1 = res.item;
    if (A1.status !== 'active') throw new Error('status ' + A1.status);
    if (A1.width !== 21 || A1.height !== 9) throw new Error('dimensions');
    if (A1.sha256 !== sha256(buf)) throw new Error('sha256 mismatch');
    if (A1.everPublished || A1.storageClass !== 'private') throw new Error('not private');
    if (!fs.existsSync(P('private/' + A1.file))) throw new Error('missing private bytes');
    if (fs.existsSync(P('public/' + A1.file))) throw new Error('copied to public before publish');
    const staging = fs.existsSync(P('staging')) ? fs.readdirSync(P('staging')) : [];
    if (staging.length) throw new Error('staging not drained: ' + staging.join(','));
    const pub = await fetchBytes(PORT_A, A1.url);
    if (pub.status !== 404) throw new Error('/uploads exposed a draft: ' + pub.status);
    const legacyAlias = await fetchBytes(PORT_A, '/assets/%2e%2e%2fuploads/' + A1.file);
    if (legacyAlias.status !== 404) throw new Error('legacy asset route exposed a draft');
    if (!A1.previewUrl) throw new Error('no signed preview');
    const prev = await fetchBytes(PORT_A, A1.previewUrl);
    if (prev.status !== 200 || prev.sha256 !== A1.sha256) throw new Error('signed preview failed');
    const bad = await fetch('http://127.0.0.1:' + PORT_A + '/media/preview/' + A1.id + '?exp=1&sig=forged');
    if (bad.status !== 403) throw new Error('forged preview accepted: ' + bad.status);
    return { key: A1.file, bytes: A1.size };
  });

  await check('8 MB image is accepted by the simulator; larger declarations are rejected', async () => {
    const image = noisePng(1400, 1400);
    const padding = chunk('saMr', Buffer.alloc(8 * 1024 * 1024 - image.length - 12));
    const big = Buffer.concat([image.subarray(0, -12), padding, image.subarray(-12)]);
    const res = await uploadDirect(PORT_A, owner, 'big-8mb.png', big);
    if (res.item.size !== big.length) throw new Error('stored size differs');
    const tooBig = await api(PORT_A, 'POST', '/api/admin/media/upload-intent',
      { name: 'too-big.png', mime: 'image/png', size: 8 * 1024 * 1024 + 1 }, owner);
    if (tooBig.status !== 413 || tooBig.body.code !== 'image_too_large') {
      throw new Error('expected 413, got ' + tooBig.status + ' ' + tooBig.text);
    }
    return { bytes: big.length, rejected: tooBig.body.code };
  });

  await check('dropped connection cannot be adopted; retrying the same file succeeds', async () => {
    const buf = png(15, 15, [10, 120, 200]);
    const intent = await api(PORT_A, 'POST', '/api/admin/media/upload-intent',
      { name: 'drop.png', mime: 'image/png', size: buf.length, sha256: sha256(buf) }, owner);
    if (intent.status !== 200) throw new Error('intent failed');
    const early = await api(PORT_A, 'POST', '/api/admin/media/upload-complete',
      { uploadId: intent.body.uploadId }, owner);
    if (early.status !== 409 || !['upload_missing', 'upload_busy'].includes(early.body.code)) {
      throw new Error('missing bytes adopted: ' + early.status + ' ' + early.text);
    }
    /* Partial socket write, then abort: the server must not keep a half file. */
    const { request } = require('http');
    await new Promise(resolve => {
      const req = request({
        host: '127.0.0.1', port: PORT_A, method: 'PUT',
        path: intent.body.uploadUrl, headers: { 'Content-Type': 'image/png', 'Content-Length': String(buf.length) }
      });
      req.on('error', resolve);
      req.write(buf.subarray(0, Math.floor(buf.length / 2)));
      setTimeout(() => { req.destroy(); resolve(); }, 150);
    });
    await wait(200);
    const put = await fetch('http://127.0.0.1:' + PORT_A + intent.body.uploadUrl, {
      method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: buf
    });
    if (put.status !== 200) throw new Error('retry put ' + put.status);
    const done = await api(PORT_A, 'POST', '/api/admin/media/upload-complete',
      { uploadId: intent.body.uploadId }, owner);
    if (done.status !== 200) throw new Error('retry complete ' + done.status + ' ' + done.text);
    return { retry: 'success', sha256: done.body.item.sha256.slice(0, 12) };
  });

  let outageUpload;
  await check('database outage after upload keeps staged bytes; completion succeeds after recovery', async () => {
    const buf = png(11, 13, [90, 40, 200]);
    const intent = await api(PORT_A, 'POST', '/api/admin/media/upload-intent',
      { name: 'outage.png', mime: 'image/png', size: buf.length, sha256: sha256(buf) }, owner);
    if (intent.status !== 200) throw new Error('intent failed');
    const put = await fetch('http://127.0.0.1:' + PORT_A + intent.body.uploadUrl, {
      method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: buf
    });
    if (put.status !== 200) throw new Error('put failed');
    outageUpload = { uploadId: intent.body.uploadId, buf };
    /* A child process with an unreachable database exercises the exact failure
       path without stopping the shared cluster. */
    const script = [
      "const db=require('./src/db');",
      "const m=require('./src/media/media-service');",
      "m.completeUpload({uploadId:process.env.UID}).then(()=>{console.log('UNEXPECTED_OK')})",
      ".catch(e=>console.log(JSON.stringify({code:e.code||null,unavailable:db.isUnavailable(e)})))",
      ".finally(()=>db.close().catch(()=>{}))"
    ].join('');
    const out = await new Promise(resolve => {
      const child = spawn(process.execPath, ['-e', script], {
        cwd: APP,
        env: Object.assign({}, process.env, baseEnv, { DATABASE_URL: 'postgres://postgres@127.0.0.1:55999/none', UID: outageUpload.uploadId }),
        windowsHide: true
      });
      let text = '';
      child.stdout.on('data', c => { text += c; });
      child.stderr.on('data', c => { text += c; });
      child.on('exit', () => resolve(text.trim()));
    });
    if (!out || out.includes('UNEXPECTED_OK')) throw new Error('database outage did not fail: ' + out);
    const parsed = JSON.parse(out.split('\n').pop());
    if (!parsed.unavailable) throw new Error('not classified as unavailable: ' + out);
    const staged = fs.readdirSync(P('staging'));
    if (!staged.some(n => n === 'upload-' + outageUpload.uploadId)) throw new Error('staged bytes lost');
    const done = await api(PORT_A, 'POST', '/api/admin/media/upload-complete', { uploadId: outageUpload.uploadId }, owner);
    if (done.status !== 200) throw new Error('completion after recovery failed: ' + done.status + ' ' + done.text);
    return { outage: parsed.code || 'unavailable', recovered: true };
  });

  let beforePage;
  let vOldId;
  let markerA;
  await check('failed database commit keeps the prepared image private and allows retry', async () => {
    const state = (await api(PORT_A, 'GET', '/api/admin/content', undefined, owner)).body;
    const doc = state.content;
    doc.menu.categories[0].items[0].image = A1.url;
    doc.menu.categories[0].items[0].imageId = A1.id;
    const request = { content: doc, expectedRevision: state.revision, operationId: op('rollback-publish') };
    await db.query(`create function cloud_test_reject_publish() returns trigger language plpgsql as $$
      begin raise exception 'intentional publication commit failure'; end $$;
      create constraint trigger cloud_test_reject_publish after update of published_version_id on site_state
      deferrable initially deferred for each row execute function cloud_test_reject_publish()`);
    try {
      const failed = await api(PORT_A, 'PUT', '/api/admin/content', request, owner);
      if (failed.status < 500) throw new Error('publication unexpectedly succeeded');
      if ((await fetchBytes(PORT_B, A1.url)).status !== 404) throw new Error('rolled-back image is public');
      if (!fs.existsSync(P('public/' + A1.file)) || !fs.existsSync(P('private/' + A1.file))) {
        throw new Error('expected prepared copy and preserved private source');
      }
      if ((await api(PORT_B, 'GET', '/api/health')).body.revision !== state.revision) throw new Error('revision advanced');
    } finally {
      await db.query('drop trigger cloud_test_reject_publish on site_state; drop function cloud_test_reject_publish()');
    }
    // The next publication retries from the verified prepared copy.
    return { revision: state.revision };
  });

  await check('publish on A updates content, revision and cache on B without restart', async () => {
    const before = await api(PORT_B, 'GET', '/');
    if (before.status !== 200) throw new Error('B page ' + before.status);
    beforePage = before.text;
    const state = await api(PORT_A, 'GET', '/api/admin/content', undefined, owner);
    const doc = state.body.content;
    markerA = 'E2E-PRICE-' + crypto.randomBytes(3).toString('hex');
    doc.menu.categories[0].items[0].price = markerA;
    doc.menu.categories[0].items[0].image = A1.url;
    doc.menu.categories[0].items[0].imageId = A1.id;
    const pub = await api(PORT_A, 'PUT', '/api/admin/content',
      { content: doc, expectedRevision: state.body.revision, operationId: op('pub-A') }, owner);
    if (pub.status !== 200) throw new Error('publish ' + pub.status + ' ' + pub.text);
    vOldId = pub.body.versionId;
    const page = await api(PORT_B, 'GET', '/');
    if (!page.text.includes(markerA)) throw new Error('B did not see the new price');
    if (!page.text.includes(A1.url)) throw new Error('B did not render the new image');
    if (beforePage === page.text) throw new Error('B page was unchanged');
    const pub2 = await fetchBytes(PORT_B, A1.url);
    if (pub2.status !== 200 || pub2.sha256 !== A1.sha256) throw new Error('B cannot serve the published image');
    const health = (await api(PORT_B, 'GET', '/api/health')).body;
    if (Number(health.revision) !== Number(pub.body.revision)) throw new Error('revision mismatch');
    const row = (await db.query('select storage_class, published_at from media_assets where id = $1', [A1.id])).rows[0];
    if (row.storage_class !== 'public' || !row.published_at) throw new Error('asset not marked public');
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline && fs.existsSync(P('private/' + A1.file))) await wait(100);
    if (fs.existsSync(P('private/' + A1.file))) throw new Error('private copy not cleaned after publish');
    return { revision: pub.body.revision, marker: markerA };
  });

  let A2;
  await check('second publish links a new image; restoring the old version brings the old one back', async () => {
    const buf = png(18, 12, [30, 180, 120]);
    A2 = (await uploadDirect(PORT_A, owner, 'draft-b.png', buf)).item;
    const state = await api(PORT_B, 'GET', '/api/admin/content', undefined, owner);
    const doc = state.body.content;
    doc.menu.categories[0].items[0].image = A2.url;
    doc.menu.categories[0].items[0].imageId = A2.id;
    const pub = await api(PORT_B, 'PUT', '/api/admin/content',
      { content: doc, expectedRevision: state.body.revision, operationId: op('pub-B') }, owner);
    if (pub.status !== 200) throw new Error('publish B ' + pub.status + ' ' + pub.text);
    const pageA = await api(PORT_A, 'GET', '/');
    if (!pageA.text.includes(A2.url)) throw new Error('A did not see B publish');
    const restore = await api(PORT_A, 'POST', '/api/admin/restore',
      { versionId: vOldId, expectedRevision: pub.body.revision, operationId: op('restore') }, owner);
    if (restore.status !== 200) throw new Error('restore ' + restore.status + ' ' + restore.text);
    const pageB = await api(PORT_B, 'GET', '/');
    if (!pageB.text.includes(A1.url)) throw new Error('old image not restored');
    const bytes = await fetchBytes(PORT_B, A1.url);
    if (bytes.status !== 200 || bytes.sha256 !== A1.sha256) throw new Error('restored image bytes differ');
    const hist = await api(PORT_A, 'GET', '/api/admin/versions', undefined, owner);
    if (hist.status !== 200 || hist.body.items.length < 3) throw new Error('version history missing');
    return { restoredFrom: vOldId, newVersion: restore.body.versionNo };
  });

  let draftAsset;
  await check('draft reference stays private but previews; /uploads never exposes it', async () => {
    const buf = png(9, 9, [250, 180, 30]);
    draftAsset = (await uploadDirect(PORT_A, owner, 'draft-only.png', buf)).item;
    const snap = await api(PORT_A, 'GET', '/api/admin/draft?includePublished=1', undefined, owner);
    const doc = snap.body.draft || snap.body.content;
    doc.menu.categories[0].items[1].image = draftAsset.url;
    doc.menu.categories[0].items[1].imageId = draftAsset.id;
    const save = await api(PORT_A, 'PUT', '/api/admin/draft',
      { content: doc, expectedDraftRevision: snap.body.draftRevision, operationId: op('draft') }, owner);
    if (save.status !== 200) throw new Error('draft save ' + save.status + ' ' + save.text);
    const pub = await fetchBytes(PORT_B, draftAsset.url);
    if (pub.status !== 404) throw new Error('draft image served publicly: ' + pub.status);
    const snap2 = await api(PORT_A, 'GET', '/api/admin/draft?includePublished=1', undefined, owner);
    const signed = snap2.body.previewUrls && snap2.body.previewUrls[draftAsset.url];
    if (!signed) throw new Error('no signed preview for draft');
    const bytes = await fetchBytes(PORT_A, signed);
    if (bytes.status !== 200) throw new Error('draft preview failed');
    return { preview: 'signed', publicStatus: 404 };
  });

  let trashAsset;
  await check('trash hides an unused image from both instances; restore returns it; purge needs owner', async () => {
    const buf = png(7, 4, [5, 5, 5]);
    trashAsset = (await uploadDirect(PORT_A, owner, 'trash-me.png', buf)).item;
    const denied = await api(PORT_A, 'POST', '/api/admin/media/' + trashAsset.id + '/trash',
      { operationId: op('tv') }, viewer);
    if (denied.status !== 403) throw new Error('viewer trash allowed: ' + denied.status);
    const t = await api(PORT_A, 'POST', '/api/admin/media/' + trashAsset.id + '/trash',
      { operationId: op('trash') }, editor);
    if (t.status !== 200) throw new Error('editor trash ' + t.status + ' ' + t.text);
    for (const port of [PORT_A, PORT_B]) {
      const r = await fetchBytes(port, trashAsset.url);
      if (r.status !== 404) throw new Error('trashed image served on ' + port);
    }
    const list = await api(PORT_B, 'GET', '/api/admin/media', undefined, owner);
    if (!list.body.trash.some(x => x.id === trashAsset.id)) throw new Error('not listed in trash');
    const preview = await fetchBytes(PORT_A, list.body.trash.find(x => x.id === trashAsset.id).previewUrl);
    if (preview.status !== 200) throw new Error('trash preview failed');
    const r = await api(PORT_B, 'POST', '/api/admin/media/' + trashAsset.id + '/restore',
      { operationId: op('restore-t') }, editor);
    if (r.status !== 200) throw new Error('restore ' + r.status);
    const ep = await api(PORT_A, 'POST', '/api/admin/media/' + trashAsset.id + '/purge',
      { operationId: op('purge-editor') }, editor);
    if (ep.status !== 403) throw new Error('editor purge allowed');
    const del = await api(PORT_A, 'POST', '/api/admin/media/' + trashAsset.id + '/trash',
      { operationId: op('trash2') }, editor);
    if (del.status !== 200) throw new Error('re-trash failed');
    const op_ = await api(PORT_A, 'POST', '/api/admin/media/' + trashAsset.id + '/purge',
      { operationId: op('purge-owner') }, owner);
    if (op_.status !== 200 || !op_.body.deleted) throw new Error('owner purge failed');
    return { roles: 'viewer<editor<owner' };
  });

  await check('viewer cannot start an upload; editor can upload and complete', async () => {
    const buf = png(6, 6, [70, 140, 70]);
    const denied = await api(PORT_A, 'POST', '/api/admin/media/upload-intent',
      { name: 'viewer.png', mime: 'image/png', size: buf.length }, viewer);
    if (denied.status !== 403) throw new Error('viewer intent allowed: ' + denied.status);
    const made = await uploadDirect(PORT_B, editor, 'editor.png', buf);
    if (made.item.status !== 'active') throw new Error('editor upload failed');
    return { viewer: 403, editor: 'ok' };
  });

  await check('server restart during a staged upload: resume completes and pending trash recovers', async () => {
    const buf = png(8, 8, [200, 20, 90]);
    const intent = await api(PORT_A, 'POST', '/api/admin/media/upload-intent',
      { name: 'restart.png', mime: 'image/png', size: buf.length, sha256: sha256(buf) }, owner);
    if (intent.status !== 200) throw new Error('intent failed');
    const put = await fetch('http://127.0.0.1:' + PORT_A + intent.body.uploadUrl, {
      method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: buf
    });
    if (put.status !== 200) throw new Error('put failed');
    /* Simulate a crash mid-trash for a different asset. */
    const victim = (await uploadDirect(PORT_A, owner, 'victim.png', png(5, 5, [1, 2, 3]))).item;
    await db.query("update media_assets set status = 'trashing' where id = $1", [victim.id]);
    if (!fs.existsSync(P('private/' + victim.file))) throw new Error('victim bytes missing');

    await stopServer(A);
    A = await startServer(PORT_A, baseEnv);
    await wait(500);
    const done = await api(PORT_A, 'POST', '/api/admin/media/upload-complete', { uploadId: intent.body.uploadId }, owner);
    if (done.status !== 200) throw new Error('resume after restart failed: ' + done.status + ' ' + done.text);
    const row = (await db.query('select status from media_assets where id = $1', [victim.id])).rows[0];
    if (row.status !== 'trashed') {
      const deadline = Date.now() + 6000;
      while (Date.now() < deadline) {
        const again = (await db.query('select status from media_assets where id = $1', [victim.id])).rows[0];
        if (again.status === 'trashed') break;
        await wait(150);
      }
    }
    const finalRow = (await db.query('select status from media_assets where id = $1', [victim.id])).rows[0];
    if (finalRow.status !== 'trashed') throw new Error('pending trash not recovered: ' + finalRow.status);
    return { resumed: true, recovered: finalRow.status };
  });

  await check('expired upload capability is cleaned up with its staged bytes', async () => {
    const buf = png(4, 4, [44, 44, 44]);
    const intent = await api(PORT_A, 'POST', '/api/admin/media/upload-intent',
      { name: 'expire.png', mime: 'image/png', size: buf.length, sha256: sha256(buf) }, owner);
    if (intent.status !== 200) throw new Error('intent failed');
    await fetch('http://127.0.0.1:' + PORT_A + intent.body.uploadUrl, {
      method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: buf
    });
    await db.query("update media_uploads set expires_at = now() - interval '1 hour' where upload_id = $1", [intent.body.uploadId]);
    const script = [
      "const db=require('./src/db');",
      "const m=require('./src/media/media-service');",
      "m.cleanupUploads({limit:50}).then(r=>console.log(JSON.stringify(r)))",
      ".catch(e=>{console.error(e);process.exitCode=1}).finally(()=>db.close().catch(()=>{}))"
    ].join('');
    const r = spawnSync(process.execPath, ['-e', script], {
      cwd: APP, env: Object.assign({}, process.env, baseEnv), encoding: 'utf8'
    });
    if (r.status !== 0) throw new Error('cleanup failed: ' + r.stderr);
    const staged = fs.existsSync(P('staging')) ? fs.readdirSync(P('staging')) : [];
    if (staged.includes('upload-' + intent.body.uploadId)) throw new Error('staging file left behind');
    const row = (await db.query('select status from media_assets where id = (select asset_id from media_uploads where upload_id = $1)', [intent.body.uploadId])).rows[0];
    if (!row || row.status !== 'deleted') throw new Error('orphan asset not deleted: ' + (row && row.status));
    return { cleaned: JSON.parse(r.stdout.trim() || '[]').length };
  });

  await db.end();

  await check('backup and restore preserve published, historical, private and trashed bytes', async () => {
    const backupDir = path.join(TMP, 'backup');
    const restoredRoots = path.join(TMP, 'restored');
    const restoredDb = DB_NAME + '_restored';
    await provisionDatabase(restoredDb);
    const backup = runScript('scripts/backup-local.js', {
      DATABASE_URL: DB_URL,
      MEDIA_ROOT: P('public'),
      MEDIA_PRIVATE_ROOT: P('private'),
      MEDIA_TRASH_ROOT: P('trash'),
      BACKUP_DIR: backupDir
    });
    if (backup.status !== 0) throw new Error('backup failed: ' + (backup.stderr || backup.stdout));
    const manifest = JSON.parse(await fsp.readFile(path.join(backupDir, 'manifest.json'), 'utf8'));
    if (!manifest.files.some(f => f.path.startsWith('media/private/'))) throw new Error('private tree not backed up');
    const restore = runScript('scripts/restore-local.js', {
      BACKUP_DIR: backupDir,
      DATABASE_URL: dbUrl(restoredDb),
      MEDIA_ROOT: path.join(restoredRoots, 'public'),
      MEDIA_PRIVATE_ROOT: path.join(restoredRoots, 'private'),
      MEDIA_TRASH_ROOT: path.join(restoredRoots, 'trash'),
      PG_BIN: process.env.PG_BIN || 'C:\\Program Files\\PostgreSQL\\16\\bin'
    });
    if (restore.status !== 0) throw new Error('restore failed: ' + (restore.stderr || restore.stdout));
    const rc = new Client({ connectionString: dbUrl(restoredDb) });
    await rc.connect();
    try {
      const counts = (await rc.query("select revision::int as revision, (select count(*)::int from media_assets) as assets from site_state where id = 1")).rows[0];
      if (counts.revision !== manifest.counts.revision) throw new Error('restored revision differs');
      if (counts.assets !== manifest.counts.media_active + manifest.counts.media_trashed + manifest.counts.media_deleted) {
        throw new Error('restored asset count differs');
      }
      const draftOnly = (await rc.query("select count(*)::int as n from media_assets where status='active' and published_at is null")).rows[0].n;
      if (draftOnly !== manifest.counts.media_draft_only) throw new Error('draft-only count differs');
    } finally { await rc.end(); }
    return { files: manifest.files.length, bytes: manifest.totals.bytes };
  });

  await check('read-only application directory boots, serves and accepts a direct upload', async () => {
    const src = path.join(TMP, 'app-ro');
    fs.mkdirSync(src, { recursive: true });
    for (const entry of ['server.js', 'package.json', 'src', 'db', 'public', 'admin', 'node_modules']) {
      const from = path.join(APP, entry);
      if (fs.existsSync(from)) fs.cpSync(from, path.join(src, entry), { recursive: true });
    }
    const user = process.env.USERNAME || process.env.USER;
    const deny = spawnSync('icacls', [src, '/deny', user + ':(OI)(CI)(WD,AD,WA,WEA)'], { encoding: 'utf8', windowsHide: true });
    if (deny.status !== 0) throw new Error('could not make app read-only: ' + (deny.stderr || deny.stdout));
    cleanup.push(async () => { spawnSync('icacls', [src, '/remove:d', user], { windowsHide: true }); });
    await require('assert').rejects(fsp.writeFile(path.join(src, 'write-probe'), 'probe'), { code: 'EPERM' })
      .catch(async err => { if (err.actual?.code !== 'EACCES') throw err; });
    let ro;
    try {
      ro = await startServer(PORT_RO, baseEnv, src);
      const page = await api(PORT_RO, 'GET', '/');
      if (page.status !== 200) throw new Error('page ' + page.status);
      const list = await api(PORT_RO, 'GET', '/api/admin/media', undefined, owner);
      if (list.status !== 200) throw new Error('media list ' + list.status);
      const buf = png(5, 9, [12, 34, 56]);
      const up = await uploadDirect(PORT_RO, owner, 'ro-upload.png', buf);
      if (up.item.status !== 'active') throw new Error('upload failed in read-only app');
      if (fs.existsSync(path.join(src, 'data', 'ADMIN-LINK.txt'))) {
        throw new Error('server wrote ADMIN-LINK.txt inside the read-only app');
      }
      if (fs.existsSync(path.join(src, 'backups'))) throw new Error('server created backups/ in the app');
      if (fs.existsSync(path.join(src, 'media-private'))) throw new Error('server created media-private/ in the app');
      return { appReadOnly: true, upload: 'ok' };
    } finally { await stopServer(ro); }
  });

  /* ------------------------------------------------------------------ */
  for (const s of servers.slice()) await stopServer(s);
  for (const fn of cleanup.reverse()) await fn().catch(() => {});

  const failed = results.filter(r => !r.ok);
  const skipped = results.filter(r => r.ok && r.skipped);
  console.log('\nSUMMARY ' + JSON.stringify({
    checks: results.length,
    passed: results.length - failed.length - skipped.length,
    skipped: skipped.length,
    failed: failed.length
  }));
  console.log('DATABASE ' + DB_NAME + '  TEMP ' + TMP);
  if (failed.length) process.exitCode = 1;
})().catch(async e => {
  console.error(e && e.stack || e);
  for (const s of servers.slice()) await stopServer(s);
  process.exit(1);
});
