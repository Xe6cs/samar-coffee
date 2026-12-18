'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { Client } = require('pg');

const endpoint = new URL('postgres://postgres@127.0.0.1:55442/postgres');
const clients = [];
let passed = 0;
function pass(label) { passed++; console.log('PASS ' + label); }

async function connect(user) {
  const target = new URL(endpoint);
  target.username = user;
  const c = new Client({ connectionString: target.href });
  clients.push(c);
  await c.connect();
  return c;
}

async function main() {
  const control = await connect('postgres');
  const version = Number((await control.query('show server_version_num')).rows[0].server_version_num);
  assert(version >= 170000 && version < 180000);
  const roleNames = ['samar_migrator', 'samar_web', 'samar_admin', 'samar_worker'];
  const countRoles = async () => (await control.query('select rolname from pg_roles where rolname = any($1)', [roleNames])).rowCount;
  assert.equal(await countRoles(), 0, 'use a disposable cluster without existing Samar roles');
  const name = 'samar_precloud_limited_' + randomBytes(4).toString('hex');
  await control.query('create database ' + name);
  await control.query('create role precloud_executor login createrole nosuperuser nocreatedb noreplication nobypassrls');
  await control.query('grant create on database ' + name + ' to precloud_executor');
  endpoint.pathname = '/' + name;
  const executor = await connect('precloud_executor');
  const observer = await connect('postgres');
  await observer.query('create role anon nologin; create role authenticated nologin');
  await executor.query(`create schema supabase_migrations;
    create table supabase_migrations.schema_migrations(version text primary key, name text, statements text[])`);
  const manifest = ['20261214173402_samar_schema.sql', '20261214173426_samar_runtime_access.sql'];
  const sql = await Promise.all(manifest.map(f => fs.readFile(path.join(__dirname, '..', 'supabase', 'migrations', f), 'utf8')));
  const { rows: [attrs] } = await executor.query(`select rolsuper, rolcreaterole, rolcreatedb, rolbypassrls, rolreplication,
    has_database_privilege(current_user, current_database(), 'CREATE') as db_create
    from pg_roles where rolname = current_user`);
  assert.deepEqual(attrs, { rolsuper: false, rolcreaterole: true, rolcreatedb: false,
    rolbypassrls: false, rolreplication: false, db_create: true });
  console.log('EXECUTOR ' + JSON.stringify(attrs));

  // Model CLI ExecBatch: all SQL and the appended history INSERT are in the
  // same transaction, with history written as the executor (not schema owner).
  async function apply(i, failure) {
    const [migrationVersion, ...parts] = manifest[i].slice(0, -4).split('_');
    await executor.query('begin');
    try {
      await executor.query(sql[i]);
      if (failure === 'ddl') await executor.query('select 1/0');
      await executor.query(`insert into supabase_migrations.schema_migrations(version, name, statements) values ($1,$2,$3)`,
        [failure === 'ledger' ? null : migrationVersion, parts.join('_'), [sql[i]]]);
      await executor.query('commit');
    } catch (error) {
      await executor.query('rollback');
      throw error;
    }
  }
  async function ledger() {
    return (await executor.query('select version from supabase_migrations.schema_migrations order by version')).rows.map(row => row.version);
  }
  async function grants() {
    return (await observer.query(`select has_schema_privilege('samar_web','samar','USAGE') as web,
      has_schema_privilege('samar_admin','samar','USAGE') as admin,
      has_schema_privilege('samar_worker','samar','USAGE') as worker`)).rows[0];
  }
  await assert.rejects(apply(0, 'ddl'), { code: '22012' });
  await assert.rejects(apply(0, 'ledger'), { code: '23502' });
  assert.deepEqual(await ledger(), []);
  assert.equal(await countRoles(), 0);
  assert.equal((await observer.query("select to_regnamespace('samar') as schema")).rows[0].schema, null);
  pass('first migration rolls back roles and schema on DDL or ledger failure');

  await apply(0);
  assert.deepEqual(await ledger(), ['20261214173402']);
  assert.equal(await countRoles(), 4);
  assert.deepEqual(await grants(), { web: false, admin: false, worker: false });
  const ownership = await observer.query(`select pg_get_userbyid(n.nspowner) as owner,
    (select count(*)::int from pg_class c where c.relnamespace=n.oid and c.relkind='r'
      and pg_get_userbyid(c.relowner)= 'samar_migrator' and c.relrowsecurity) as protected,
    (select count(*)::int from pg_roles where rolname=any($1) and not rolcanlogin) as no_login
    from pg_namespace n where n.nspname='samar'`, [roleNames]);
  assert.deepEqual(ownership.rows[0], { owner: 'samar_migrator', protected: 19, no_login: 4 });
  pass('limited executor creates roles and sets ownership; all 19 tables have RLS and no runtime access yet');

  await assert.rejects(apply(1, 'ledger'), { code: '23502' });
  assert.deepEqual(await ledger(), ['20261214173402']);
  assert.deepEqual(await grants(), { web: false, admin: false, worker: false });
  assert.equal((await observer.query("select count(*)::int as n from pg_policies where schemaname='samar'")).rows[0].n, 0);
  pass('failing the second history insert also rolls back operational grants and policies');

  await apply(1);
  assert.deepEqual(await ledger(), ['20261214173402', '20261214173426']);
  assert.deepEqual(await grants(), { web: true, admin: true, worker: true });
  const policy = await observer.query(`select count(*)::int as n from pg_policies where schemaname='samar'`);
  assert.equal(policy.rows[0].n, 28);
  assert.equal((await observer.query("select has_schema_privilege('anon','samar','USAGE') as exposed")).rows[0].exposed, false);
  assert.equal((await observer.query("select count(*)::int as n from pg_class where relnamespace='samar'::regnamespace and relkind='r' and relrowsecurity")).rows[0].n, 19);
  pass('retry of only the second migration records both versions and installs the expected protection');

  const inspection = await fs.readFile(path.join(__dirname, '..', 'db', 'cloud-inspect-read-only.sql'), 'utf8');
  const probe = await executor.query(inspection);
  const ledgerProbe = probe.find(result => result.fields.some(field => field.name === 'ledger_status'));
  assert.equal(ledgerProbe.rows[0].ledger_status, 'readable');
  assert.match(ledgerProbe.rows[0].recorded_versions, /20261214173426/);
  const empty = await control.query(inspection);
  assert.equal(empty.find(r => r.fields.some(field => field.name === 'ledger_status')).rows[0].ledger_status, 'absent');
  pass('read-only inspection correctly reports present versions and a missing ledger');

  // The catalog query informs review; its FK results are not an assertion
  // about what the hosted Advisor considers redundant or unused.
  const advisorSql = await fs.readFile(path.join(__dirname, '..', 'db', 'runtime-advisor-read-only.sql'), 'utf8');
  const advisor = await observer.query(advisorSql);
  const fk = advisor.find(result => result.fields.some(field => field.name === 'foreign_key'));
  assert(fk.rowCount > 0);
  const analytics = advisor.find(result => result.fields.some(field => field.name === 'admin_insert'));
  assert.deepEqual(analytics.rows[0], {
    web_insert: true, admin_insert: true, web_table_insert: false, admin_table_insert: false
  });
  console.log('ADVISOR ' + JSON.stringify({ fkWithoutLeadingBtree: fk.rowCount }));
  pass('read-only Advisor inventory returns FK candidates and confirms both analytics INSERT grants');
  console.log('DATABASE ' + name);
}

main().catch(err => {
  process.exitCode = 1;
  console.error(err.stack);
}).finally(async () => {
  await Promise.allSettled(clients.map(c => c.end()));
  console.log('SUMMARY ' + JSON.stringify({ passed, failed: process.exitCode ? 1 : 0 }));
});
