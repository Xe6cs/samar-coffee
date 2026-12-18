/* Database-backed drafts, publishing, restore, and idempotency.
   The public site reads only site_state -> content_versions. The normalized
   menu tables are updated in the same transaction that moves that pointer. */
'use strict';

const db = require('./db');
const { lockMedia, validateDocumentMedia, recordReferences, recordVersionReferences } = require('./media/validate');
const mediaService = require('./media/media-service');

const DRAFT_ID = '00000000-0000-0000-0000-000000000001';

const MENU_SETTING_KEYS = new Set(['categories']);
const CATEGORY_KEYS = new Set(['name', 'items']);
const ITEM_KEYS = new Set(['name', 'desc', 'price', 'badge', 'featured', 'image', 'imageId']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let publishedCache = null;

function isObject(v) {
  return v && typeof v === 'object' && !Array.isArray(v);
}

function extra(obj, known) {
  const out = {};
  for (const key of Object.keys(obj || {})) {
    if (!known.has(key)) out[key] = obj[key];
  }
  return out;
}

function assertDocument(content) {
  if (!isObject(content)) {
    throw db.httpError(400, 'invalid_content', 'المحتوى غير صالح');
  }
  if (content.menu !== undefined && !isObject(content.menu)) {
    throw db.httpError(400, 'invalid_menu', 'قسم المنيو غير صالح');
  }
  const menu = content.menu || {};
  if (menu.categories !== undefined && !Array.isArray(menu.categories)) {
    throw db.httpError(400, 'invalid_menu', 'أقسام المنيو يجب أن تكون مصفوفة');
  }
  for (const category of menu.categories || []) {
    if (!isObject(category)) throw db.httpError(400, 'invalid_menu', 'قسم منيو غير صالح');
    if (category.items !== undefined && !Array.isArray(category.items)) {
      throw db.httpError(400, 'invalid_menu', 'أصناف المنيو يجب أن تكون مصفوفة');
    }
    for (const item of category.items || []) {
      if (!isObject(item)) throw db.httpError(400, 'invalid_menu', 'صنف منيو غير صالح');
      if (item.price !== undefined && item.price !== null && typeof item.price === 'object') {
        throw db.httpError(400, 'invalid_price', 'السعر يجب أن يكون نصاً أو رقماً');
      }
      if (item.imageId !== undefined && item.imageId !== null && item.imageId !== '' && !UUID_RE.test(String(item.imageId))) {
        throw db.httpError(400, 'invalid_image_id', 'معرّف صورة الصنف غير صالح');
      }
      if (item.image !== undefined && item.image !== null && typeof item.image !== 'string') {
        throw db.httpError(400, 'invalid_image', 'رابط صورة الصنف غير صالح');
      }
    }
  }
}

function priceText(value) {
  return value === undefined || value === null ? '' : String(value);
}

async function writeDocument(client, content) {
  assertDocument(content);
  const menu = content.menu || {};

  await client.query('delete from content_blocks');
  for (const key of Object.keys(content)) {
    if (key === 'menu') continue;
    await client.query(
      `insert into content_blocks (key, data, row_version, updated_at)
       values ($1, $2::jsonb, 1, now())`,
      [key, JSON.stringify(content[key])]
    );
  }

  await client.query(
    `insert into menu_settings (id, data, row_version, updated_at)
     values (1, $1::jsonb, 1, now())
     on conflict (id) do update
       set data = excluded.data,
           row_version = menu_settings.row_version + 1,
           updated_at = now()`,
    [JSON.stringify(extra(menu, MENU_SETTING_KEYS))]
  );

  await client.query('delete from menu_categories');

  for (let ci = 0; ci < (menu.categories || []).length; ci++) {
    const category = menu.categories[ci];
    const inserted = await client.query(
      `insert into menu_categories (name, sort_order, extra, row_version, updated_at)
       values ($1, $2, $3::jsonb, 1, now())
       returning id`,
      [String(category.name == null ? '' : category.name), ci, JSON.stringify(extra(category, CATEGORY_KEYS))]
    );
    const categoryId = inserted.rows[0].id;
    const items = category.items || [];
    for (let ii = 0; ii < items.length; ii++) {
      const item = items[ii];
      await client.query(
        `insert into menu_items
           (category_id, name, description, price_text, badge, featured, sort_order, image_url, image_id, extra, row_version, updated_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, 1, now())`,
        [
          categoryId,
          String(item.name == null ? '' : item.name),
          item.desc == null ? '' : String(item.desc),
          priceText(item.price),
          item.badge == null ? '' : String(item.badge),
          !!item.featured,
          ii,
          item.image == null ? '' : String(item.image),
          item.imageId ? String(item.imageId) : null,
          JSON.stringify(extra(item, ITEM_KEYS))
        ]
      );
    }
  }
}

async function documentFromDb(client) {
  const blocks = await client.query('select key, data from content_blocks order by key');
  const settings = await client.query('select data from menu_settings where id = 1');
  const categories = await client.query('select id, name, extra from menu_categories order by sort_order, id');
  const items = await client.query(
    'select category_id, name, description, price_text, badge, featured, image_url, image_id, extra from menu_items order by category_id, sort_order, id'
  );

  const itemsByCategory = new Map();
  for (const item of items.rows) {
    if (!itemsByCategory.has(item.category_id)) itemsByCategory.set(item.category_id, []);
    const value = Object.assign({}, item.extra || {});
    value.name = item.name;
    value.desc = item.description;
    value.price = item.price_text;
    value.badge = item.badge;
    value.featured = item.featured;
    if (item.image_url) value.image = item.image_url;
    if (item.image_id) value.imageId = String(item.image_id);
    itemsByCategory.get(item.category_id).push(value);
  }

  const document = {};
  for (const block of blocks.rows) document[block.key] = block.data;

  const menu = Object.assign({}, (settings.rows[0] && settings.rows[0].data) || {});
  menu.categories = categories.rows.map(category => {
    const value = Object.assign({}, category.extra || {});
    value.name = category.name;
    value.items = itemsByCategory.get(category.id) || [];
    return value;
  });
  document.menu = menu;
  return document;
}

function checksumOf(document) {
  return db.sha256(db.canonical(document));
}

async function getPublished() {
  const r = await db.query(
    `select s.revision, s.published_version_id as version_id, s.published_at,
            v.version_no, v.document, v.checksum
       from site_state s
       join content_versions v on v.id = s.published_version_id
      where s.id = 1`
  );
  if (!r.rowCount) {
    throw db.httpError(503, 'content_not_initialized', 'قاعدة البيانات لا تحتوي على نسخة منشورة بعد');
  }
  const row = r.rows[0];
  if (publishedCache && publishedCache.versionId === row.version_id && publishedCache.revision === Number(row.revision)) {
    return publishedCache;
  }
  publishedCache = {
    revision: Number(row.revision),
    versionId: row.version_id,
    versionNo: Number(row.version_no),
    publishedAt: row.published_at,
    checksum: row.checksum,
    document: row.document
  };
  return publishedCache;
}

function invalidate() {
  publishedCache = null;
}

async function lockState(client) {
  const r = await client.query('select * from site_state where id = 1 for update');
  if (!r.rowCount) throw db.httpError(503, 'state_missing', 'حالة النشر غير مهيأة');
  return r.rows[0];
}

async function beginOperation(client, { operationId, operationType, requestHash, userId }) {
  if (!operationId || !/^[A-Za-z0-9._:-]{8,120}$/.test(operationId)) {
    throw db.httpError(400, 'invalid_operation_id', 'operationId مطلوب وصالح');
  }
  /* Serialize equal operation ids so two concurrent retries cannot race into a
     unique-key violation. The lock is released with the transaction. */
  await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', ['samar-operation:' + operationId]);
  const found = await client.query('select * from operations where operation_id = $1 for update', [operationId]);
  if (found.rowCount) {
    const op = found.rows[0];
    const sameRequest = op.request_hash === requestHash
      && op.operation_type === operationType
      && (!userId || !op.created_by || String(op.created_by) === String(userId));
    if (!sameRequest) {
      throw db.httpError(409, 'operation_id_reused', 'operationId مستخدم لطلب مختلف');
    }
    if (op.status === 'completed') {
      return {
        replay: true,
        httpStatus: op.http_status,
        body: Object.assign({}, op.result, { replay: true })
      };
    }
    throw db.httpError(409, 'operation_in_progress', 'العملية قيد التنفيذ، أعد المحاولة');
  }
  await client.query(
    `insert into operations (operation_id, operation_type, request_hash, status, created_by)
     values ($1, $2, $3, 'pending', $4)`,
    [operationId, operationType, requestHash, userId || null]
  );
  return null;
}

async function completeOperation(client, { operationId, status, body, versionId }) {
  await client.query(
    `update operations
        set status = 'completed', http_status = $2, result = $3::jsonb,
            version_id = $4, completed_at = now()
      where operation_id = $1`,
    [operationId, status, JSON.stringify(body), versionId || null]
  );
}

async function audit(client, { userId, action, entityType, entityId, operationId, detail }) {
  await client.query(
    `insert into audit_log (actor_id, action, entity_type, entity_id, operation_id, detail)
     values ($1, $2, $3, $4, $5, $6::jsonb)`,
    [userId || null, action, entityType || null, entityId || null, operationId || null, JSON.stringify(detail || {})]
  );
}

function conflictBody(state, expectedRevision) {
  return {
    error: 'تم حفظ نسخة أحدث من المحتوى',
    code: 'content_conflict',
    currentRevision: Number(state.revision),
    currentVersionId: state.published_version_id,
    expectedRevision
  };
}

async function draftConflict(client, state, expected, operationId) {
  const body = {
    error: 'تغيّرت المسودة على الخادم',
    code: 'draft_conflict',
    expectedDraftRevision: expected,
    currentDraftRevision: Number(state.draft_revision),
    publishedRevision: Number(state.revision)
  };
  await completeOperation(client, { operationId, status: 409, body });
  return { httpStatus: 409, body };
}

async function draftExists(client) {
  const r = await client.query('select 1 from content_drafts where id = $1', [DRAFT_ID]);
  return r.rowCount > 0;
}

function requireDraftRevision(revision) {
  if (!Number.isSafeInteger(revision) || revision < 0) {
    throw db.httpError(400, 'invalid_draft_revision', 'مراجعة المسودة مطلوبة ويجب أن تكون رقماً صحيحاً');
  }
}

async function advanceDraftRevision(client) {
  const r = await client.query(
    'update site_state set draft_revision = draft_revision + 1 where id = 1 returning draft_revision'
  );
  return Number(r.rows[0].draft_revision);
}

/* Remove the shared draft and its protection rows. Callers already hold the
   media advisory lock and the published-state lock. */
async function clearDraftTx(client) {
  await client.query(
    "delete from media_references where source_type = 'content_draft' and source_id = $1",
    [DRAFT_ID]
  );
  const r = await client.query('delete from content_drafts where id = $1', [DRAFT_ID]);
  return r.rowCount > 0;
}

async function getDraft(includePublished) {
  // A single statement sees a consistent pair even if publication is concurrent.
  const r = await db.query(
    `select s.revision, s.draft_revision, d.document as draft, d.updated_at,
            u.display_name, u.email, v.document as published
       from site_state s
       left join content_drafts d on d.id = $1
       left join app_users u on u.id = d.updated_by
       left join content_versions v on $2::boolean and v.id = s.published_version_id
      where s.id = 1`,
    [DRAFT_ID, !!includePublished]
  );
  const row = r.rows[0];
  if (!row || (includePublished && !row.published)) {
    throw db.httpError(503, 'state_missing', 'حالة النشر غير مهيأة');
  }
  const result = {
    draft: row.draft,
    draftRevision: Number(row.draft_revision),
    updatedAt: row.updated_at,
    updatedBy: row.display_name || row.email || '',
    publishedRevision: Number(row.revision)
  };
  if (includePublished) result.content = row.published;
  return result;
}

/* The media lock covers validation, replacing draft references and advancing
   the draft token. A concurrent trash either wins validation or is blocked. */
async function saveDraft(opts) {
  const { content, expectedDraftRevision: expected, userId, operationId, requestHash } = opts;
  requireDraftRevision(expected);
  assertDocument(content);

  return db.withTransaction(async client => {
    const replay = await beginOperation(client, { operationId, operationType: 'draft_save', requestHash, userId });
    if (replay) return replay;

    await lockMedia(client);
    const state = await lockState(client);
    if (Number(state.draft_revision) !== expected) {
      return draftConflict(client, state, expected, operationId);
    }

    await validateDocumentMedia(client, content);
    const stored = await client.query(
      `insert into content_drafts (id, document, updated_by)
       values ($1, $2::jsonb, $3)
       on conflict (id) do update
         set document = excluded.document, updated_by = excluded.updated_by, updated_at = now()
       returning updated_at`,
      [DRAFT_ID, JSON.stringify(content), userId]
    );
    await recordReferences(client, 'content_draft', DRAFT_ID, content);
    const draftRevision = await advanceDraftRevision(client);

    const body = {
      ok: true,
      draftRevision,
      publishedRevision: Number(state.revision),
      updatedAt: stored.rows[0].updated_at,
      operationId
    };
    await audit(client, {
      userId, action: 'draft_save', entityType: 'content_draft', entityId: DRAFT_ID, operationId,
      detail: { draftRevision }
    });
    await completeOperation(client, { operationId, status: 200, body });
    return { httpStatus: 200, body };
  });
}

/* Explicit discard from the editor. The published version is left untouched. */
async function discardDraft(opts) {
  const { expectedDraftRevision: expected, userId, operationId, requestHash } = opts;
  requireDraftRevision(expected);
  return db.withTransaction(async client => {
    const replay = await beginOperation(client, { operationId, operationType: 'draft_discard', requestHash, userId });
    if (replay) return replay;

    await lockMedia(client);
    const state = await lockState(client);
    if (Number(state.draft_revision) !== expected) {
      return draftConflict(client, state, expected, operationId);
    }

    const published = await client.query('select document from content_versions where id = $1', [state.published_version_id]);
    if (!published.rowCount) throw db.httpError(503, 'state_missing', 'حالة النشر غير مهيأة');
    const discarded = await clearDraftTx(client);
    const draftRevision = await advanceDraftRevision(client);
    const body = {
      ok: true,
      discarded,
      draftRevision,
      publishedRevision: Number(state.revision),
      content: published.rows[0].document,
      operationId
    };
    await audit(client, {
      userId, action: 'draft_discard', entityType: 'content_draft', entityId: DRAFT_ID, operationId,
      detail: { discarded, previousDraftRevision: expected }
    });
    await completeOperation(client, { operationId, status: 200, body });
    return { httpStatus: 200, body };
  });
}

async function publishDocument(opts) {
  const {
    content, expectedRevision, userId, operationId, requestHash, draftRevision,
    reason = 'publish', operationType = 'publish'
  } = opts;
  const expected = Number(expectedRevision);
  if (!Number.isInteger(expected) || expected < 0) {
    throw db.httpError(400, 'invalid_revision', 'expectedRevision مطلوب');
  }
  if (draftRevision !== undefined) requireDraftRevision(draftRevision);
  assertDocument(content);

  const outcome = await db.withTransaction(async client => {
    const replay = await beginOperation(client, { operationId, operationType, requestHash, userId });
    if (replay) return replay;

    await lockMedia(client);
    const state = await lockState(client);
    if (Number(state.revision) !== expected) {
      const body = conflictBody(state, expected);
      await completeOperation(client, { operationId, status: 409, body, versionId: null });
      return { httpStatus: 409, body };
    }

    const currentDraftRevision = Number(state.draft_revision);
    let hasDraft = await draftExists(client);
    if (draftRevision !== undefined &&
        (draftRevision > currentDraftRevision || (!hasDraft && draftRevision !== currentDraftRevision))) {
      return draftConflict(client, state, draftRevision, operationId);
    }

    await validateDocumentMedia(client, content);
    await writeDocument(client, content);
    const document = await documentFromDb(client);
    await validateDocumentMedia(client, document);
    const checksum = checksumOf(document);
    const versionNo = Number(state.revision) + 1;

    const inserted = await client.query(
      `insert into content_versions
         (version_no, document, checksum, reason, base_version_id, created_by)
       values ($1, $2::jsonb, $3, $4, $5, $6)
       returning id, created_at`,
      [versionNo, JSON.stringify(document), checksum, reason, state.published_version_id, userId || null]
    );
    const versionId = inserted.rows[0].id;
    await recordVersionReferences(client, versionId, document);
    const publishedAssets = await mediaService.markPublished(client, document);

    await client.query(
      `update site_state
          set published_version_id = $1, published_at = now(), published_by = $2,
              revision = $3, updated_at = now()
        where id = 1`,
      [versionId, userId || null, versionNo]
    );

    // Only consume the observed draft. Keep its token so an already queued
    // save based on it can still land as the next draft if publication wins.
    if (hasDraft && draftRevision === currentDraftRevision) {
      await clearDraftTx(client);
      hasDraft = false;
    }

    const body = {
      ok: true,
      content: document,
      revision: versionNo,
      versionId,
      versionNo,
      checksum,
      draftRevision: currentDraftRevision,
      hasDraft,
      savedAt: Date.now(),
      operationId
    };

    await audit(client, {
      userId,
      action: reason,
      entityType: 'content_version',
      entityId: versionId,
      operationId,
      detail: {
        versionNo,
        previousVersionId: state.published_version_id,
        checksum
      }
    });
    await completeOperation(client, { operationId, status: 200, body, versionId });
    return { httpStatus: 200, body, versionId, publishedAssets };
  });

  if (outcome.httpStatus === 200) {
    invalidate();
    await mediaService.materializePublished(outcome.publishedAssets);
  }
  return outcome;
}

async function restoreVersion(opts) {
  const { versionId, expectedRevision, userId, operationId, requestHash } = opts;
  const expected = Number(expectedRevision);
  if (!Number.isInteger(expected) || expected < 0) {
    throw db.httpError(400, 'invalid_revision', 'expectedRevision مطلوب');
  }
  if (!UUID_RE.test(versionId)) throw db.httpError(400, 'invalid_version', 'معرّف النسخة غير صالح');

  const outcome = await db.withTransaction(async client => {
    const replay = await beginOperation(client, { operationId, operationType: 'restore', requestHash, userId });
    if (replay) return replay;

    await lockMedia(client);
    const state = await lockState(client);
    if (Number(state.revision) !== expected) {
      const body = conflictBody(state, expected);
      await completeOperation(client, { operationId, status: 409, body, versionId: null });
      return { httpStatus: 409, body };
    }

    const target = await client.query('select id, document, checksum from content_versions where id = $1', [versionId]);
    if (!target.rowCount) throw db.httpError(404, 'version_not_found', 'النسخة غير موجودة');

    await validateDocumentMedia(client, target.rows[0].document);
    await writeDocument(client, target.rows[0].document);
    const document = await documentFromDb(client);
    await validateDocumentMedia(client, document);
    const checksum = checksumOf(document);
    const versionNo = Number(state.revision) + 1;

    const inserted = await client.query(
      `insert into content_versions
         (version_no, document, checksum, reason, base_version_id, restored_from_id, created_by)
       values ($1, $2::jsonb, $3, 'restore', $4, $5, $6)
       returning id`,
      [versionNo, JSON.stringify(document), checksum, state.published_version_id, versionId, userId || null]
    );
    const newVersionId = inserted.rows[0].id;
    await recordVersionReferences(client, newVersionId, document);
    const publishedAssets = await mediaService.markPublished(client, document);

    await client.query(
      `update site_state
          set published_version_id = $1, published_at = now(), published_by = $2,
              revision = $3, updated_at = now()
        where id = 1`,
      [newVersionId, userId || null, versionNo]
    );

    const body = {
      ok: true,
      content: document,
      revision: versionNo,
      versionId: newVersionId,
      versionNo,
      restoredFrom: versionId,
      checksum,
      savedAt: Date.now(),
      operationId
    };

    await audit(client, {
      userId,
      action: 'restore',
      entityType: 'content_version',
      entityId: newVersionId,
      operationId,
      detail: { versionNo, restoredFrom: versionId, previousVersionId: state.published_version_id }
    });
    await completeOperation(client, { operationId, status: 200, body, versionId: newVersionId });
    return { httpStatus: 200, body, versionId: newVersionId, publishedAssets };
  });

  if (outcome.httpStatus === 200) {
    invalidate();
    await mediaService.materializePublished(outcome.publishedAssets);
  }
  return outcome;
}

async function initialImport(opts, transactionClient) {
  const { content, userId, operationId, requestHash } = opts;
  assertDocument(content);
  async function run(client) {
    const replay = await beginOperation(client, { operationId, operationType: 'import', requestHash, userId });
    if (replay) return replay;

    await lockMedia(client);
    const state = await lockState(client);
    const existing = await client.query('select count(*)::int as n from content_versions');
    if (Number(state.revision) !== 0 || existing.rows[0].n !== 0) {
      throw db.httpError(409, 'already_initialized', 'قاعدة البيانات تحتوي على نسخ بالفعل');
    }

    await validateDocumentMedia(client, content);
    await writeDocument(client, content);
    const document = await documentFromDb(client);
    await validateDocumentMedia(client, document);
    const checksum = checksumOf(document);
    const inserted = await client.query(
      `insert into content_versions (version_no, document, checksum, reason, created_by)
       values (1, $1::jsonb, $2, 'initial', $3)
       returning id`,
      [JSON.stringify(document), checksum, userId || null]
    );
    const versionId = inserted.rows[0].id;
    await recordVersionReferences(client, versionId, document);
    const publishedAssets = await mediaService.markPublished(client, document);
    await client.query(
      `update site_state
          set published_version_id = $1, published_at = now(), published_by = $2,
              revision = 1, updated_at = now()
        where id = 1`,
      [versionId, userId || null]
    );
    const body = {
      ok: true,
      content: document,
      revision: 1,
      versionId,
      versionNo: 1,
      checksum,
      savedAt: Date.now(),
      operationId
    };
    await audit(client, {
      userId, action: 'import', entityType: 'content_version', entityId: versionId,
      operationId, detail: { versionNo: 1, checksum, initial: true }
    });
    await completeOperation(client, { operationId, status: 200, body, versionId });
    return { httpStatus: 200, body, versionId, publishedAssets };
  }
  // The bootstrap caller owns the transaction and imports only built-in
  // assets. Other callers retain post-commit publication reconciliation.
  if (transactionClient) return run(transactionClient);
  const outcome = await db.withTransaction(run);
  if (outcome.httpStatus === 200) {
    invalidate();
    await mediaService.materializePublished(outcome.publishedAssets);
  }
  return outcome;
}

async function listVersions({ limit, historyOnly, before }) {
  const cursor = before === null ? null : Number(before);
  if (cursor !== null && (!Number.isSafeInteger(cursor) || cursor < 1)) {
    throw db.httpError(400, 'invalid_cursor', 'مؤشر سجل النسخ غير صالح');
  }
  const pageSize = Math.max(1, Math.min(Math.floor(Number(limit) || 100), 500));
  // The count used for confirmation and the page must describe the same
  // committed state, including when the history is empty or paginated.
  const r = await db.query(
    `select s.revision, s.published_version_id, active.version_no as published_no, s.published_at,
            (select count(*) from content_versions where id is distinct from s.published_version_id) as history_count,
            page.*
       from site_state s
       left join content_versions active on active.id = s.published_version_id
       left join lateral (
         select v.id, v.version_no, v.reason, v.created_at, v.restored_from_id, v.base_version_id,
                v.checksum, octet_length(v.document::text) as size_bytes,
                coalesce(nullif(u.display_name, ''), u.email, '') as created_by
           from content_versions v
           left join app_users u on u.id = v.created_by
          where (not $2::boolean or v.id is distinct from s.published_version_id)
            and ($3::bigint is null or v.version_no < $3)
          order by v.version_no desc
          limit $1
       ) page on true
      where s.id = 1
      order by page.version_no desc`,
    [pageSize + 1, !!historyOnly, cursor]
  );
  if (!r.rowCount) throw db.httpError(503, 'state_missing', 'حالة النشر غير مهيأة');
  const state = r.rows[0];
  const items = r.rows.filter(row => row.id).slice(0, pageSize).map(row => ({
    id: row.id,
    versionNo: Number(row.version_no),
    reason: row.reason,
    createdAt: row.created_at,
    restoredFromId: row.restored_from_id,
    baseVersionId: row.base_version_id,
    checksum: row.checksum,
    sizeBytes: Number(row.size_bytes),
    createdBy: row.created_by
  }));
  return {
    items,
    publishedRevision: Number(state.revision),
    historicalCount: Number(state.history_count),
    published: state.published_version_id ? {
      id: state.published_version_id, versionNo: Number(state.published_no), publishedAt: state.published_at
    } : null,
    nextBefore: r.rowCount > pageSize ? items[items.length - 1].versionNo : null
  };
}

async function deleteVersions(opts) {
  const { versionId, expectedRevision, expectedCount, confirmation, userId, operationId, requestHash } = opts;
  const single = versionId !== undefined;
  const operationType = single ? 'version_delete' : 'history_clear';
  if (single) {
    if (!UUID_RE.test(versionId)) throw db.httpError(400, 'invalid_version', 'معرّف النسخة غير صالح');
  } else if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 ||
             !Number.isSafeInteger(expectedCount) || expectedCount < 0 || confirmation !== 'مسح ' + expectedCount) {
    throw db.httpError(400, 'invalid_history_confirmation', 'تأكيد المسح وعدد النسخ ومراجعة النشر مطلوبة');
  }

  return db.withTransaction(async client => {
    const replay = await beginOperation(client, { operationId, operationType, requestHash, userId });
    if (replay) return replay;

    // Publication, restore, drafts and media trash take these locks in the
    // same order. No other writer can change the target set while we delete.
    await lockMedia(client);
    const state = await lockState(client);
    const publishedRevision = Number(state.revision);
    const finish = async (httpStatus, body) => {
      await completeOperation(client, { operationId, status: httpStatus, body });
      return { httpStatus, body };
    };
    if (single && versionId === state.published_version_id) {
      return finish(409, { code: 'published_version_protected', error: 'لا يمكن حذف النسخة المنشورة' });
    }
    if (!single) {
      const current = await client.query(
        'select count(*) as n from content_versions where id is distinct from $1::uuid', [state.published_version_id]
      );
      const historicalCount = Number(current.rows[0].n);
      // Publishing/restore advances the revision; a deletion only reduces the
      // count. Together these detect any change since this set was confirmed.
      if (expectedRevision !== publishedRevision || expectedCount !== historicalCount) {
        return finish(409, {
          code: 'history_conflict',
          error: 'تغيّر سجل الاستعادة. راجع العدد الحالي وأكّد المسح من جديد.',
          publishedRevision,
          historicalCount
        });
      }
    }

    await client.query("select set_config('samar.history_delete', 'on', true)");
    const { rows: deleted } = await client.query(
      `delete from content_versions
        where id is distinct from $1::uuid and ($2::uuid is null or id = $2)
        returning id, version_no`,
      [state.published_version_id, single ? versionId : null]
    );
    if (single && !deleted.length) {
      return finish(404, { code: 'version_not_found', error: 'النسخة غير موجودة' });
    }

    if (deleted.length) {
      const ids = deleted.map(row => row.id);
      await client.query(
        "delete from media_references where source_type = 'content_version' and source_id = any($1::uuid[])", [ids]
      );
      await client.query(
        "delete from media_reference_scans where source_type = 'content_version' and source_id = any($1::uuid[])", [ids]
      );
      // Old successful writes (including discard) cached a published document
      // in the ledger. Keep receipt metadata and request binding, erase that copy.
      await client.query(
        `update operations
            set http_status = 410,
                result = (result - 'content' - 'ok') ||
                         jsonb_build_object('code', 'version_deleted', 'error', $3::text)
          where result ? 'content' and (
            version_id = any($1::uuid[]) or
            (operation_type = 'draft_discard' and result->>'publishedRevision' = any($2::text[]))
          )`,
        [ids, deleted.map(row => row.version_no), 'حُذفت النسخة المرتبطة بهذه العملية من سجل الاستعادة']
      );
    }
    const detail = { deletedCount: deleted.length, publishedRevision };
    if (single) detail.versionNo = Number(deleted[0].version_no);
    await audit(client, {
      userId, action: operationType, entityType: 'content_version', entityId: single ? versionId : null,
      operationId, detail
    });
    return finish(200, { ok: true, operationId, ...detail });
  });
}

async function getVersion(versionId) {
  if (!UUID_RE.test(versionId)) return null;
  const r = await db.query(
    `select id, version_no, document, reason, checksum, created_at
       from content_versions where id = $1`,
    [versionId]
  );
  if (!r.rowCount) return null;
  return r.rows[0];
}

async function listOperations(limit) {
  const r = await db.query(
    `select operation_id, operation_type, status, http_status, version_id,
            created_at, completed_at, result
       from operations order by created_at desc limit $1`,
    [Math.min(Number(limit) || 100, 500)]
  );
  return r.rows;
}

async function currentRevision() {
  const r = await db.query('select revision from site_state where id = 1');
  return r.rowCount ? Number(r.rows[0].revision) : 0;
}

module.exports = {
  assertDocument,
  writeDocument,
  documentFromDb,
  checksumOf,
  getPublished,
  invalidate,
  getDraft,
  saveDraft,
  discardDraft,
  publishDocument,
  restoreVersion,
  initialImport,
  listVersions,
  deleteVersions,
  getVersion,
  listOperations,
  currentRevision,
  priceText,
  /* shared operation ledger + audit helpers (also used by site-status.js) */
  beginOperation,
  completeOperation,
  audit
};
