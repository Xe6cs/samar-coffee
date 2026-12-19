'use strict';

const assert = require('node:assert/strict');
const { randomUUID, randomBytes, createHash } = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { Client } = require('pg');

const ROOT = path.join(__dirname, '..');
const roles = { web: 'samar_web', admin: 'samar_admin', worker: 'samar_worker' };
const syntheticPassword = randomBytes(24).toString('base64url');
const ports = { web: 3504, admin: 3505 };
const children = [];
const connections = [];
const totals = { passed: 0, failed: 0 };

function pass(label) {
  totals.passed++;
  console.log('PASS ' + label);
}

function runtimeEnv(target, role, storage) {
  const url = new URL(target);
  url.username = roles[role];
  url.password = '';
  return { ...process.env, CONTENT_SOURCE: 'db', DATABASE_URL: url.href, SAMAR_DB_PROFILE: 'migration-test',
    SAMAR_DB_ROLE: role, MEDIA_STORAGE_DRIVER: 'simulator', MEDIA_SIM_ROOT: storage, PORT: String(ports[role] || 0) };
}

async function connect(url) {
  const client = new Client({ connectionString: url });
  connections.push(client);
  await client.connect();
  return client;
}

async function api(role, route, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await fetch(`http://127.0.0.1:${ports[role]}${route}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(6000)
  });
  const text = await res.text();
  return { status: res.status, text, body: res.headers.get('content-type')?.includes('application/json') ? JSON.parse(text) : null };
}

async function start(role, env, cwd = ROOT) {
  const child = spawn(process.execPath, ['server.js'], { cwd, env, stdio: 'ignore' });
  children.push(child);
  for (let i = 0; i < 50; i++) {
    if (child.exitCode !== null) break;
    const result = await api(role, '/api/health').catch(() => null);
    if (result?.status === 200 && result.body.environment === 'cloud') return result.body;
    await delay(100);
  }
  throw new Error(`HTTP startup failed for ${role}`);
}

async function login(role) {
  const result = await api('admin', '/api/auth/login', {
    method: 'POST', body: { email: `${role}@migration.invalid`, password: syntheticPassword }
  });
  assert.equal(result.status, 200, `login ${role}`);
  assert.equal(result.body.user.role, role);
  return result.body.token;
}

async function compareSchema(legacy, cloud) {
  const queries = [
    `select table_name, column_name, data_type, udt_name, column_default, is_nullable, is_identity
       from information_schema.columns where table_schema = $1 and table_name <> 'db_meta'
      order by table_name, column_name`,
    `select t.relname, c.conname, pg_get_constraintdef(c.oid) as definition
       from pg_constraint c join pg_class t on t.oid = c.conrelid
      where t.relnamespace = $1::regnamespace and t.relname <> 'db_meta' order by 1, 2`,
    `select tablename, indexname, indexdef from pg_indexes where schemaname = $1 order by 1, 2`
  ];
  for (const sql of queries) {
    const local = (await legacy.query(sql, ['public'])).rows;
    const remote = (await cloud.query(sql, ['samar'])).rows;
    const normalize = rows => JSON.parse(JSON.stringify(rows).replace(/\b(?:public|samar)\./g, ''));
    assert.deepEqual(normalize(remote), normalize(local));
  }
}

async function main() {
  const endpoint = new URL(process.env.PG17_TEST_ADMIN_URL || 'postgres://postgres@127.0.0.1:55439/postgres');
  assert.equal(endpoint.hostname, '127.0.0.1');
  assert.equal(endpoint.port, '55439', 'use a dedicated disposable PG17 cluster on port 55439');
  assert.equal(endpoint.pathname, '/postgres');
  assert.equal(endpoint.search, '');
  assert.equal(endpoint.password, '');
  const ctl = await connect(endpoint.href);
  const ver = Number((await ctl.query('show server_version_num')).rows[0].server_version_num);
  assert(ver >= 170000 && ver < 180000, `expected PostgreSQL 17, found ${ver}`);
  const preflight = await ctl.query("select 1 from pg_roles where rolname like 'samar\\_%' escape '\\'");
  assert.equal(preflight.rowCount, 0, 'require a disposable cluster without existing Samar roles');
  const name = 'samar_migration_' + randomBytes(5).toString('hex');
  await ctl.query('create database ' + name);
  endpoint.pathname = '/' + name;
  const migration = await connect(endpoint.href);
  for (const role of ['anon', 'authenticated', 'service_role', 'authenticator']) {
    await migration.query(`create role ${role} nologin`);
  }
  const migrations = path.join(ROOT, 'supabase', 'migrations');
  const expectedSql = {
    '20261214173402_samar_schema.sql': 'b32364c00736c2aa7348063403cf3469b8b53a9351bc06b3c0ecb535760ddcc7',
    '20261214173426_samar_runtime_access.sql': 'b46c97854ceb93017b2afaa18b4b2baaf63209dd750294408ca63221465e0f60',
    '20261214184614_samar_published_reader.sql': 'c8bf4750467749517b60d49ad2e99640c59c6b67b5af6c6c0e6afde16d732774',
    '20261219175644_samar_security_mail.sql': '59f6d4812cfb083ea99b485207c0b1e90ec59c20b632e54cc0ecc684471f54f1',
    '20261219181950_samar_mail_probe.sql': 'dbdd9e251138b788bab74dc751e39719591f64c64558730b4ae30f3d2f51a348',
    '20261219224247_remove_samar_security_mail.sql': '919b0dedeeeb3f7667a490d4f3df3e42a6ecc388cadcb14fab3665d34a587cbc'
  };
  const migrationFiles = (await fs.readdir(migrations)).filter(file => file.endsWith('.sql')).sort();
  assert.deepEqual(migrationFiles, Object.keys(expectedSql));
  // Minimal provider fixtures for this disposable local database only.
  // The hosted project already has Auth, Storage, its reader and both buckets.
  const readerId = randomUUID();
  await migration.query(`create schema auth;
    create schema storage;
    create table auth.users (id uuid primary key, email text unique, role text,
      email_confirmed_at timestamptz, deleted_at timestamptz, banned_until timestamptz);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('fixture.reader_id', true), '')::uuid
    $$;
    create table storage.buckets(id text primary key, public boolean not null);
    insert into storage.buckets values ('samar-published',false),('samar-private',false);
    create table storage.objects(bucket_id text not null, name text not null);
    insert into storage.objects values ('samar-published','published.png'),('samar-private','draft.png');
    alter table storage.objects enable row level security;
    grant usage on schema auth,storage to anon,authenticated;
    grant select on storage.objects to anon,authenticated;`);
  await migration.query(`insert into auth.users(id,email,role,email_confirmed_at)
    values ($1,'samar-published-reader@storage.invalid','authenticated',now())`,[readerId]);
  await migration.query(`create schema supabase_migrations;
    create table supabase_migrations.schema_migrations(version text primary key)`);
  for (const file of migrationFiles) {
    const sql = await fs.readFile(path.join(migrations, file));
    assert.equal(createHash('sha256').update(sql).digest('hex'), expectedSql[file]);
    await migration.query('begin');
    try {
      await migration.query(sql.toString('utf8'));
      await migration.query('insert into supabase_migrations.schema_migrations values ($1)', [file.split('_')[0]]);
      await migration.query('commit');
    } catch (err) {
      await migration.query('rollback');
      throw err;
    }
  }
  const ledger = await migration.query('select version from supabase_migrations.schema_migrations order by version');
  assert.deepEqual(ledger.rows.map(row => row.version), migrationFiles.map(file => file.split('_')[0]));
  pass('all six migration IDs and SHA-256 digests match the hosted ledger');
  const alerts = await migration.query(`select
    to_regnamespace('samar_alerts') is null as removed,
    to_regprocedure('public.samar_mail_status()') is null as probe_removed,
    not exists (select from pg_trigger where tgname in
      ('security_login','security_action','security_analytics_clear')) as triggers_removed`);
  assert.deepEqual(alerts.rows, [{removed:true, probe_removed:true, triggers_removed:true}]);
  pass('mail queue, probe and notification triggers removed');
  await migration.query('begin');
  try {
    await migration.query("insert into storage.objects values ('samar-private','trash/fixture.png')");
    await migration.query('set local role anon');
    assert.equal((await migration.query('select * from storage.objects')).rowCount, 0);
    await migration.query('set local role authenticated');
    await migration.query("select set_config('fixture.reader_id',$1,true)",[randomUUID()]);
    assert.equal((await migration.query('select * from storage.objects')).rowCount, 0);
    await migration.query("select set_config('fixture.reader_id',$1,true)",[readerId]);
    assert.deepEqual((await migration.query('select * from storage.objects')).rows,
      [{bucket_id:'samar-published', name:'published.png'}]);
    const { rows } = await migration.query(`select cmd, roles::text as roles from pg_policies
      where schemaname='storage' and tablename='objects'`);
    assert.deepEqual(rows, [{cmd:'SELECT',roles:'{authenticated}'}]);
    for (const sql of [
      "insert into storage.objects values ('samar-published','new.png')",
      "update storage.objects set name='changed.png'",
      'delete from storage.objects'
    ]) {
      await migration.query('savepoint deny_write');
      await assert.rejects(migration.query(sql), { code: '42501' });
      await migration.query('rollback to savepoint deny_write');
      await migration.query('release savepoint deny_write');
    }

    // Also model a provider with generic authenticated DML grants. The
    // applied SELECT policy must not authorize a write even in that case.
    await migration.query('reset role; grant insert, update, delete on storage.objects to authenticated');
    await migration.query('set local role authenticated; savepoint no_insert_policy');
    await assert.rejects(migration.query("insert into storage.objects values ('samar-published','new.png')"), { code: '42501' });
    await migration.query('rollback to savepoint no_insert_policy');
    assert.equal((await migration.query("update storage.objects set name='changed.png'")).rowCount, 0);
    assert.equal((await migration.query('delete from storage.objects')).rowCount, 0);
    assert.deepEqual((await migration.query('select name from storage.objects')).rows, [{ name: 'published.png' }]);
  } finally {
    await migration.query('rollback');
  }
  pass('local Storage policy fixture: anonymous and unrelated users see no files, reader sees published only');
  pass('reader cannot insert, update or delete even with generic provider DML grants');
  const tables = await migration.query(`select count(*)::int as total, count(*) filter (where relrowsecurity)::int as rls
    from pg_class where relnamespace = 'samar'::regnamespace and relkind = 'r'`);
  assert.deepEqual(tables.rows[0], { total: 19, rls: 19 });
  assert.equal((await migration.query('select count(*)::int as total from samar.app_users')).rows[0].total, 0);
  assert.equal((await migration.query("select count(*)::int as total from pg_tables where schemaname = 'public'")).rows[0].total, 0);
  pass('PostgreSQL 17 migrations, 19 private tables with explicit RLS; no seed users or public tables');

  const legacyName = name + '_legacy';
  await ctl.query('create database ' + legacyName);
  const legacyTarget = new URL(endpoint);
  legacyTarget.pathname = '/' + legacyName;
  const legacy = await connect(legacyTarget.href);
  await legacy.query(await fs.readFile(path.join(ROOT, 'db', 'schema.sql'), 'utf8'));
  await compareSchema(legacy, migration);
  pass('columns, constraints and indexes match the local baseline apart from the intentional cloud identity');

  const access = await migration.query(`select count(*)::int as exposed
    from pg_roles where rolname in ('anon', 'authenticated', 'authenticator', 'service_role')
    and has_schema_privilege(oid, 'samar', 'USAGE')`);
  assert.equal(access.rows[0].exposed, 0);
  for (const role of Object.values(roles)) {
    await migration.query(`alter role ${role} login`);
  }
  const storage = await fs.mkdtemp(path.join(process.env.TEST_TEMP_ROOT || require('node:os').tmpdir(), 'samar-17-storage-'));
  const env = Object.fromEntries(Object.keys(roles).map(role => [role, runtimeEnv(endpoint, role, storage)]));
  env.admin.SAMAR_PUBLIC_ORIGIN = 'https://samar-public.fixture.invalid';
  const web = await connect(env.web.DATABASE_URL);
  const admin = await connect(env.admin.DATABASE_URL);
  const worker = await connect(env.worker.DATABASE_URL);
  const forbidden = [
    [web, 'select * from samar.app_users'],
    [web, 'select document from samar.content_drafts'],
    [web, 'select * from samar.analytics_events'],
    [web, "update samar.site_status set status = 'stopped'"],
    [web, 'select nextval(\'samar.audit_log_id_seq\')'],
    [admin, 'truncate samar.content_versions cascade'],
    [admin, 'drop table samar.media_assets'],
    [admin, "update samar.app_users set role = 'owner'"],
    [admin, 'delete from samar.audit_log'],
    [worker, 'select document from samar.content_versions'],
    [worker, 'delete from samar.media_assets'],
    [worker, "update samar.media_assets set published_at = now()"]
  ];
  for (const [client, sql] of forbidden) await assert.rejects(client.query(sql), { code: '42501' });
  pass('API roles have no schema access; visitor, admin and worker forbidden SQL denied');

  // These two temporary column grants are removed before the services start.
  const bootstrapGrants = [
    'insert (email,password_hash,display_name,role) on samar.app_users',
    'select (id) on samar.audit_log'
  ];
  for (const grant of bootstrapGrants) await migration.query(`grant ${grant} to samar_admin`);
  const source = require('../data/content.json');
  const sourceSha256 = require('../src/content-store').checksumOf(source);
  const instance = (await migration.query('select instance_id from samar.db_meta')).rows[0].instance_id;
  for (const role of Object.keys(roles)) {
    const probe = spawnSync(process.execPath, ['scripts/check-runtime-db.js', '--migration-test'], {
      cwd: ROOT, encoding: 'utf8', timeout: 10000,
      env: { ...env[role], SAMAR_EXPECTED_INSTANCE_ID: instance }
    });
    assert.equal(probe.status, 0, probe.stderr);
    assert.deepEqual(JSON.parse(probe.stdout), role === 'worker'
      ? { ok: true, role, pending: false } : { ok: true, role, revision: '0' });
  }
  pass('web, admin and worker pass the real read-only probe before publishing any content');
  const bootstrap = (overrides = {}) => spawnSync(process.execPath,
    ['scripts/bootstrap-cloud.js', '--migration-test'], {
      cwd: ROOT, encoding: 'utf8', timeout: 10000,
      env: { ...env.admin, SAMAR_BOOTSTRAP_INSTANCE_ID: instance,
        SAMAR_BOOTSTRAP_OWNER_EMAIL: 'owner@migration.invalid', SAMAR_BOOTSTRAP_OWNER_PASSWORD: syntheticPassword,
        SAMAR_BOOTSTRAP_SOURCE_SHA256: sourceSha256, ...overrides }
    });
  const before = { users: 0, versions: 0, receipts: 0, revision: 0 };
  const snapshot = async () => (await migration.query(`select
    (select count(*)::int from samar.app_users) as users,
    (select count(*)::int from samar.content_versions) as versions,
    (select count(*)::int from samar.operations) as receipts,
    (select revision::int from samar.site_state) as revision`)).rows[0];
  const mismatch = bootstrap({ SAMAR_BOOTSTRAP_SOURCE_SHA256: '0'.repeat(64) });
  assert.equal(mismatch.status, 1);
  assert.match(mismatch.stderr, /bootstrap_checksum/);
  const wrongInstance = bootstrap({ SAMAR_BOOTSTRAP_INSTANCE_ID: randomUUID() });
  assert.equal(wrongInstance.status, 1);
  assert.match(wrongInstance.stderr, /bootstrap_instance/);
  assert.deepEqual(await snapshot(), before);
  pass('bootstrap refuses a different source checksum or database instance with no side effects');

  const { rows: [settings] } = await migration.query('select data from samar.menu_settings where id=1');
  const existingSettings = { ...settings.data, fixture: true };
  await migration.query('update samar.menu_settings set data=$1 where id=1', [existingSettings]);
  const occupied = bootstrap();
  assert.equal(occupied.status, 1);
  assert.match(occupied.stderr, /bootstrap_not_empty/);
  assert.deepEqual((await migration.query('select data from samar.menu_settings where id=1')).rows[0].data, existingSettings);
  assert.deepEqual(await snapshot(), before);
  await migration.query('update samar.menu_settings set data=$1 where id=1', [settings.data]);
  pass('bootstrap refuses existing application data without changing it');

  await migration.query(`create function samar.fixture_fail_bootstrap() returns trigger language plpgsql as
    $$ begin raise exception using errcode='23514',message='fixture bootstrap failure'; end $$;
    create trigger fixture_fail_bootstrap before insert on samar.content_versions
    for each row execute function samar.fixture_fail_bootstrap()`);
  const fault = bootstrap();
  assert.equal(fault.status, 1);
  assert.match(fault.stderr, /23514/);
  assert.deepEqual(await snapshot(), before);
  await migration.query('drop trigger fixture_fail_bootstrap on samar.content_versions; drop function samar.fixture_fail_bootstrap()');
  pass('failure after inserting Owner rolls back account, content, version, receipt and revision');

  const init = bootstrap();
  assert.equal(init.status, 0, init.stderr);
  assert.deepEqual(JSON.parse(init.stdout), { ok: true, replay: false, revision: 1, sourceSha256 });
  const persisted = { users: 1, versions: 1, receipts: 1, revision: 1 };
  assert.deepEqual(await snapshot(), persisted);
  const retry = bootstrap();
  assert.equal(retry.status, 0, retry.stderr);
  assert.deepEqual(JSON.parse(retry.stdout), { ok: true, replay: true, revision: 1, sourceSha256 });
  const differentOwner = bootstrap({ SAMAR_BOOTSTRAP_OWNER_EMAIL: 'other@migration.invalid' });
  assert.equal(differentOwner.status, 1);
  assert.match(differentOwner.stderr, /bootstrap_owner_conflict/);
  assert.deepEqual(await snapshot(), persisted);
  pass('fresh bootstrap verifies original content, creates revision 1 only once, and replays a lost response');

  for (const grant of bootstrapGrants) await migration.query(`revoke ${grant} from samar_admin`);
  assert.equal((await migration.query(`select
    has_column_privilege('samar_admin','samar.app_users','email','INSERT') as owner_provisioning`)).rows[0].owner_provisioning, false);
  pass('temporary Owner provisioning privilege is revoked before runtime');

  // Synthetic editor/viewer fixtures never leave this disposable cluster.
  const { hashPassword } = require('../src/auth');
  const userIds = {};
  for (const role of ['editor', 'viewer']) {
    const inserted = await migration.query(
      'insert into samar.app_users (email, password_hash, role) values ($1, $2, $3) returning id',
      [`${role}@migration.invalid`, hashPassword(syntheticPassword), role]);
    userIds[role] = inserted.rows[0].id;
  }
  userIds.owner = (await migration.query("select id from samar.app_users where role='owner'")).rows[0].id;

  const webHealth = await start('web', env.web);
  const deployment = await fs.mkdtemp(path.join(path.dirname(storage), 'samar-deploy-files-'));
  const config = await fs.readFile(path.join(ROOT, 'netlify.toml'), 'utf8');
  const includedFiles = JSON.parse(config.match(/^\[functions\.admin-pages\]\r?\n *included_files *= *(\[.*\]) *$/m)[1]);
  assert.deepEqual([...includedFiles].sort(), [
    'admin/**', 'node_modules/**', 'public/assets/css/**', 'public/assets/js/**', 'src/icons.js'
  ].sort());
  const entry = await fs.readFile(path.join(ROOT, 'netlify/functions/public-site.mjs'), 'utf8');
  assert.match(entry, /handleNetlifyRequest/);
  assert.match(entry, /role:\s*['"]web['"]/);
  const bridge = await fs.readFile(path.join(ROOT, 'src/netlify-bridge.js'), 'utf8');
  assert.match(bridge, /function handleNetlifyRequest/);
  const icons = path.join(ROOT, 'src', 'icons.js');
  await fs.cp(path.join(ROOT, 'src'), path.join(deployment, 'src'), {
    recursive: true, filter: file => file !== icons
  });
  await fs.copyFile(path.join(ROOT, 'server.js'), path.join(deployment, 'server.js'));
  // Static files are read from disk, not available through the JS module graph.
  // Copy the disk assets alongside the application modules; no runtime data.
  await fs.copyFile(icons, path.join(deployment, 'src', 'icons.js'));
  await fs.cp(path.join(ROOT, 'admin'), path.join(deployment, 'admin'), { recursive: true });
  await fs.cp(path.join(ROOT, 'public', 'assets'), path.join(deployment, 'public', 'assets'), { recursive: true });
  assert.deepEqual((await fs.readdir(deployment)).sort(), ['admin', 'public', 'server.js', 'src']);
  const adminHealth = await start('admin', { ...env.admin, NODE_PATH: path.join(ROOT, 'node_modules') }, deployment);
  assert.equal(webHealth.instanceId, adminHealth.instanceId);
  assert.equal((await api('admin', '/admin')).status, 200);
  for (const route of ['/admin-static/admin.js', '/admin-static/admin.css', '/admin-static/charts.js',
    '/assets/img/samar-mark.svg', '/assets/css/style.css', '/assets/js/main.js']) {
    assert.equal((await api('admin', route)).status, 200, route);
  }
  const iconResponse = await api('admin', '/admin-static/icons.js');
  assert.equal(iconResponse.status, 200);
  assert.equal(iconResponse.text, await fs.readFile(icons, 'utf8'));
  pass('deployment file fixture serves admin, disk-backed icons, logo and assets without data or secrets');
  for (const route of ['/admin', '/admin-static/admin.js', '/api/admin/content', '/api/auth/login', '/media/preview/invalid']) {
    assert.equal((await api('web', route, { method: route.endsWith('/login') ? 'POST' : 'GET' })).status, 404, route);
  }
  const adminHome = await fetch(`http://127.0.0.1:${ports.admin}/`, { redirect: 'manual' });
  assert.equal(adminHome.status, 200);
  assert.equal(adminHome.headers.get('location'), null);
  const homeHtml = await adminHome.text();
  assert.equal(homeHtml, (await api('admin', '/admin/')).text);
  assert.ok(homeHtml.includes(`class="sb-site" href="${env.admin.SAMAR_PUBLIC_ORIGIN}/"`));
  assert.equal((await api('admin', '/api/track', { method: 'POST' })).status, 404);
  const owner = await login('owner');
  const editor = await login('editor');
  const viewer = await login('viewer');
  assert.equal((await api('admin', '/api/auth/logout', { method: 'POST', token: viewer })).status, 200);
  assert.equal((await api('admin', '/api/admin/content', { token: viewer })).status, 401);
  assert.equal((await api('admin', '/api/admin/draft', { method: 'PUT', token: await login('viewer'), body: {} })).status, 403);
  pass('separate visitor routes; Samar owner/editor/viewer login, logout and viewer write denial');

  const snap = (await api('admin', '/api/admin/draft?includePublished=1', { token: editor })).body;
  const initial = (await api('admin', '/api/admin/content', { token: editor })).body;
  const doc = snap.content;
  const item = doc.menu.categories[0].items[0];
  item.price = '74193';
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQAwAFgQIAff/Y6QAAAABJRU5ErkJggg==', 'base64');
  const intent = await api('admin', '/api/admin/media/upload-intent', { method: 'POST', token: editor, body: {
    name: 'migration.png', mime: 'image/png', size: png.length, sha256: createHash('sha256').update(png).digest('hex')
  } });
  assert.equal(intent.status, 200, 'upload intent');
  assert.equal((await fetch(`http://127.0.0.1:${ports.admin}${intent.body.uploadUrl}`, { method: 'PUT', body: png })).status, 200);
  const complete = await api('admin', '/api/admin/media/upload-complete', { method: 'POST', token: editor,
    body: { uploadId: intent.body.uploadId } });
  assert.equal(complete.status, 200, 'upload completion');
  const media = complete.body.item;
  item.image = media.url;
  item.imageId = media.id;
  const draftPayload = { content: doc, expectedDraftRevision: snap.draftRevision, operationId: randomUUID() };
  const saved = await api('admin', '/api/admin/draft', { method: 'PUT', token: editor, body: draftPayload });
  assert.equal(saved.status, 200, saved.body?.code);
  const replay = await api('admin', '/api/admin/draft', { method: 'PUT', token: editor, body: draftPayload });
  assert.equal(replay.body.replay, true);
  assert.equal((await api('web', media.url)).status, 404);
  assert.equal((await web.query('select id from samar.media_assets')).rowCount, 0);
  const deniedTrash = await api('admin', `/api/admin/media/${media.id}/trash`,
    { method: 'POST', token: editor, body: { operationId: randomUUID() } });
  assert.equal(deniedTrash.status, 409);
  pass('signed upload lifecycle on simulator, autosave replay, private image and reference protection');

  const publish = () => api('admin', '/api/admin/content', { method: 'PUT', token: editor, body: {
    content: doc, expectedRevision: snap.publishedRevision, operationId: randomUUID()
  } });
  const racing = await Promise.all([publish(), publish()]);
  assert.deepEqual(racing.map(x => x.status).sort(), [200, 409]);
  const published = racing.find(x => x.status === 200).body;
  assert((await api('web', '/')).text.includes('74193'));
  assert.equal((await api('web', media.url)).status, 200);
  assert.equal((await web.query('select document from samar.content_versions')).rowCount, 1);
  pass('competing publications, visible price and image across two connections, historical rows hidden by RLS');

  const restored = await api('admin', '/api/admin/restore', { method: 'POST', token: owner, body: {
    versionId: initial.publishedVersionId, expectedRevision: published.revision, operationId: randomUUID()
  } });
  assert.equal(restored.status, 200, restored.body?.code);
  assert(!(await api('web', '/')).text.includes('74193'));
  const deleted = await api('admin', '/api/admin/versions/' + published.versionId, {
    method: 'DELETE', token: owner, body: { operationId: randomUUID() }
  });
  assert.equal(deleted.status, 200, deleted.body?.code);
  pass('restoration and authorized historical deletion under restricted admin privileges');

  const event = { id: randomUUID(), type: 'pageview', source: 'direct', device: 'desktop' };
  await web.query(`insert into samar.analytics_events (event_id, hour_start, event_type, source, device)
    values ($1, date_trunc('hour', now(), 'UTC'), $2, $3, $4) on conflict do nothing`,
  [event.id, event.type, event.source, event.device]);
  assert.equal((await admin.query('select count(*)::int as total from samar.analytics_events')).rows[0].total, 1);
  const status = await api('admin', '/api/admin/status', { method: 'POST', token: owner,
    body: { action: 'stop', expectedRevision: 0, operationId: randomUUID(), message: 'Synthetic' } });
  assert.equal(status.status, 200);
  assert.equal((await api('web', '/')).status, 503);
  pass('append-only visitor analytics and maintenance state shared across runtime roles');

  const orphan = await migration.query(`insert into samar.media_assets
    (storage_key, url, mime_type, size_bytes, sha256, status)
    values ('synthetic-expired.png', '/uploads/synthetic-expired.png', 'image/png', 1, '', 'pending') returning id`);
  await migration.query(`insert into samar.media_uploads
    (upload_id, token_hash, asset_id, storage_key, declared_mime, declared_size, expires_at)
    values ($1, $2, $3, 'synthetic-expired.png', 'image/png', 1, now() - interval '1 hour')`,
  [randomUUID(), randomUUID(), orphan.rows[0].id]);
  const job = spawnSync(process.execPath, ['scripts/media-maintenance.js'], { cwd: ROOT, env: env.worker, encoding: 'utf8' });
  assert.equal(job.status, 0, job.stderr);
  assert.equal(JSON.parse(job.stdout).cleaned.length, 1);
  assert.equal((await worker.query('select status from samar.media_assets where id = $1', [orphan.rows[0].id])).rows[0].status, 'deleted');
  pass('worker can finish expired uploads without access to site or account tables');

  for (const [script, ...args] of [['setup-local-db.js', '--test'], ['setup-local-db.js', '--reset', '--yes'], ['e2e-local.js']]) {
    const barred = spawnSync(process.execPath, [path.join('scripts', script), ...args], {
      cwd: ROOT, env: { ...env.admin, SAMAR_DB_PROFILE: 'cloud' }, encoding: 'utf8'
    });
    assert.notEqual(barred.status, 0);
    assert.match(barred.stderr, /محلية معزولة/);
  }
  const hostedMarkers = spawnSync(process.execPath, ['scripts/setup-local-db.js', '--test'], {
    cwd: ROOT, env: { ...env.admin, SAMAR_DB_PROFILE: 'local', DATABASE_URL: endpoint.href }, encoding: 'utf8'
  });
  assert.notEqual(hostedMarkers.status, 0);
  assert.match(hostedMarkers.stderr, /مخطط الترحيل/);
  const fallback = spawnSync(process.execPath, ['server.js'], {
    cwd: ROOT, env: { ...env.web, SAMAR_DB_PROFILE: 'cloud', CONTENT_SOURCE: 'file' },
    encoding: 'utf8', timeout: 3000
  });
  assert.notEqual(fallback.status, 0);
  assert.match(fallback.stderr, /CONTENT_SOURCE=db/);
  pass('cloud profile refuses reset, mark-test and test:e2e before opening a connection');
  console.log('DATABASE ' + name + ' / PostgreSQL ' + ver);
}

main().catch(err => {
  totals.failed++;
  process.exitCode = 1;
  console.error(err.stack);
}).finally(async () => {
  for (const child of children) child.kill();
  await Promise.allSettled(connections.map(client => client.end()));
  console.log('SUMMARY ' + JSON.stringify(totals));
});
