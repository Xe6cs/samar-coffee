/* Server-side validation and reference snapshots for images embedded in a
   content document. Draft saves, publishing and image removal use the same
   media advisory lock. */
'use strict';

const db = require('../db');
const { collectRefs } = require('./refs');
const { storage } = require('./storage');

const MEDIA_LOCK = 'samar-media-reference-lock';

async function lockMedia(client) {
  await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [MEDIA_LOCK]);
}

async function lookupAssets(client, urls, ids) {
  const byUrl = new Map();
  const byId = new Map();
  if (urls.length) {
    const r = await client.query(
      'select id, url, storage_key, status, published_at from media_assets where url = any($1::text[])',
      [urls]
    );
    for (const row of r.rows) byUrl.set(row.url, row);
  }
  if (ids.length) {
    const r = await client.query(
      'select id, url, storage_key, status, published_at from media_assets where id = any($1::uuid[])',
      [ids]
    );
    for (const row of r.rows) byId.set(String(row.id), row);
  }
  return { byUrl, byId };
}

/* Throws 422 image_unavailable when a document points at a managed image
   that is missing from the library, trashed, or absent from storage. */
async function validateDocumentMedia(client, document) {
  const collected = collectRefs(document);
  const urls = Array.from(new Set(collected.refs.filter(r => !r.builtin).map(r => r.url)));
  const ids = Array.from(new Set(collected.ids.map(r => r.id)));
  const { byUrl, byId } = await lookupAssets(client, urls, ids);

  const problems = [];
  const st = storage();
  const bytesExist = async asset => {
    if (await st.exists('public', asset.storage_key)) return true;
    if (await st.exists('private', asset.storage_key)) return true;
    return false;
  };
  for (const url of urls) {
    const asset = byUrl.get(url);
    if (!asset) { problems.push({ url, reason: 'not_found' }); continue; }
    if (asset.status !== 'active') { problems.push({ url, reason: 'not_active', status: asset.status }); continue; }
    if (!await bytesExist(asset)) { problems.push({ url, reason: 'missing_bytes' }); }
  }
  for (const id of ids) {
    const asset = byId.get(id);
    if (!asset) { problems.push({ imageId: id, reason: 'not_found' }); continue; }
    if (asset.status !== 'active') { problems.push({ imageId: id, reason: 'not_active', status: asset.status }); continue; }
    if (!await bytesExist(asset)) { problems.push({ imageId: id, reason: 'missing_bytes' }); }
  }
  if (problems.length) {
    throw db.httpError(422, 'image_unavailable',
      'إحدى الصور غير متاحة (محذوفة أو في سلة المهملات أو مفقودة من التخزين)', { details: problems });
  }
  return { collected, byUrl, byId };
}

/* Rebuilds reference rows for a version or the live draft. Called in the same
   transaction that writes the document, so a saved draft can never exist
   without its protection rows (and vice versa). */
async function recordReferences(client, sourceType, sourceId, document) {
  await client.query('delete from media_references where source_type = $1 and source_id = $2', [sourceType, sourceId]);
  const collected = collectRefs(document);
  const urls = Array.from(new Set(collected.refs.map(r => r.url)));
  const ids = Array.from(new Set(collected.ids.map(r => r.id)));
  const { byUrl, byId } = await lookupAssets(client, urls, ids);
  for (const ref of collected.refs) {
    const asset = ref.builtin ? null : byUrl.get(ref.url);
    await client.query(
      `insert into media_references (asset_id, source_type, source_id, path, url)
       values ($1, $2, $3, $4, $5)
       on conflict (source_type, source_id, path) do update set url = excluded.url, asset_id = excluded.asset_id`,
      [asset ? asset.id : null, sourceType, sourceId, ref.path, ref.url]
    );
  }
  /* Stable-id references protect an asset even if a legacy URL string is
     missing or was rewritten. The stored url is the asset's canonical URL. */
  for (const idRef of collected.ids) {
    const asset = byId.get(idRef.id);
    if (!asset) continue;
    await client.query(
      `insert into media_references (asset_id, source_type, source_id, path, url)
       values ($1, $2, $3, $4, $5)
       on conflict (source_type, source_id, path) do update set url = excluded.url, asset_id = excluded.asset_id`,
      [asset.id, sourceType, sourceId, idRef.path, asset.url]
    );
  }
  if (sourceType === 'content_version') {
    await client.query(
      `insert into media_reference_scans (source_type, source_id)
       values ('content_version', $1)
       on conflict (source_type, source_id) do update set scanned_at = now()`,
      [sourceId]
    );
  }
  return collected.refs.length + collected.ids.length;
}

async function recordVersionReferences(client, versionId, document) {
  return recordReferences(client, 'content_version', versionId, document);
}

module.exports = { lockMedia, validateDocumentMedia, recordReferences, recordVersionReferences, MEDIA_LOCK };
