/* Schema upgrade check for maintenance status. Applies the schema to an empty
   database, simulates an installation created before the feature and verifies
   that applying the schema again adds a running status row and extends the
   operation whitelist without touching existing data. */
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('pg');

const schema = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');

async function apply(labelled) {
  console.log('APPLY ' + labelled);
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try { await client.query(schema); } finally { await client.end(); }
}
async function q(text, params) {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try { return await client.query(text, params); } finally { await client.end(); }
}
async function operationDef() {
  const r = await q(`select pg_get_constraintdef(oid) as def from pg_constraint
                      where conrelid = 'operations'::regclass and conname = 'operations_operation_type_check'`);
  return r.rows[0].def;
}
async function statusRow() {
  const r = await q('select status, message, revision from site_status where id = 1');
  return r.rows[0];
}

async function main() {
  require('../src/db').requireLocalDatabase();
  assert(process.env.DATABASE_URL, 'DATABASE_URL required');
  const url = new URL(process.env.DATABASE_URL);
  const name = decodeURIComponent(url.pathname).replace(/^\//, '');
  assert.notEqual(name, 'samar_local');
  assert(/maintenance_upgrade_test$/.test(name), 'refusing to run against ' + name);

  await apply('empty database');
  let row = await statusRow();
  assert.deepEqual(row, { status: 'running', message: null, revision: '0' }, 'existing sites default to running at revision 0');
  let def = await operationDef();
  assert.match(def, /site_stop/);
  assert.match(def, /site_start/);
  console.log('PASS fresh schema creates a running site_status row and the status operation types');

  // Simulate a database from before maintenance mode (and before history clear).
  await q('drop table site_status');
  await q('alter table operations drop constraint operations_operation_type_check');
  await q(`alter table operations add constraint operations_operation_type_check
           check (operation_type in ('publish', 'restore', 'import', 'reset', 'draft_save', 'draft_discard', 'version_delete'))`);
  await q("update site_state set revision = 9, draft_revision = 4 where id = 1");
  await apply('pre-maintenance installation');
  row = await statusRow();
  assert.deepEqual(row, { status: 'running', message: null, revision: '0' });
  def = await operationDef();
  assert.match(def, /history_clear/);
  assert.match(def, /site_stop/);
  assert.match(def, /site_start/);
  const state = await q('select revision, draft_revision from site_state where id = 1');
  assert.equal(Number(state.rows[0].revision), 9, 'content revision is preserved');
  assert.equal(Number(state.rows[0].draft_revision), 4, 'draft revision is preserved');
  console.log('PASS pre-maintenance database gains a running row; status operations and history_clear are added; content revisions untouched');

  await q("update site_status set status='stopped', message=$1, revision=7 where id=1", ['اختبار ترقية']);
  await apply('second run');
  row = await statusRow();
  assert.deepEqual(row, { status: 'stopped', message: 'اختبار ترقية', revision: '7' }, 'reapplying the schema must not reset status');
  console.log('PASS reapplying the schema preserves stopped status, message and revision');

  let rejected = false;
  try { await q("update site_status set message = repeat('x', 301) where id=1"); }
  catch (e) { rejected = e.code === '23514'; }
  assert.equal(rejected, true, 'the 300-char message constraint is enforced');
  await q("update site_status set message = null where id=1");
  console.log('PASS the database rejects owner messages longer than 300 characters');

  console.log('\nRESULT 4 passed, 0 failed');
}

main().catch(err => { console.error('FAIL ' + ((err && err.stack) || err)); process.exit(1); });
