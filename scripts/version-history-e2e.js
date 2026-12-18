/* Run on a fresh, independent DB marked test and its matching local server.
   --browser uses installed Chrome and Edge through Playwright. */
'use strict';

const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { Pool } = require('pg');
const { MEDIA_LOCK } = require('../src/media/validate');

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:3442');
assert(process.env.DATABASE_URL, 'DATABASE_URL is required');
assert.equal(base.protocol, 'http:');
assert(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname) && !base.username && !base.password);
const target = new URL(require('../src/db').requireLocalDatabase());
assert(['localhost', '127.0.0.1', '[::1]'].includes(target.hostname));
assert.notEqual(decodeURIComponent(target.pathname), '/samar_local');
const pool = new Pool({ connectionString: target.href });
const versions = '/api/admin/versions';
const draft = '/api/admin/draft';
const content = '/api/admin/content';
const itemName = 'سبانش لاتيه بالهيل';
const item = doc => doc.menu.categories.flatMap(cat => cat.items).find(it => it.name === itemName);
const op = () => 'history-test-' + randomUUID();
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
let passed = 0;
let instanceId;

function pass(label, details) {
  passed++;
  console.log('PASS ' + label + (details ? ' ' + JSON.stringify(details) : ''));
}

async function call(method, endpoint, token, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await fetch(new URL(endpoint, base), {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'error', signal: AbortSignal.timeout(15000)
  });
  return { status: res.status, body: await res.json() };
}
async function ok(request) {
  const res = await request;
  assert.equal(res.status, 200, res.body.code || res.body.error);
  return res.body;
}
function credentials(role) {
  const prefix = 'LOCAL_' + role.toUpperCase();
  const email = process.env[prefix + '_EMAIL'], password = process.env[prefix + '_PASSWORD'];
  assert(email && password, prefix + ' credentials required');
  return { email, password };
}
async function login(role) {
  const data = await ok(call('POST', '/api/auth/login', null, credentials(role)));
  assert.equal(data.user.role, role);
  return data.token;
}
async function preflight() {
  const { rows: [db] } = await pool.query('select current_database() as name, instance_id, environment from db_meta where id=1');
  assert.notEqual(db?.name, 'samar_local');
  assert.equal(db?.environment, 'test', 'Refusing to use a live DB');
  const health = await ok(call('GET', '/api/health'));
  assert.equal(health.mode, 'db');
  assert.equal(health.environment, 'test');
  assert.equal(health.instanceId, db.instance_id, 'Server and test DB differ');
  instanceId = db.instance_id;
  console.log('Verified test target ' + db.name + ' / ' + instanceId);
}

const history = (token, more = '') => ok(call('GET', versions + '?scope=history' + more, token));
async function readDraft(token) {
  const snapshot = await ok(call('GET', draft + '?includePublished=1', token));
  // Signed links rotate independently of the saved draft and published data.
  delete snapshot.previewUrls;
  return snapshot;
}
const deletion = (token, id, operationId = op()) => call('DELETE', versions + '/' + id, token, { operationId });
const clearPayload = (observed, operationId = op()) => ({
  expectedRevision: observed.publishedRevision, expectedCount: observed.historicalCount,
  confirmation: 'مسح ' + observed.historicalCount, operationId
});
const clearHistory = (token, payload) => call('DELETE', versions, token, payload);
const publish = (token, document, revision, operationId = op()) =>
  call('PUT', content, token, { content: document, expectedRevision: revision, operationId });
const restore = (token, versionId, revision, operationId = op()) =>
  call('POST', '/api/admin/restore', token, { versionId, expectedRevision: revision, operationId });
const save = (token, document, draftRevision) =>
  call('PUT', draft, token, { content: document, expectedDraftRevision: draftRevision, operationId: op() });
const trash = (token, asset) => call('POST', '/api/admin/media/' + asset.id + '/trash', token, { operationId: op() });

function edit(doc, price, asset) {
  const next = structuredClone(doc);
  item(next).price = price;
  if (asset) Object.assign(item(next), { image: asset.url, imageId: asset.id });
  return next;
}
async function upload(token, fixture) {
  const bytes = await fs.readFile(path.join(__dirname, '../public/assets/img', fixture));
  const { item: asset } = await ok(call('POST', '/api/admin/media', token, {
    name: 'history-' + fixture, data: 'data:image/jpeg;base64,' + bytes.toString('base64')
  }));
  assert.equal(asset.sha256, sha(bytes));
  return asset;
}
async function assertImage(url, checksum) {
  const res = await fetch(new URL(url, base));
  assert.equal(res.status, 200);
  assert.equal(sha(Buffer.from(await res.arrayBuffer())), checksum);
}
async function assertGone(token, id) {
  assert.equal((await call('GET', versions + '/' + id, token)).status, 404);
  const live = await history(token);
  assert.equal((await restore(token, id, live.publishedRevision)).body.code, 'version_not_found');
}

async function waitForBlocked(want) {
  for (let n = 0; n < 120; n++) {
    const { rows } = await pool.query(`
      select distinct l.pid from pg_locks l where l.locktype='advisory' and not l.granted
        and l.database=(select oid from pg_database where datname=current_database())
    `);
    if (rows.length >= want) return rows;
    await delay(25);
  }
  throw new Error('Missing expected advisory lock waiter');
}
async function race(first, second) {
  const barrier = await pool.connect();
  const running = [];
  try {
    await barrier.query('begin');
    await barrier.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [MEDIA_LOCK]);
    running.push(first());
    await waitForBlocked(1);
    running.push(second());
    await waitForBlocked(2);
  } finally {
    await barrier.query('rollback');
    barrier.release();
    await Promise.allSettled(running);
  }
  return Promise.all(running);
}

async function databaseSnapshot() {
  const { rows: [snapshot] } = await pool.query(`
    select
      (select to_jsonb(s) from site_state s where id=1) as site,
      (select jsonb_agg(to_jsonb(d) order by d.id) from content_drafts d) as draft,
      (select jsonb_agg(to_jsonb(v) order by v.version_no) from content_versions v) as versions,
      (select jsonb_agg(to_jsonb(r) order by r.id) from media_references r) as refs,
      (select jsonb_agg(to_jsonb(s) order by s.source_id) from media_reference_scans s) as scans,
      (select jsonb_agg(to_jsonb(a) order by a.id) from media_assets a) as assets,
      (select jsonb_agg(to_jsonb(o) order by o.operation_id) from operations o) as operations,
      (select jsonb_agg(to_jsonb(a) order by a.id) from audit_log a) as audit
  `);
  return snapshot;
}

async function testRollback(owner, part, terminate) {
  const before = await databaseSnapshot();
  const params = clearPayload(await history(owner));
  const barrier = terminate && await pool.connect();
  let running;
  try {
    await pool.query(`
      create function samar_history_test_stop() returns trigger language plpgsql as $$
      begin
        if new.action = 'history_clear' then
          ${terminate ? "perform pg_advisory_xact_lock(hashtextextended('history-e2e-before-commit', 0));"
            : "raise exception 'history e2e failure before commit';"}
        end if;
        return new;
      end $$;
      create trigger history_e2e_stop before insert on audit_log
        for each row execute function samar_history_test_stop();
    `);
    if (barrier) {
      await barrier.query('begin');
      await barrier.query("select pg_advisory_xact_lock(hashtextextended('history-e2e-before-commit', 0))");
    }
    running = clearHistory(owner, params);
    if (barrier) {
      const [{ pid }] = await waitForBlocked(1);
      // Only terminate the synthetic DB's writer, verified to have reached the audit insert.
      const { rows } = await pool.query(`
        select pg_terminate_backend(pid) as terminated from pg_stat_activity
         where pid=$1 and datname=current_database() and query like '%insert into audit_log%'
      `, [pid]);
      assert.equal(rows[0]?.terminated, true);
    }
    assert.equal((await running).status, terminate ? 503 : 500);
  } finally {
    if (barrier) {
      await barrier.query('rollback');
      barrier.release();
    }
    if (running) await Promise.allSettled([running]);
    await pool.query('drop trigger if exists history_e2e_stop on audit_log; drop function if exists samar_history_test_stop()');
  }
  assert.deepEqual(await databaseSnapshot(), before);
  assert.equal((await ok(call('GET', '/api/health'))).instanceId, instanceId);
  pass(part);
}

async function apiChecks() {
  const [owner, editor, viewer, secondOwner] = await Promise.all(['owner', 'editor', 'viewer', 'owner'].map(login));
  assert.notEqual(owner, secondOwner);
  const initial = await readDraft(owner);
  assert.equal(initial.publishedRevision, 1);
  assert.equal(initial.draft, null);
  const [a, b, c, d] = await Promise.all(['v60.jpg', 'beans.jpg', 'espresso.jpg', 'latte.jpg'].map(file => upload(owner, file)));
  const v2Doc = edit(initial.content, '31002', a);
  const v2Op = op();
  const v2 = await ok(publish(editor, v2Doc, 1, v2Op));
  const discardBody = { expectedDraftRevision: initial.draftRevision, operationId: op() };
  const discarded = await ok(call('DELETE', draft, owner, discardBody));
  const v3 = await ok(publish(editor, edit(initial.content, '31003', b), 2));
  const v4 = await ok(restore(editor, v2.versionId, 3));
  const v5 = await ok(publish(owner, edit(initial.content, '31005', c), 4));
  const draftDoc = edit(initial.content, '31999', d);
  await ok(save(editor, draftDoc, discarded.draftRevision));
  const before = await readDraft(owner);

  const first = await history(owner, '&limit=2');
  assert.deepEqual(first.items.map(v => v.versionNo), [4, 3]);
  assert.equal(first.historicalCount, 4);
  assert.equal(first.published.id, v5.versionId);
  assert.deepEqual((await history(owner, '&limit=2&before=' + first.nextBefore)).items.map(v => v.versionNo), [2, 1]);
  assert.equal((await ok(call('GET', versions, owner))).items[0].id, v5.versionId);
  for (const token of [viewer, editor]) {
    assert.equal((await deletion(token, v2.versionId)).status, 403);
    assert.equal((await clearHistory(token, clearPayload(first))).status, 403);
  }
  assert.equal((await deletion(null, v2.versionId)).status, 401);
  assert.equal((await deletion(owner, v5.versionId.toUpperCase())).body.code, 'published_version_protected');
  assert.equal((await clearHistory(owner, { ...clearPayload(first), confirmation: 'مسح 0' })).status, 400);
  await assert.rejects(pool.query('update content_versions set reason=reason where id=$1', [v5.versionId]), /immutable/);
  await assert.rejects(pool.query('delete from content_versions where id=$1', [v2.versionId]), /immutable/);
  pass('history count is independent of paging; active snapshot, typed confirmation and roles enforced');

  const deleteId = op();
  const removed = await ok(deletion(owner, v2.versionId, deleteId));
  assert.equal(removed.versionNo, 2);
  await assertGone(owner, v2.versionId);
  assert.deepEqual(await readDraft(owner), before);
  const page = await history(owner);
  assert.equal(page.items.find(it => it.id === v3.versionId).baseVersionId, v2.versionId);
  assert.equal(page.items.find(it => it.id === v4.versionId).restoredFromId, v2.versionId);
  assert.equal((await trash(owner, a)).body.usage.versionCount, 1);
  assert.equal((await publish(editor, v2Doc, 1, v2Op)).status, 410);
  assert.equal((await call('DELETE', draft, owner, discardBody)).status, 410);
  const receipts = (await ok(call('GET', '/api/admin/operations', owner))).items;
  for (const id of [v2Op, discardBody.operationId]) {
    assert(!Object.hasOwn(receipts.find(entry => entry.operation_id === id).result, 'content'));
  }
  assert.equal((await clearHistory(secondOwner, clearPayload(first))).body.code, 'history_conflict');
  pass('single physical deletion preserves provenance and draft, erases old receipt content, invalidates old count');

  const oldConfirmation = clearPayload(await history(owner));
  const [published, single] = await race(() => publish(editor, v5.content, 5), () => deletion(owner, v3.versionId));
  assert.equal(published.status, 200);
  assert.equal(single.status, 200);
  const v6 = published.body;
  // Same count as before, but this old confirmation does not include v6's predecessor.
  assert.equal((await history(owner)).historicalCount, oldConfirmation.expectedCount);
  assert.equal((await clearHistory(owner, oldConfirmation)).body.code, 'history_conflict');
  const { items: media } = await ok(call('GET', '/api/admin/media', owner));
  assert.equal(media.find(it => it.id === b.id).used, 0);
  await assertImage(b.url, b.sha256);
  assert.equal((await trash(editor, b)).status, 200);
  const replay = await ok(deletion(owner, v2.versionId, deleteId));
  assert.deepEqual(replay, { ...removed, replay: true });
  assert.equal((await deletion(owner, v4.versionId, deleteId)).body.code, 'operation_id_reused');
  pass('delete versus publish; even the same count cannot authorize a new set; unused image stays until explicitly trashed');

  const [deletedFirst, refusedRestore] = await race(
    () => deletion(owner, v4.versionId), () => restore(editor, v4.versionId, 6)
  );
  assert.equal(deletedFirst.status, 200);
  assert.equal(refusedRestore.status, 404);
  const [restoredFirst, deletedAfter] = await race(
    () => restore(editor, v5.versionId, 6), () => deletion(owner, v5.versionId)
  );
  assert.equal(restoredFirst.status, 200);
  assert.equal(deletedAfter.status, 200);
  assert.equal(restoredFirst.body.restoredFrom, v5.versionId);
  assert.equal(item((await readDraft(owner)).content).imageId, c.id);
  assert.equal((await trash(owner, c)).body.usage.published, true);
  await assertGone(owner, v5.versionId);
  pass('delete versus restore, both orders: no resurrection and new restored copy survives');

  const beforeSave = await readDraft(editor);
  const [saveResult, concurrentDelete] = await race(
    () => save(editor, edit(draftDoc, '31998'), beforeSave.draftRevision),
    () => deletion(owner, v6.versionId)
  );
  assert.equal(saveResult.status, 200);
  assert.equal(concurrentDelete.status, 200);
  const saved = await readDraft(owner);
  assert.equal(saved.draftRevision, beforeSave.draftRevision + 1);
  assert.equal(item(saved.draft).price, '31998');
  assert.equal((await trash(owner, d)).body.usage.draft, true);
  await assertImage(c.url, c.sha256);
  assert.equal((await fetch(new URL(d.url, base))).status, 404);
  await assertImage(d.previewUrl, d.sha256);
  pass('delete versus autosave: both commit, draft token and protected image follow only autosave');

  const proposed = await history(owner);
  const [advanced, stale] = await race(
    () => publish(editor, saved.content, proposed.publishedRevision),
    () => clearHistory(secondOwner, clearPayload(proposed))
  );
  assert.equal(advanced.status, 200);
  assert.equal(stale.body.code, 'history_conflict');
  assert.equal((await history(owner)).published.id, advanced.body.versionId);
  pass('publish versus clear: a publish that wins invalidates the open bulk confirmation');

  const clearFirst = await history(owner);
  const [removedFirst, publishedAfter] = await race(
    () => clearHistory(owner, clearPayload(clearFirst)),
    () => publish(editor, saved.content, clearFirst.publishedRevision)
  );
  assert.equal(removedFirst.body.deletedCount, clearFirst.historicalCount);
  assert.equal(publishedAfter.status, 200);
  assert.deepEqual((await history(owner)).items.map(v => v.id), [clearFirst.published.id]);
  pass('clear versus publish: clearing first retains the pre-existing live snapshot and the later publication');

  await testRollback(owner, 'forced SQL failure before commit rolls back versions, images, ledger, audit, draft and published pointer', false);
  await testRollback(owner, 'PostgreSQL writer connection terminated mid-delete; every change rolled back', true);

  const confirmed = await history(owner);
  const intent = clearPayload(confirmed);
  const [cleared, oldSession] = await race(() => clearHistory(secondOwner, intent), () => clearHistory(owner, clearPayload(confirmed)));
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.deletedCount, confirmed.historicalCount);
  assert.equal(oldSession.body.code, 'history_conflict');
  const empty = await history(owner);
  assert.equal(empty.historicalCount, 0);
  assert.deepEqual(empty.items, []);
  assert.equal(empty.published.id, confirmed.published.id);
  assert.equal((await ok(clearHistory(owner, clearPayload(empty)))).deletedCount, 0);
  const newVersion = await ok(publish(editor, saved.content, empty.publishedRevision));
  const replayClear = await ok(clearHistory(secondOwner, intent));
  assert.deepEqual(replayClear, { ...cleared.body, replay: true });
  const renewed = await history(owner);
  assert.equal(newVersion.versionNo, empty.publishedRevision + 1);
  assert.deepEqual(renewed.items.map(v => v.id), [empty.published.id]);
  assert.equal(renewed.published.id, newVersion.versionId);
  assert.deepEqual((await readDraft(owner)).draft, saved.draft);
  const { rows: [{ orphan }] } = await pool.query(`
    select (select count(*)::int from media_references r where r.source_type='content_version'
              and not exists (select 1 from content_versions v where v.id=r.source_id))
         + (select count(*)::int from media_reference_scans r
              where not exists (select 1 from content_versions v where v.id=r.source_id)) as orphan
  `);
  assert.equal(orphan, 0);
  pass('two Owner sessions clear; empty history, continued publishing and lost-response replay protect later history');
}

async function browserChecks() {
  const { chromium } = require('playwright');
  const evidence = process.env.HISTORY_EVIDENCE_DIR;
  if (evidence) await fs.mkdir(evidence, { recursive: true });
  const chrome = await chromium.launch({ channel: 'chrome' });
  let edge;
  const errors = [];
  const visitorItem = page => page.locator('.menu-item').filter({ hasText: itemName });
  const summary = page => page.locator('#history-summary');
  const clearButton = page => page.getByRole('button', { name: 'مسح سجل الاستعادة', exact: true });
  const capture = (page, name) => evidence && page.screenshot({ path: path.join(evidence, name + '.png') });
  const historyRequest = url => url.pathname === versions && url.searchParams.get('scope') === 'history';

  async function newContext(browser, viewport = { width: 1512, height: 980 }) {
    const ctx = await browser.newContext({ viewport });
    await ctx.route('**/*', route => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
    ctx.on('page', page => page.on('pageerror', error => errors.push(error.message)));
    return ctx;
  }
  async function signIn(ctx, role, section) {
    const page = await ctx.newPage();
    page.setDefaultTimeout(12000);
    await page.goto(new URL('/admin#/' + section, base).href, { waitUntil: 'domcontentloaded' });
    const { email, password } = credentials(role);
    await page.locator('#login-email').fill(email);
    await page.locator('#login-password').fill(password);
    await page.locator('#login-submit').click();
    await page.locator('#tb-user').waitFor();
    return page;
  }
  async function targetRow(page) {
    for (const title of ['القهوة المختصة', itemName]) {
      const toggle = page.locator('.li-toggle').filter({ has: page.getByText(title, { exact: true }) });
      await toggle.waitFor();
      if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
    }
    return page.locator('.list-item').filter({ has: page.getByText(itemName, { exact: true }) }).last();
  }
  const priceField = row => row.getByLabel('السعر', { exact: true });
  const records = (page, id) => page.locator('[data-version-id="' + id + '"]');
  async function expectCount(page, count) {
    await summary(page).getByText(new RegExp('عدد النسخ التاريخية: ' + count + '\\.')).waitFor();
  }
  async function confirmClear(page, count) {
    await clearButton(page).click();
    const dialog = page.getByRole('dialog', { name: 'مسح سجل الاستعادة' });
    await dialog.getByText(new RegExp('سيُحذف نهائيًا ' + count + ' من النسخ')).waitFor();
    return dialog;
  }
  async function checkVisitor(visitor, price, asset) {
    const url = new URL('/#menu', base).href;
    if (visitor.url() === url) await visitor.reload({ waitUntil: 'domcontentloaded' });
    else await visitor.goto(url, { waitUntil: 'domcontentloaded' });
    const row = visitorItem(visitor);
    assert.match(await row.locator('.price').textContent(), new RegExp(price));
    assert.equal(await row.locator('img').getAttribute('src'), asset.url);
    await row.scrollIntoViewIfNeeded();
    const response = await visitor.request.get(new URL(asset.url, base).href);
    assert.equal(response.status(), 200);
    assert.equal(sha(await response.body()), asset.sha256);
  }
  async function reopen(ctx, expectedPrice, asset, count, published) {
    const page = await signIn(ctx, 'owner', 'menu');
    const row = await targetRow(page);
    assert.equal(await priceField(row).inputValue(), expectedPrice);
    assert.equal(await row.locator('.path').textContent(), asset.url);
    if (!published) await page.getByText('حُفظت المسودة — لم تُنشر', { exact: true }).waitFor();
    await page.locator('[data-page="backups"]').click();
    await expectCount(page, count);
    if (count === 0) {
      await page.getByText('سجل الاستعادة فارغ.').waitFor();
      assert.equal(await clearButton(page).isDisabled(), true);
    }
    await page.close();
  }

  try {
    edge = await chromium.launch({ channel: 'msedge' });
    const ownerContext = await newContext(chrome), foreign = await newContext(edge), visitors = await newContext(edge);
    const owner = await login('owner');
    const initial = await readDraft(owner);
    assert.equal(initial.publishedRevision, 1);
    assert.equal(initial.draft, null);
    const [a, b, c, d] = await Promise.all(['v60.jpg', 'beans.jpg', 'espresso.jpg', 'latte.jpg'].map(file => upload(owner, file)));
    const v2 = await ok(publish(owner, edit(initial.content, '41002', a), 1));
    const v3 = await ok(publish(owner, edit(initial.content, '41003', b), 2));
    const active = await ok(publish(owner, edit(initial.content, '41004', c), 3));
    const saved = await ok(save(owner, edit(initial.content, '41999', d), initial.draftRevision));
    const pre = await readDraft(owner);
    const visitor = await visitors.newPage();
    const admin = await signIn(ownerContext, 'owner', 'backups');
    await expectCount(admin, 3);
    assert.equal(await records(admin, active.versionId).count(), 0);
    await checkVisitor(visitor, '41004', c);
    const single = records(admin, v3.versionId);
    const date = await single.locator('td').nth(1).textContent();
    await single.getByRole('button', { name: 'حذف نهائي', exact: true }).click();
    let dialog = admin.getByRole('dialog', { name: 'حذف نسخة تاريخية' });
    await dialog.getByText(/الإصدار v3/).waitFor();
    await dialog.getByText(new RegExp(date.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).waitFor();
    await capture(admin, '01-single-confirmation');
    await dialog.getByRole('button', { name: 'إلغاء' }).click();
    dialog = await confirmClear(admin, 3);
    const input = dialog.getByRole('textbox');
    const approve = dialog.getByRole('button', { name: 'مسح السجل نهائيًا' });
    await input.fill('مسح 2');
    assert.equal(await approve.isDisabled(), true);
    await input.fill('مسح 3');
    assert.equal(await approve.isEnabled(), true);
    await dialog.getByRole('button', { name: 'إلغاء' }).click();
    assert.equal((await history(owner)).historicalCount, 3);
    pass('Owner sees date/version and typed count; canceling either prompt leaves all records');

    const isDraftSave = url => url.pathname === draft && !url.search;
    const offlineDraft = route => route.abort('internetdisconnected');
    await admin.route(isDraftSave, offlineDraft);
    await admin.locator('[data-page="menu"]').click();
    await priceField(await targetRow(admin)).fill('41998');
    await admin.locator('#draft-status').getByText('تعذّر حفظ المسودة', { exact: true }).waitFor();
    await admin.locator('[data-page="backups"]').click();
    await expectCount(admin, 3);
    const manual = admin.locator('.card').filter({ has: admin.getByRole('heading', { name: 'نسخ يدوية' }) });
    await manual.evaluate(el => { el.dataset.samePanel = 'yes'; });
    await admin.route(historyRequest, route => route.abort('connectionreset'), { times: 1 });
    await single.getByRole('button', { name: 'حذف نهائي', exact: true }).click();
    await admin.getByRole('dialog').getByRole('button', { name: 'حذف نهائي', exact: true }).click();
    await admin.locator('#history-result').getByText(/حُذف الإصدار v3 نهائيًا/).waitFor();
    await admin.locator('#history-load-status').getByText(/تعذّر تحديث قائمة السجل/).waitFor();
    assert.equal(await manual.getAttribute('data-same-panel'), 'yes');
    await capture(admin, '02-delete-confirmed-list-refresh-failed');
    await admin.getByRole('button', { name: 'تحديث السجل' }).click();
    await expectCount(admin, 2);
    assert.equal(await single.count(), 0);
    await assertGone(owner, v3.versionId);
    assert.deepEqual(await readDraft(owner), pre);
    await checkVisitor(visitor, '41004', c);
    await reopen(foreign, '41999', d, 2, false);
    await admin.locator('[data-page="menu"]').click();
    assert.equal(await priceField(await targetRow(admin)).inputValue(), '41998');
    pass('deleted v3; list failure shown separately; reopened draft and visitor unchanged; local edits retained');

    const editor = await signIn(foreign, 'editor', 'backups');
    const viewer = await signIn(foreign, 'viewer', 'backups');
    await expectCount(editor, 2);
    await expectCount(viewer, 2);
    for (const page of [editor, viewer]) {
      assert.equal(await clearButton(page).count(), 0);
      assert.equal(await page.getByRole('button', { name: 'حذف نهائي', exact: true }).count(), 0);
    }
    await editor.getByRole('button', { name: 'استعادة هذه النسخة' }).first().waitFor();
    assert.equal(await viewer.getByRole('button', { name: 'استعادة هذه النسخة' }).count(), 0);
    await editor.close();
    await viewer.close();
    pass('Editor can restore and Viewer is read-only; neither gets deletion controls');

    await admin.locator('[data-page="backups"]').click();
    await expectCount(admin, 2);
    const attempts = [];
    const dropResponse = async route => {
      const response = await route.fetch();
      attempts.push({ payload: route.request().postDataJSON(), receipt: await response.json() });
      if (attempts.length === 1) return route.abort('connectionreset');
      return route.fulfill({ response });
    };
    const exactClear = url => url.pathname === versions && !url.search;
    await admin.route(exactClear, dropResponse);
    dialog = await confirmClear(admin, 2);
    await dialog.getByRole('textbox').fill('مسح 2');
    await capture(admin, '03-typed-history-clear');
    await dialog.getByRole('button', { name: 'مسح السجل نهائيًا' }).click();
    await admin.locator('#history-result').getByText(/لم يصل تأكيد الحذف/).waitFor();
    assert.equal((await history(owner)).historicalCount, 0);
    await admin.getByRole('button', { name: 'إعادة محاولة الحذف' }).click();
    await admin.locator('#history-result').getByText(/عدد النسخ المحذوفة: 2/).waitFor();
    await expectCount(admin, 0);
    assert.deepEqual(attempts[1].payload, attempts[0].payload);
    assert.deepEqual(attempts[1].receipt, { ...attempts[0].receipt, replay: true });
    assert.equal(await clearButton(admin).isDisabled(), true);
    await assertGone(owner, v2.versionId);
    assert.deepEqual(await readDraft(owner), pre);
    await checkVisitor(visitor, '41004', c);
    await reopen(foreign, '41999', d, 0, false);
    await capture(admin, '04-empty-history-after-replay');
    pass('clear succeeds after lost reply; identical retry, empty history, same visitor and draft');

    await admin.locator('[data-page="menu"]').click();
    const row = await targetRow(admin);
    assert.equal(await priceField(row).inputValue(), '41998');
    assert.equal((await readDraft(owner)).draftRevision, saved.draftRevision);
    await admin.unroute(isDraftSave, offlineDraft);
    await admin.locator('#btn-save').click();
    await admin.getByText('تم النشر ✓ — التغييرات ظاهرة الآن للزوار', { exact: true }).waitFor();
    const final = await readDraft(owner);
    assert.equal(final.publishedRevision, 5);
    assert.equal(final.draft, null);
    await checkVisitor(visitor, '41998', d);
    await reopen(foreign, '41998', d, 1, true);
    assert.deepEqual((await history(owner)).items.map(v => v.id), [active.versionId]);
    await assertGone(owner, v3.versionId);
    await assertImage(b.url, b.sha256);
    await capture(visitor, '05-visitor-after-new-publish');
    assert.deepEqual(errors, []);
    pass('publication after clear creates v5; reopened Owner and Edge agree; deleted records stay gone', {
      price: '41998', imageSha256: d.sha256, draftRevisionBeforeClear: saved.draftRevision
    });
    console.log('BROWSERS Chrome ' + chrome.version() + ' / Edge ' + edge.version());
  } finally {
    if (edge) await edge.close();
    await chrome.close();
  }
}

(async () => {
  try {
    await preflight();
    if (process.argv.includes('--browser')) await browserChecks();
    else await apiChecks();
    console.log('TOTAL ' + passed + ' passed, 0 failed (test instance ' + instanceId + ')');
  } finally {
    await pool.end();
  }
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
