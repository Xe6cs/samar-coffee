/* Local end-to-end checks for database mode. Requires a running server bound
   to a separate test database. Credentials come from the environment and are
   never printed.
   Usage (PowerShell):
     $env:BASE_URL = 'http://127.0.0.1:3415'
     $env:DATABASE_URL = 'postgres://.../samar_test'
     $env:LOCAL_OWNER_EMAIL = '...'
     $env:LOCAL_OWNER_PASSWORD = '...'
     node scripts/e2e-local.js */
'use strict';

const assert = require('assert');
const { Pool } = require('pg');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3415';
const pool = new Pool({ connectionString: require('../src/db').requireLocalDatabase(), max: 4 });

let token = '';
const results = [];
function pass(name, detail) {
  results.push({ name, ok: true, detail: detail || null });
  console.log('PASS  ' + name + (detail ? '  ' + JSON.stringify(detail) : ''));
}
function randOp(prefix) {
  return (prefix || 'test') + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}
async function call(method, path, body, headers) {
  const h = Object.assign({ 'Content-Type': 'application/json' }, headers || {});
  if (token && h.Authorization === undefined) h.Authorization = 'Bearer ' + token;
  const res = await fetch(BASE + path, {
    method,
    headers: h,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { /* html/text */ }
  return { status: res.status, json, text, headers: res.headers };
}
async function counts() {
  const r = await pool.query(`select
    (select count(*)::int from content_versions) as versions,
    (select count(*)::int from operations) as operations,
    (select count(*)::int from operations where status = 'pending') as pending_operations,
    (select count(*)::int from audit_log) as audit_entries,
    (select revision::int from site_state where id = 1) as revision`);
  return r.rows[0];
}
async function contentNow() {
  const r = await call('GET', '/api/admin/content');
  assert.equal(r.status, 200, 'content read failed: ' + r.status);
  return r.json;
}
function refItem(content) {
  const cat = content.menu.categories.find(c => c.name === 'القهوة المختصة');
  assert(cat, 'reference category missing');
  const item = cat.items.find(i => i.name === 'سبانش لاتيه بالهيل');
  assert(item, 'reference item missing');
  return item;
}
function withPrice(content, price) {
  const doc = JSON.parse(JSON.stringify(content));
  refItem(doc).price = price;
  return doc;
}

function assertLoopback(base) {
  let u;
  try { u = new URL(base); } catch (e) { throw new Error('BASE_URL غير صالح: ' + base); }
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
    throw new Error('رفض الاختبار: BASE_URL يجب أن يكون عنواناً محلياً (127.0.0.1/localhost/::1)، وليس ' + base);
  }
}

/* Refuse to write anything unless the database itself is marked as test and
   the server behind BASE_URL reports the same instance id. */
async function preflight() {
  assertLoopback(BASE);
  const meta = await pool.query('select environment, instance_id from db_meta where id = 1');
  if (!meta.rowCount || meta.rows[0].environment !== 'test') {
    throw new Error('رفض الاختبار: قاعدة البيانات غير معلَّمة كاختبار. جهّز قاعدة اختبار منفصلة وفارغة بـ npm run db:mark-test');
  }
  let res;
  try { res = await fetch(BASE + '/api/health'); }
  catch (e) { throw new Error('BASE_URL لا يستجيب: ' + e.message); }
  if (!res.ok) throw new Error('/api/health أعاد ' + res.status);
  const health = await res.json();
  if (health.mode !== 'db') {
    throw new Error('رفض الاختبار: BASE_URL ليس خادم وضع قاعدة بيانات (mode=' + health.mode + ')');
  }
  if (String(health.instanceId) !== String(meta.rows[0].instance_id)) {
    throw new Error('رفض الاختبار: BASE_URL مرتبط بقاعدة بيانات مختلفة عن DATABASE_URL');
  }
  return health;
}

async function main() {
  const health = await preflight();
  pass('test target verified', { environment: 'test', revision: health.revision });

  const before = await counts();

  const site0 = await call('GET', '/');
  assert.equal(site0.status, 200);
  assert(site0.text.includes('سبانش لاتيه بالهيل'), 'reference item missing from public page');
  assert(!site0.text.includes('84731'), 'unexpected price on initial public page');
  pass('initial public page has empty reference price');

  const login = await call('POST', '/api/auth/login', {
    email: process.env.LOCAL_OWNER_EMAIL,
    password: process.env.LOCAL_OWNER_PASSWORD
  }, { Authorization: '' });
  assert.equal(login.status, 200, 'owner login failed: ' + login.status);
  assert(login.json.token, 'login token missing');
  token = login.json.token;
  pass('owner login', { role: login.json.user.role });

  const initial = await contentNow();
  assert.equal(refItem(initial.content).price, '', 'initial reference price must be empty');
  assert(/^[0-9a-f]{64}$/.test(String(initial.checksum)), 'published content must include a checksum');
  pass('initial import visible', { revision: initial.revision, versions: before.versions, items: initial.content.menu.categories.reduce((n, c) => n + c.items.length, 0) });

  const legacy = await call('PUT', '/api/admin/content', { content: initial.content }, { Authorization: '', 'X-Admin-Key': 'legacy-test-key' });
  assert.equal(legacy.status, 401, 'legacy admin key must not authorize DB mode');
  const legacyPage = await call('GET', '/admin/legacy-test-key');
  assert.equal(legacyPage.status, 404, 'legacy admin URL must not work in DB mode');
  pass('legacy admin key and URL rejected in DB mode');

  const rev1 = Number(initial.revision);
  const opA = randOp('publish-price');
  const published = await call('PUT', '/api/admin/content', {
    content: withPrice(initial.content, '84731'),
    expectedRevision: rev1,
    operationId: opA
  });
  assert.equal(published.status, 200, 'publish failed: ' + published.status + ' ' + published.text);
  assert.equal(Number(published.json.revision), rev1 + 1);
  assert.equal(refItem(published.json.content).price, '84731');
  const site1 = await call('GET', '/');
  assert(site1.text.includes('84731'), 'published price not visible on public page');
  pass('published price visible to visitor', { revision: published.json.revision, versionNo: published.json.versionNo });

  const afterPublish = await counts();
  assert.equal(afterPublish.versions, before.versions + 1, 'publish must add exactly one version');

  const preview = await call('POST', '/api/admin/preview', { content: withPrice(initial.content, '99999') });
  assert.equal(preview.status, 200);
  assert(preview.text.includes('99999'), 'preview must render the browser draft');
  const storedAfterPreview = await contentNow();
  assert.equal(refItem(storedAfterPreview.content).price, '84731', 'preview must not write content');
  assert.equal(Number(storedAfterPreview.revision), rev1 + 1, 'preview must not move revision');
  const siteAfterPreview = await call('GET', '/');
  assert(!siteAfterPreview.text.includes('99999'), 'preview-only price leaked to public page');
  pass('preview renders draft without writing');

  const versions = await call('GET', '/api/admin/versions?limit=100');
  assert.equal(versions.status, 200);
  const v1 = versions.json.items.find(v => v.versionNo === 1);
  assert(v1, 'initial version missing');
  const restore = await call('POST', '/api/admin/restore', {
    versionId: v1.id,
    expectedRevision: rev1 + 1,
    operationId: randOp('restore-initial')
  });
  assert.equal(restore.status, 200, 'restore failed: ' + restore.text);
  assert.equal(refItem(restore.json.content).price, '', 'restored price must be empty');
  const site2 = await call('GET', '/');
  assert(!site2.text.includes('84731'), 'restored page still shows old price');
  pass('restore returns reference price to empty', { revision: restore.json.revision, restoredFrom: v1.id });

  const rev3 = Number(restore.json.revision);
  const lostOp = randOp('lost-response');
  const firstSend = await call('PUT', '/api/admin/content', {
    content: withPrice(restore.json.content, '111'),
    expectedRevision: rev3,
    operationId: lostOp
  });
  assert.equal(firstSend.status, 200, 'lost-response publish failed');
  const versionsBeforeRetry = (await counts()).versions;
  const retry = await call('PUT', '/api/admin/content', {
    content: withPrice(restore.json.content, '111'),
    expectedRevision: rev3,
    operationId: lostOp
  });
  assert.equal(retry.status, 200, 'retry should return stored success, got ' + retry.status);
  assert.equal(retry.json.replay, true, 'retry must be marked as replay');
  assert.equal(retry.json.versionId, firstSend.json.versionId, 'retry must return the stored version');
  const versionsAfterRetry = (await counts()).versions;
  assert.equal(versionsAfterRetry, versionsBeforeRetry, 'retry must not create a version');
  pass('lost response retry returns stored result', { revision: retry.json.revision, versions: versionsAfterRetry });

  const rev4 = Number(retry.json.revision);
  const versionsBeforeReuse = (await counts()).versions;
  const reuse = await call('PUT', '/api/admin/content', {
    content: withPrice(retry.json.content, '222'),
    expectedRevision: rev4,
    operationId: lostOp
  });
  assert.equal(reuse.status, 409, 'reusing operationId for a different request must fail');
  assert.equal(reuse.json.code, 'operation_id_reused');
  assert.equal((await counts()).versions, versionsBeforeReuse, 'reused operation id must not create a version');
  pass('operationId reuse with different request rejected');

  const rev5 = Number((await contentNow()).revision);
  const concurrentContent = (await contentNow()).content;
  const loginB = await call('POST', '/api/auth/login', {
    email: process.env.LOCAL_OWNER_EMAIL,
    password: process.env.LOCAL_OWNER_PASSWORD
  }, { Authorization: '' });
  assert.equal(loginB.status, 200, 'second session login failed');
  const tokenB = loginB.json.token;
  assert(tokenB && tokenB !== token, 'second session must be distinct');
  const bound = await pool.query('select operation_type, created_by, status from operations where operation_id = $1', [lostOp]);
  assert.equal(bound.rowCount, 1, 'completed operation must be recorded');
  assert.equal(bound.rows[0].operation_type, 'publish', 'operation type must be recorded');
  assert.equal(bound.rows[0].created_by, login.json.user.id, 'operation must be bound to its user');
  const crossUser = await call('PUT', '/api/admin/content', {
    content: withPrice(retry.json.content, '111'),
    expectedRevision: rev4,
    operationId: lostOp
  }, { Authorization: 'Bearer ' + tokenB });
  assert.equal(crossUser.status, 409, 'another user must not replay this operation id');
  assert.equal(crossUser.json.code, 'operation_id_reused');
  pass('operationId bound to user, type and request hash');
  const opC = randOp('concurrent-a');
  const opD = randOp('concurrent-b');
  const [a, b] = await Promise.all([
    call('PUT', '/api/admin/content', { content: withPrice(concurrentContent, '333'), expectedRevision: rev5, operationId: opC }),
    call('PUT', '/api/admin/content', { content: withPrice(concurrentContent, '444'), expectedRevision: rev5, operationId: opD }, { Authorization: 'Bearer ' + tokenB })
  ]);
  const statuses = [a.status, b.status].sort((x, y) => x - y);
  assert.deepEqual(statuses, [200, 409], 'concurrent saves must produce one success and one conflict');
  const conflict = a.status === 409 ? a : b;
  assert.equal(conflict.json.code, 'content_conflict');
  assert.equal(Number(conflict.json.currentRevision), rev5 + 1);
  const afterConcurrent = await counts();
  assert.equal(afterConcurrent.versions, versionsBeforeReuse + 1, 'concurrent saves must create exactly one version');
  const winnerPrice = refItem((await contentNow()).content).price;
  assert(['333', '444'].includes(winnerPrice), 'unexpected winner price');
  pass('concurrent publish: one success, one 409', { winnerPrice, revision: afterConcurrent.revision });

  const sameRev = Number((await contentNow()).revision);
  const sameContent = (await contentNow()).content;
  const sameOp = randOp('same-op-concurrent');
  const samePayload = { content: withPrice(sameContent, '777'), expectedRevision: sameRev, operationId: sameOp };
  const sameVersionsBefore = (await counts()).versions;
  const [sameA, sameB] = await Promise.all([
    call('PUT', '/api/admin/content', samePayload),
    call('PUT', '/api/admin/content', samePayload)
  ]);
  const sameStatuses = [sameA.status, sameB.status].sort((x, y) => x - y);
  assert.deepEqual(sameStatuses, [200, 200], 'same operationId concurrency must not return 500: ' + JSON.stringify(sameStatuses));
  const replayCount = [sameA, sameB].filter(x => x.json && x.json.replay === true).length;
  assert.equal(replayCount, 1, 'exactly one concurrent duplicate must be a replay');
  assert.equal((await counts()).versions, sameVersionsBefore + 1, 'same operationId must create exactly one version');
  assert.equal(refItem((await contentNow()).content).price, '777', 'same operationId winner content missing');
  pass('concurrent same operationId: one version, no 500', { statuses: sameStatuses, replay: replayCount });

  const rev6 = Number((await contentNow()).revision);
  const beforeFail = await counts();
  const failOp = randOp('forced-failure');
  await pool.query(`
    create or replace function samar_test_fail() returns trigger language plpgsql as $$
    begin
      if new.name = '__TX_FAIL__' then raise exception 'forced transaction failure'; end if;
      return new;
    end $$;
    drop trigger if exists samar_test_fail_trigger on menu_items;
    create trigger samar_test_fail_trigger before insert on menu_items
      for each row execute function samar_test_fail();
  `);
  let failedStatus = 0;
  try {
    const base = (await contentNow()).content;
    base.menu.categories[0].items.push({ name: '__TX_FAIL__', desc: '', price: '', badge: '', featured: false });
    const failed = await call('PUT', '/api/admin/content', {
      content: base,
      expectedRevision: rev6,
      operationId: failOp
    });
    failedStatus = failed.status;
  } finally {
    await pool.query('drop trigger if exists samar_test_fail_trigger on menu_items');
    await pool.query('drop function if exists samar_test_fail()');
  }
  assert.equal(failedStatus, 500, 'forced transaction failure should return 500, got ' + failedStatus);
  const afterFail = await counts();
  assert.equal(afterFail.versions, beforeFail.versions, 'failed transaction must not create a version');
  assert.equal(afterFail.revision, beforeFail.revision, 'failed transaction must not move revision');
  assert.equal(afterFail.operations, beforeFail.operations, 'failed transaction must not keep an operation row');
  const failRows = await pool.query('select count(*)::int as n from operations where operation_id = $1', [failOp]);
  assert.equal(failRows.rows[0].n, 0, 'failed operation must not be recorded');
  assert.equal((await call('GET', '/')).text.includes('__TX_FAIL__'), false, 'failed transaction leaked a menu item');
  pass('forced transaction failure rolls back completely', { before: beforeFail, after: afterFail });

  const finalCounts = await counts();
  const conflictOps = await pool.query(
    "select count(*)::int as n from operations where http_status = 409 and status = 'completed'"
  );
  const auditActions = await pool.query(
    'select action, count(*)::int as n from audit_log group by action order by action'
  );
  pass('final database ledger', {
    versions: finalCounts.versions,
    operations: finalCounts.operations,
    pendingOperations: finalCounts.pending_operations,
    completed409: conflictOps.rows[0].n,
    audit: auditActions.rows,
    revision: finalCounts.revision
  });

  console.log('\nSUMMARY ' + JSON.stringify({ checks: results.length, failed: 0 }));
}

main().then(() => pool.end()).catch(async err => {
  console.error('\nFAIL ' + err.message);
  if (err.stack) console.error(err.stack.split('\n').slice(1, 4).join('\n'));
  try { await pool.end(); } catch (e) { /* ignore */ }
  process.exit(1);
});
