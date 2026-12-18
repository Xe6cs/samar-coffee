/* Run against a separate, initialized test server/DB. Use --browser for the
   Chrome + Edge acceptance checks (requires Playwright and both browsers). */
'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { Pool } = require('pg');

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:3427');
assert.equal(base.protocol, 'http:', 'Use a local HTTP test server');
assert(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname), 'BASE_URL must be local');
assert(process.env.DATABASE_URL, 'DATABASE_URL is required');
const pool = new Pool({ connectionString: require('../src/db').requireLocalDatabase() });
const name = 'سبانش لاتيه بالهيل';
const category = 'القهوة المختصة';
const draftPath = '/api/admin/draft';
const contentPath = '/api/admin/content';
const op = () => 'draft-test-' + crypto.randomUUID();
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
let passed = 0;

function pass(label, detail) {
  passed++;
  console.log('PASS ' + label + (detail ? ' ' + JSON.stringify(detail) : ''));
}

function credentials(role) {
  const prefix = 'LOCAL_' + role.toUpperCase();
  const email = process.env[prefix + '_EMAIL'], password = process.env[prefix + '_PASSWORD'];
  assert(email && password, prefix + '_EMAIL and ' + prefix + '_PASSWORD are required');
  return { email, password };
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
  const { status, body } = await request;
  assert.equal(status, 200, body.code || body.error);
  return body;
}

async function login(role) {
  const data = await ok(call('POST', '/api/auth/login', null, credentials(role)));
  assert.equal(data.user.role, role);
  return data.token;
}

const item = doc => doc.menu.categories.flatMap(cat => cat.items).find(it => it.name === name);
function edit(doc, price, asset) {
  const next = structuredClone(doc);
  item(next).price = price;
  if (asset) Object.assign(item(next), { image: asset.url, imageId: asset.id });
  return next;
}
const readDraft = token => ok(call('GET', draftPath + '?includePublished=1', token));
const save = (token, content, expectedDraftRevision, operationId = op()) =>
  call('PUT', draftPath, token, { content, expectedDraftRevision, operationId });
const discard = (token, expectedDraftRevision, operationId = op()) =>
  call('DELETE', draftPath, token, { expectedDraftRevision, operationId });
const publish = (token, content, snapshot, operationId = op()) =>
  call('PUT', contentPath, token, {
    content, expectedRevision: snapshot.publishedRevision, draftRevision: snapshot.draftRevision, operationId
  });
const mediaAction = (token, asset, action) =>
  call('POST', '/api/admin/media/' + asset.id + '/' + action, token, { operationId: op() });
const counts = async () => (await pool.query(`
  select revision::int, draft_revision::int,
         (select count(*)::int from content_versions) as versions
    from site_state where id=1
`)).rows[0];

async function preflight() {
  const { rows: [db] } = await pool.query('select environment, instance_id from db_meta where id=1');
  const health = await ok(call('GET', '/api/health'));
  assert.equal(db?.environment, 'test', 'Refusing to run outside a test DB');
  assert.equal(health.mode, 'db');
  assert.equal(health.instanceId, db.instance_id, 'Server and test DB differ');
}

async function upload(token, fixture) {
  const bytes = await fs.readFile(path.join(__dirname, '../public/assets/img', fixture));
  const body = { name: 'draft-' + fixture, data: 'data:image/jpeg;base64,' + bytes.toString('base64') };
  const { item: asset } = await ok(call('POST', '/api/admin/media', token, body));
  assert.equal(asset.sha256, hash(bytes));
  return asset;
}

async function race(first, second) {
  // Queue both HTTP transactions behind the same DB media lock. Observing
  // each waiter establishes the order without timing guesses.
  const lock = await pool.connect();
  let requests = [];
  async function waitForWaiters(want) {
    for (let n = 0; n < 100; n++) {
      const { rows: [{ waiting }] } = await pool.query(`
        select count(*)::int as waiting from pg_locks where locktype='advisory'
         and not granted and database=(select oid from pg_database where datname=current_database())
      `);
      if (waiting >= want) return;
      await delay(25);
    }
    throw new Error('Expected HTTP request to wait on the media lock');
  }
  try {
    await lock.query('begin');
    await lock.query("select pg_advisory_xact_lock(hashtextextended('samar-media-reference-lock', 0))");
    requests.push(first());
    await waitForWaiters(1);
    requests.push(second());
    await waitForWaiters(2);
  } finally {
    await lock.query('rollback');
    lock.release();
    await Promise.allSettled(requests);
  }
  return Promise.all(requests);
}

async function apiChecks() {
  const [owner, editor, viewer] = await Promise.all(['owner', 'editor', 'viewer'].map(login));
  const initial = await readDraft(owner);
  assert.equal(initial.draft, null, 'Start without a saved draft');
  const before = await counts();
  const [a, b, c, d] = await Promise.all(['v60.jpg', 'beans.jpg', 'espresso.jpg', 'autumn.jpg'].map(f => upload(owner, f)));
  const docA = edit(initial.content, '12001', a);
  const docB = edit(initial.content, '12002', b);
  const saveId = op();
  const first = await ok(save(owner, docA, initial.draftRevision, saveId));
  assert.equal(first.draftRevision, initial.draftRevision + 1);
  assert.equal((await counts()).versions, before.versions);
  assert.equal((await counts()).revision, before.revision);
  const seeing = await readDraft(editor);
  assert.equal(item(seeing.draft).price, '12001');
  assert.equal(item(seeing.draft).imageId, a.id);
  assert.deepEqual((await readDraft(viewer)).draft, seeing.draft);
  assert.equal((await call('GET', draftPath)).status, 401);
  for (const denied of [await save(viewer, docB, first.draftRevision),
    await discard(viewer, first.draftRevision), await publish(viewer, docB, seeing)]) {
    assert.equal(denied.status, 403);
  }
  pass('shared draft; owner/editor/viewer access; no published revision or version advance');

  const retry = await ok(save(owner, docA, initial.draftRevision, saveId));
  assert.equal(retry.replay, true);
  assert.equal(retry.draftRevision, first.draftRevision);
  assert.equal((await save(owner, docB, initial.draftRevision, saveId)).body.code, 'operation_id_reused');
  const conflict = await save(editor, docB, initial.draftRevision);
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.code, 'draft_conflict');
  assert.equal(conflict.body.currentDraftRevision, first.draftRevision);
  assert.equal((await discard(editor, initial.draftRevision)).body.code, 'draft_conflict');
  pass('idempotent replay, stale save/discard refused and first snapshot retained');

  let list = await ok(call('GET', '/api/admin/media', editor));
  assert.equal(list.items.find(x => x.id === a.id).draft, true);
  for (const action of ['trash', 'purge']) {
    const blocked = await mediaAction(owner, a, action);
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.code, 'media_in_use');
    assert.equal(blocked.body.usage.draft, true);
    assert.equal(blocked.body.usage.versionCount, 0);
    assert(blocked.body.usage.locations.some(loc => loc.draft));
  }
  const replaced = await ok(save(editor, docB, first.draftRevision));
  list = await ok(call('GET', '/api/admin/media', editor));
  assert.equal(list.items.find(x => x.id === a.id).used, 0);
  assert.equal(list.items.find(x => x.id === b.id).draft, true);
  const deleteId = op();
  const deleted = await ok(discard(editor, replaced.draftRevision, deleteId));
  assert.equal(deleted.draftRevision, replaced.draftRevision + 1);
  assert.equal((await ok(discard(editor, replaced.draftRevision, deleteId))).replay, true);
  assert.equal((await readDraft(editor)).draft, null);
  assert.equal((await save(owner, docA, replaced.draftRevision)).body.code, 'draft_conflict');
  assert.equal((await counts()).versions, before.versions);
  assert.deepEqual(deleted.content, initial.content);
  await ok(mediaAction(editor, b, 'trash'));
  await ok(mediaAction(owner, b, 'purge'));
  pass('draft-only trash/purge protection, image replacement, discard and released bytes');

  const cDoc = edit(initial.content, '12003', c);
  let [saved, trashed] = await race(
    () => save(owner, cDoc, deleted.draftRevision), () => mediaAction(editor, c, 'trash')
  );
  assert.equal(saved.status, 200);
  assert.equal(trashed.body.code, 'media_in_use');
  assert.equal((await fetch(new URL(c.url, base))).status, 404);
  let bytes = await fetch(new URL(c.previewUrl, base));
  assert.equal(bytes.status, 200);
  assert.equal(hash(Buffer.from(await bytes.arrayBuffer())), c.sha256);
  assert.equal(item((await readDraft(owner)).draft).imageId, c.id);
  pass('media race, save first: trash denied and referenced bytes intact');

  const dDoc = edit(initial.content, '12004', d);
  [trashed, saved] = await race(
    () => mediaAction(editor, d, 'trash'), () => save(owner, dDoc, saved.body.draftRevision)
  );
  assert.equal(trashed.status, 200);
  assert.equal(saved.status, 422);
  assert.equal(saved.body.code, 'image_unavailable');
  assert.equal(item((await readDraft(owner)).draft).imageId, c.id);
  bytes = await fetch(new URL(d.url, base));
  assert.equal(bytes.status, 404);
  pass('media race, trash first: draft write rejected and previous draft intact');

  let snapshot = await readDraft(owner);
  const nextDoc = edit(snapshot.draft, '12005');
  const [newer, published] = await race(
    () => save(editor, nextDoc, snapshot.draftRevision),
    () => publish(owner, snapshot.draft, snapshot)
  );
  assert.equal(newer.status, 200);
  assert.equal(published.status, 200);
  assert.equal(published.body.hasDraft, true);
  snapshot = await readDraft(owner);
  assert.equal(item(snapshot.content).price, '12003');
  assert.equal(item(snapshot.draft).price, '12005');
  const stillUsed = (await ok(call('GET', '/api/admin/media', owner))).items.find(x => x.id === c.id);
  assert(stillUsed.draft && stillUsed.published);
  assert.equal(stillUsed.versionCount, 1, 'multiple reference paths must count as one version');
  pass('publish race, save first: click snapshot published and newer shared draft kept');

  const [advance, late] = await race(
    () => publish(editor, snapshot.draft, snapshot),
    () => save(owner, edit(snapshot.draft, '12006'), snapshot.draftRevision)
  );
  assert.equal(advance.status, 200);
  assert.equal(late.status, 200);
  snapshot = await readDraft(owner);
  assert.equal(item(snapshot.content).price, '12005');
  assert.equal(item(snapshot.draft).price, '12006');
  assert.equal((await counts()).versions, before.versions + 2);
  pass('publish race, publish first: queued save becomes the next draft');

  const seed = await ok(call('GET', '/api/admin/versions?limit=100', owner));
  const original = seed.items.find(v => v.versionNo === 1);
  const restore = await ok(call('POST', '/api/admin/restore', editor, {
    versionId: original.id, expectedRevision: snapshot.publishedRevision, operationId: op()
  }));
  assert.equal((await publish(owner, snapshot.draft, snapshot)).body.code, 'content_conflict');
  assert.equal(item((await readDraft(owner)).draft).price, '12006');
  await ok(discard(owner, snapshot.draftRevision));
  const history = await mediaAction(owner, c, 'trash');
  assert.equal(history.body.code, 'media_in_use');
  assert.equal(history.body.usage.draft, false);
  assert.equal(history.body.usage.published, false);
  assert.equal(history.body.usage.versionCount, 2);
  assert.equal((await counts()).revision, restore.revision);
  pass('published revision is checked; historical media stays protected after restore and discard');
}

async function browserChecks() {
  const { chromium } = require('playwright');
  const evidence = process.env.DRAFT_EVIDENCE_DIR;
  if (evidence) await fs.mkdir(evidence, { recursive: true });
  const chrome = await chromium.launch({ channel: 'chrome' });
  let edge;
  const savedText = 'حُفظت المسودة — لم تُنشر';
  const savingText = 'جارٍ حفظ المسودة…';
  const failedText = 'تعذّر حفظ المسودة';
  const dirtyText = 'تغييرات غير محفوظة';
  const isDraft = url => url.pathname === draftPath && !url.search;
  const status = (page, text) => page.locator('#draft-status').getByText(text, { exact: true }).waitFor();
  const screenshot = (page, file) => evidence && page.screenshot({ path: path.join(evidence, file + '.png') });
  async function context(browser) {
    const ctx = await browser.newContext({ viewport: { width: 1512, height: 980 } });
    await ctx.route('**/*', route => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
    return ctx;
  }
  async function signIn(ctx, role) {
    const page = await ctx.newPage();
    await page.goto(new URL('/admin#/menu', base).href, { waitUntil: 'domcontentloaded' });
    const { email, password } = credentials(role);
    await page.locator('#login-email').fill(email);
    await page.locator('#login-password').fill(password);
    await page.locator('#login-submit').click();
    await page.locator('#page-title').getByText('المنيو', { exact: true }).waitFor();
    return page;
  }
  async function openItem(page) {
    for (const title of [category, name]) {
      const button = page.locator('.li-toggle').filter({ has: page.getByText(title, { exact: true }) });
      await button.waitFor();
      if (await button.getAttribute('aria-expanded') === 'false') await button.click();
    }
    return page.locator('.list-item').filter({ has: page.getByText(name, { exact: true }) }).last();
  }
  const price = row => row.getByLabel('السعر', { exact: true });
  const visitorItem = scope => scope.locator('.menu-item').filter({ hasText: name });

  try {
    edge = await chromium.launch({ channel: 'msedge' });
    const ownerContext = await context(chrome), editorContext = await context(edge), visitorContext = await context(edge);
    const ownerToken = await login('owner');
    const initial = await readDraft(ownerToken);
    assert.equal(initial.draft, null, 'Start browser checks without a draft');
    const initialItem = item(initial.content);
    const before = await counts();
    const asset = await upload(ownerToken, 'latte.jpg');
    let owner = await signIn(ownerContext, 'owner');
    const visitor = await visitorContext.newPage();
    await visitor.goto(new URL('/#menu', base).href, { waitUntil: 'domcontentloaded' });
    const publicRow = visitorItem(visitor);
    assert.equal((await publicRow.locator('.price').textContent()).trim(), initialItem.price || '');
    const previousImage = await publicRow.locator('img').count() ? await publicRow.locator('img').getAttribute('src') : '';
    let row = await openItem(owner);
    await price(row).fill('18000');
    await row.getByRole('button', { name: 'اختيار / رفع صورة' }).click();
    await owner.getByRole('dialog').getByTitle(asset.name, { exact: true }).click();
    await status(owner, savedText);
    assert.equal((await counts()).versions, before.versions);
    await owner.close();

    owner = await signIn(ownerContext, 'owner');
    row = await openItem(owner);
    await status(owner, savedText);
    assert.equal(await price(row).inputValue(), '18000');
    assert.equal(await row.locator('.path').textContent(), asset.url);
    const preview = visitorItem(owner.frameLocator('#pv-frame'));
    const previewImage = preview.locator('img[src^="/media/preview/' + asset.id + '?"]');
    await previewImage.waitFor({ state: 'attached' });
    const signed = await owner.request.get(new URL(await previewImage.getAttribute('src'), base).href);
    assert.equal(signed.status(), 200);
    assert.equal(hash(await signed.body()), asset.sha256);
    assert.match(await preview.locator('.price').textContent(), /18000/);
    await screenshot(owner, '01-chrome-restored-draft');
    await visitor.reload({ waitUntil: 'domcontentloaded' });
    assert.equal((await publicRow.locator('.price').textContent()).trim(), initialItem.price || '');
    assert.equal(await publicRow.locator('img').count() ? await publicRow.locator('img').getAttribute('src') : '', previousImage);
    await publicRow.scrollIntoViewIfNeeded();
    await screenshot(visitor, '02-edge-before-publish');
    assert.equal((await counts()).revision, before.revision);
    pass('Chrome reopened with exact draft price/image; Edge still sees published values', {
      oldPrice: initialItem.price, oldImage: previousImage, draftPrice: '18000', draftImage: asset.url,
      versions: before.versions
    });

    await owner.locator('[data-page="media"]').click();
    await owner.locator('.media-item').filter({ hasText: asset.name }).getByText(/مستخدمة في المسودة/).waitFor();
    await screenshot(owner, '03-chrome-draft-media-usage');
    await owner.locator('[data-page="menu"]').click();
    row = await openItem(owner);
    await owner.locator('#btn-save').click();
    await owner.getByText('تم النشر ✓ — التغييرات ظاهرة الآن للزوار').waitFor();
    assert.equal((await readDraft(ownerToken)).draft, null);
    assert.equal((await counts()).versions, before.versions + 1);
    await visitor.reload({ waitUntil: 'domcontentloaded' });
    assert.match(await publicRow.locator('.price').textContent(), /18000/);
    assert.equal(await publicRow.locator('img').getAttribute('src'), asset.url);
    await publicRow.scrollIntoViewIfNeeded();
    const imageHash = hash(await (await visitor.request.get(new URL(asset.url, base).href)).body());
    assert.equal(imageHash, asset.sha256);
    await screenshot(visitor, '04-edge-after-publish');
    pass('Edge sees the restored price and image bytes after exactly one new version', {
      publishedPrice: '18000', publishedSha256: imageHash, versionsAdded: 1
    });

    // Click within the debounce window, and allow a subsequent local edit
    // while the real publish response is deliberately held by Playwright.
    let publishCommitted, releasePublish;
    const committed = new Promise(resolve => { publishCommitted = resolve; });
    const publishGate = new Promise(resolve => { releasePublish = resolve; });
    await owner.route(url => url.pathname === contentPath, async route => {
      const response = await route.fetch();
      publishCommitted({ status: response.status(), price: item(route.request().postDataJSON().content).price });
      await publishGate;
      await route.fulfill({ response });
    }, { times: 1 });
    await price(row).fill('18100');
    await owner.locator('#btn-save').click();
    const sent = await committed;
    try {
      assert.deepEqual(sent, { status: 200, price: '18100' });
      await price(row).fill('18200');
      assert.equal(await price(row).inputValue(), '18200');
    } finally { releasePublish(); }
    await status(owner, savedText);
    assert.equal(await price(row).inputValue(), '18200');
    snapshotPrices(await readDraft(ownerToken), '18100', '18200');
    assert.equal((await counts()).versions, before.versions + 2);
    await visitor.reload({ waitUntil: 'domcontentloaded' });
    assert.match(await publicRow.locator('.price').textContent(), /18100/);
    pass('immediate publish uses the click snapshot; edits during publish remain in draft', {
      publishedPrice: '18100', draftPrice: '18200'
    });

    const editor = await signIn(editorContext, 'editor');
    let editorRow = await openItem(editor);
    assert.equal(await price(editorRow).inputValue(), '18200');
    await price(row).fill('18300');
    await status(owner, savedText);
    await price(editorRow).fill('18400');
    await editor.locator('#conflict-bar').waitFor();
    assert.equal(await price(editorRow).inputValue(), '18400');
    await screenshot(editor, '05-edge-draft-conflict');
    await editor.getByRole('button', { name: 'تحميل نسخة الخادم', exact: true }).click();
    await editor.getByRole('dialog').getByRole('button', { name: 'تحميل', exact: true }).click();
    await editor.getByText('حُمّلت نسخة الخادم', { exact: true }).waitFor();
    editorRow = await openItem(editor);
    assert.equal(await price(editorRow).inputValue(), '18300');
    await price(row).fill('18500');
    await status(owner, savedText);
    await price(editorRow).fill('18600');
    await editor.locator('#conflict-bar').waitFor();
    await editor.getByRole('button', { name: 'الاحتفاظ بنسختي', exact: true }).click();
    await editor.getByRole('dialog').getByRole('button', { name: 'متابعة', exact: true }).click();
    await status(editor, savedText);
    snapshotPrices(await readDraft(ownerToken), '18100', '18600');
    pass('two managers: local edits survive 409; both resolution choices verified');

    // Delayed successful save acknowledges only the input it sent.
    let draftCommitted, releaseDraft;
    const committedDraft = new Promise(resolve => { draftCommitted = resolve; });
    const draftGate = new Promise(resolve => { releaseDraft = resolve; });
    await editor.route(isDraft, async route => {
      const response = await route.fetch();
      draftCommitted(response.status());
      await draftGate;
      await route.fulfill({ response });
    }, { times: 1 });
    await price(editorRow).fill('18700');
    const draftHttpStatus = await committedDraft;
    try {
      assert.equal(draftHttpStatus, 200);
      await status(editor, savingText);
      await price(editorRow).fill('18800');
      snapshotPrices(await readDraft(ownerToken), '18100', '18700');
      await status(editor, savingText);
    } finally { releaseDraft(); }
    await status(editor, dirtyText);
    assert.equal(await price(editorRow).inputValue(), '18800');
    await status(editor, savedText);
    snapshotPrices(await readDraft(ownerToken), '18100', '18800');
    pass('edit during in-flight autosave: stale response does not clear or replace newer input');

    // First abort before the server, then lose a response after DB commit.
    const writes = [];
    const faults = async route => {
      const payload = route.request().postDataJSON();
      writes.push({ payload });
      if (writes.length === 1) return route.abort('internetdisconnected');
      const response = await route.fetch();
      writes.at(-1).result = await response.json();
      if (writes.length === 2) return route.abort('connectionreset');
      return route.fulfill({ response });
    };
    await editor.route(isDraft, faults);
    const previous = await counts();
    await price(editorRow).fill('18900');
    await status(editor, failedText);
    snapshotPrices(await readDraft(ownerToken), '18100', '18800');
    await editor.locator('#btn-save-draft').click();
    await status(editor, failedText);
    assert.equal(writes[1].result.ok, true);
    assert.equal(await price(editorRow).inputValue(), '18900');
    snapshotPrices(await readDraft(ownerToken), '18100', '18900');
    await screenshot(editor, '06-edge-save-failed-edits-kept');
    await price(editorRow).fill('19000');
    await status(editor, savedText);
    assert.deepEqual(writes[0].payload, writes[1].payload);
    assert.deepEqual(writes[1].payload, writes[2].payload);
    assert.equal(writes[2].result.replay, true);
    assert.notEqual(writes[3].payload.operationId, writes[2].payload.operationId);
    snapshotPrices(await readDraft(ownerToken), '18100', '19000');
    assert.equal((await counts()).draft_revision, previous.draft_revision + 2);
    assert.equal((await counts()).versions, previous.versions);
    await editor.unroute(isDraft, faults);
    pass('disconnect and lost response: exact operationId replay, then latest edit saved with a new ID');

    const viewer = await signIn(await context(edge), 'viewer');
    const viewerRow = await openItem(viewer);
    assert.equal(await price(viewerRow).inputValue(), '19000');
    assert.equal(await price(viewerRow).isDisabled(), true);
    assert.equal(await viewer.locator('#btn-save-draft').isVisible(), false);
    await editor.locator('#btn-discard').click();
    await editor.getByRole('dialog').getByRole('button', { name: 'إلغاء' }).click();
    snapshotPrices(await readDraft(ownerToken), '18100', '19000');
    await editor.locator('#btn-discard').click();
    await editor.getByRole('dialog').getByRole('button', { name: 'تجاهل المسودة', exact: true }).click();
    await editor.getByText('تم تجاهل المسودة. المحتوى المنشور لم يتغيّر.').waitFor();
    const afterDiscard = await readDraft(ownerToken);
    assert.equal(afterDiscard.draft, null);
    assert.equal(item(afterDiscard.content).price, '18100');
    assert.equal((await counts()).versions, before.versions + 2);
    pass('Viewer UI read-only; cancel and confirm discard preserve published content and history');
    console.log('BROWSERS Chrome ' + chrome.version() + ' / Edge ' + edge.version());
  } finally {
    if (edge) await edge.close();
    await chrome.close();
  }
}

function snapshotPrices(snapshot, publishedPrice, draftPrice) {
  assert.equal(item(snapshot.content).price, publishedPrice);
  assert.equal(item(snapshot.draft).price, draftPrice);
}

(async () => {
  try {
    await preflight();
    if (process.argv.includes('--browser')) await browserChecks();
    else await apiChecks();
    console.log('TOTAL ' + passed + ' passed, 0 failed');
  } finally {
    await pool.end();
  }
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
