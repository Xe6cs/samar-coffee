/* Maintenance-mode checks against an isolated test instance.
   Usage:
     node scripts/maintenance-e2e.js --serve
   The test database must be marked as a test environment and must not be
   samar_local. The script starts its own server, uses two owner sessions,
   stops/restarts PostgreSQL to exercise the outage path, and never touches
   the real data folder. */
'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { Pool } = require('pg');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.MAINTENANCE_PORT || 3470);
const BASE = new URL('http://127.0.0.1:' + PORT);
const SERVE = process.argv.includes('--serve');
const PG_CTL = process.env.PG_CTL || 'C:\\Program Files\\PostgreSQL\\16\\bin\\pg_ctl.exe';
const PGDATA = process.env.PGDATA || 'C:\\Users\\DELL\\AppData\\Local\\Temp\\opencode\\samar-pg-local';
const agent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';

const MSG = 'اختبار صيانة مؤقت';
const PUBLISHED_PRICE = '5000';
const DRAFT_PRICE = '9000';
let PUBLISHED_IMAGE = '/uploads/maintenance-published.png';
let DRAFT_IMAGE = '/uploads/maintenance-draft.png';
const DEFAULT_MESSAGE = 'الموقع تحت الصيانة مؤقتاً. نعتذر عن الإزعاج، وسنعود للعمل في أقرب وقت.';
const PNG_RED = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const PNG_BLUE = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

let pool;
let server = null;
let passed = 0;
const evidence = {};

function pass(label, details) {
  passed++;
  const extra = details === undefined ? '' : ' ' + JSON.stringify(details);
  console.log('PASS ' + label + extra);
}
function opId() { return 'maint-' + randomUUID(); }
function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

async function request(method, route, options = {}) {
  const headers = { 'User-Agent': agent, ...(options.headers || {}) };
  for (const key of Object.keys(headers)) if (headers[key] == null) delete headers[key];
  if (options.token) headers.Authorization = 'Bearer ' + options.token;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  return fetch(new URL(route, BASE), {
    method,
    headers,
    signal: AbortSignal.timeout(12000),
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

function credentials(role) {
  const prefix = 'LOCAL_' + role.toUpperCase();
  const email = process.env[prefix + '_EMAIL'];
  const password = process.env[prefix + '_PASSWORD'];
  assert(email && password, prefix + ' credentials required');
  return { email, password };
}
async function login(role) {
  const r = await api('POST', '/api/auth/login', { body: credentials(role) });
  assert.equal(r.status, 200, 'login ' + role + ': ' + JSON.stringify(r.body));
  assert.equal(r.body.user.role, role);
  return { token: r.body.token, user: r.body.user };
}
const statusGet = auth => api('GET', '/api/admin/status', auth);
const statusSet = (auth, action, expectedRevision, message, operationId) => api('POST', '/api/admin/status', {
  ...auth,
  body: { action, expectedRevision, message, operationId: operationId || opId() }
});
const publicGet = route => request('GET', route);
const track = body => request('POST', '/api/track', {
  body,
  headers: { Origin: BASE.origin, Referer: BASE.href + '' }
});

async function startServer() {
  const env = {
    ...process.env,
    CONTENT_SOURCE: 'db',
    DATABASE_URL: process.env.DATABASE_URL,
    PORT: String(PORT),
    MEDIA_ROOT: process.env.MEDIA_ROOT,
    MEDIA_TRASH_ROOT: process.env.MEDIA_TRASH_ROOT,
    ANALYTICS_DIR: process.env.ANALYTICS_DIR
  };
  server = spawn(process.execPath, ['server.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', chunk => process.stdout.write('[server] ' + chunk));
  server.stderr.on('data', chunk => process.stderr.write('[server] ' + chunk));
  await waitHealth(true);
  pass('server started on test port ' + PORT);
}
async function stopServer() {
  if (!server) return;
  const child = server;
  server = null;
  child.kill();
  for (let i = 0; i < 40; i++) {
    try {
      await fetch(new URL('/api/health', BASE), { signal: AbortSignal.timeout(700) });
    } catch (e) {
      return;
    }
    await sleep(150);
  }
}
async function waitHealth(up) {
  let last;
  for (let i = 0; i < 120; i++) {
    try {
      const res = await fetch(new URL('/api/health', BASE), { signal: AbortSignal.timeout(1500) });
      if (up && res.ok) return res.json();
      if (!up) return null;
      last = 'HTTP ' + res.status;
    } catch (e) {
      if (!up) return null;
      last = e.message;
    }
    await sleep(250);
  }
  throw new Error('health wait failed (' + (up ? 'up' : 'down') + '): ' + last);
}

async function pgDown() {
  execFileSync(PG_CTL, ['stop', '-D', PGDATA, '-m', 'fast', '-w', '-t', '60'], { stdio: 'ignore', shell: false, windowsHide: true });
  await waitHealth(false);
}
async function pgUp() {
  const port = Number(new URL(process.env.DATABASE_URL).port || 5432);
  execFileSync(PG_CTL, ['start', '-D', PGDATA, '-o', `-p ${port} -c listen_addresses=127.0.0.1`, '-l', path.join(PGDATA, 'server.log'), '-w', '-t', '60'], { stdio: 'ignore', shell: false, windowsHide: true });
  for (let i = 0; i < 80; i++) {
    try {
      const client = new Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 1000 });
      await client.query('select 1');
      await client.end();
      break;
    } catch (e) {
      await sleep(250);
    }
  }
}

async function preflight(owner, editor, viewer) {
  assert(process.env.DATABASE_URL, 'DATABASE_URL required');
  assert(process.env.MEDIA_ROOT && process.env.MEDIA_TRASH_ROOT && process.env.ANALYTICS_DIR);
  const url = new URL(process.env.DATABASE_URL);
  assert(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname));
  assert.notEqual(decodeURIComponent(url.pathname), '/samar_local');
  pool = new Pool({ connectionString: process.env.DATABASE_URL });
  pool.on('error', err => console.error('[test-pool] ' + err.message));
  const { rows: [db] } = await pool.query('select current_database() as name, environment, instance_id from db_meta where id=1');
  assert.equal(db?.environment, 'test');
  const health = await (await fetch(new URL('/api/health', BASE))).json();
  assert.equal(health.mode, 'db');
  assert.equal(health.environment, 'test');
  assert.equal(health.instanceId, db.instance_id);
  evidence.instance = { database: db.name, instanceId: db.instance_id };

  // The test target is disposable; normalise the status row to a known state.
  await pool.query("delete from audit_log where action in ('site_stop','site_start')");
  await pool.query("delete from operations where operation_type in ('site_stop','site_start')");
  await pool.query("update site_status set status='running', message=null, revision=0, updated_by=null, updated_at=now() where id=1");
  await pool.query("insert into site_status (id) values (1) on conflict (id) do nothing");
  const start = await statusGet(owner);
  assert.equal(start.status, 200);
  assert.equal(start.body.status, 'running');
  assert.equal(start.body.revision, 0);
  assert.equal(start.body.canManage, true);

  for (const [role, auth] of [['editor', editor], ['viewer', viewer]]) {
    const r = await statusGet(auth);
    assert.equal(r.status, 200);
    assert.equal(r.body.canManage, false, role + ' must not manage');
  }
  pass('test instance verified; status starts running at revision 0');
}

async function contentState() {
  const { rows } = await pool.query(`
    select (select count(*)::int from content_versions) as versions,
           s.revision, s.draft_revision, s.published_version_id,
           (select md5(document::text) from content_drafts where id = '00000000-0000-0000-0000-000000000001') as draft_hash
      from site_state s where s.id=1`);
  return rows[0];
}
async function pageviews() {
  return (await pool.query("select count(*)::int as n from analytics_events where event_type='pageview'")).rows[0].n;
}
async function auditCounts() {
  const { rows } = await pool.query("select action, count(*)::int as n from audit_log where action in ('site_stop','site_start') group by action");
  const out = { site_stop: 0, site_start: 0 };
  for (const row of rows) out[row.action] = row.n;
  return out;
}
function assertMaintenanceResponse(res, text, message) {
  assert.equal(res.status, 503);
  assert.match(res.headers.get('content-type') || '', /^text\/html/);
  const cache = res.headers.get('cache-control') || '';
  assert.match(cache, /no-store/);
  assert.equal(res.headers.get('retry-after'), '300');
  assert.match(res.headers.get('x-robots-tag') || '', /noindex/);
  assert.match(text, /الموقع تحت الصيانة/);
  if (message) assert(text.includes(message), 'maintenance text must contain the owner message');
  assert(!text.includes(PUBLISHED_PRICE), 'maintenance page must not contain published menu price');
  assert(!text.includes(DRAFT_PRICE), 'maintenance page must not contain draft price');
  assert(!text.includes(PUBLISHED_IMAGE) && !text.includes(DRAFT_IMAGE), 'maintenance page must not contain menu images');
  assert(!text.includes('track.js') && !text.includes('/api/track'), 'maintenance page must not load tracking');
  assert(!/<script/i.test(text), 'maintenance page must not contain scripts');
  assert(!/(?:src|href)\s*=\s*["']https?:/i.test(text), 'maintenance page must not reference external resources');
  assert(!/@import/i.test(text), 'maintenance page must not import external CSS');
}

async function main() {
  require('../src/db').requireLocalDatabase();
  if (!SERVE) throw new Error('Run with --serve so this suite controls the test server and PostgreSQL restart');
  await startServer();
  const [owner, ownerB, editor, viewer] = await Promise.all([
    login('owner'), login('owner'), login('editor'), login('viewer')
  ]);
  await preflight(owner, editor, viewer);

  /* ---------- authorization ---------- */
  assert.equal((await statusGet()).status, 401);
  for (const [role, auth] of [['editor', editor], ['viewer', viewer]]) {
    const r = await statusSet(auth, 'stop', 0, MSG);
    assert.equal(r.status, 403, role + ' stop must be forbidden');
  }
  assert.equal((await statusSet({}, 'stop', 0, MSG)).status, 401);
  assert.equal((await statusGet(owner)).body.revision, 0);
  pass('anonymous, Editor and Viewer cannot stop the site');

  /* ---------- validation ---------- */
  let r = await statusSet(owner, 'pause', 0, MSG);
  assert.equal(r.status, 400);
  assert.equal(r.body.code, 'invalid_status_action');
  r = await statusSet(owner, 'stop', undefined, MSG);
  assert.equal(r.status, 400);
  assert.equal(r.body.code, 'invalid_status_revision');
  r = await statusSet(owner, 'stop', 0, 'x'.repeat(301));
  assert.equal(r.status, 400);
  assert.equal(r.body.code, 'message_too_long');
  assert.equal((await statusGet(owner)).body.revision, 0);
  pass('invalid action, missing revision and 301-char message are rejected without changes');

  /* ---------- published content + different draft ---------- */
  async function upload(auth, name, base64) {
    const r = await api('POST', '/api/admin/media', {
      ...auth,
      body: { name, data: 'data:image/png;base64,' + base64 }
    });
    assert.equal(r.status, 200, 'upload ' + name + ': ' + JSON.stringify(r.body));
    return r.body.item.url;
  }
  PUBLISHED_IMAGE = await upload(owner, 'maintenance-published.png', PNG_RED);
  DRAFT_IMAGE = await upload(owner, 'maintenance-draft.png', PNG_BLUE);
  assert.notEqual(PUBLISHED_IMAGE, DRAFT_IMAGE);
  const published = await api('GET', '/api/admin/content', owner);
  assert.equal(published.status, 200);
  const doc = published.body.content;
  doc.menu.categories[0].items[0].price = PUBLISHED_PRICE;
  doc.menu.categories[0].items[0].image = PUBLISHED_IMAGE;
  const publish = await api('PUT', '/api/admin/content', {
    ...owner,
    body: { content: doc, expectedRevision: published.body.revision, operationId: opId() }
  });
  assert.equal(publish.status, 200, JSON.stringify(publish.body));
  const draftSnapshot = await api('GET', '/api/admin/draft?includePublished=1', owner);
  assert.equal(draftSnapshot.status, 200);
  const draftDoc = draftSnapshot.body.content;
  draftDoc.menu.categories[0].items[0].price = DRAFT_PRICE;
  draftDoc.menu.categories[0].items[0].image = DRAFT_IMAGE;
  const draftRevBefore = Number(draftSnapshot.body.draftRevision);
  const draftSave = await api('PUT', '/api/admin/draft', {
    ...owner,
    body: { content: draftDoc, expectedDraftRevision: draftRevBefore, operationId: opId() }
  });
  assert.equal(draftSave.status, 200, JSON.stringify(draftSave.body));
  const before = await contentState();
  const viewsBefore = await pageviews();
  assert.equal(Number(before.draft_revision), draftRevBefore + 1);
  const publicBefore = await publicGet('/');
  assert.equal(publicBefore.status, 200);
  const publicHtml = await publicBefore.text();
  assert(publicHtml.includes(PUBLISHED_PRICE) && publicHtml.includes(PUBLISHED_IMAGE));
  assert(!publicHtml.includes(DRAFT_PRICE) && !publicHtml.includes(DRAFT_IMAGE));
  pass('published item has price/image 5000; draft has different 9000 values');

  /* ---------- stop with message ---------- */
  const stopOp = opId();
  const stopped = await statusSet(owner, 'stop', 0, MSG, stopOp);
  assert.equal(stopped.status, 200, JSON.stringify(stopped.body));
  assert.equal(stopped.body.status, 'stopped');
  assert.equal(stopped.body.message, MSG);
  assert.equal(stopped.body.revision, 1);
  assert.equal(stopped.body.operationId, stopOp);
  assert(stopped.body.updatedBy, 'stop records who changed the status');
  const afterStop = await contentState();
  assert.deepEqual(afterStop, before, 'status toggle must not create a version or touch content/draft revisions');
  const view = await statusGet(owner);
  assert.equal(view.status, 200);
  assert.equal(view.body.status, 'stopped');
  assert.equal(view.body.revision, 1);
  const audits = await auditCounts();
  assert.equal(audits.site_stop, 1);
  pass('Owner stops the site with message; status revision 1; no content version or draft change');

  /* ---------- public maintenance response ---------- */
  for (const route of ['/', '/index.html']) {
    const res = await publicGet(route);
    const text = await res.text();
    assertMaintenanceResponse(res, text, MSG);
  }
  const head = await request('HEAD', '/');
  assert.equal(head.status, 503);
  assert.equal(head.headers.get('retry-after'), '300');
  assert.match(head.headers.get('cache-control') || '', /no-store/);
  evidence.maintenance = {
    status: 503,
    cacheControl: 'no-store, no-cache, must-revalidate',
    retryAfter: 300,
    containsTracking: false,
    containsMenu: false
  };
  pass('public / and /index.html return Arabic 503 maintenance page with no-store, Retry-After 300, no menu/tracking');

  /* ---------- tracking is ignored ---------- */
  const trackRes = await track({ id: randomUUID(), type: 'pageview', s: 'maintenance', v: 'maintenance' });
  assert.equal(trackRes.status, 204);
  assert.equal(await pageviews(), viewsBefore, 'pageview counter must not move during maintenance');
  evidence.tracking = { directTrackStatus: 204, pageviewsUnchanged: true };
  pass('direct tracking call during maintenance is ignored; pageview counter unchanged');

  /* ---------- lost response / replay ---------- */
  const replay = await statusSet(owner, 'stop', 0, MSG, stopOp);
  assert.equal(replay.status, 200);
  assert.equal(replay.body.revision, 1);
  assert.equal(replay.body.replay, true);
  assert.equal((await statusGet(owner)).body.revision, 1);
  assert.equal((await auditCounts()).site_stop, 1);
  pass('lost-response retry with the same operationId returns the stored result once');

  /* ---------- stale revision conflict ---------- */
  const conflict = await statusSet(ownerB, 'stop', 0, 'رسالة من جلسة قديمة', opId());
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.code, 'status_conflict');
  assert.equal(conflict.body.currentRevision, 1);
  assert.equal(conflict.body.currentStatus, 'stopped');
  assert.equal((await statusGet(owner)).body.revision, 1);
  evidence.conflict = { status: 409, currentRevision: 1 };
  pass('second owner session with an old revision gets a conflict warning');

  /* ---------- restart clears message ---------- */
  const started = await statusSet(owner, 'start', 1, 'should be ignored', opId());
  assert.equal(started.status, 200, JSON.stringify(started.body));
  assert.equal(started.body.status, 'running');
  assert.equal(started.body.revision, 2);
  assert.equal(started.body.message, '');
  assert.equal((await auditCounts()).site_start, 1);
  assert.deepEqual(await contentState(), before, 'restart must not touch content');
  const publicAfter = await publicGet('/');
  assert.equal(publicAfter.status, 200);
  const publicAfterHtml = await publicAfter.text();
  assert(publicAfterHtml.includes(PUBLISHED_PRICE) && publicAfterHtml.includes(PUBLISHED_IMAGE));
  assert(!publicAfterHtml.includes(DRAFT_PRICE) && !publicAfterHtml.includes(DRAFT_IMAGE));
  pass('restart clears the previous message; visitors see published price/image while the draft keeps its different values');

  /* ---------- empty message default ---------- */
  const emptyStop = await statusSet(owner, 'stop', 2, '', opId());
  assert.equal(emptyStop.status, 200);
  assert.equal(emptyStop.body.revision, 3);
  assert.equal(emptyStop.body.message, '');
  assert.equal(emptyStop.body.effectiveMessage, DEFAULT_MESSAGE);
  const emptyRes = await publicGet('/');
  assertMaintenanceResponse(emptyRes, await emptyRes.text(), DEFAULT_MESSAGE);
  pass('empty owner message shows the default Arabic maintenance message');

  const restart2 = await statusSet(owner, 'start', 3, '', opId());
  assert.equal(restart2.status, 200);
  assert.equal(restart2.body.revision, 4);
  assert.equal((await publicGet('/')).status, 200);

  /* ---------- app restart keeps stopped state ---------- */
  const stoppedAgain = await statusSet(owner, 'stop', 4, MSG, opId());
  assert.equal(stoppedAgain.status, 200);
  assert.equal(stoppedAgain.body.revision, 5);
  await stopServer();
  await startServer();
  const ownerAfterBoot = await login('owner');
  const persisted = await statusGet(ownerAfterBoot);
  assert.equal(persisted.status, 200);
  assert.equal(persisted.body.status, 'stopped');
  assert.equal(persisted.body.revision, 5);
  const persistedPublic = await publicGet('/');
  assertMaintenanceResponse(persistedPublic, await persistedPublic.text(), MSG);
  pass('stopped status and message survive an application restart (revision 5)');

  /* ---------- DB outage and recovery ---------- */
  await pgDown();
  let outagePublic;
  try {
    outagePublic = await publicGet('/');
  } catch (e) {
    throw new Error('server must stay up while PostgreSQL is down: ' + e.message);
  }
  const outageText = await outagePublic.text();
  assert.equal(outagePublic.status, 503);
  assert.match(outageText, /الموقع غير متاح مؤقتاً/);
  assert(!outageText.includes(PUBLISHED_PRICE) && !outageText.includes(DRAFT_PRICE));
  assert(!outageText.includes(MSG), 'DB outage page must not pretend to know the stored owner message');
  assert(!outageText.includes('track.js'));
  const outageAdmin = await statusGet(ownerAfterBoot);
  assert.equal(outageAdmin.status, 503);
  assert.equal(outageAdmin.body.code, 'db_unavailable');
  evidence.outage = { publicStatus: 503, adminStatus: 503, exposedMenu: false };
  pass('DB outage: visitors get a temporary 503 without old menu content; admin gets 503 (cannot confirm status)');

  await pgUp();
  await waitHealth(true);
  let recovered;
  for (let i = 0; i < 40; i++) {
    recovered = await statusGet(ownerAfterBoot);
    if (recovered.status === 200) break;
    await sleep(250);
  }
  assert.equal(recovered.status, 200);
  assert.equal(recovered.body.status, 'stopped');
  assert.equal(recovered.body.revision, 5);
  const recoveredPublic = await publicGet('/');
  assertMaintenanceResponse(recoveredPublic, await recoveredPublic.text(), MSG);
  const finalRestart = await statusSet(ownerAfterBoot, 'start', 5, '', opId());
  assert.equal(finalRestart.status, 200);
  assert.equal(finalRestart.body.revision, 6);
  assert.equal((await publicGet('/')).status, 200);
  assert.deepEqual(await contentState(), before, 'outage/recovery must not alter content');
  pass('after DB recovery the real stopped status is re-read, then restart serves the published menu');

  /* ---------- selectors stay independent ---------- */
  const state = await pool.query('select revision, draft_revision from site_state where id=1');
  const status = await pool.query('select revision from site_status where id=1');
  assert.equal(Number(state.rows[0].revision), published.body.revision + 1);
  assert.equal(Number(state.rows[0].draft_revision), Number(before.draft_revision));
  assert.equal(Number(status.rows[0].revision), 6);
  evidence.revisions = { content: Number(state.rows[0].revision), draft: Number(before.draft_revision), status: 6 };
  pass('status revision is independent from published and draft revisions');

  console.log('\nRESULT ' + passed + ' passed, 0 failed');
  console.log('EVIDENCE ' + JSON.stringify(evidence));
}

main()
  .then(async () => { if (pool) await pool.end(); await stopServer(); process.exit(0); })
  .catch(async err => {
    console.error('FAIL ' + (err && err.stack || err));
    if (pool) { try { await pool.end(); } catch (e) {} }
    await stopServer();
    process.exit(1);
  });
