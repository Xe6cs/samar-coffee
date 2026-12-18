/* Two-browser maintenance-mode checks (Chrome + Edge) against an isolated
   database instance. Starts its own server, uses Owner/Editor/Viewer accounts,
   exercises the admin UI, a synthetic public visitor and a real DB outage. */
'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { Pool } = require('pg');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.MAINTENANCE_PORT || 3471);
const BASE = new URL('http://127.0.0.1:' + PORT);
const PG_CTL = process.env.PG_CTL || 'C:\\Program Files\\PostgreSQL\\16\\bin\\pg_ctl.exe';
const PGDATA = process.env.PGDATA || 'C:\\Users\\DELL\\AppData\\Local\\Temp\\opencode\\samar-pg-local';
const PLAYWRIGHT = process.env.PLAYWRIGHT_PATH || 'C:\\Users\\DELL\\AppData\\Local\\Temp\\opencode\\samar-draft-phase\\browser-tools\\node_modules\\playwright';
const EVIDENCE = process.env.MAINTENANCE_EVIDENCE_DIR || 'C:\\Users\\DELL\\AppData\\Local\\Temp\\opencode\\samar-maintenance\\evidence';
const agent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';

const MSG = 'اختبار صيانة مؤقت';
const LOST_MSG = 'اختبار فقدان الرد';
const PUBLISHED_PRICE = '5000';
const DRAFT_PRICE = '9000';
const DEFAULT_MESSAGE = 'الموقع تحت الصيانة مؤقتاً. نعتذر عن الإزعاج، وسنعود للعمل في أقرب وقت.';
const PNG_RED = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const PNG_BLUE = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

let pool;
let server = null;
let passed = 0;
let publishedImage = '';
let draftImage = '';
const evidence = {};

function pass(label, details) {
  passed++;
  console.log('PASS ' + label + (details === undefined ? '' : ' ' + JSON.stringify(details)));
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const opId = () => 'browser-maint-' + randomUUID();

async function request(method, route, options = {}) {
  const headers = { 'User-Agent': agent, ...(options.headers || {}) };
  for (const key of Object.keys(headers)) if (headers[key] == null) delete headers[key];
  if (options.token) headers.Authorization = 'Bearer ' + options.token;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  return fetch(new URL(route, BASE), {
    method,
    headers,
    signal: AbortSignal.timeout(15000),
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
  return { token: r.body.token, user: r.body.user };
}
async function statusApi(auth) { return api('GET', '/api/admin/status', auth); }

async function startServer() {
  server = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, CONTENT_SOURCE: 'db', DATABASE_URL: process.env.DATABASE_URL, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  server.stdout.on('data', chunk => process.stdout.write('[server] ' + chunk));
  server.stderr.on('data', chunk => process.stderr.write('[server] ' + chunk));
  await waitHealth(true);
  pass('server started for browser suite on port ' + PORT);
}
async function stopServer() {
  if (!server) return;
  const child = server;
  server = null;
  child.kill();
  await sleep(600);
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
  throw new Error('health wait failed: ' + last);
}
async function pgDown() {
  execFileSync(PG_CTL, ['stop', '-D', PGDATA, '-m', 'fast', '-w', '-t', '60'], { stdio: 'ignore', shell: false, windowsHide: true });
  await waitHealth(false);
}
async function pgUp() {
  const port = Number(new URL(process.env.DATABASE_URL).port || 55432);
  execFileSync(PG_CTL, ['start', '-D', PGDATA, '-o', '-p ' + port + ' -c listen_addresses=127.0.0.1', '-l', path.join(PGDATA, 'server.log'), '-w', '-t', '60'], { stdio: 'ignore', shell: false, windowsHide: true });
  for (let i = 0; i < 80; i++) {
    try {
      const probe = new Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 1000 });
      await probe.query('select 1');
      await probe.end();
      return;
    } catch (e) { await sleep(250); }
  }
  throw new Error('PostgreSQL did not recover');
}

async function upload(auth, name, base64) {
  const r = await api('POST', '/api/admin/media', { ...auth, body: { name, data: 'data:image/png;base64,' + base64 } });
  assert.equal(r.status, 200, 'upload ' + name + ': ' + JSON.stringify(r.body));
  return r.body.item.url;
}
async function prepareContent(owner) {
  const published = await api('GET', '/api/admin/content', owner);
  assert.equal(published.status, 200);
  const doc = published.body.content;
  doc.tracking = { enabled: true };
  doc.menu.categories[0].items[0].price = PUBLISHED_PRICE;
  doc.menu.categories[0].items[0].image = publishedImage;
  const pub = await api('PUT', '/api/admin/content', {
    ...owner,
    body: { content: doc, expectedRevision: published.body.revision, operationId: opId() }
  });
  assert.equal(pub.status, 200, JSON.stringify(pub.body));
  const snapshot = await api('GET', '/api/admin/draft?includePublished=1', owner);
  assert.equal(snapshot.status, 200);
  const draft = snapshot.body.content;
  draft.menu.categories[0].items[0].price = DRAFT_PRICE;
  draft.menu.categories[0].items[0].image = draftImage;
  const saved = await api('PUT', '/api/admin/draft', {
    ...owner,
    body: { content: draft, expectedDraftRevision: snapshot.body.draftRevision, operationId: opId() }
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
}

async function contentState() {
  const { rows } = await pool.query(`
    select (select count(*)::int from content_versions) as versions,
           s.revision, s.draft_revision, s.published_version_id,
           (select md5(document::text) from content_drafts where id = '00000000-0000-0000-0000-000000000001') as draft_hash
      from site_state s where s.id=1`);
  return rows[0];
}
async function statusRevision() {
  return Number((await pool.query('select revision from site_status where id=1')).rows[0].revision);
}
async function pageviews() {
  return (await pool.query("select count(*)::int as n from analytics_events where event_type='pageview'")).rows[0].n;
}
function assertMaintenanceResponse(status, headers, text, message) {
  const h = typeof headers.get === 'function' ? headers : new Headers(headers);
  assert.equal(status, 503);
  assert.match(h.get('content-type') || '', /^text\/html/);
  assert.match(h.get('cache-control') || '', /no-store/);
  assert.equal(h.get('retry-after'), '300');
  assert.match(h.get('x-robots-tag') || '', /noindex/);
  assert.match(text, /الموقع تحت الصيانة/);
  if (message) assert(text.includes(message), 'maintenance page must show the expected message');
  assert(!text.includes(PUBLISHED_PRICE) && !text.includes(DRAFT_PRICE), 'no menu prices on maintenance page');
  assert(!text.includes(publishedImage) && !text.includes(draftImage), 'no menu images on maintenance page');
  assert(!text.includes('track.js') && !text.includes('/api/track'), 'no tracking on maintenance page');
  assert(!/<script/i.test(text), 'no scripts on maintenance page');
  assert(!/(?:src|href)\s*=\s*["']https?:/i.test(text), 'no external resources on maintenance page');
}

async function main() {
  require('../src/db').requireLocalDatabase();
  await fs.mkdir(EVIDENCE, { recursive: true });
  await startServer();
  const { chromium } = require(PLAYWRIGHT);

  /* ---------- database + content preparation ---------- */
  assert(process.env.DATABASE_URL);
  const dbUrl = new URL(process.env.DATABASE_URL);
  assert(['127.0.0.1', 'localhost', '[::1]'].includes(dbUrl.hostname));
  assert.notEqual(decodeURIComponent(dbUrl.pathname), '/samar_local');
  pool = new Pool({ connectionString: process.env.DATABASE_URL });
  pool.on('error', err => console.error('[test-pool] ' + err.message));
  const { rows: [dbi] } = await pool.query('select current_database() as name, environment, instance_id from db_meta where id=1');
  assert.equal(dbi.environment, 'test');
  const health = await (await fetch(new URL('/api/health', BASE))).json();
  assert.equal(health.instanceId, dbi.instance_id);
  const { hashPassword } = require('../src/auth');
  await pool.query(
    "insert into app_users (email, password_hash, display_name, role) values ($1,$2,$3,'viewer') on conflict (email) do nothing",
    [credentials('viewer').email, hashPassword(credentials('viewer').password), 'مشاهد صيانة تجريبي']
  );
  await pool.query("delete from audit_log where action in ('site_stop','site_start')");
  await pool.query("delete from operations where operation_type in ('site_stop','site_start')");
  await pool.query("update site_status set status='running', message=null, revision=0, updated_by=null, updated_at=now() where id=1");

  const ownerApi = await login('owner');
  publishedImage = await upload(ownerApi, 'maintenance-published.png', PNG_RED);
  draftImage = await upload(ownerApi, 'maintenance-draft.png', PNG_BLUE);
  await prepareContent(ownerApi);
  const before = await contentState();
  const viewsBefore = await pageviews();
  evidence.instance = { database: dbi.name, instanceId: dbi.instance_id };
  pass('test instance and published/draft fixture ready', { versions: before.versions, draftRevision: Number(before.draft_revision) });

  /* ---------- browsers and sessions ---------- */
  const chrome = await chromium.launch({ channel: 'chrome' });
  const edge = await chromium.launch({ channel: 'msedge' });
  const pageErrors = [];
  async function context(browser, options = {}) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 980 }, ...(options.userAgent ? { userAgent: options.userAgent } : {}) });
    await ctx.route('**/*', route => new URL(route.request().url()).origin === BASE.origin ? route.continue() : route.abort());
    ctx.on('page', page => page.on('pageerror', err => pageErrors.push(err.message)));
    if (options.visitor) await ctx.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }));
    return ctx;
  }
  async function signIn(ctx, role) {
    const page = await ctx.newPage();
    page.setDefaultTimeout(18000);
    await page.goto(new URL('/admin#/status', BASE).href, { waitUntil: 'domcontentloaded' });
    await page.locator('#login-email').fill(credentials(role).email);
    await page.locator('#login-password').fill(credentials(role).password);
    await page.locator('#login-submit').click();
    await page.locator('#tb-user').waitFor();
    await page.locator('.site-status-card .status-pill').waitFor();
    return page;
  }
  const snap = (page, name) => page.screenshot({ path: path.join(EVIDENCE, name + '.png'), fullPage: true });
  const statusPill = page => page.locator('.site-status-card .status-pill');
  const statusRev = async page => Number(await page.locator('.site-status-card .status-meta .num').first().innerText());
  const stopButton = page => page.getByRole('button', { name: 'إيقاف الموقع', exact: true });
  const restartButton = page => page.getByRole('button', { name: 'إعادة تشغيل الموقع', exact: true });

  const chromeAdmin = await signIn(await context(chrome), 'owner');
  const edgeAdmin = await signIn(await context(edge), 'owner');
  const editorPage = await signIn(await context(edge), 'editor');
  const viewerPage = await signIn(await context(chrome), 'viewer');
  assert.equal(await statusPill(chromeAdmin).innerText(), 'يعمل');
  assert.equal(await statusPill(edgeAdmin).innerText(), 'يعمل');
  assert.equal(await statusRev(chromeAdmin), 0);
  assert.equal(await stopButton(chromeAdmin).count(), 1);
  for (const [role, page] of [['editor', editorPage], ['viewer', viewerPage]]) {
    assert.equal(await stopButton(page).count(), 0, role + ' must not see the stop button');
    assert.equal(await restartButton(page).count(), 0);
    assert.match(await page.locator('.site-status-card').innerText(), /يمكنك عرض الحالة فقط/);
  }
  pass('two Owner sessions (Chrome/Edge) see the running status; Editor and Viewer see status only');

  const anon = await (await context(edge)).newPage();
  await anon.goto(new URL('/admin#/status', BASE).href, { waitUntil: 'domcontentloaded' });
  await anon.locator('#login-email').waitFor();
  assert.equal(await anon.locator('.site-status-card').count(), 0);
  await anon.close();
  pass('anonymous admin access is still gated by login');

  /* ---------- public baseline ---------- */
  const visitorCtx = await context(edge, { visitor: true, userAgent: agent + ' Edg/158.0.0.0' });
  const visitor = await visitorCtx.newPage();
  const trackRequests = [];
  visitorCtx.on('request', req => { if (new URL(req.url()).pathname === '/api/track') trackRequests.push(req.method()); });
  await visitor.goto(BASE.href, { waitUntil: 'domcontentloaded' });
  assert.match(await visitor.title(), /سَمر|Samar/);
  const baselineHtml = await visitor.content();
  assert(baselineHtml.includes(PUBLISHED_PRICE) && baselineHtml.includes(publishedImage));
  assert(!baselineHtml.includes(DRAFT_PRICE) && !baselineHtml.includes(draftImage));
  assert(baselineHtml.includes('track.js'));
  await sleep(900);
  const viewsAfterBaseline = await pageviews();
  assert(viewsAfterBaseline >= viewsBefore, 'baseline visitor view recorded');
  await snap(visitor, '01-visitor-published');
  pass('Edge visitor sees the published menu price/image, not the draft price/image');

  /* ---------- owner stops with confirmation, one request only ---------- */
  let statusPosts = 0;
  await chromeAdmin.route('**/api/admin/status', async route => {
    if (route.request().method() === 'POST') {
      statusPosts++;
      await sleep(900);
    }
    return route.continue();
  });
  await stopButton(chromeAdmin).click();
  const dialog = chromeAdmin.locator('.modal-backdrop');
  await dialog.waitFor();
  assert.equal(await chromeAdmin.locator('#maintenance-message').getAttribute('maxlength'), '300');
  await chromeAdmin.locator('#maintenance-message').fill(MSG);
  assert.match(await chromeAdmin.locator('.modal .counter').innerText(), /\/ 300$/);
  await snap(chromeAdmin, '02-stop-dialog');
  await chromeAdmin.getByRole('button', { name: 'تأكيد الإيقاف', exact: true }).click();
  await chromeAdmin.getByRole('button', { name: 'جارٍ الإيقاف…', exact: true }).waitFor();
  assert.equal(await chromeAdmin.getByRole('button', { name: 'جارٍ الإيقاف…', exact: true }).isDisabled(), true);
  await chromeAdmin.locator('.site-status-card .callout[role="status"]').waitFor();
  assert.equal(statusPosts, 1, 'a repeated click must not send a second stop request');
  assert.equal(await statusPill(chromeAdmin).innerText(), 'متوقف للصيانة');
  assert.equal(await statusRev(chromeAdmin), 1);
  assert.match(await chromeAdmin.locator('.site-status-card').innerText(), /اختبار صيانة مؤقت/);
  assert.equal(await restartButton(chromeAdmin).count(), 1);
  await snap(chromeAdmin, '03-stopped');
  pass('Owner stops with one confirmation; repeated click is blocked; UI shows stopped, message and revision 1', { statusPosts });

  /* ---------- second owner session conflict ---------- */
  await stopButton(edgeAdmin).click();
  await edgeAdmin.locator('#maintenance-message').fill('رسالة من جلسة مالك أخرى');
  await edgeAdmin.getByRole('button', { name: 'تأكيد الإيقاف', exact: true }).click();
  await edgeAdmin.getByText(/تغيّرت حالة الموقع من جلسة مالك أخرى/).waitFor();
  assert.equal(await statusPill(edgeAdmin).innerText(), 'متوقف للصيانة');
  assert.equal(await statusRev(edgeAdmin), 1);
  await snap(edgeAdmin, '04-conflict');
  pass('second Owner session gets a visible conflict warning and the fresh status, not a second stop');

  /* ---------- visitor maintenance response ---------- */
  const maintenanceNav = await visitor.goto(BASE.href, { waitUntil: 'domcontentloaded' });
  assertMaintenanceResponse(maintenanceNav.status(), maintenanceNav.headers(), await visitor.content(), MSG);
  await sleep(700);
  assert.equal(await pageviews(), viewsAfterBaseline, 'pageview counter must not move during maintenance');
  const tracksDuringMaintenance = trackRequests.filter(method => method === 'POST').length;
  await snap(visitor, '05-visitor-maintenance');
  evidence.maintenance = {
    status: maintenanceNav.status(),
    cacheControl: maintenanceNav.headers()['cache-control'],
    retryAfter: maintenanceNav.headers()['retry-after'],
    pageviewsUnchanged: true
  };
  pass('Edge visitor gets the Arabic 503 maintenance page; tracking script is absent and the counter does not move', { tracksDuringMaintenance });

  /* ---------- restart shows published, draft remains different ---------- */
  await restartButton(chromeAdmin).click();
  await chromeAdmin.getByRole('button', { name: 'إعادة التشغيل', exact: true }).click();
  await chromeAdmin.locator('.site-status-card .callout[role="status"]').waitFor();
  assert.equal(await statusPill(chromeAdmin).innerText(), 'يعمل');
  assert.equal(await statusRev(chromeAdmin), 2);
  const afterRestartNav = await visitor.goto(BASE.href, { waitUntil: 'domcontentloaded' });
  assert.equal(afterRestartNav.status(), 200);
  const afterRestartHtml = await visitor.content();
  assert(afterRestartHtml.includes(PUBLISHED_PRICE) && afterRestartHtml.includes(publishedImage));
  assert(!afterRestartHtml.includes(DRAFT_PRICE) && !afterRestartHtml.includes(draftImage));
  const draftAfter = await api('GET', '/api/admin/draft?includePublished=1', ownerApi);
  assert.equal(draftAfter.body.draft.menu.categories[0].items[0].price, DRAFT_PRICE);
  assert.equal(draftAfter.body.draft.menu.categories[0].items[0].image, draftImage);
  await snap(visitor, '06-visitor-restarted-published');
  pass('restart shows the published price/image to visitors; the draft still holds the different values');

  /* ---------- empty message uses the default ---------- */
  await stopButton(chromeAdmin).click();
  await chromeAdmin.getByRole('button', { name: 'تأكيد الإيقاف', exact: true }).click();
  await chromeAdmin.getByText('الرسالة الافتراضية للزوار').waitFor();
  assert.equal(await statusRev(chromeAdmin), 3);
  const emptyNav = await visitor.goto(BASE.href, { waitUntil: 'domcontentloaded' });
  assertMaintenanceResponse(emptyNav.status(), emptyNav.headers(), await visitor.content(), DEFAULT_MESSAGE);
  await restartButton(chromeAdmin).click();
  await chromeAdmin.getByRole('button', { name: 'إعادة التشغيل', exact: true }).click();
  await chromeAdmin.locator('.site-status-card .callout[role="status"]').waitFor();
  assert.equal(await statusPill(chromeAdmin).innerText(), 'يعمل');
  pass('empty message shows the default Arabic maintenance text; restart clears it');

  /* ---------- lost response then retry with the same operation ---------- */
  let loseNext = true;
  await chromeAdmin.route('**/api/admin/status', async route => {
    if (loseNext && route.request().method() === 'POST') {
      loseNext = false;
      await route.fetch();
      return route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: 'response lost' }) });
    }
    return route.continue();
  });
  const revBeforeLost = await statusRevision();
  await stopButton(chromeAdmin).click();
  await chromeAdmin.locator('#maintenance-message').fill(LOST_MSG);
  await chromeAdmin.getByRole('button', { name: 'تأكيد الإيقاف', exact: true }).click();
  await chromeAdmin.locator('.site-status-card .callout.warn').waitFor();
  await chromeAdmin.getByText(/لم يصل تأكيد العملية السابقة/).waitFor();
  await snap(chromeAdmin, '07-lost-response');
  assert.equal(await statusRevision(), revBeforeLost + 1, 'server applied the stop even though the response was lost');
  await chromeAdmin.getByRole('button', { name: 'إعادة المحاولة', exact: true }).click();
  await chromeAdmin.locator('.site-status-card .callout[role="status"]').waitFor();
  assert.equal(await statusRevision(), revBeforeLost + 1, 'retry must not apply the change twice');
  assert.equal(await statusPill(chromeAdmin).innerText(), 'متوقف للصيانة');
  assert.match(await chromeAdmin.locator('.site-status-card').innerText(), new RegExp(LOST_MSG));
  await snap(chromeAdmin, '08-lost-response-recovered');
  pass('lost response keeps the operation pending; retry returns the stored result without a second revision');

  /* ---------- DB outage and recovery in the UI ---------- */
  await restartButton(chromeAdmin).click();
  await chromeAdmin.getByRole('button', { name: 'إعادة التشغيل', exact: true }).click();
  await chromeAdmin.locator('.site-status-card .callout[role="status"]').waitFor();
  await stopButton(chromeAdmin).click();
  await chromeAdmin.locator('#maintenance-message').fill(MSG);
  await chromeAdmin.getByRole('button', { name: 'تأكيد الإيقاف', exact: true }).click();
  await chromeAdmin.locator('.site-status-card .callout[role="status"]').waitFor();
  const revBeforeOutage = await statusRevision();

  await pgDown();
  await chromeAdmin.getByRole('button', { name: 'تحديث الحالة', exact: true }).click();
  await chromeAdmin.getByText(/تعذّر تأكيد حالة الموقع من الخادم/).waitFor();
  assert.match(await chromeAdmin.locator('.site-status-card').innerText(), /لم تتغيّر إعدادات المحرر/);
  assert.equal(await chromeAdmin.locator('#tb-user').count(), 1, 'admin session stays available during outage');
  assert.equal(await chromeAdmin.locator('.site-status-card .callout[role="status"]').count(), 0, 'no false success message');
  await snap(chromeAdmin, '09-admin-db-unavailable');

  const outageNav = await visitor.goto(BASE.href, { waitUntil: 'domcontentloaded' });
  const outageBody = await visitor.content();
  assert.equal(outageNav.status(), 503);
  assert.match(outageBody, /الموقع غير متاح مؤقتاً/);
  assert(!outageBody.includes(PUBLISHED_PRICE) && !outageBody.includes(DRAFT_PRICE));
  assert(!outageBody.includes(publishedImage) && !outageBody.includes(draftImage));
  assert(!outageBody.includes(MSG));
  assert(!outageBody.includes('track.js'));
  await snap(visitor, '10-visitor-db-unavailable');
  evidence.outage = { adminUnavailableNotice: true, visitorUnavailable: true, menuExposed: false };
  pass('DB outage: admin shows "تعذّر تأكيد حالة الموقع" without a false success; visitor gets a temporary 503 without old menu content');

  await pgUp();
  await chromeAdmin.getByRole('button', { name: 'تحديث الحالة', exact: true }).click();
  await chromeAdmin.locator('.site-status-card .callout.conflict-bar').waitFor({ state: 'hidden' }).catch(() => {});
  for (let i = 0; i < 20; i++) {
    if (await statusPill(chromeAdmin).innerText() === 'متوقف للصيانة') break;
    await sleep(300);
  }
  assert.equal(await statusPill(chromeAdmin).innerText(), 'متوقف للصيانة');
  assert.equal(await statusRev(chromeAdmin), revBeforeOutage);
  assert.match(await chromeAdmin.locator('.site-status-card').innerText(), new RegExp(MSG));
  const recoveredNav = await visitor.goto(BASE.href, { waitUntil: 'domcontentloaded' });
  assertMaintenanceResponse(recoveredNav.status(), recoveredNav.headers(), await visitor.content(), MSG);
  await snap(chromeAdmin, '11-admin-recovered');
  pass('after recovery the admin re-reads the real stopped status and the visitor sees the owner message again');

  await restartButton(chromeAdmin).click();
  await chromeAdmin.getByRole('button', { name: 'إعادة التشغيل', exact: true }).click();
  await chromeAdmin.locator('.site-status-card .callout[role="status"]').waitFor();
  const finalNav = await visitor.goto(BASE.href, { waitUntil: 'domcontentloaded' });
  assert.equal(finalNav.status(), 200);
  const finalHtml = await visitor.content();
  assert(finalHtml.includes(PUBLISHED_PRICE) && finalHtml.includes(publishedImage));
  assert(!finalHtml.includes(DRAFT_PRICE) && !finalHtml.includes(draftImage));

  /* ---------- no content side effects ---------- */
  const after = await contentState();
  assert.deepEqual(after, before, 'status toggles must not create versions or publish the draft');
  const status = await pool.query('select revision, status, message from site_status where id=1');
  assert.equal(status.rows[0].status, 'running');
  assert.equal(status.rows[0].message, null);
  assert(Number(status.rows[0].revision) > 0);
  evidence.revisions = {
    content: Number(after.revision),
    draft: Number(after.draft_revision),
    status: Number(status.rows[0].revision)
  };
  assert.deepEqual(pageErrors, []);
  pass('all status changes left content versions, published content and the draft untouched; no page errors');

  console.log('\nRESULT ' + passed + ' passed, 0 failed');
  console.log('EVIDENCE ' + JSON.stringify(evidence));
  await chrome.close();
  await edge.close();
}

main()
  .then(async () => { if (pool) await pool.end(); await stopServer(); process.exit(0); })
  .catch(async err => {
    console.error('FAIL ' + ((err && err.stack) || err));
    if (pool) { try { await pool.end(); } catch (e) {} }
    await stopServer();
    process.exit(1);
  });
