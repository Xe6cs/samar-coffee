#!/usr/bin/env node
/* Media / menu-image end-to-end checks against an isolated test database and
 * local storage. Mirrors the mandatory media acceptance tests.
 *
 * Requires a running server in db mode bound to a *test* database.
 * Usage (PowerShell):
 *   $env:BASE_URL              = 'http://127.0.0.1:3417'
 *   $env:DATABASE_URL          = 'postgres://.../samar_test'
 *   $env:LOCAL_OWNER_EMAIL     = 'owner@...';  $env:LOCAL_OWNER_PASSWORD  = '...'
 *   $env:LOCAL_EDITOR_EMAIL    = 'editor@...'; $env:LOCAL_EDITOR_PASSWORD = '...'
 *   $env:LOCAL_VIEWER_EMAIL    = 'viewer@...'; $env:LOCAL_VIEWER_PASSWORD = '...'
 *   $env:MEDIA_ROOT            = 'C:\...\uploads'
 *   $env:MEDIA_TRASH_ROOT      = 'C:\...\media-trash'
 *   node scripts/media-e2e.js
 */
'use strict';

const assert = require('assert');
const path = require('path');
const fs = require('fs');
const zlib = require('zlib');
const crypto = require('crypto');
const { Client } = require('pg');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3415';
const DBURL = require('../src/db').requireLocalDatabase();
const ACTIVE = process.env.MEDIA_ROOT;
const TRASH = process.env.MEDIA_TRASH_ROOT;
if (!DBURL) throw new Error('DATABASE_URL is required');
if (!ACTIVE || !TRASH) throw new Error('MEDIA_ROOT and MEDIA_TRASH_ROOT are required');

const results = [];
function pass(name, detail) { results.push({ name, ok: true, detail: detail || null }); console.log('PASS  ' + name + (detail ? '  ' + JSON.stringify(detail) : '')); }
function fail(name, e) { results.push({ name, ok: false, detail: e && e.message || String(e) }); console.log('FAIL  ' + name + ': ' + (e && e.message || e)); }
async function test(name, fn) { try { pass(name, await fn()); } catch (e) { fail(name, e); } }
function op(p) { return p + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10); }

async function call(method, p, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const r = await fetch(BASE + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = text ? JSON.parse(text) : null; } catch (e) { json = { raw: text }; }
  return { status: r.status, body: json, text };
}
async function login(email, password) {
  const r = await call('POST', '/api/auth/login', { email, password });
  if (r.status !== 200) throw new Error('login ' + email + ' -> ' + r.status);
  return r.body.token;
}
async function content(token) { const r = await call('GET', '/api/admin/content', null, token); assert.equal(r.status, 200, 'content'); return r.body; }
async function publish(token, doc, revision, label) {
  const r = await call('PUT', '/api/admin/content', { content: doc, expectedRevision: revision, operationId: op('pub-' + label) }, token);
  assert.equal(r.status, 200, 'publish ' + label + ' ' + r.status + ' ' + JSON.stringify(r.body));
  return r.body;
}
function firstItem(doc) { return doc.menu.categories[0].items[0]; }
function dataUrl(buf) { return 'data:image/png;base64,' + buf.toString('base64'); }
async function upload(token, name, buf) {
  const r = await call('POST', '/api/admin/media', { name, data: dataUrl(buf) }, token);
  assert.equal(r.status, 200, 'upload ' + name + ' ' + r.status + ' ' + JSON.stringify(r.body));
  return r.body.item;
}
async function fileHash(url) {
  const r = await fetch(BASE + url);
  if (r.status !== 200) return { status: r.status };
  const b = Buffer.from(await r.arrayBuffer());
  return { status: 200, sha256: crypto.createHash('sha256').update(b).digest('hex'), bytes: b.length };
}

/* Minimal PNG generator (RGBA, 8-bit) so every test asset is a genuinely valid
 * image with distinct bytes and real dimensions. */
const CRC = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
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
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const off = y * (1 + width * 4); raw[off] = 0;
    for (let x = 0; x < width; x++) { const o = off + 1 + x * 4; raw[o] = rgba[0]; raw[o + 1] = rgba[1]; raw[o + 2] = rgba[2]; raw[o + 3] = 255; }
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

async function ensureViewer(db) {
  const email = process.env.LOCAL_VIEWER_EMAIL;
  const password = process.env.LOCAL_VIEWER_PASSWORD;
  if (!email || !password) return null;
  const auth = require('../src/auth');
  const v = await db.query('select id from app_users where email = $1', [email]);
  if (!v.rowCount) {
    await db.query("insert into app_users (email, password_hash, display_name, role) values ($1,$2,$3,'viewer')",
      [email, auth.hashPassword(password), 'مشاهد تجريبي']);
  }
  return email;
}

async function preflight(db) {
  const meta = await db.query('select environment, instance_id from db_meta where id = 1');
  if (!meta.rowCount || meta.rows[0].environment !== 'test') throw new Error('refusing: database is not marked as test');
  const h = await (await fetch(BASE + '/api/health')).json();
  if (h.mode !== 'db') throw new Error('refusing: server is not in db mode');
  if (String(h.instanceId) !== String(meta.rows[0].instance_id)) throw new Error('refusing: server points at a different database');
}

(async () => {
  const db = new Client({ connectionString: DBURL });
  await db.connect();
  await preflight(db);
  await ensureViewer(db);

  const owner = await login(process.env.LOCAL_OWNER_EMAIL, process.env.LOCAL_OWNER_PASSWORD);
  const editor = process.env.LOCAL_EDITOR_EMAIL ? await login(process.env.LOCAL_EDITOR_EMAIL, process.env.LOCAL_EDITOR_PASSWORD) : null;
  const viewer = process.env.LOCAL_VIEWER_EMAIL ? await login(process.env.LOCAL_VIEWER_EMAIL, process.env.LOCAL_VIEWER_PASSWORD) : null;

  const A = await upload(owner, 'A.png', png(3, 2, [220, 40, 40]));
  const B = await upload(owner, 'B.png', png(4, 3, [40, 200, 90]));
  const C = await upload(owner, 'C.png', png(5, 2, [40, 80, 230]));
  const D = await upload(owner, 'D.png', png(2, 2, [240, 200, 20]));
  const E = await upload(owner, 'E.png', png(6, 6, [120, 60, 200]));

  await test('upload metadata, private preview bytes and public access denied before publication', async () => {
    assert(A.sha256 && A.size > 0 && A.width === 3 && A.height === 2, 'metadata');
    assert.equal((await fileHash(A.url)).status, 404);
    const f = await fileHash(A.previewUrl);
    assert(f.status === 200 && f.sha256 === A.sha256 && f.bytes === Number(A.size), 'served bytes');
    return { url: A.url, dims: A.width + 'x' + A.height };
  });

  await test('same bytes are deduplicated to one stable asset', async () => {
    const buf = png(2, 2, [7, 7, 7]);
    const x = await upload(owner, 'dup1.png', buf);
    const y = await upload(owner, 'dup2.png', buf);
    assert(x.id === y.id, 'dedupe id');
    return { id: x.id };
  });

  await test('invalid uploads rejected (fake jpeg, svg, traversal name)', async () => {
    const bad1 = await call('POST', '/api/admin/media', { name: 'x.jpg', data: 'data:image/jpeg;base64,bm90LWFuLWltYWdl' }, owner);
    assert(bad1.status === 400 && bad1.body.code === 'invalid_image', 'fake jpeg');
    const svg = await call('POST', '/api/admin/media', { name: 'x.svg', data: 'data:image/svg+xml;base64,' + Buffer.from('<svg/>').toString('base64') }, owner);
    assert(svg.status === 400, 'svg rejected');
    const trav = await upload(owner, '../../etc/evil.png', png(1, 1, [1, 2, 3]));
    assert(!String(trav.file).includes('..') && !String(trav.file).includes('/'), 'traversal sanitized');
    return { code: bad1.body.code, file: trav.file };
  });

  let state = await content(owner);
  let doc = state.content; firstItem(doc).image = A.url; firstItem(doc).imageId = A.id;
  const v2 = await publish(owner, doc, state.revision, 'A');

  await test('menu item links managed image and publishes without dropping items', async () => {
    const it = firstItem(v2.content);
    assert(it.image === A.url && it.imageId === A.id, 'stored reference');
    const n = v2.content.menu.categories.reduce((s, c) => s + (c.items || []).length, 0);
    assert.equal(n, 16, 'item count preserved');
    return { revision: v2.revision };
  });

  await test('public page and preview render the item image', async () => {
    const page = await call('GET', '/');
    assert(page.status === 200 && page.text.includes(A.url), 'public page');
    const prev = await call('POST', '/api/admin/preview', { content: v2.content }, owner);
    assert(prev.status === 200 && prev.text.includes(A.url), 'preview');
    return { ok: true };
  });

  state = v2; firstItem(state.content).image = B.url; firstItem(state.content).imageId = B.id;
  const v3 = await publish(owner, state.content, state.revision, 'B');
  state = v3; firstItem(state.content).image = C.url; firstItem(state.content).imageId = C.id;
  const v4 = await publish(owner, state.content, state.revision, 'C');

  await test('A -> B -> C publishes are distinct and stored', async () => {
    assert(v2.checksum !== v3.checksum && v3.checksum !== v4.checksum && v2.checksum !== v4.checksum, 'checksums');
    const ver = await call('GET', '/api/admin/versions/' + v4.versionId, null, owner);
    assert(ver.status === 200 && firstItem(ver.body.version.content).image === C.url, 'version document');
    const pub = await content(owner);
    assert(firstItem(pub.content).image === C.url && pub.revision === v4.revision, 'published');
    return { v2: v2.checksum.slice(0, 8), v3: v3.checksum.slice(0, 8), v4: v4.checksum.slice(0, 8) };
  });

  await test('deletion blocked for published/prior images with explanation', async () => {
    const r = await call('POST', '/api/admin/media/' + A.id + '/trash', { operationId: op('trashA') }, owner);
    assert(r.status === 409 && r.body.code === 'media_in_use', 'blocked ' + r.status);
    assert(r.body.usage.versionCount >= 1, 'version count');
    assert(Array.isArray(r.body.usage.locations) && r.body.usage.locations.length > 0, 'locations');
    const p = await call('POST', '/api/admin/media/' + A.id + '/purge', { operationId: op('purgeA') }, owner);
    assert(p.status === 409 && p.body.code === 'media_not_trashed', 'purge only from trash');
    return { versions: r.body.usage.versionCount };
  });

  await test('restore of an older version brings its image back as current', async () => {
    const cur = await content(owner);
    const r = await call('POST', '/api/admin/restore', { versionId: v2.versionId, expectedRevision: cur.revision, operationId: op('restoreA') }, owner);
    assert(r.status === 200, 'restore ' + r.status);
    assert(firstItem(r.body.content).image === A.url && firstItem(r.body.content).imageId === A.id, 'restored A');
    return { versionNo: r.body.versionNo };
  });

  await test('legacy text-path reference still protects the file', async () => {
    const cur = await content(owner);
    const d = cur.content; firstItem(d).image = E.url; firstItem(d).imageId = '';
    await publish(owner, d, cur.revision, 'legacy');
    const r = await call('POST', '/api/admin/media/' + E.id + '/trash', { operationId: op('trashE') }, owner);
    assert(r.status === 409 && r.body.code === 'media_in_use', 'legacy protected ' + r.status);
    return { ok: true };
  });

  await test('publishing a reference to a trashed image is rejected (422)', async () => {
    const cur = await content(owner);
    const d = JSON.parse(JSON.stringify(cur.content));
    firstItem(d).image = D.url; firstItem(d).imageId = D.id;
    const t = await call('POST', '/api/admin/media/' + D.id + '/trash', { operationId: op('trashD') }, owner);
    assert(t.status === 200, 'trash D');
    const r = await call('PUT', '/api/admin/content', { content: d, expectedRevision: cur.revision, operationId: op('pubTrashed') }, owner);
    assert(r.status === 422 && r.body.code === 'image_unavailable', 'expected 422, got ' + r.status + ' ' + JSON.stringify(r.body));
    const rr = await call('POST', '/api/admin/media/' + D.id + '/restore', { operationId: op('restoreD') }, owner);
    assert(rr.status === 200, 'restore D');
    return { status: r.status };
  });

  await test('trash -> hidden from public -> restore -> trash -> owner purge removes bytes', async () => {
    const t1 = await call('POST', '/api/admin/media/' + D.id + '/trash', { operationId: op('trashD2') }, owner);
    assert(t1.status === 200, 'trash D ' + t1.status);
    const list = await call('GET', '/api/admin/media', null, owner);
    assert(list.body.trash.some(x => x.id === D.id), 'in trash listing');
    assert((await fetch(BASE + D.url)).status === 404, 'trashed not public');
    const denied = editor ? await call('POST', '/api/admin/media/' + D.id + '/purge', { operationId: op('purgeDe') }, editor) : null;
    if (denied) assert.equal(denied.status, 403, 'editor purge denied');
    const purge = await call('POST', '/api/admin/media/' + D.id + '/purge', { operationId: op('purgeDo') }, owner);
    assert(purge.status === 200 && purge.body.deleted === true, 'owner purge ' + purge.status);
    const gone = await db.query('select status from media_assets where id = $1', [D.id]);
    assert.equal(gone.rows[0].status, 'deleted', 'db status deleted');
    const names = fs.readdirSync(ACTIVE).concat(fs.readdirSync(TRASH));
    assert(!names.some(n => n === D.file), 'file gone from both roots');
    return { status: gone.rows[0].status };
  });

  await test('role matrix: viewer read-only, editor upload/trash/restore, owner purge', async () => {
    if (!editor || !viewer) return { skipped: 'editor/viewer credentials not provided' };
    const vread = await call('GET', '/api/admin/media', null, viewer);
    assert.equal(vread.status, 200, 'viewer read');
    const vupload = await call('POST', '/api/admin/media', { name: 'v.png', data: dataUrl(png(1, 1, [9, 9, 9])) }, viewer);
    assert.equal(vupload.status, 403, 'viewer upload denied');
    const F = await upload(editor, 'F.png', png(2, 4, [10, 200, 200]));
    const vt = await call('POST', '/api/admin/media/' + F.id + '/trash', { operationId: op('vt') }, viewer);
    assert.equal(vt.status, 403, 'viewer trash denied');
    const et = await call('POST', '/api/admin/media/' + F.id + '/trash', { operationId: op('et') }, editor);
    assert.equal(et.status, 200, 'editor trash');
    const er = await call('POST', '/api/admin/media/' + F.id + '/restore', { operationId: op('er') }, editor);
    assert.equal(er.status, 200, 'editor restore');
    await call('POST', '/api/admin/media/' + F.id + '/trash', { operationId: op('et2') }, editor);
    const ep = await call('POST', '/api/admin/media/' + F.id + '/purge', { operationId: op('ep') }, editor);
    assert.equal(ep.status, 403, 'editor purge denied');
    return { viewer: 'read', editor: 'trash/restore', purge: 'owner' };
  });

  await test('same operationId retry is idempotent', async () => {
    const G = await upload(owner, 'G.png', png(3, 3, [200, 20, 200]));
    const id = op('same');
    const a = await call('POST', '/api/admin/media/' + G.id + '/trash', { operationId: id }, owner);
    const b = await call('POST', '/api/admin/media/' + G.id + '/trash', { operationId: id }, owner);
    assert(a.status === 200 && b.status === 200, 'both 200');
    assert(b.body.replay === true, 'second is replay');
    return { replay: b.body.replay };
  });

  await test('concurrent same-operation trash is serialized', async () => {
    const H = await upload(owner, 'H.png', png(4, 4, [1, 100, 200]));
    const id = op('conc');
    const [a, b] = await Promise.all([
      call('POST', '/api/admin/media/' + H.id + '/trash', { operationId: id }, owner),
      call('POST', '/api/admin/media/' + H.id + '/trash', { operationId: id }, owner)
    ]);
    assert(a.status === 200 && b.status === 200, 'both 200: ' + a.status + '/' + b.status);
    const row = await db.query('select status from media_assets where id = $1', [H.id]);
    assert.equal(row.rows[0].status, 'trashed', 'trashed once');
    return { status: row.rows[0].status };
  });

  await db.end();
  const failed = results.filter(r => !r.ok);
  console.log('\nSUMMARY ' + JSON.stringify({ checks: results.length, passed: results.length - failed.length, failed: failed.length }));
  if (failed.length) process.exitCode = 1;
})().catch(e => { console.error(e); process.exit(1); });
