/* File-mode maintenance checks. Runs against a disposable copy of the site:
     node scripts/maintenance-file-e2e.js
   Set SITE_ROOT to the copied project directory; the script starts and stops
   its own server so it can prove the status survives an application restart. */
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');

const ROOT = path.resolve(process.env.SITE_ROOT || path.join(__dirname, '..'));
const PORT = Number(process.env.MAINTENANCE_FILE_PORT || 3472);
const BASE = new URL('http://127.0.0.1:' + PORT);
const MSG = 'اختبار صيانة مؤقت';
const DEFAULT_MESSAGE = 'الموقع تحت الصيانة مؤقتاً. نعتذر عن الإزعاج، وسنعود للعمل في أقرب وقت.';
const agent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';
let server = null;
let passed = 0;
const opId = () => 'file-maint-' + randomUUID();

function pass(label, details) {
  passed++;
  console.log('PASS ' + label + (details === undefined ? '' : ' ' + JSON.stringify(details)));
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function request(method, route, options = {}) {
  const headers = { 'User-Agent': agent, ...(options.headers || {}) };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  return fetch(new URL(route, BASE), {
    method, headers, signal: AbortSignal.timeout(12000),
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    redirect: 'error'
  });
}
async function asJson(res) {
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch (e) { body = { unparsed: text }; }
  return { status: res.status, headers: res.headers, body, text };
}
const api = (method, route, options) => request(method, route, options).then(asJson);
const statusGet = key => api('GET', '/api/admin/status', { headers: { 'X-Admin-Key': key } });
const statusSet = (key, action, expectedRevision, message, operationId) => api('POST', '/api/admin/status', {
  headers: { 'X-Admin-Key': key },
  body: { action, expectedRevision, message, operationId: operationId || opId() }
});
function assertMaintenance(res, text, message) {
  assert.equal(res.status, 503);
  assert.match(res.headers.get('cache-control') || '', /no-store/);
  assert.equal(res.headers.get('retry-after'), '300');
  assert.match(text, /الموقع تحت الصيانة/);
  if (message) assert(text.includes(message));
  assert(!text.includes('track.js') && !/<script/i.test(text));
}

async function start() {
  server = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, CONTENT_SOURCE: 'file', PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  server.stdout.on('data', chunk => process.stdout.write('[server] ' + chunk));
  server.stderr.on('data', chunk => process.stderr.write('[server] ' + chunk));
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch(new URL('/api/health', BASE), { signal: AbortSignal.timeout(1000) });
      if (res.ok) return;
    } catch (e) {}
    await sleep(200);
  }
  throw new Error('file-mode server did not start');
}
async function stop() {
  if (server) { server.kill(); server = null; await sleep(700); }
}

async function main() {
  const statusFile = path.join(ROOT, 'data', 'site-status.json');
  const settingsFile = path.join(ROOT, 'data', 'settings.json');
  assert(fs.existsSync(settingsFile), 'file-mode settings.json must exist in the disposable copy');
  const key = JSON.parse(fs.readFileSync(settingsFile, 'utf8')).adminKey;
  assert(key, 'admin key required');
  fs.rmSync(statusFile, { force: true });
  assert(!fs.existsSync(statusFile), 'start without a status file');

  await start();
  let r = await statusGet(key);
  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'running');
  assert.equal(r.body.revision, 0);
  assert.equal(r.body.canManage, true);
  assert.equal(r.body.mode, 'file');
  assert(!fs.existsSync(statusFile), 'reading defaults must not create the file');
  pass('file mode starts running at revision 0 without a status file');

  assert.equal((await api('GET', '/api/admin/status')).status, 401);
  pass('file mode requires the admin key');

  const op = opId();
  r = await statusSet(key, 'stop', 0, MSG, op);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.status, 'stopped');
  assert.equal(r.body.revision, 1);
  assert.equal(r.body.message, MSG);
  const saved = JSON.parse(fs.readFileSync(statusFile, 'utf8'));
  assert.equal(saved.status, 'stopped');
  assert.equal(saved.message, MSG);
  assert.equal(saved.revision, 1);
  let page = await request('GET', '/');
  assertMaintenance(page, await page.text(), MSG);
  pass('file mode stop persists data/site-status.json and serves the maintenance page', { status: page.status });

  // No operation ledger in file mode: a retried stop is rejected by the revision,
  // so it cannot apply twice, but the stored success result is not replayed.
  r = await statusSet(key, 'stop', 0, MSG, op);
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'status_conflict');
  pass('file-mode retry is protected by the revision but returns a conflict, not a replayed receipt');

  r = await statusSet(key, 'start', 1, 'ignored', opId());
  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'running');
  assert.equal(r.body.message, '');
  assert.equal((await request('GET', '/')).status, 200);
  const cleared = JSON.parse(fs.readFileSync(statusFile, 'utf8'));
  assert.equal(cleared.message, null);
  pass('file mode restart clears the message and restores the public menu');

  r = await statusSet(key, 'stop', 2, '', opId());
  assert.equal(r.status, 200);
  assert.equal(r.body.effectiveMessage, DEFAULT_MESSAGE);
  page = await request('GET', '/');
  assertMaintenance(page, await page.text(), DEFAULT_MESSAGE);
  pass('file mode empty message shows the default maintenance text');

  await stop();
  await start();
  r = await statusGet(key);
  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'stopped');
  assert.equal(r.body.revision, 3);
  assert.equal(r.body.message, '');
  pass('file-mode status and revision survive an application restart');

  fs.writeFileSync(statusFile, '{broken');
  page = await request('GET', '/');
  const text = await page.text();
  assert.equal(page.status, 503);
  assert.match(text, /الموقع غير متاح مؤقتاً/);
  assert(!text.includes('track.js'));
  r = await statusGet(key);
  assert.equal(r.status, 503);
  assert.equal(r.body.code, 'status_file_invalid');
  pass('corrupt status file fails closed: visitors get a 503 page, admin cannot confirm status');

  fs.writeFileSync(statusFile, JSON.stringify({ status: 'stopped', message: MSG, revision: 4, updatedAt: new Date().toISOString(), updatedBy: 'fixture' }, null, 2));
  page = await request('GET', '/');
  assertMaintenance(page, await page.text(), MSG);
  pass('valid status file is picked up after recovery');

  console.log('\nRESULT ' + passed + ' passed, 0 failed');
}

main()
  .then(async () => { await stop(); process.exit(0); })
  .catch(async err => {
    console.error('FAIL ' + ((err && err.stack) || err));
    await stop();
    process.exit(1);
  });
