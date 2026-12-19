'use strict';

// Bundled images are immutable deployment assets. Only their membership in
// the library changes. Never dereference a client-supplied path on disk.
const db = require('../db');
const { BUILTIN_URL } = require('./refs');

function empty() {
  return { builtinRevision: 0, builtinTrash: [] };
}

function list(items, state) {
  const hidden = new Set(state.builtinTrash);
  const out = { builtinRevision: state.builtinRevision, items: [], trash: [] };
  for (const item of items) {
    if (item.builtin && hidden.has(item.url)) out.trash.push({ ...item, status: 'trashed' });
    else out.items.push(item);
  }
  return out;
}

function request(action, input, userId) {
  const { urls, expectedRevision, operationId } = input || {};
  if (!['trash', 'restore'].includes(action) || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0 ||
      typeof operationId !== 'string' || !/^[A-Za-z0-9._:-]{8,120}$/.test(operationId) ||
      !Array.isArray(urls) || !urls.length || urls.length > 256 || new Set(urls).size !== urls.length ||
      urls.some(url => typeof url !== 'string' || !BUILTIN_URL.test(url))) {
    throw db.httpError(400, 'invalid_builtin_selection', 'حدّد صوراً أصلية من المكتبة');
  }
  const batch = { action, expectedRevision, urls: urls.slice().sort(), userId };
  return { ...batch, operationId, requestHash: db.sha256({ type: 'builtin-library', ...batch }) };
}

function change(items, state, batch) {
  const allowed = new Set(items.filter(it => it.builtin).map(it => it.url));
  const hidden = new Set(state.builtinTrash);
  const trash = batch.action === 'trash';
  if (state.builtinRevision !== batch.expectedRevision ||
      batch.urls.some(url => !allowed.has(url) || hidden.has(url) === trash)) {
    throw db.httpError(409, 'builtin_conflict', 'تغيّرت مكتبة الصور. راجع التحديد وأعد المحاولة.');
  }
  for (const url of batch.urls) {
    if (trash) hidden.add(url);
    else hidden.delete(url);
  }
  return { ok: true, operationId: batch.operationId, count: batch.urls.length,
    builtinRevision: state.builtinRevision + 1, builtinTrash: Array.from(hidden).sort() };
}

module.exports = { empty, list, request, change };
