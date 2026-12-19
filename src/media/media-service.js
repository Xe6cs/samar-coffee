/* Managed media library: metadata, deletion protection, trash lifecycle,
   direct uploads and crash recovery.

   Bytes live behind the storage driver (src/media/storage.js). The database is
   the source of truth for visibility:
     - published_at is set the first time an asset is part of a published
       version. Only then may /uploads/<key> serve it.
     - draft-only bytes stay in the private container.
     - trash bytes live in the trash container and are never public.
     - direct uploads are written to staging, validated, then moved to private
       (or public during publication).
   Content versions still contain only the stable /uploads/<key> URL plus the
   optional asset id, so publishing/restoring never rewrites text. */
'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');

const db = require('../db');
const { storage } = require('./storage');
const { inspectImage } = require('./image-info');
const { collectRefs } = require('./refs');
const { lockMedia } = require('./validate');
const builtinLibrary = require('./builtin-library');

const ROOT = process.env.LAMBDA_TASK_ROOT || path.join(__dirname, '..', '..');
const maintenanceBudget = require('../maintenance-budget');
const MAX_UPLOAD = Number(process.env.MEDIA_MAX_BYTES) || 8 * 1024 * 1024;
const MAX_DIMENSION = Number(process.env.MEDIA_MAX_DIMENSION) || 12000;
const UPLOAD_TTL_MS = Number(process.env.MEDIA_UPLOAD_TTL_MS) || 15 * 60 * 1000;
const PENDING_TTL_MS = Number(process.env.MEDIA_PENDING_TTL_MS) || 24 * 60 * 60 * 1000;
const PREVIEW_TTL_SECONDS = Number(process.env.MEDIA_PREVIEW_TTL_SECONDS) || 600;
const OP_RE = /^[A-Za-z0-9._:-]{8,120}$/;
const MIME_EXT = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif'
};

/* Local development can generate a random preview secret, but a multi-instance
   deployment must set MEDIA_PREVIEW_SECRET so every instance can verify the
   same short-lived links. */
const FALLBACK_PREVIEW_SECRET = crypto.randomBytes(32).toString('hex');
function previewSecret() {
  if (storage().driver === 'supabase' && !process.env.MEDIA_PREVIEW_SECRET && !process.env.APP_SECRET) {
    throw db.httpError(500, 'preview_not_configured', 'مفتاح المعاينة المشترك مطلوب');
  }
  return process.env.MEDIA_PREVIEW_SECRET || process.env.APP_SECRET || FALLBACK_PREVIEW_SECRET;
}

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function randomKey(n) { return crypto.randomBytes(n).toString('hex').slice(0, n); }
function publicUrl(key) { return storage().publicUrl(key); }

function signPreview(assetId, expires) {
  return crypto.createHmac('sha256', previewSecret())
    .update(String(assetId) + ':' + String(expires))
    .digest('base64url');
}

function previewUrlFor(row) {
  if (!row) return null;
  if (row.status === 'active' && row.published_at) return row.url;
  if (row.status !== 'active' && row.status !== 'trashed') return null;
  const expires = Math.floor(Date.now() / 1000) + PREVIEW_TTL_SECONDS;
  const sig = signPreview(row.id, expires);
  return '/media/preview/' + encodeURIComponent(row.id) + '?exp=' + expires + '&sig=' + sig;
}

function verifyPreview(assetId, expires, signature) {
  const exp = Number(expires);
  if (!Number.isSafeInteger(exp) || exp < Math.floor(Date.now() / 1000)) return false;
  if (exp > Math.floor(Date.now() / 1000) + PREVIEW_TTL_SECONDS + 60) return false;
  const expected = signPreview(assetId, exp);
  const a = Buffer.from(String(signature || ''));
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/* In-process mutex per asset. The database row status is the source of truth
   across processes; this lock additionally prevents two clicks in the same
   server process from racing between the metadata phase and the file phase of
   trash/restore/purge. */
const assetLocks = new Map();
async function withAssetLock(assetId, fn) {
  const key = String(assetId);
  const previous = assetLocks.get(key) || Promise.resolve();
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const tail = previous.then(() => gate);
  assetLocks.set(key, tail);
  await previous;
  try {
    return await fn();
  } finally {
    release();
    if (assetLocks.get(key) === tail) assetLocks.delete(key);
  }
}

function cleanBaseName(name) {
  return String(name || 'image')
    .replace(/^.*[\\/]/, '')
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'image';
}

function publicItem(row, extra) {
  const e = extra || {};
  return {
    id: row.id,
    name: row.original_name,
    file: row.storage_key,
    url: row.url,
    mime: row.mime_type,
    size: Number(row.size_bytes),
    width: row.width == null ? null : Number(row.width),
    height: row.height == null ? null : Number(row.height),
    sha256: row.sha256,
    kind: row.kind,
    status: row.status,
    storageClass: row.storage_class || 'private',
    everPublished: !!row.published_at,
    publishedAt: row.published_at || null,
    previewUrl: previewUrlFor(row),
    createdAt: row.created_at,
    trashedAt: row.trashed_at || null,
    used: e.used == null ? 0 : Number(e.used),
    versionCount: e.versionCount == null ? 0 : Number(e.versionCount),
    published: !!e.published,
    draft: !!e.draft,
    locations: e.locations || [],
    builtin: false
  };
}

function requireOperationId(operationId) {
  if (!OP_RE.test(String(operationId || ''))) {
    throw db.httpError(400, 'invalid_operation_id', 'operationId مطلوب وصالح');
  }
  return String(operationId);
}

/* ------------------------------------------------------------------ */
/* Listing                                                             */
/* ------------------------------------------------------------------ */

async function usageLocations(client, assetIds) {
  if (!assetIds.length) return new Map();
  const r = await client.query(
    `select r.asset_id, r.path, r.source_type, v.version_no,
            (r.source_type = 'content_version'
             and r.source_id = (select published_version_id from site_state where id = 1)) as is_published
       from media_references r
       left join content_versions v on r.source_type = 'content_version' and v.id = r.source_id
      where r.asset_id = any($1::uuid[])
      order by r.source_type, v.version_no desc nulls last, r.path`,
    [assetIds]
  );
  const map = new Map();
  for (const row of r.rows) {
    const list = map.get(String(row.asset_id)) || [];
    if (list.length < 25) {
      list.push({
        path: row.path,
        versionNo: row.version_no == null ? null : Number(row.version_no),
        published: !!row.is_published,
        draft: row.source_type === 'content_draft'
      });
    }
    map.set(String(row.asset_id), list);
  }
  return map;
}

const USAGE_COLUMNS = `
  count(*)::int as used,
  count(distinct source_id) filter (where source_type = 'content_version')::int as versions,
  bool_or(source_type = 'content_version'
          and source_id = (select published_version_id from site_state where id = 1)) as published,
  bool_or(source_type = 'content_draft') as draft`;

async function managedAssets(client, statuses) {
  const r = await client.query(
    `select a.*,
            coalesce(g.used, 0)::int as used,
            coalesce(g.versions, 0)::int as version_count,
            coalesce(g.published, false) as published,
            coalesce(g.draft, false) as draft
       from media_assets a
       left join (
         select asset_id, ${USAGE_COLUMNS}
           from media_references where asset_id is not null
          group by asset_id
       ) g on g.asset_id = a.id
      where a.status = any($1::text[])
      order by a.created_at desc`,
    [statuses]
  );
  return r.rows;
}

async function builtinItems(client) {
  let files = [];
  try { files = await fsp.readdir(path.join(ROOT, 'public', 'assets', 'img')); } catch (e) { return []; }
  const usage = new Map();
  const r = await client.query(
    `select url, ${USAGE_COLUMNS}
       from media_references where asset_id is null and url like '/assets/img/%'
      group by url`
  );
  for (const row of r.rows) usage.set(row.url, row);
  const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml' };
  const items = [];
  for (const name of files) {
    const ext = path.extname(name).toLowerCase();
    if (!MIME[ext] || name === 'samar-mark.svg') continue;
    const full = path.join(ROOT, 'public', 'assets', 'img', name);
    let st;
    try { st = await fsp.stat(full); } catch (e) { continue; }
    const url = '/assets/img/' + name;
    const refs = usage.get(url) || {};
    items.push({
      id: null, name, file: name, url, mime: MIME[ext], size: st.size,
      width: null, height: null, sha256: null, kind: 'builtin', status: 'active',
      storageClass: 'public', everPublished: true, publishedAt: null, previewUrl: url,
      createdAt: st.birthtime, trashedAt: null, used: refs.used || 0,
      versionCount: refs.versions || 0, published: !!refs.published, draft: !!refs.draft,
      locations: [], builtin: true
    });
  }
  return items.sort((a, b) => a.name.localeCompare(b.name));
}

// Completed, asset-less receipts hold a snapshot of the small built-in
// catalog's trash. The media lock assigns revisions in commit order even
// when two transactions start concurrently. No storage job is enqueued.
async function builtinState(client) {
  const { rows } = await client.query(
    `select result from media_operations
      where asset_id is null and status='completed'
        and operation_type in ('trash','restore') and result ? 'builtinRevision'
      order by (result->>'builtinRevision')::bigint desc limit 1`
  );
  return rows.length ? rows[0].result : builtinLibrary.empty();
}

async function changeBuiltinLibrary(batch) {
  const { operationId, action, requestHash, userId, urls } = batch;
  return db.withTransaction(async client => {
    await lockMedia(client);
    const replay = await beginOperation(client, { operationId, operationType: action, requestHash, userId });
    if (replay) return replay;
    const body = builtinLibrary.change(await builtinItems(client), await builtinState(client), batch);
    await completeOperation(client, { operationId, httpStatus: 200, body });
    await client.query(
      `insert into audit_log (actor_id, action, entity_type, operation_id, detail)
       values ($1, $2, 'builtin_library', $3, $4::jsonb)`,
      [userId, 'builtin_' + action, operationId, JSON.stringify({ urls, revision: body.builtinRevision })]
    );
    return { httpStatus: 200, body };
  });
}

async function listMedia() {
  return db.withTransaction(async client => {
    const active = await managedAssets(client, ['active']);
    const trashed = await managedAssets(client, ['trashed']);
    const all = active.concat(trashed);
    const locs = await usageLocations(client, all.map(a => a.id));
    const decorate = row => publicItem(row, {
      used: row.used, versionCount: row.version_count, published: row.published, draft: row.draft,
      locations: locs.get(String(row.id)) || []
    });
    const builtins = builtinLibrary.list(await builtinItems(client), await builtinState(client));
    return {
      builtinRevision: builtins.builtinRevision,
      items: builtins.items.concat(active.map(decorate)),
      trash: builtins.trash.concat(trashed.map(decorate))
    };
  }, { consistentRead: true });
}

async function usageOf(assetId) {
  return db.withTransaction(client => usageOfTx(client, assetId));
}

/* ------------------------------------------------------------------ */
/* Uploads                                                             */
/* ------------------------------------------------------------------ */

function parseUpload(body) {
  const m = /^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(String((body && body.data) || ''));
  if (!m) throw db.httpError(400, 'unsupported_image', 'صيغة الصورة غير مدعومة');
  let buf;
  try { buf = Buffer.from(m[2], 'base64'); } catch (e) { throw db.httpError(400, 'invalid_image', 'تعذّر قراءة الصورة'); }
  if (!buf.length) throw db.httpError(400, 'invalid_image', 'الملف فارغ');
  if (buf.length > MAX_UPLOAD) throw db.httpError(413, 'image_too_large', 'حجم الصورة أكبر من ' + Math.round(MAX_UPLOAD / 1048576) + ' ميغابايت');
  const info = inspectImage(buf);
  if (!info) throw db.httpError(400, 'invalid_image', 'الملف ليس صورة JPG أو PNG أو WebP أو GIF صالحة');
  if (info.width > MAX_DIMENSION || info.height > MAX_DIMENSION) throw db.httpError(400, 'image_dimensions', 'أبعاد الصورة أكبر من المسموح');
  return { buf, info, name: String((body && body.name) || 'image'), digest: sha256(buf) };
}

async function findActiveByDigest(client, digest) {
  const r = await client.query(
    "select * from media_assets where sha256 = $1 and status = 'active' order by created_at limit 1",
    [digest]
  );
  return r.rowCount ? r.rows[0] : null;
}

function requireImageMeta(name, mime, size) {
  const type = String(mime || '').toLowerCase();
  const ext = MIME_EXT[type];
  if (!ext) throw db.httpError(400, 'unsupported_image', 'صيغة الصورة غير مدعومة (JPG أو PNG أو WebP أو GIF)');
  const bytes = Number(size);
  if (!Number.isSafeInteger(bytes) || bytes <= 0) throw db.httpError(400, 'invalid_size', 'حجم الملف غير صالح');
  if (bytes > MAX_UPLOAD) throw db.httpError(413, 'image_too_large', 'حجم الصورة أكبر من ' + Math.round(MAX_UPLOAD / 1048576) + ' ميغابايت');
  return { type, ext, bytes, name: String(name || 'image').replace(/^.*[\\/]/, '').slice(0, 200) };
}

/* Legacy Base64 upload. Kept for older clients; new bytes still start private
   and become public only when a publication references them. */
async function upload(body, user) {
  const parsed = parseUpload(body);
  const st = storage();
  const existing = await db.withTransaction(client => findActiveByDigest(client, parsed.digest));
  if (existing) {
    return { dedup: true, item: publicItem(existing) };
  }
  const base = cleanBaseName(parsed.name);
  const key = base + '-' + crypto.randomUUID() + parsed.info.ext;
  const url = publicUrl(key);
  // Reserve before writing. If storage or COMMIT fails, the pending row is
  // recoverable; never compensate an ambiguous COMMIT by deleting its file.
  const inserted = await db.query(
    `insert into media_assets
       (original_name, storage_key, url, mime_type, size_bytes, width, height, sha256, kind, status, storage_class, uploaded_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8, 'managed', 'pending', 'private', $9)
     returning id`,
    [parsed.name.replace(/^.*[\\/]/, '').slice(0, 200), key, url, parsed.info.mime, parsed.buf.length,
      parsed.info.width, parsed.info.height, parsed.digest, user ? user.id : null]
  );
  const asset = inserted.rows[0];
  const row = await db.withTransaction(async client => {
    await lockMedia(client);
    const locked = await client.query("select id from media_assets where id = $1 and status = 'pending' for update", [asset.id]);
    if (!locked.rowCount) throw db.httpError(409, 'upload_expired', 'انتهت صلاحية الرفع');
    await st.write('private', key, parsed.buf, { contentType: parsed.info.mime });
    const updated = await client.query("update media_assets set status = 'active' where id = $1 returning *", [asset.id]);
    await client.query(
      `insert into audit_log (actor_id, action, entity_type, entity_id, detail)
       values ($1, 'media_upload', 'media_asset', $2, $3::jsonb)`,
      [user ? user.id : null, String(asset.id), JSON.stringify({ key, bytes: parsed.buf.length, sha256: parsed.digest, direct: false })]
    );
    return updated.rows[0];
  });
  return { dedup: false, item: publicItem(row) };
}

/* Creates a short-lived capability for one raw PUT. The file never passes
   through Base64 JSON; the browser sends the bytes directly. */
async function createUploadIntent(body, user) {
  const meta = requireImageMeta(body && body.name, body && body.mime, body && body.size);
  const declaredSha = /^[a-f0-9]{64}$/i.test(String((body && body.sha256) || '')) ? String(body.sha256).toLowerCase() : null;
  if (!declaredSha) throw db.httpError(400, 'digest_required', 'بصمة SHA-256 مطلوبة للرفع المباشر');
  if (declaredSha) {
    const existing = await db.withTransaction(client => findActiveByDigest(client, declaredSha));
    if (existing) return { dedup: true, item: publicItem(existing) };
  }
  const uploadId = crypto.randomUUID();
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = sha256(token);
  const base = cleanBaseName(meta.name);
  let key = '';
  for (let attempt = 0; attempt < 5; attempt++) {
    key = base + '-' + randomKey(8) + meta.ext;
    const clash = await db.query('select 1 from media_assets where storage_key = $1', [key]);
    if (!clash.rowCount) break;
    key = '';
  }
  if (!key) throw db.httpError(500, 'media_key_failed', 'تعذّر إنشاء مسار فريد للصورة');
  const url = publicUrl(key);
  const st = storage();
  // Supabase signed upload capabilities have a provider-defined two-hour lifetime.
  const expiresAt = new Date(Date.now() + (st.signedUploadSupported ? 2 * 60 * 60 * 1000 + 60000 : UPLOAD_TTL_MS));
  const row = await db.withTransaction(async client => {
    const inserted = await client.query(
      `insert into media_assets
         (original_name, storage_key, url, mime_type, size_bytes, sha256, kind, status, storage_class, uploaded_by)
       values ($1, $2, $3, $4, $5, $6, 'managed', 'pending', 'private', $7)
       returning *`,
      [meta.name, key, url, meta.type, meta.bytes, declaredSha || '', user ? user.id : null]
    );
    await client.query(
      `insert into media_uploads
         (upload_id, token_hash, asset_id, storage_key, declared_mime, declared_size, declared_sha, expires_at, created_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [uploadId, tokenHash, inserted.rows[0].id, key, meta.type, meta.bytes, declaredSha, expiresAt, user ? user.id : null]
    );
    await client.query(
      `insert into audit_log (actor_id, action, entity_type, entity_id, detail)
       values ($1, 'media_upload_intent', 'media_asset', $2, $3::jsonb)`,
      [user ? user.id : null, String(inserted.rows[0].id), JSON.stringify({ uploadId, key, declaredSize: meta.bytes, declaredMime: meta.type })]
    );
    return inserted.rows[0];
  });
  return {
    dedup: false,
    uploadId,
    uploadUrl: st.signedUploadSupported
      ? await st.signedUploadUrl('upload-' + uploadId)
      : '/api/media/upload/' + encodeURIComponent(token),
    method: 'PUT',
    expiresAt: expiresAt.toISOString(),
    asset: publicItem(row)
  };
}

async function uploadSessionByToken(client, token) {
  const tokenHash = sha256(String(token || ''));
  const r = await client.query(
    `select u.*, a.original_name, a.url, a.status as asset_status, a.published_at, a.storage_class
       from media_uploads u join media_assets a on a.id = u.asset_id
      where u.token_hash = $1 for update of u`,
    [tokenHash]
  );
  return r.rowCount ? r.rows[0] : null;
}

async function receiveUpload(token, buffer, contentType) {
  return db.withTransaction(client => receiveUploadTx(client, token, buffer, contentType));
}

async function receiveUploadTx(client, token, buffer, contentType) {
  const upload = await uploadSessionByToken(client, token);
  if (!upload) throw db.httpError(404, 'upload_not_found', 'جلسة الرفع غير موجودة');
  if (upload.status === 'completed') return { ok: true, completed: true, uploadId: upload.upload_id };
  if (storage().signedUploadSupported || upload.status === 'expired' || new Date(upload.expires_at).getTime() < Date.now()) {
    throw db.httpError(410, 'upload_expired', 'انتهت صلاحية جلسة الرفع، ابدأ رفعاً جديداً');
  }
  if (!buffer || !buffer.length) throw db.httpError(400, 'empty_upload', 'الملف فارغ');
  if (buffer.length !== Number(upload.declared_size)) throw db.httpError(422, 'size_mismatch', 'حجم الملف لا يطابق الحجم المعلن');
  if (buffer.length > MAX_UPLOAD) throw db.httpError(413, 'image_too_large', 'حجم الصورة أكبر من ' + Math.round(MAX_UPLOAD / 1048576) + ' ميغابايت');
  const digest = sha256(buffer);
  if (upload.declared_sha && upload.declared_sha !== digest) {
    throw db.httpError(422, 'digest_mismatch', 'بصمة الملف لا تطابق البصمة المعلنة');
  }
  const st = storage();
  const stagingKey = 'upload-' + upload.upload_id;
  try {
    await st.write('staging', stagingKey, buffer, { contentType: contentType || upload.declared_mime });
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    const existing = await st.read('staging', stagingKey);
    if (sha256(existing) !== digest) throw db.httpError(409, 'upload_conflict', 'يوجد رفع مختلف قيد التنفيذ لنفس الجلسة');
  }
  await client.query(
    `update media_uploads
        set status = 'uploaded', actual_size = $2, actual_sha = $3, uploaded_at = now()
      where upload_id = $1 and status in ('pending', 'uploaded')`,
    [upload.upload_id, buffer.length, digest]
  );
  return { ok: true, uploadId: upload.upload_id, sha256: digest, size: buffer.length };
}

async function completeUpload(opts) {
  const { uploadId, userId } = opts;
  const st = storage();
  const outcome = await db.withTransaction(async client => {
    await lockMedia(client);
    await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', ['samar-upload:' + uploadId]);
    const found = await client.query(
      `select u.*, a.original_name, a.storage_key, a.url, a.status as asset_status, a.published_at
         from media_uploads u join media_assets a on a.id = u.asset_id
        where u.upload_id = $1 for update`,
      [uploadId]
    );
    if (!found.rowCount) throw db.httpError(404, 'upload_not_found', 'جلسة الرفع غير موجودة');
    const upload = found.rows[0];
    if (upload.created_by && userId && String(upload.created_by) !== String(userId)) {
      const owner = await client.query("select 1 from app_users where id = $1 and role = 'owner'", [userId]);
      if (!owner.rowCount) throw db.httpError(403, 'upload_owner_mismatch', 'هذه الجلسة تخص مستخدماً آخر');
    }
    if (upload.asset_status === 'active') {
      const row = (await client.query('select * from media_assets where id = $1', [upload.asset_id])).rows[0];
      return { httpStatus: 200, body: { ok: true, item: publicItem(row), replay: true } };
    }
    if (upload.asset_status !== 'pending') throw db.httpError(409, 'upload_busy', 'الرفع لم يعد قابلاً للإكمال');
    if (upload.status === 'expired' || new Date(upload.expires_at).getTime() < Date.now()) {
      throw db.httpError(410, 'upload_expired', 'انتهت صلاحية جلسة الرفع');
    }

    const stagingKey = 'upload-' + upload.upload_id;
    const container = await st.exists('staging', stagingKey) ? 'staging' : 'private';
    const sourceKey = container === 'staging' ? stagingKey : upload.storage_key;
    const size = await st.size(container, sourceKey);
    if (size > MAX_UPLOAD) throw db.httpError(413, 'image_too_large', 'حجم الصورة أكبر من المسموح');
    const buf = size == null ? null : await st.read(container, sourceKey);
    if (!buf || !buf.length) throw db.httpError(409, 'upload_missing', 'لم تُستلم بايتات الصورة بعد');
    if (buf.length > MAX_UPLOAD) throw db.httpError(413, 'image_too_large', 'حجم الصورة أكبر من المسموح');
    const info = inspectImage(buf);
    if (!info) throw db.httpError(400, 'invalid_image', 'الملف ليس صورة JPG أو PNG أو WebP أو GIF صالحة');
    if (info.width > MAX_DIMENSION || info.height > MAX_DIMENSION) throw db.httpError(400, 'image_dimensions', 'أبعاد الصورة أكبر من المسموح');
    const digest = sha256(buf);
    if (upload.declared_sha && upload.declared_sha !== digest) {
      throw db.httpError(422, 'digest_mismatch', 'بصمة الملف لا تطابق البصمة المعلنة');
    }

    if (buf.length !== Number(upload.declared_size) || info.mime !== upload.declared_mime) {
      throw db.httpError(422, 'upload_metadata_mismatch', 'نوع الصورة أو حجمها لا يطابق البيانات المعلنة');
    }
    const finalKey = upload.storage_key;
    const finalUrl = publicUrl(finalKey);
    try {
      await verifiedCopy(st, 'staging', stagingKey, 'private', finalKey, digest);
      if (!st.signedUploadSupported) await st.remove('staging', stagingKey);
    } catch (e) {
      throw db.httpError(503, 'storage_unavailable', 'تعذّر تثبيت الصورة في التخزين: ' + e.message);
    }

    const updated = await client.query(
      `update media_assets
          set original_name = $2, storage_key = $3, url = $4, mime_type = $5, size_bytes = $6,
              width = $7, height = $8, sha256 = $9, status = 'active', storage_class = 'private',
              updated_at = now()
        where id = $1
        returning *`,
      [upload.asset_id, upload.original_name, finalKey, finalUrl, info.mime, buf.length, info.width, info.height, digest]
    );
    await client.query(
      `update media_uploads
          set status = 'completed', completed_at = now(), actual_size = $2, actual_sha = $3, storage_key = $4
        where upload_id = $1`,
      [upload.upload_id, buf.length, digest, finalKey]
    );
    await client.query(
      `insert into audit_log (actor_id, action, entity_type, entity_id, detail)
       values ($1, 'media_upload_complete', 'media_asset', $2, $3::jsonb)`,
      [userId || null, String(upload.asset_id), JSON.stringify({ uploadId: upload.upload_id, key: finalKey, bytes: buf.length, sha256: digest })]
    );
    return { httpStatus: 200, body: { ok: true, uploadId: upload.upload_id, item: publicItem(updated.rows[0]) } };
  });
  return outcome;
}

/* Removes stale capability sessions and their unvalidated bytes. Runs at
   startup and after explicit maintenance; it never touches a referenced asset
   (pending assets cannot be referenced by validation). */
async function cleanupUploads(options) {
  const opts = options || {};
  const limit = Math.max(1, Math.min(Number(opts.limit) || 200, 1000));
  const st = storage();
  const r = await db.query(
    `select upload_id from media_uploads
      where staging_cleaned_at is null and expires_at < now()
      order by expires_at limit $1`,
    [limit]
  );
  const cleaned = [];
  for (const candidate of r.rows) {
    if (opts.shouldStop?.()) return cleaned;
    try {
      const removed = await db.withTransaction(async client => {
        await lockMedia(client);
        const found = await client.query(
          `select * from media_uploads where upload_id = $1 and staging_cleaned_at is null
            and expires_at < now() for update`, [candidate.upload_id]
        );
        if (!found.rowCount) return false;
        const row = found.rows[0];
        const { rows: [asset] } = await client.query('select status, storage_key from media_assets where id = $1 for update', [row.asset_id]);
        if (row.status !== 'completed' && (!asset || asset.status !== 'pending' || asset.storage_key !== row.storage_key)) {
          throw db.httpError(409, 'upload_cleanup_conflict', 'سجل الرفع لا يطابق حالة الأصل أو مفتاحه');
        }
        await st.remove('staging', 'upload-' + row.upload_id);
        if (row.status !== 'completed') {
          await st.remove('private', row.storage_key);
          await client.query("update media_assets set status = 'deleted', deleted_at = now(), updated_at = now() where id = $1 and status = 'pending'", [row.asset_id]);
        }
        await client.query(`update media_uploads set staging_cleaned_at = now(),
          status = case when status = 'completed' then status else 'expired' end where upload_id = $1`, [row.upload_id]);
        return true;
      });
      if (removed) cleaned.push(candidate.upload_id);
    } catch (e) { maintenanceFailure(opts.failures, 'upload', candidate.upload_id, e); }
  }
  if (opts.shouldStop?.()) return cleaned;
  const orphan = await db.query(
    `select id from media_assets a where ${orphanFilter} order by created_at limit $2`,
    [PENDING_TTL_MS, limit]
  );
  for (const candidate of orphan.rows) {
    if (opts.shouldStop?.()) break;
    try {
      const removed = await db.withTransaction(async client => {
        await lockMedia(client);
        const found = await client.query(`select storage_key from media_assets a
          where ${orphanFilter} and id = $2 for update`, [PENDING_TTL_MS, candidate.id]);
        if (!found.rowCount) return false;
        await st.remove('private', found.rows[0].storage_key);
        await client.query("update media_assets set status = 'deleted', deleted_at = now(), updated_at = now() where id = $1", [candidate.id]);
        return true;
      });
      if (removed) cleaned.push(candidate.id);
    } catch (e) { maintenanceFailure(opts.failures, 'orphan', candidate.id, e); }
  }
  return cleaned;
}

const orphanFilter = `a.status = 'pending' and a.created_at < now() - ($1::bigint * interval '1 millisecond')
  and not exists (select 1 from media_uploads u where u.asset_id = a.id and u.staging_cleaned_at is null)`;

function maintenanceFailure(failures, operation, id, error) {
  if (error.code === 'maintenance_budget_exceeded' ||
      (maintenanceBudget.remaining() === 0 && ['AbortError', 'TimeoutError'].includes(error.name))) return;
  const result = { operation, id, code: error.code || 'storage_error' };
  if (failures) failures.push(result);
  else console.error('Media operation pending:', operation, result.code);
}

async function verifiedCopy(st, from, sourceKey, to, key, digest) {
  if ((!await st.exists(to, key) && !await st.copy(from, sourceKey, to, key)) ||
      await st.sha256(to, key) !== digest) {
    throw db.httpError(503, 'media_integrity_failed', 'تعذّر إثبات سلامة نسخة الوسيط');
  }
}

/* ------------------------------------------------------------------ */
/* Publication materialisation                                         */
/* ------------------------------------------------------------------ */

/* Called inside the publishing transaction. It marks every active asset that
   the new version references as published. Existing published markers are
   never cleared, preserving historical images. */
async function markPublished(client, document) {
  const st = storage();
  const collected = collectRefs(document);
  const urls = Array.from(new Set(collected.refs.filter(r => !r.builtin).map(r => r.url)));
  const ids = Array.from(new Set(collected.ids.map(r => r.id)));
  const out = new Map();
  if (urls.length) {
    const r = await client.query(
      `update media_assets set published_at = coalesce(published_at, now()),
              storage_class = 'public', updated_at = now()
        where url = any($1::text[]) and status = 'active'
        returning id, storage_key, url, sha256`,
      [urls]
    );
    for (const row of r.rows) out.set(String(row.id), row);
  }
  if (ids.length) {
    const r = await client.query(
      `update media_assets set published_at = coalesce(published_at, now()),
              storage_class = 'public', updated_at = now()
        where id = any($1::uuid[]) and status = 'active'
        returning id, storage_key, url, sha256`,
      [ids]
    );
    for (const row of r.rows) out.set(String(row.id), row);
  }
  for (const asset of out.values()) {
    const key = asset.storage_key;
    if (!await st.exists('public', key) && !await st.copy('private', key, 'public', key)) {
      throw db.httpError(503, 'media_copy_failed', 'تعذّر تجهيز نسخة النشر للصورة');
    }
    if (await st.sha256('public', key) !== asset.sha256) {
      throw db.httpError(503, 'media_integrity_failed', 'بصمة نسخة النشر لا تطابق الصورة الأصلية');
    }
    if (await st.exists('private', key)) {
      await client.query('update media_assets set private_cleanup_pending = true where id = $1', [asset.id]);
    }
  }
  return Array.from(out.values());
}

/* Drop the redundant private copy only after publication commits. */
async function materializePublished(assets, failures, shouldStop) {
  const st = storage();
  const done = [];
  for (const asset of assets || []) {
    if (shouldStop?.()) break;
    try {
      const removed = await db.withTransaction(async client => {
        await lockMedia(client);
        const row = await client.query(
          `select sha256 from media_assets where id = $1 and status = 'active' and private_cleanup_pending`,
          [asset.id]
        );
        if (!row.rowCount) return false;
        if (await st.sha256('public', asset.storage_key) !== row.rows[0].sha256) {
          throw db.httpError(503, 'media_integrity_failed', 'بصمة نسخة النشر غير مطابقة');
        }
        await st.remove('private', asset.storage_key);
        await client.query('update media_assets set private_cleanup_pending = false where id = $1', [asset.id]);
        return true;
      });
      if (removed) done.push(asset.storage_key);
    } catch (e) { maintenanceFailure(failures, 'published-cleanup', asset.id, e); }
  }
  return done;
}

/* Startup reconciliation: finishes copies for publications committed by a
   process that stopped before materialising bytes. */
async function reconcilePublished(limit, failures, shouldStop) {
  const max = Math.max(0, Math.min(Number(limit) || 0, 1000));
  if (!max) return [];
  const r = await db.query(
    `select id, storage_key from media_assets
      where status = 'active' and private_cleanup_pending
      order by published_at limit $1`,
    [max]
  );
  return materializePublished(r.rows, failures, shouldStop);
}

/* One-time/backfill marker for databases created before publication tracking.
   Any asset referenced by any content version was public at that time and must
   remain public for historical previews. */
async function backfillPublished() {
  return db.withTransaction(async client => {
    await lockMedia(client);
    const r = await client.query(
    `select a.id, a.storage_key, a.sha256 from media_assets a
      where a.status = 'active' and a.published_at is null
        and exists (
          select 1 from media_references r
           where r.asset_id = a.id and r.source_type = 'content_version'
        )`
    );
    const st = storage();
    for (const asset of r.rows) {
      const key = asset.storage_key;
      if (!await st.exists('public', key) && !await st.copy('private', key, 'public', key)) {
        throw db.httpError(503, 'media_copy_failed', 'تعذّر استعادة نسخة منشورة من التخزين القديم');
      }
      if (await st.sha256('public', key) !== asset.sha256) {
        throw db.httpError(503, 'media_integrity_failed', 'بصمة صورة قديمة غير مطابقة');
      }
      await client.query(
        `update media_assets set published_at = now(), storage_class = 'public', private_cleanup_pending = $2 where id = $1`,
        [asset.id, await st.exists('private', key)]
      );
    }
    return r.rows.map(asset => asset.storage_key);
  });
}

/* ------------------------------------------------------------------ */
/* Operation ledger                                                    */
/* ------------------------------------------------------------------ */

async function beginOperation(client, { operationId, operationType, requestHash, assetId, userId }) {
  requireOperationId(operationId);
  await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', ['samar-media-op:' + operationId]);
  const found = await client.query('select * from media_operations where operation_id = $1 for update', [operationId]);
  if (found.rowCount) {
    const op = found.rows[0];
    const same = op.request_hash === requestHash
      && op.operation_type === operationType
      && (!assetId || String(op.asset_id) === String(assetId))
      && (!userId || !op.created_by || String(op.created_by) === String(userId));
    if (!same) throw db.httpError(409, 'operation_id_reused', 'operationId مستخدم لطلب مختلف');
    if (op.status === 'completed') return { replay: true, httpStatus: op.http_status, body: Object.assign({}, op.result, { replay: true }) };
    if (op.status === 'failed') {
      await client.query("update media_operations set status='pending', error=null where operation_id=$1", [operationId]);
    }
    return null;
  }
  await client.query(
    `insert into media_operations (operation_id, operation_type, request_hash, status, asset_id, created_by)
     values ($1, $2, $3, 'pending', $4, $5)`,
    [operationId, operationType, requestHash, assetId || null, userId || null]
  );
  return null;
}

async function completeOperation(client, { operationId, httpStatus, body, assetId }) {
  await client.query(
    `update media_operations
        set status='completed', http_status=$2, result=$3::jsonb, asset_id=coalesce($4, asset_id),
            completed_at=now(), error=null
      where operation_id=$1`,
    [operationId, httpStatus, JSON.stringify(body), assetId || null]
  );
}

async function mediaAudit(client, { userId, action, assetId, operationId, detail }) {
  await client.query(
    `insert into audit_log (actor_id, action, entity_type, entity_id, operation_id, detail)
     values ($1, $2, 'media_asset', $3, $4, $5::jsonb)`,
    [userId || null, action, String(assetId), operationId || null, JSON.stringify(detail || {})]
  );
}

/* ------------------------------------------------------------------ */
/* Trash / restore / purge                                             */
/* ------------------------------------------------------------------ */

function inUseBody(usage) {
  const where = usage.draft ? 'المسودة' : 'المحتوى';
  return {
    error: 'لا يمكن حذف الصورة لأنها مستخدمة في ' + where,
    code: 'media_in_use',
    usage
  };
}

async function moveToTrash(asset) {
  const st = storage();
  const key = asset.storage_key;
  if (!await st.exists('trash', key)) {
    const source = await st.exists('private', key) ? 'private' : 'public';
    if (!await st.copy(source, key, 'trash', key)) throw new Error('ملف الصورة مفقود');
  }
  if (await st.sha256('trash', key) !== asset.sha256) throw new Error('بصمة صورة السلة غير مطابقة');
  await st.remove('public', key);
  await st.remove('private', key);
}

async function moveFromTrash(asset) {
  const st = storage();
  const key = asset.storage_key;
  const target = asset.published_at ? 'public' : 'private';
  if (!await st.exists(target, key) && !await st.copy('trash', key, target, key)) throw new Error('ملف الصورة مفقود');
  if (await st.sha256(target, key) !== asset.sha256) throw new Error('بصمة الصورة المستعادة غير مطابقة');
  await st.remove('trash', key);
}

async function trashAsset(opts) {
  storage();
  const { assetId, operationId, requestHash, userId } = opts;
  const phase = await db.withTransaction(async client => {
    await lockMedia(client);
    const replay = await beginOperation(client, { operationId, operationType: 'trash', requestHash, assetId, userId });
    if (replay) return { replay: true, httpStatus: replay.httpStatus, body: replay.body };
    const found = await client.query('select * from media_assets where id=$1 for update', [assetId]);
    if (!found.rowCount) throw db.httpError(404, 'media_not_found', 'الصورة غير موجودة');
    const asset = found.rows[0];
    if (asset.status === 'trashed') {
      const body = { ok: true, asset: publicItem(asset) };
      await completeOperation(client, { operationId, httpStatus: 200, body, assetId });
      return { done: true, httpStatus: 200, body };
    }
    if (asset.status === 'trashing') return { pending: true };
    if (asset.status !== 'active') throw db.httpError(409, 'media_busy', 'الصورة في عملية أخرى، أعد المحاولة');
    const usage = await usageOfTx(client, assetId);
    if (usage.used > 0) {
      const body = inUseBody(usage);
      await client.query("update media_operations set status='failed', error='media_in_use' where operation_id=$1", [operationId]);
      return { reject: true, httpStatus: 409, body };
    }
    await client.query("update media_assets set status='trashing', updated_at=now() where id=$1", [assetId]);
    return { pending: true, asset };
  });
  if (phase.replay || phase.done || phase.reject) return phase;
  return finishPendingAsset(assetId, operationId);
}

async function restoreAsset(opts) {
  storage();
  const { assetId, operationId, requestHash, userId } = opts;
  const phase = await db.withTransaction(async client => {
    await lockMedia(client);
    const replay = await beginOperation(client, { operationId, operationType: 'restore', requestHash, assetId, userId });
    if (replay) return { replay: true, httpStatus: replay.httpStatus, body: replay.body };
    const found = await client.query('select * from media_assets where id=$1 for update', [assetId]);
    if (!found.rowCount) throw db.httpError(404, 'media_not_found', 'الصورة غير موجودة');
    const asset = found.rows[0];
    if (asset.status === 'active') {
      const body = { ok: true, asset: publicItem(asset) };
      await completeOperation(client, { operationId, httpStatus: 200, body, assetId });
      return { done: true, httpStatus: 200, body };
    }
    if (asset.status === 'restoring') return { pending: true };
    if (asset.status !== 'trashed') throw db.httpError(409, 'media_busy', 'الصورة في عملية أخرى، أعد المحاولة');
    await client.query("update media_assets set status='restoring', updated_at=now() where id=$1", [assetId]);
    return { pending: true, asset };
  });
  if (phase.replay || phase.done) return phase;
  return finishPendingAsset(assetId, operationId);
}

async function purgeAsset(opts) {
  storage();
  const { assetId, operationId, requestHash, userId } = opts;
  const phase = await db.withTransaction(async client => {
    await lockMedia(client);
    const replay = await beginOperation(client, { operationId, operationType: 'purge', requestHash, assetId, userId });
    if (replay) return { replay: true, httpStatus: replay.httpStatus, body: replay.body };
    const found = await client.query('select * from media_assets where id=$1 for update', [assetId]);
    if (!found.rowCount) throw db.httpError(404, 'media_not_found', 'الصورة غير موجودة');
    const asset = found.rows[0];
    if (asset.status === 'deleted') {
      const body = { ok: true, deleted: true, id: assetId };
      await completeOperation(client, { operationId, httpStatus: 200, body, assetId });
      return { done: true, httpStatus: 200, body };
    }
    if (asset.status === 'purging') return { pending: true };
    const usage = await usageOfTx(client, assetId);
    if (usage.draft || (asset.status === 'trashed' && usage.used > 0)) {
      const body = inUseBody(usage);
      await client.query("update media_operations set status='failed', error='media_in_use' where operation_id=$1", [operationId]);
      return { reject: true, httpStatus: 409, body };
    }
    if (asset.status !== 'trashed') {
      throw db.httpError(409, 'media_not_trashed', 'لا يمكن الحذف النهائي إلا من سلة المهملات');
    }
    await client.query("update media_assets set status='purging', updated_at=now() where id=$1", [assetId]);
    return { pending: true, asset };
  });
  if (phase.replay || phase.done || phase.reject) return phase;
  return finishPendingAsset(assetId, operationId);
}

async function usageOfTx(client, assetId) {
  const r = await client.query(
    `select ${USAGE_COLUMNS} from media_references where asset_id = $1`,
    [assetId]
  );
  const locs = await usageLocations(client, [assetId]);
  return {
    used: Number(r.rows[0].used),
    versionCount: Number(r.rows[0].versions),
    published: !!r.rows[0].published,
    draft: !!r.rows[0].draft,
    locations: locs.get(String(assetId)) || []
  };
}

/* ------------------------------------------------------------------ */
/* Reading (public, preview)                                           */
/* ------------------------------------------------------------------ */

async function assetByKey(key) {
  const r = await db.query(
    `select id, storage_key, url, mime_type, size_bytes, sha256, status, published_at, storage_class, width, height
       from media_assets where storage_key = $1 limit 1`,
    [key]
  );
  return r.rowCount ? r.rows[0] : null;
}

async function readPublicAsset(key) {
  const asset = await assetByKey(key);
  if (!asset || asset.status !== 'active' || !asset.published_at) return null;
  try { return { asset, buffer: await storage().read('public', key) }; }
  catch (e) {
    if (e.code === 'not_found' || e.code === 'ENOENT') return null;
    throw e;
  }
}

async function readPreviewAsset(assetId) {
  const r = await db.query(
    `select id, storage_key, url, mime_type, size_bytes, sha256, status, published_at, storage_class, width, height
       from media_assets where id = $1`,
    [assetId]
  );
  if (!r.rowCount) return null;
  const asset = r.rows[0];
  if (asset.status !== 'active' && asset.status !== 'trashed') return null;
  const st = storage();
  const containers = asset.status === 'trashed'
    ? ['trash', 'private', 'public']
    : ['private', 'public'];
  for (const container of containers) {
    if (await st.exists(container, asset.storage_key)) {
      return { asset, buffer: await st.read(container, asset.storage_key) };
    }
  }
  return null;
}

/* Rewrites unpublished /uploads URLs in an admin preview document to
   short-lived signed paths. The stored document is never modified. */
async function decorateForPreview(document) {
  const collected = collectRefs(document);
  const urls = Array.from(new Set(collected.refs.filter(r => !r.builtin).map(r => r.url)));
  const ids = Array.from(new Set(collected.ids.map(r => r.id)));
  if (!urls.length && !ids.length) return document;
  const map = new Map();
  if (urls.length) {
    const r = await db.query(
      'select id, url, status, published_at, storage_class from media_assets where url = any($1::text[])',
      [urls]
    );
    for (const row of r.rows) {
      if (!(row.status === 'active' && row.published_at)) map.set(row.url, previewUrlFor(row));
    }
  }
  if (ids.length) {
    const r = await db.query(
      'select id, url, status, published_at, storage_class from media_assets where id = any($1::uuid[])',
      [ids]
    );
    for (const row of r.rows) {
      if (!(row.status === 'active' && row.published_at)) {
        const preview = previewUrlFor(row);
        if (preview) map.set(row.url, preview);
      }
    }
  }
  if (!map.size) return document;
  const clone = JSON.parse(JSON.stringify(document));
  const walk = value => {
    if (typeof value === 'string') return map.get(value) || value;
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === 'object') {
      const out = {};
      for (const key of Object.keys(value)) out[key] = walk(value[key]);
      return out;
    }
    return value;
  };
  return walk(clone);
}

async function previewUrlsForDocument(document) {
  const collected = collectRefs(document);
  const urls = Array.from(new Set(collected.refs.filter(r => !r.builtin).map(r => r.url)));
  if (!urls.length) return {};
  const r = await db.query('select id, url, status, published_at, storage_class from media_assets where url = any($1::text[])', [urls]);
  const out = {};
  for (const row of r.rows) {
    if (!(row.status === 'active' && row.published_at)) out[row.url] = previewUrlFor(row);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Startup indexing + crash recovery                                   */
/* ------------------------------------------------------------------ */

async function registerLegacyFiles(options) {
  const opts = options || {};
  const st = storage();
  const limit = Math.max(1, Math.min(Number(opts.limit) || Number(process.env.MEDIA_INDEX_LIMIT) || 5000, 20000));
  const keys = (await st.list('public')).filter(name => /\.(jpe?g|png|webp|gif)$/i.test(name)).slice(0, limit);
  const created = [];
  for (const key of keys) {
    const existing = await db.query('select 1 from media_assets where storage_key=$1', [key]);
    if (existing.rowCount) continue;
    let buf;
    try {
      const size = await st.size('public', key);
      if (size != null && size > MAX_UPLOAD) continue;
      buf = await st.read('public', key);
    } catch (e) { continue; }
    const info = inspectImage(buf);
    if (!info) continue;
    const inserted = await db.query(
      `insert into media_assets
         (original_name, storage_key, url, mime_type, size_bytes, width, height, sha256, kind, status, storage_class, published_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, 'legacy', 'active', 'private', null)
       on conflict (storage_key) do nothing
       returning id`,
      [key, key, publicUrl(key), info.mime, buf.length, info.width, info.height, sha256(buf)]
    );
    if (inserted.rowCount) created.push(key);
  }
  return created;
}

async function backfillReferences() {
  const { recordVersionReferences } = require('./validate');
  return db.withTransaction(async client => {
    // Select and scan under the same lock as history deletion; a startup scan
    // must not recreate references for a version another process deleted.
    await lockMedia(client);
    const versions = await client.query(
      `select v.id, v.document
         from content_versions v
         left join media_reference_scans s
           on s.source_type = 'content_version' and s.source_id = v.id
        where s.source_id is null
        order by v.version_no`
    );
    for (const version of versions.rows) await recordVersionReferences(client, version.id, version.document);
    await client.query(`update media_references r set asset_id = a.id from media_assets a
      where r.asset_id is null and r.url = a.url and a.status = 'active'`);
    return versions.rowCount;
  });
}

async function finishPendingAsset(assetId, operationId) {
  const st = storage();
  return db.withTransaction(async client => {
    await lockMedia(client);
    const asset = (await client.query('select * from media_assets where id=$1 for update', [assetId])).rows[0];
    if (operationId) {
      const op = (await client.query('select * from media_operations where operation_id = $1', [operationId])).rows[0];
      if (op?.status === 'completed') return { httpStatus: op.http_status, body: { ...op.result, replay: true } };
    }
    const types = { trashing: 'trash', restoring: 'restore', purging: 'purge' };
    const type = types[asset.status];
    if (!type) return null;
    const operations = await client.query(
      `select operation_id, created_by from media_operations
        where asset_id = $1 and operation_type = $2 and status = 'pending' order by created_at`,
      [assetId, type]
    );
    const actor = operations.rows[0]?.created_by || null;
    if (type === 'trash') {
      await moveToTrash(asset);
      await client.query(
        `update media_assets set status='trashed', storage_class='private', trashed_at=now(),
          trashed_by=$2, private_cleanup_pending=false, updated_at=now() where id=$1`, [assetId, actor]
      );
    } else if (type === 'restore') {
      await moveFromTrash(asset);
      await client.query(
        `update media_assets set status='active', storage_class=$2, trashed_at=null, trashed_by=null,
          updated_at=now() where id=$1`, [assetId, asset.published_at ? 'public' : 'private']
      );
    } else {
      for (const container of ['public', 'private', 'trash']) await st.remove(container, asset.storage_key);
      await client.query(
        `update media_assets set status='deleted', deleted_at=now(), deleted_by=$2, updated_at=now() where id=$1`,
        [assetId, actor]
      );
    }
    const row = (await client.query('select * from media_assets where id=$1', [assetId])).rows[0];
    const body = type === 'purge' ? { ok: true, deleted: true, id: assetId } : { ok: true, asset: publicItem(row) };
    for (const op of operations.rows) {
      await completeOperation(client, { operationId: op.operation_id, httpStatus: 200, body, assetId });
      await mediaAudit(client, { userId: op.created_by, action: 'media_' + type, assetId,
        operationId: op.operation_id, detail: { key: asset.storage_key } });
    }
    return { httpStatus: 200, body };
  });
}

async function recoverPending(failures, shouldStop, limit) {
  const rows = await db.query(`select id, storage_key from media_assets
    where status in ('trashing','restoring','purging') order by updated_at, id limit $1`, [limit || null]);
  const recovered = [];
  for (const asset of rows.rows) {
    if (shouldStop?.()) break;
    try {
      if (await finishPendingAsset(asset.id)) recovered.push(asset.storage_key);
    } catch (e) { maintenanceFailure(failures, 'asset-recovery', asset.id, e); }
  }
  return recovered;
}

/* Explicit local migration: relocate legacy files whose only prior access
   came from the old static route. Registered historical images stay public. */
async function migratePrivateLegacy() {
  const st = storage();
  if (st.driver !== 'local') return;
  await db.withTransaction(async client => {
    await lockMedia(client);
    const rows = await client.query(`select storage_key, sha256 from media_assets
      where status = 'active' and published_at is null`);
    for (const asset of rows.rows) {
      const key = asset.storage_key;
      if (!await st.exists('public', key)) continue;
      if (!await st.copy('public', key, 'private', key) ||
          await st.sha256('private', key) !== asset.sha256) {
        throw db.httpError(503, 'media_integrity_failed', 'تعذّر نقل صورة قديمة إلى التخزين الخاص');
      }
      await st.remove('public', key);
    }
  });
}

async function ensureMediaReady(options) {
  const opts = options || {};
  const backend = storage();
  const index = opts.index === true || (opts.index !== false && backend.driver === 'local');
  const created = index ? await registerLegacyFiles(opts) : [];
  const scanned = opts.repairLegacy === false ? 0 : await backfillReferences();
  const published = opts.repairLegacy === false ? [] : await backfillPublished();
  if (index) await migratePrivateLegacy();
  const failures = [];
  const recovered = opts.shouldStop?.() ? [] : await recoverPending(failures, opts.shouldStop, opts.limit);
  const cleaned = opts.shouldStop?.() ? [] : await cleanupUploads({ ...opts, failures });
  const materialized = opts.shouldStop?.() ? [] :
    await reconcilePublished(opts.reconcile === false ? 0 : (opts.reconcileLimit || 200), failures, opts.shouldStop);
  if (opts.shouldStop?.()) return { ok: false, deferred: true, pending: null, failures, created, scanned, published, recovered, cleaned, materialized };
  const { rows: [pending] } = await db.query(`select
    (select count(*)::int from media_uploads where staging_cleaned_at is null and expires_at < now()) as uploads,
    (select count(*)::int from media_assets a where ${orphanFilter}) as orphans,
    (select count(*)::int from media_assets where status in ('trashing','restoring','purging')) as recovery,
    (select count(*)::int from media_assets where status = 'active' and private_cleanup_pending) as publication`, [PENDING_TTL_MS]);
  const ok = failures.length === 0 && Object.values(pending).every(count => count === 0);
  return { ok, pending, failures, created, scanned, published, recovered, cleaned, materialized };
}

module.exports = {
  MAX_UPLOAD,
  MAX_DIMENSION,
  listMedia,
  changeBuiltinLibrary,
  usageOf,
  upload,
  createUploadIntent,
  receiveUpload,
  completeUpload,
  cleanupUploads,
  markPublished,
  materializePublished,
  reconcilePublished,
  backfillPublished,
  readPublicAsset,
  readPreviewAsset,
  decorateForPreview,
  previewUrlsForDocument,
  previewUrlFor,
  verifyPreview,
  trashAsset: opts => withAssetLock(opts.assetId, () => trashAsset(opts)),
  restoreAsset: opts => withAssetLock(opts.assetId, () => restoreAsset(opts)),
  purgeAsset: opts => withAssetLock(opts.assetId, () => purgeAsset(opts)),
  ensureMediaReady,
  registerLegacyFiles,
  backfillReferences,
  recoverPending,
  publicItem,
  cleanBaseName
};
