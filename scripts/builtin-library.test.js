'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const lib = require('../src/media/builtin-library');

const a = '/assets/img/espresso.jpg';
const b = '/assets/img/latte.jpg';
const upload = '/uploads/latte.jpg';
const catalog = [
  { builtin: true, url: a, published: true, used: 2, draft: true },
  { builtin: true, url: b },
  { builtin: false, url: upload }
];
function batch(urls, expectedRevision = 0, action = 'trash', actor = 'owner') {
  return lib.request(action, { urls, expectedRevision, operationId: 'example-12345' }, actor);
}

test('single removal does not alter the original, references or uploads', () => {
  const before = structuredClone(catalog);
  const state = lib.change(catalog, lib.empty(), batch([a]));
  const { items, trash } = lib.list(catalog, state);
  assert.deepEqual(items.map(i => i.url), [b, upload]);
  assert.deepEqual(trash, [{ ...catalog[0], status: 'trashed' }]);
  assert.deepEqual(catalog, before);
});

test('bulk removal, fresh listing, and restoration preserve order', () => {
  const state = lib.change(catalog, lib.empty(), batch([b, a]));
  assert.deepEqual(lib.list(catalog, JSON.parse(JSON.stringify(state))).items, [catalog[2]]);
  const next = lib.change(catalog, state, batch([a], 1, 'restore'));
  assert.deepEqual(lib.list(catalog, next).items, [catalog[0], catalog[2]]);
  assert.equal(next.builtinRevision, 2);
});

test('reject invalid batches before making any changes', () => {
  for (const urls of [[], [a, a], [upload], [a, '/assets/img/../logo.jpg'], ['/assets/img/private/a.jpg']]) {
    assert.throws(() => batch(urls), { status: 400 });
  }
  assert.throws(() => batch([b], 0, 'purge'), { status: 400 });
  const state = lib.empty();
  assert.throws(() => lib.change(catalog, state, batch([a, '/assets/img/missing.jpg'])), { status: 409 });
  assert.deepEqual(state, lib.empty());
});

test('stale or mixed-state requests cannot partially modify the catalog', () => {
  const state = lib.change(catalog, lib.empty(), batch([a]));
  assert.throws(() => lib.change(catalog, state, batch([b])), { status: 409 });
  assert.throws(() => lib.change(catalog, state, batch([b, a], 1)), { status: 409 });
  assert.throws(() => lib.change(catalog, state, batch([b, a], 1, 'restore')), { status: 409 });
  assert.deepEqual(state.builtinTrash, [a]);
});

test('request fingerprints bind user, action, selection and revision', () => {
  const hash = batch([a,b]).requestHash;
  assert.equal(batch([b,a]).requestHash, hash);
  for (const other of [batch([a]), batch([a,b], 1), batch([a,b], 0, 'restore'), batch([a,b], 0, 'trash', 'editor')]) {
    assert.notEqual(other.requestHash, hash);
  }
});
