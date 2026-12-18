/* Collects image references from a content document.
   Two kinds of references exist:
     - legacy text paths: any string that looks like /uploads/<key>
     - stable ids: any key named imageId whose value is a UUID
   Built-in theme images (/assets/img/...) are recorded with asset_id null and
   are never managed or deleted by the library. */
'use strict';

const UPLOAD_URL = /^\/uploads\/[A-Za-z0-9][A-Za-z0-9._-]*$/;
const BUILTIN_URL = /^\/assets\/img\/[A-Za-z0-9][A-Za-z0-9._-]*$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function pushUrl(value, path, refs) {
  if (typeof value !== 'string') return;
  if (UPLOAD_URL.test(value)) refs.push({ path, url: value, builtin: false });
  else if (BUILTIN_URL.test(value)) refs.push({ path, url: value, builtin: true });
}

function collectRefs(document) {
  const refs = [];
  const ids = [];
  const walk = (value, path) => {
    if (typeof value === 'string') { pushUrl(value, path, refs); return; }
    if (Array.isArray(value)) {
      value.forEach((item, i) => walk(item, path + '[' + i + ']'));
      return;
    }
    if (!value || typeof value !== 'object') return;
    for (const key of Object.keys(value)) {
      const childPath = path ? path + '.' + key : key;
      if (key === 'imageId' && typeof value[key] === 'string' && UUID.test(value[key])) {
        ids.push({ path: childPath, id: value[key].toLowerCase() });
      }
      walk(value[key], childPath);
    }
  };
  walk(document, '');
  const seen = new Set();
  const uniqueRefs = refs.filter(r => {
    const k = r.path + '\u0000' + r.url;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const seenIds = new Set();
  const uniqueIds = ids.filter(r => {
    const k = r.path + '\u0000' + r.id;
    if (seenIds.has(k)) return false;
    seenIds.add(k);
    return true;
  });
  return { refs: uniqueRefs, ids: uniqueIds };
}

function uploadUrls(document) {
  return Array.from(new Set(collectRefs(document).refs.filter(r => !r.builtin).map(r => r.url)));
}

module.exports = { collectRefs, uploadUrls, UPLOAD_URL, BUILTIN_URL };
