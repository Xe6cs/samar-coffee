/* Storage key validation shared by every driver. Keys are single path
   segments: no slashes, no traversal, no leading dot. Container names decide
   whether an object is public, private, staged or trashed. */
'use strict';

function safeKey(key) {
  const value = String(key || '');
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,160}$/.test(value) || value.includes('..')) {
    const err = new Error('مفتاح تخزين غير صالح');
    err.status = 400;
    err.code = 'invalid_storage_key';
    throw err;
  }
  return value;
}

function storageError(message, code, status) {
  return Object.assign(new Error(message), { status: status || 502, code: code || 'storage_error' });
}

module.exports = { safeKey, storageError };
