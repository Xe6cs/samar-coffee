/* Synthetic analytics checks. Default: PostgreSQL API. --browser: Chrome and
   Edge via Playwright. --file: starts a disposable file-mode site. */
'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { Pool } = require('pg');

const fileMode = process.argv.includes('--file');
const browserMode = process.argv.includes('--browser');
const base = new URL(fileMode
  ? 'http://127.0.0.1:' + (process.env.ANALYTICS_FILE_PORT || '3465')
  : process.env.BASE_URL || 'http://127.0.0.1:3462');
assert.equal(base.protocol, 'http:');
assert(['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname) && !base.username && !base.password);
const root = path.join(__dirname, '..');
const endpoint = '/api/admin/analytics';
const tracking = '/api/track';
const itemName = 'سبانش لاتيه بالهيل';
const agent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';
const operationId = () => 'analytics-test-' + randomUUID();
const dayKey = ts => new Date(ts + 10800000).toISOString().slice(0, 10);
const event = (type, data) => ({ id: randomUUID(), type, ...data });
let pool;
let passed = 0;

function pass(label, details) {
  passed++;
  console.log('PASS ' + label + (details ? ' ' + JSON.stringify(details) : ''));
}
async function request(method, route, options = {}) {
  const headers = { 'User-Agent': agent, ...options.headers };
  for (const key of Object.keys(headers)) if (headers[key] == null) delete headers[key];
  if (options.token) headers.Authorization = 'Bearer ' + options.token;
  if (options.adminKey) headers['X-Admin-Key'] = options.adminKey;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  return fetch(new URL(route, base), {
    method, headers, signal: AbortSignal.timeout(12000),
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    redirect: 'error'
  });
}
async function json(promise) {
  const res = await promise;
  assert.equal(res.status, 200, new URL(res.url).pathname);
  return res.json();
}
const readStats = (auth, range = '7d') => json(request('GET', endpoint + '?range=' + range, auth));
const record = (body, headers) => request('POST', tracking, {
  body, headers: { Origin: base.origin, Referer: base.href, ...headers }
});
const clear = (auth, confirmation = 'مسح الإحصاءات') => request('DELETE', endpoint, { ...auth, body: { confirmation } });
const total = async () => (await pool.query("select count(*)::int as n from analytics_events where event_type='pageview'")).rows[0].n;

function credentials(role) {
  const prefix = 'LOCAL_' + role.toUpperCase();
  const email = process.env[prefix + '_EMAIL'], password = process.env[prefix + '_PASSWORD'];
  assert(email && password, prefix + ' credentials required');
  return { email, password };
}
async function login(role) {
  const body = await json(request('POST', '/api/auth/login', { body: credentials(role) }));
  assert.equal(body.user.role, role);
  return { token: body.token };
}

async function preflight() {
  assert(process.env.DATABASE_URL);
  const url = new URL(require('../src/db').requireLocalDatabase());
  assert(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname));
  assert.notEqual(decodeURIComponent(url.pathname), '/samar_local');
  pool = new Pool({ connectionString: url.href });
  const { rows: [db] } = await pool.query('select current_database() as name, environment, instance_id from db_meta where id=1');
  const health = await json(request('GET', '/api/health'));
  assert.equal(db?.environment, 'test');
  assert.equal(health.mode, 'db');
  assert.equal(health.environment, 'test');
  assert.equal(health.instanceId, db.instance_id);
  console.log('Verified test instance ' + db.name + ' / ' + db.instance_id);

  // Setup seeds Owner and Editor. Add the synthetic Viewer if needed, only
  // after both the DB and HTTP identity checks have passed.
  const viewer = credentials('viewer');
  const { hashPassword } = require('../src/auth');
  await pool.query(
    `insert into app_users (email, password_hash, display_name, role)
     values ($1, $2, 'مشاهد تجريبي', 'viewer') on conflict do nothing`,
    [viewer.email.toLowerCase(), hashPassword(viewer.password)]
  );
  assert.equal((await pool.query('select count(*)::int as n from analytics_events')).rows[0].n, 0, 'Start with an empty test event table');
}

async function seedMidnight() {
  const { rows: [row] } = await pool.query("select date_trunc('day', now(), 'Asia/Baghdad') as midnight");
  const before = new Date(row.midnight.getTime() - 1000);
  const after = new Date(row.midnight.getTime() + 1);
  for (const time of [before, after]) {
    await pool.query(`
      insert into analytics_events (event_id, hour_start, event_type, source, device)
      values ($1, date_trunc('hour', $2::timestamptz, 'Asia/Baghdad'), 'pageview', 'direct', 'desktop')
    `, [randomUUID(), time]);
  }
  return { before, after };
}
function assertDaily(report, expected) {
  assert.equal(report.timeZone, 'Asia/Baghdad');
  assert.equal(report.kpis.pageviews, expected);
  for (const metric of ['pageviews', 'sections', 'clicks', 'maps', 'contact']) {
    assert.equal(report.daily.reduce((sum, row) => sum + row[metric], 0), report.kpis[metric], metric);
  }
  assert.equal(report.hours.reduce((sum, n) => sum + n, 0), expected);
  assert.equal(report.weekdays.reduce((sum, n) => sum + n, 0), expected);
}
async function statsCsv(auth, range) {
  const res = await request('GET', endpoint + '/export?range=' + range, auth);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^text\/csv/);
  return res.text();
}

async function apiChecks() {
  const [owner, editor, viewer] = await Promise.all(['owner', 'editor', 'viewer'].map(login));
  const boundary = await seedMidnight();
  assert(process.env.ANALYTICS_DIR, 'Set ANALYTICS_DIR to a new dedicated fixture directory even in DB mode');
  const legacyDir = path.join(path.resolve(process.env.ANALYTICS_DIR), 'run-' + randomUUID());
  await fs.mkdir(legacyDir, { recursive: true });
  const legacyPath = path.join(legacyDir, dayKey(Date.now()) + '.ndjson');
  const legacy = JSON.stringify({ ts: Date.now(), t: 'pageview', v: 'fixture-legacy-visitor', s: 'fixture-legacy-session' }) + '\n';
  await fs.writeFile(legacyPath, legacy, { flag: 'wx' });

  const today = await readStats(owner, 'today');
  const week = await readStats(owner, '7d');
  assertDaily(today, 1);
  assert.equal(today.prev.pageviews, 1);
  assert.equal(today.series[0].pageviews, 1);
  assertDaily(week, 2);
  assert.equal(week.daily.find(day => day.key === dayKey(boundary.before)).pageviews, 1);
  assert.equal(week.daily.find(day => day.key === dayKey(boundary.after)).pageviews, 1);
  assert.equal((await readStats(owner, '30d')).daily.length, 30);
  assert.equal((await readStats(owner, '90d')).daily.length, 90);
  assert.equal((await readStats(owner, '__proto__')).range, '7d');
  assert.equal((await readStats(owner)).kpis.pageviews, 2);
  const csv = await statsCsv(owner, '7d');
  assert.equal(csv.split('\r\n').slice(1).reduce((sum, line) => sum + Number(line.split(',')[1]), 0), 2);
  assert.equal(await fs.readFile(legacyPath, 'utf8'), legacy);
  pass('Baghdad midnight buckets and CSV agree with totals; no NDJSON read/import in DB mode', {
    before: boundary.before.toISOString(), after: boundary.after.toISOString(), today: 1, week: 2
  });

  const data = event('pageview', { utm: 'qr', referrerHost: 'instagram.com',
    url: 'http://fictional.test/admin/private-path?password=fictional-secret', session: 'fictional-access-token',
    v: 'fixture-id-discarded', idAddress: '192.0.2.123', rawUserAgent: 'not stored' });
  const sends = await Promise.all([record(data), record(data), record(data)]);
  assert.deepEqual(sends.map(res => res.status), [204, 204, 204]);
  const { rows: [saved] } = await pool.query(
    'select to_jsonb(e) as row, date_trunc(\'hour\', now(), \'Asia/Baghdad\') as now_bucket from analytics_events e where e.event_id=$1',
    [data.id]
  );
  assert.deepEqual(Object.keys(saved.row).sort(), ['device', 'event_id', 'event_type', 'hour_start', 'source', 'target']);
  assert.equal(saved.row.source, 'qr');
  assert.equal(saved.row.device, 'desktop');
  assert.equal(new Date(saved.row.hour_start).getTime() % 3600000, 0);
  assert(Math.abs(new Date(saved.row.hour_start).getTime() - saved.now_bucket.getTime()) <= 3600000);
  assert(!JSON.stringify(saved).includes('fictional'));
  assert.equal(await total(), 3);
  const newView = event('pageview', { referrerHost: 'fictional-unknown.test', utm: 'fictional@example.test' });
  assert.equal((await record(newView, { Referer: base.origin + '/index.html?secret=fixture' })).status, 204);
  assert.equal(await total(), 4);
  assert.equal((await pool.query('select source from analytics_events where event_id=$1', [newView.id])).rows[0].source, 'other');
  const reach = event('section', { target: 'menu' }), click = event('click', { target: 'maps', url: 'https://fixture.test/private?token=fake' });
  for (const e of [reach, reach, click, click, event('click', { target: 'phone' })]) assert.equal((await record(e)).status, 204);
  const stats = await readStats(owner);
  assertDaily(stats, 4);
  assert.deepEqual(stats.kpis, { pageviews: 4, sections: 1, clicks: 2, maps: 1, contact: 1 });
  assert(!JSON.stringify(stats).includes(data.id));
  assert(!JSON.stringify(stats).includes('fictional'));
  assert.equal((await fs.readdir(legacyDir)).length, 1);
  assert.equal(await fs.readFile(legacyPath, 'utf8'), legacy);
  pass('stable event ids: duplicates counted once, new impressions count, only approved categories persisted');

  const before = await total();
  for (const headers of [
    { Referer: base.origin + '/admin' },
    { Referer: base.origin + '/admin/fictional-secret' },
    { Referer: base.origin + '/api/admin/preview' },
    { Referer: null },
    { Origin: 'https://other.invalid', Referer: 'https://other.invalid/' },
    { Authorization: 'Bearer synthetic-admin' },
    { 'Sec-Fetch-Site': 'cross-site' }
  ]) {
    assert.equal((await record(event('pageview'), headers)).status, 403);
  }
  assert.equal((await record(event('pageview'), { 'User-Agent': 'SyntheticIndexBot' })).status, 204);
  assert.equal((await record(event('click', { target: 'https://fixture.invalid/private?q=secret' }))).status, 400);
  assert.equal((await record({ type: 'pageview', id: 'not-an-event-id' })).status, 400);
  const hosted = await request('GET', '/?utm_source=qr');
  assert.match(await hosted.text(), /\/assets\/js\/track\.js\?/);
  assert.equal((await request('HEAD', '/index.html')).status, 200);
  const content = await json(request('GET', '/api/admin/content', owner));
  const preview = await request('POST', '/api/admin/preview', { ...owner, body: { content: content.content } });
  const exported = await request('GET', '/api/admin/export-html', owner);
  const admin = await request('GET', '/admin');
  for (const res of [preview, exported, admin]) {
    assert.equal(res.status, 200);
    assert.doesNotMatch(await res.text(), /\/assets\/js\/track\.js/);
  }
  assert.equal(await total(), before);
  pass('admin, preview, static export, non-public origins, bots and invalid events do not increase public totals');

  const disabled = structuredClone(content.content);
  disabled.tracking = { enabled: false };
  const pub = await json(request('PUT', '/api/admin/content', { ...owner, body: {
    content: disabled, expectedRevision: content.revision, operationId: operationId()
  } }));
  assert.doesNotMatch(await (await request('GET', '/')).text(), /\/assets\/js\/track\.js/);
  assert.equal((await record(event('pageview'))).status, 204);
  assert.equal(await total(), before);
  await json(request('PUT', '/api/admin/content', { ...owner, body: {
    content: content.content, expectedRevision: pub.revision, operationId: operationId()
  } }));
  pass('published tracking switch stops new loads and events from previously open pages');

  assert.equal((await request('GET', endpoint)).status, 401);
  assert.equal((await request('GET', endpoint + '/export')).status, 401);
  assert.equal((await clear({})).status, 401);
  for (const who of [editor, viewer, owner]) {
    assert.equal((await readStats(who)).kpis.pageviews, before);
    await statsCsv(who, 'today');
  }
  for (const who of [editor, viewer]) assert.equal((await clear(who)).status, 403);
  assert.equal((await clear(owner, 'not confirmed')).status, 400);
  assert.equal(await total(), before);
  assert.equal((await clear(owner)).status, 200);
  assertDaily(await readStats(owner), 0);
  assert.equal(await fs.readFile(legacyPath, 'utf8'), legacy);
  assert.equal((await record(event('pageview'))).status, 204);
  assert.equal(await total(), 1);
  pass('Owner, Editor and Viewer read/CSV; only confirmed Owner clear; collection resumes after clear');
  await fs.rm(legacyDir, { recursive: true, force: true });
}

async function browserChecks() {
  const { chromium } = require('playwright');
  const screenshots = process.env.ANALYTICS_EVIDENCE_DIR;
  if (screenshots) await fs.mkdir(screenshots, { recursive: true });
  const snap = (page, name) => screenshots && page.screenshot({ path: path.join(screenshots, name + '.png') });
  const chrome = await chromium.launch({ channel: 'chrome' });
  let edge;
  const isTrack = url => url.pathname === tracking;
  const isReport = url => url.pathname === endpoint;
  const isDraftSave = url => url.pathname === '/api/admin/draft' && !url.search;
  const errors = [];

  async function context(browser, visitor) {
    const ctx = await browser.newContext({
      viewport: { width: 1512, height: 980 },
      ...(visitor ? { userAgent: agent + ' Edg/158.0.0.0' } : {})
    });
    await ctx.route('**/*', route => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
    ctx.on('page', page => page.on('pageerror', err => errors.push(err.message)));
    // This isolated synthetic visitor executes the real browser script. The
    // ordinary automation test contexts remain excluded by that script.
    if (visitor) await ctx.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }));
    return ctx;
  }
  async function signIn(ctx) {
    const page = await ctx.newPage();
    page.setDefaultTimeout(13000);
    const who = credentials('owner');
    await page.goto(new URL('/admin#/analytics', base).href, { waitUntil: 'domcontentloaded' });
    await page.locator('#login-email').fill(who.email);
    await page.locator('#login-password').fill(who.password);
    await page.locator('#login-submit').click();
    await page.locator('#tb-user').waitFor();
    return page;
  }
  async function views(page, n) {
    await page.locator('#analytics-pageviews').getByText(String(n), { exact: true }).waitFor();
  }
  async function openPrice(page) {
    for (const title of ['القهوة المختصة', itemName]) {
      const toggle = page.locator('.li-toggle').filter({ has: page.getByText(title, { exact: true }) });
      await toggle.waitFor();
      if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
    }
    return page.locator('.list-item').filter({ has: page.getByText(itemName, { exact: true }) }).last().getByLabel('السعر', { exact: true });
  }

  try {
    edge = await chromium.launch({ channel: 'msedge' });
    await seedMidnight();
    const owner = await login('owner');
    const adminContext = await context(chrome, false);
    const attemptedFromAdmin = [];
    adminContext.on('request', req => { if (isTrack(new URL(req.url()))) attemptedFromAdmin.push(req.method()); });
    const admin = await signIn(adminContext);
    await views(admin, 2);
    // The two synthetic rows straddle the current Baghdad midnight, so the
    // daily view must show only the newer one while the week shows both.
    await admin.getByRole('button', { name: 'اليوم', exact: true }).click();
    await views(admin, 1);
    await admin.getByRole('button', { name: '7 أيام', exact: true }).click();
    await views(admin, 2);
    await admin.reload({ waitUntil: 'domcontentloaded' });
    await views(admin, 2);
    await admin.locator('[data-page="menu"]').click();
    const preview = admin.frameLocator('#pv-frame');
    await preview.getByRole('heading', { name: itemName }).waitFor({ state: 'attached' });
    assert.equal(await preview.locator('script[src*="track.js"]').count(), 0);
    assert.equal(await preview.locator('html').evaluate(() => window.SAMAR.track), false);
    await admin.locator('[data-page="analytics"]').click();
    await views(admin, 2);
    assert.deepEqual(attemptedFromAdmin, []);
    assert.equal(await total(), 2);
    await snap(admin, '01-admin-baseline-two');
    pass('Chrome admin open, reload and actual draft preview send no tracking requests; Baghdad midnight splits today from the week', { today: 1, week: 2 });

    const visitorContext = await context(edge, true);
    const visitor = await visitorContext.newPage();
    const attempts = [];
    const eventsIn = request => {
      const payload = request.postDataJSON();
      return payload.events || [payload];
    };
    const hasEvent = (request, type) => eventsIn(request).some(event => event.type === type);
    await visitor.route(isTrack, async route => {
      const payload = route.request().postDataJSON();
      if (!hasEvent(route.request(), 'pageview')) return route.continue();
      const [impression] = eventsIn(route.request());
      assert.equal(impression.type, 'pageview');
      const headers = await route.request().allHeaders();
      assert.equal(headers.referer, base.href);
      assert(!JSON.stringify(payload).includes('synthetic-private-value'));
      const response = await route.fetch();
      attempts.push({ payload, id: impression.id, status: response.status() });
      if (attempts.length === 1) return route.abort('connectionreset');
      return route.fulfill({ response });
    });
    const acknowledged = () => visitor.waitForResponse(res => isTrack(new URL(res.url())) &&
      hasEvent(res.request(), 'pageview') && res.status() === 200);
    let accepted = acknowledged();
    await visitor.goto(new URL('/?utm_source=qr&sample=synthetic-private-value#menu', base).href, { waitUntil: 'domcontentloaded' });
    await accepted;
    assert.deepEqual(attempts.map(r => r.status), [200, 200]);
    assert.deepEqual(attempts[0].payload, attempts[1].payload);
    assert.equal(await total(), 3);
    const { rows: [eventRow] } = await pool.query('select source from analytics_events where event_id=$1', [attempts[0].id]);
    assert.equal(eventRow.source, 'qr');
    await admin.getByRole('button', { name: 'تحديث', exact: true }).click();
    await views(admin, 3);
    assertDaily(await readStats(owner), 3);
    await snap(admin, '02-after-visitor-and-retry');
    pass('Edge public page adds exactly one view after a committed response was lost; automatic retry sends the identical id');

    accepted = acknowledged();
    await visitor.reload({ waitUntil: 'domcontentloaded' });
    await accepted;
    assert.notEqual(attempts[2].id, attempts[0].id);
    assert.equal(await total(), 4);
    await visitor.evaluate(() => { location.hash = 'top'; });
    const clicked = visitor.waitForResponse(res => isTrack(new URL(res.url())) &&
      hasEvent(res.request(), 'click') && res.status() === 200);
    await visitor.getByRole('tab').nth(1).click();
    await clicked;
    assert.equal(await total(), 4);
    assert.equal((await readStats(owner)).actions.find(action => action.id === 'menu-tab').value, 1);
    assert.equal(await visitor.evaluate(() => localStorage.getItem('samar_vid')), null);
    assert.equal(await visitor.evaluate(() => sessionStorage.getItem('samar_sid')), null);
    const report = await readStats(owner);
    assertDaily(report, 4);
    assert.equal(report.daily.at(-1).pageviews, 3);
    await admin.getByRole('button', { name: 'تحديث', exact: true }).click();
    await views(admin, 4);
    await admin.getByRole('button', { name: 'اليوم', exact: true }).click();
    await views(admin, 3);
    pass('reload counts as a new impression; fragment and menu-tab navigation do not; daily totals match DB and dashboard');

    // Independently exercise a failed analytics write while actually using the
    // public menu, and a failed report refresh while holding unsaved edits.
    await pool.query(`
      create function analytics_e2e_fail() returns trigger language plpgsql as $$
      begin raise exception 'synthetic analytics write failure'; end $$;
      create trigger analytics_e2e_fail before insert on analytics_events
        for each row execute function analytics_e2e_fail();
    `);
    const broken = await visitorContext.newPage();
    try {
      const failedView = res => isTrack(new URL(res.url())) &&
        hasEvent(res.request(), 'pageview') && res.status() === 503;
      const failed = broken.waitForResponse(failedView);
      const publicPage = await broken.goto(new URL('/index.html#menu', base).href, { waitUntil: 'domcontentloaded' });
      assert.equal(publicPage.status(), 200);
      const first = await failed;
      const retryFailure = broken.waitForResponse(failedView);
      const tab = broken.getByRole('tab').nth(1);
      await tab.click();
      assert.equal(await tab.getAttribute('aria-selected'), 'true');
      await broken.locator('.menu-panel:not([hidden]) .menu-item').first().waitFor();
      assert.deepEqual((await retryFailure).request().postDataJSON(), first.request().postDataJSON());
      await snap(broken, '03-public-menu-while-write-unavailable');
      assert.equal(await total(), 4);
    } finally {
      await broken.close();
      await pool.query('drop trigger analytics_e2e_fail on analytics_events; drop function analytics_e2e_fail()');
    }
    pass('real PostgreSQL write failure returns 503 to tracking, while Edge still opens and navigates the menu');

    const blockSave = route => route.abort('internetdisconnected');
    await admin.route(isDraftSave, blockSave);
    await admin.locator('[data-page="menu"]').click();
    await (await openPrice(admin)).fill('84512');
    await admin.locator('#draft-status').getByText('تعذّر حفظ المسودة', { exact: true }).waitFor();
    await admin.locator('[data-page="analytics"]').click();
    await views(admin, 3);
    await admin.route(isReport, route => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"fixture unavailable"}' }), { times: 1 });
    await admin.getByRole('button', { name: 'تحديث', exact: true }).click();
    await admin.locator('#an-status').getByText(/تعذّر تحميل الإحصاءات/).waitFor();
    assert.equal(await admin.locator('#analytics-empty').count(), 0);
    await snap(admin, '04-report-error-keeps-editor');
    await admin.getByRole('button', { name: 'تحديث', exact: true }).click();
    await views(admin, 3);
    await admin.locator('[data-page="menu"]').click();
    assert.equal(await (await openPrice(admin)).inputValue(), '84512');
    assert.equal((await json(request('GET', '/api/admin/draft', owner))).draft, null);
    pass('loading error differs from an empty interval; refreshing only analytics preserves unconfirmed edits');

    await admin.locator('[data-page="analytics"]').click();
    await views(admin, 3);
    const clearButton = admin.getByRole('button', { name: 'مسح الإحصاءات', exact: true });
    await clearButton.click();
    await admin.getByRole('dialog').getByRole('button', { name: 'إلغاء' }).click();
    assert.equal(await total(), 4);
    await clearButton.click();
    await admin.getByRole('dialog').getByRole('button', { name: 'مسح نهائي', exact: true }).click();
    await views(admin, 0);
    await admin.locator('#analytics-empty').waitFor();
    await snap(admin, '05-empty-after-confirmed-clear');
    assert.deepEqual(attemptedFromAdmin, []);
    assert.deepEqual(errors, []);
    pass('cancel keeps counts, confirmed Owner clear shows a real empty interval and no admin traffic');
    console.log('BROWSERS Chrome ' + chrome.version() + ' / Edge ' + edge.version());
  } finally {
    if (edge) await edge.close();
    await chrome.close();
  }
}

async function fileChecks() {
  assert(process.env.ANALYTICS_TEST_ROOT, 'ANALYTICS_TEST_ROOT must point to a scratch directory for file mode');
  const scratch = await fs.mkdtemp(path.join(path.resolve(process.env.ANALYTICS_TEST_ROOT), 'analytics-file-'));
  const site = path.join(scratch, 'site');
  const logs = path.join(scratch, 'logs');
  const logfile = path.join(logs, dayKey(Date.now()) + '.ndjson');
  const legacy = [
    JSON.stringify({ ts: Date.now(), t: 'pageview', rf: 'www.instagram.com', dv: 'mobile', v: 'ignore-browser', s: 'ignore-session' }),
    JSON.stringify({ ts: Date.now(), t: 'click', a: 'maps', lb: 'https://fixture.invalid/old?password=fictional' }),
    JSON.stringify({ ts: Date.now(), t: 'ping', d: 123456, v: 'ignore-browser', s: 'ignore-session' }),
    '{"unfinished":'
  ].join('\n');
  async function withFileServer(dir, open, run) {
    const child = spawn(process.execPath, ['server.js'], {
      cwd: site, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, CONTENT_SOURCE: 'file', DATABASE_URL: '', ANALYTICS_DIR: dir, PORT: base.port, OPEN_ADMIN: open ? '1' : '0' }
    });
    const ended = new Promise(resolve => child.once('close', resolve));
    // Consume server output without logging the temporary secret admin URL.
    child.stderr.resume();
    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('File test server did not start')), 8000);
        child.on('error', reject);
        child.on('exit', code => reject(new Error('File test server exited: ' + code)));
        child.stdout.on('data', chunk => {
          if (chunk.toString('utf8').includes('localhost:' + base.port + '/admin')) {
            clearTimeout(timer);
            resolve();
          }
        });
      });
      assert.equal((await json(request('GET', '/api/health'))).mode, 'file');
      const auth = { adminKey: JSON.parse(await fs.readFile(path.join(site, 'data', 'settings.json'), 'utf8')).adminKey };
      await run(auth);
    } finally {
      child.kill();
      await ended;
    }
  }

  try {
    for (const rel of ['server.js', 'src', 'admin', 'data/content.json', 'public/assets']) {
      const dest = path.join(site, rel);
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.cp(path.join(root, rel), dest, { recursive: true });
    }
    await fs.mkdir(logs);
    await fs.writeFile(logfile, legacy);
    await fs.writeFile(path.join(logs, 'unrelated.txt'), 'retained');
    const body = event('pageview', { utm: 'qr', url: 'https://fixture.invalid/?secret=not-written' });
    await withFileServer(logs, false, async auth => {
      for (let n = 0; n < 2; n++) {
        const stats = await readStats(auth);
        assertDaily(stats, 1);
        assert.equal(stats.kpis.maps, 1);
        assert.equal(stats.sources[0].id, 'instagram');
      }
      assert.equal(await fs.readFile(logfile, 'utf8'), legacy);
      assert.doesNotMatch(await statsCsv(auth, '7d'), /ignore-session|fictional|https/);
      pass('file mode projects old synthetic NDJSON in place twice, without rewriting or exporting sensitive legacy fields');

      const replies = await Promise.all([record(body), record(body)]);
      assert.deepEqual(replies.map(res => res.status), [204, 204]);
      assertDaily(await readStats(auth), 2);
      const files = (await fs.readdir(logs)).filter(name => name.endsWith('.ndjson'));
      const values = (await Promise.all(files.map(async name => (await fs.readFile(path.join(logs, name), 'utf8')).split('\n')))).flat();
      const rows = values.filter(line => line.includes(body.id));
      assert.equal(rows.length, 1);
      assert.deepEqual(Object.keys(JSON.parse(rows[0])).sort(), ['device', 'hour', 'id', 'source', 'type']);
      assert.doesNotMatch(rows[0], /secret|fixture\.invalid/);
    });
    await withFileServer(logs, true, async auth => {
      assert.equal((await record(body)).status, 204);
      assertDaily(await readStats(auth), 2);
      assert.equal((await record(event('pageview'))).status, 204);
      assertDaily(await readStats(auth), 3);
      assert.equal((await clear(auth)).status, 403);
    });
    pass('file writes deduplicate across concurrency and restart; a malformed legacy last line does not swallow new rows');
    await withFileServer(logs, false, async auth => {
      assert.equal((await clear({})).status, 401);
      assert.equal((await clear(auth, 'wrong')).status, 400);
      assert.equal((await clear(auth)).status, 200);
      assertDaily(await readStats(auth), 0);
      assert.equal(await fs.readFile(path.join(logs, 'unrelated.txt'), 'utf8'), 'retained');
    });
    pass('file clear requires a private admin key and confirmation; unrelated fixture files remain');
    const unavailable = path.join(scratch, 'not-a-directory');
    await fs.writeFile(unavailable, 'synthetic I/O failure');
    await withFileServer(unavailable, false, async auth => {
      assert.equal((await record(event('pageview'))).status, 503);
      assert.equal((await request('GET', endpoint, auth)).status, 500);
      const page = await request('GET', '/');
      assert.equal(page.status, 200);
      assert((await page.text()).includes(itemName));
    });
    pass('file storage failure surfaces as an analytics error without affecting the public menu');
  } finally {
    await fs.rm(scratch, { recursive: true, force: true });
  }
}

(async () => {
  const expected = fileMode ? 4 : browserMode ? 6 : 5;
  try {
    if (!fileMode) await preflight();
    if (fileMode) await fileChecks();
    else if (browserMode) await browserChecks();
    else await apiChecks();
    assert.equal(passed, expected);
    console.log('SUMMARY ' + JSON.stringify({ passed, failed: 0, skipped: 0 }));
  } catch (error) {
    console.error(error.stack);
    console.log('SUMMARY ' + JSON.stringify({ passed, failed: 1, skipped: Math.max(0, expected - passed - 1) }));
    process.exitCode = 1;
  } finally {
    if (pool) await pool.end();
  }
})();
