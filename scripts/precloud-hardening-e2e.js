'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const { setTimeout: wait } = require('node:timers/promises');
const { Client } = require('pg');

const root = path.join(__dirname, '..');
const pg = 'postgres://postgres@127.0.0.1:55439';
const clients = [];
const cleanEnv = { ...process.env };
for (const name of Object.keys(cleanEnv)) {
  if (/^(SAMAR_|SUPABASE_|MEDIA_|LOCAL_|PG|DATABASE_URL$|NODE_OPTIONS$)/.test(name)) delete cleanEnv[name];
}
let passed = 0;
function pass(text) { passed++; console.log('PASS ' + text); }
function digest(value) { return crypto.createHash('sha256').update(value).digest('hex'); }
function exec(file, env, args = [], preload = null) {
  const command = [...(preload ? ['--require', preload] : []), file, ...args];
  return spawnSync(process.execPath, command, { cwd: root, env: { ...cleanEnv, ...env }, encoding: 'utf8', timeout: 12000 });
}
async function connect(name) {
  const client = new Client({ connectionString: `${pg}/${name}` });
  clients.push(client);
  await client.connect();
  return client;
}

async function snapshot(client) {
  const tables = await client.query("select tablename from pg_tables where schemaname='public' order by tablename");
  const entries = [];
  for (const { tablename } of tables.rows) {
    assert.match(tablename, /^[a-z_]+$/);
    const rows = await client.query(`select to_jsonb(t)::text as v from public.${tablename} t order by 1`);
    entries.push([tablename, rows.rows]);
  }
  return digest(JSON.stringify(entries));
}

async function main() {
  const controller = await connect('postgres');
  const schema = await fs.readFile(path.join(root, 'db/schema.sql'), 'utf8');
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'samar-precloud-faults-'));
  const fixture = async () => {
    const name = 'samar_precloud_fixture_' + crypto.randomBytes(5).toString('hex');
    await controller.query('create database ' + name);
    const client = await connect(name);
    await client.query(schema);
    return { client, env: { DATABASE_URL: `${pg}/${name}`, SAMAR_DB_PROFILE: 'local',
      MEDIA_STORAGE_DRIVER: 'simulator', MEDIA_SIM_ROOT: path.join(temp, name) } };
  };

  const networkTripwire = path.join(temp, 'network-tripwire.cjs');
  await fs.writeFile(networkTripwire, `const net=require('node:net');
    net.Socket.prototype.connect=function(){throw new Error('unexpected outbound connection')};
    global.fetch=async()=>{throw new Error('unexpected outbound connection')};`);
  const ref = 'a'.repeat(20);
  const cloud = { CONTENT_SOURCE: 'db', SAMAR_DB_PROFILE: 'cloud', SAMAR_DB_ROLE: 'worker',
    SUPABASE_PROJECT_REF: ref, SUPABASE_URL: `https://${ref}.supabase.co`,
    DATABASE_URL: `postgres://samar_worker.${ref}@fixture.pooler.supabase.com:6543/postgres` };
  const poolProbe = path.join(temp, 'pool-config.cjs');
  await fs.writeFile(poolProbe, `
    const assert = require('node:assert/strict');
    const db = require(${JSON.stringify(path.join(root, 'src/db'))});
    const pool = db.getPool();
    assert.equal(pool.options.ssl.rejectUnauthorized, true);
    assert.equal(pool.options.ssl.ca, 'fixture-CA');
    assert.equal(pool.options.max, 2);
    db.close();
  `);
  for (const role of ['web', 'admin', 'worker']) {
    const env = { ...cloud, SAMAR_DB_ROLE: role, PGSSLROOTCERT_PEM: 'fixture-CA',
      DATABASE_URL: cloud.DATABASE_URL.replace('samar_worker', 'samar_' + role) };
    assert.equal(exec(poolProbe, env, [], networkTripwire).status, 0);
    for (const invalid of [env.DATABASE_URL.replace(':6543', ':5432'), env.DATABASE_URL + '?sslmode=disable']) {
      assert.equal(exec(poolProbe, { ...env, DATABASE_URL: invalid }, [], networkTripwire).status, 1);
    }
  }
  pass('each cloud role uses transaction port and certificate verification; unsafe URI options are rejected offline');
  for (const driver of ['', 'local', 'simulator']) {
    const job = exec('scripts/media-maintenance.js', { ...cloud, MEDIA_STORAGE_DRIVER: driver }, [], networkTripwire);
    assert.equal(job.status, 1);
    assert.match(job.stderr, /MEDIA_STORAGE_DRIVER=supabase/);
    assert.doesNotMatch(job.stderr, /unexpected outbound/);
  }
  const server = exec('server.js', { ...cloud, SAMAR_DB_ROLE: 'web', MEDIA_STORAGE_DRIVER: 'local' }, [], networkTripwire);
  assert.equal(server.status, 1);
  assert.match(server.stderr, /storage_not_configured/);
  pass('cloud server and worker reject missing or filesystem storage before network or updates');

  for (const opts of [
    { ...cloud, SUPABASE_URL: `https://${'b'.repeat(20)}.supabase.co` },
    { ...cloud, DATABASE_URL: cloud.DATABASE_URL.replace(ref, 'b'.repeat(20)) },
    { ...cloud, SUPABASE_BUCKET_PUBLIC: 'unexpected-bucket' }
  ]) {
    const job = exec('scripts/media-maintenance.js', { ...opts, MEDIA_STORAGE_DRIVER: 'supabase' }, [], networkTripwire);
    assert.equal(job.status, 1);
    assert.doesNotMatch(job.stderr, /unexpected outbound/);
  }
  const sim = exec('scripts/media-maintenance.js', { ...cloud, SAMAR_DB_PROFILE: 'migration-test',
    MEDIA_STORAGE_DRIVER: 'supabase' }, [], networkTripwire);
  assert.match(sim.stderr, /migration-test/);
  const localBackup = exec('scripts/backup-local.js', { SAMAR_DB_PROFILE: 'local',
    MEDIA_STORAGE_DRIVER: 'supabase', DATABASE_URL: `${pg}/samar_precloud_unused` }, [], networkTripwire);
  assert.match(localBackup.stderr, /محلية معزولة/);
  pass('project and bucket mismatch, remote testing driver and local backup cloud driver fail closed');

  const readerTest = path.join(temp, 'reader-check.cjs');
  await fs.writeFile(readerTest, `
    const assert=require('node:assert/strict');
    const { createPublishedReader }=require(${JSON.stringify(path.join(root, 'src/media/storage/published-reader'))});
    (async()=>{
      const calls=[];
      const reader=createPublishedReader(async(url,opts)=>{
        calls.push({path:new URL(url).pathname,method:opts.method||'GET'});
        if(calls.length===1)return Response.json({access_token:'fixture-token',expires_in:3600});
        assert.equal(opts.headers.Authorization,'Bearer fixture-token');
        return new Response('published');
      });
      for(const bucket of ['private','trash','staging'])await assert.rejects(reader.read(bucket,'fixture.png'),{code:'storage_forbidden'});
      assert.equal((await reader.read('public','fixture.png')).toString(),'published');
      assert.deepEqual(calls,[
        {path:'/auth/v1/token',method:'POST'},
        {path:'/storage/v1/object/authenticated/samar-published/fixture.png',method:'GET'}
      ]);
      assert.equal(reader.remove,undefined);
      for(const key of ['SUPABASE_SERVICE_ROLE_KEY','SUPABASE_SECRET_KEY']){
        process.env[key]='fixture-admin-not-used';
        assert.throws(()=>createPublishedReader(),{code:'storage_not_configured'});
        delete process.env[key];
      }
    })().catch(err=>{console.error(err.stack);process.exitCode=1});
  `);
  const reader = exec(readerTest, { SUPABASE_URL: `https://${ref}.supabase.co`,
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture', SUPABASE_STORAGE_READER_EMAIL: 'reader@fixture.invalid',
    SUPABASE_STORAGE_READER_PASSWORD: crypto.randomUUID() }, [], networkTripwire);
  assert.equal(reader.status, 0, reader.stderr);
  pass('published reader mock uses only the authenticated read path and refuses private operations and admin keys');

  const { SupabaseStorage } = require('../src/media/storage/supabase');
  const savedFetch = global.fetch;
  const backend = new SupabaseStorage({ url: 'http://127.0.0.1', key: crypto.randomUUID() });
  const modernKey = 'sb_secret_' + crypto.randomUUID();
  const modern = new SupabaseStorage({ url: 'http://127.0.0.1', key: modernKey });
  assert.deepEqual(modern.headers(), { apikey: modernKey });
  assert.equal(backend.headers().Authorization, 'Bearer ' + backend.key);
  pass('Storage secret key uses only the apikey header and the legacy JWT remains compatible');
  try {
    let calls = [];
    global.fetch = async (url, options) => {
      calls.push({ path: new URL(url).pathname, method: options.method, body: options.body });
      return Response.json({ code: 'NoSuchKey' }, { status: 404 });
    };
    await backend.remove('private', 'already-gone.png');
    assert.equal(calls.length, 1);
    global.fetch = async () => Response.json({ code: 'NoSuchBucket' }, { status: 404 });
    await assert.rejects(backend.remove('private', 'already-gone.png'), { code: 'storage_error' });
    global.fetch = async () => Response.json({ code: 'NoSuchKey' }, { status: 403 });
    await assert.rejects(backend.remove('private', 'already-gone.png'), { code: 'storage_forbidden' });
    pass('storage REST mock distinguishes missing object, missing bucket and forbidden removal');

    calls = [];
    global.fetch = async (url, options) => {
      calls.push({ path: new URL(url).pathname, method: options.method, body: options.body });
      return Response.json({ size: 10 });
    };
    await assert.rejects(backend.remove('private', 'target.png'), { code: 'storage_delete_unconfirmed' });
    const deletion = calls.find(call => call.method === 'DELETE');
    assert.equal(deletion.path, '/storage/v1/object/samar-private/drafts/target.png');
    assert.equal(deletion.body, undefined);
    assert.equal(calls.length, 3);
    pass('storage REST mock deletes only the exact object and rejects an unconfirmed success response');

    const badInfo = [
      () => Response.json(null), () => Response.json(false), () => new Response('not JSON'),
      () => Response.json('text'), () => Response.json({ size:1, metadata:{ size:2 } }),
      () => Response.json({ size:1, name:'other.png' }),
      () => Response.json({ size:1, bucket_id:'different' }),
      () => Response.json({ size:1, bucketId:'different' }),
      () => Response.json({ size:1, statusCode:'404' }),
      () => Response.json({ code:'NoSuchKey' }),
      () => Response.json({ code:'NoSuchBucket' }, { status:404 }),
      () => Response.json({ code:'NoSuchKey', message:'Bucket not found' }, { status:404 }),
      () => { throw new Error('synthetic disconnect'); }
    ];
    for (const response of badInfo) {
      let deletes = 0;
      global.fetch = async (_, { method } = {}) => {
        if (method === 'DELETE') deletes++;
        return response();
      };
      await assert.rejects(backend.remove('private', 'target.png'));
      assert.equal(deletes, 0);

      global.fetch = async (_, { method } = {}) => {
        if (method === 'DELETE') { deletes++; return Response.json({}); }
        return deletes === 0 ? Response.json({ metadata:{ size:0, contentLength:'0' } }) : response();
      };
      assert.equal(await backend.size('private', 'target.png'), 0);
      await assert.rejects(backend.remove('private', 'target.png'), { code:'storage_delete_unconfirmed' });
      assert.equal(deletes, 1);
    }
    pass('invalid info stops DELETE beforehand and prevents confirmation afterwards, including zero-size objects');
  } finally {
    global.fetch = savedFetch;
  }

  const cases = [
    ['media-only', "insert into media_assets(storage_key,url,mime_type,size_bytes,sha256) values ('probe.png','/uploads/probe.png','image/png',1,'x')"],
    ['category-only', "insert into menu_categories(name,sort_order) values ('Fixture',0)"],
    ['menu-settings-only', "update menu_settings set data = '{\"fixture\":true}'"],
    ['maintenance-state-only', "update site_status set status='stopped'"],
    ['draft-revision-only', 'update site_state set draft_revision=1']
  ];
  for (const [label, sql] of cases) {
    const { client, env } = await fixture();
    await client.query(sql);
    const hash = await snapshot(client);
    const job = exec('scripts/setup-local-db.js', env, ['--test']);
    assert.equal(job.status, 1);
    assert.match(job.stderr, /قاعدة مأهولة/);
    assert.equal(await snapshot(client), hash);
    const reset = exec('scripts/setup-local-db.js', env, ['--reset', '--yes']);
    assert.equal(reset.status, 1);
    assert.match(reset.stderr, /قاعدة البيانات غير معلَّمة كاختبار/);
    assert.equal(await snapshot(client), hash);
    pass('mark-test and reset refuse ' + label + ' without changing rows or identity');
  }
  const race = await fixture();
  await race.client.query("begin; insert into menu_categories(name,sort_order) values ('Concurrent fixture',0)");
  const child = spawn(process.execPath, ['scripts/setup-local-db.js', '--test'],
    { cwd: root, env: { ...cleanEnv, ...race.env }, stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  const exited = new Promise(resolve => child.once('exit', resolve));
  let blocked = false;
  for (let i = 0; i < 60; i++) {
    const r = await controller.query(`select 1 from pg_locks l join pg_database d on d.oid=l.database
      where d.datname=$1 and not l.granted and l.mode='AccessExclusiveLock'`, [new URL(race.env.DATABASE_URL).pathname.slice(1)]);
    if (r.rowCount) { blocked = true; break; }
    await wait(40);
  }
  await race.client.query('commit');
  assert.equal(await exited, 1);
  assert(blocked);
  assert.match(stderr, /قاعدة مأهولة/);
  assert.equal((await race.client.query('select environment from db_meta')).rows[0].environment, 'local');
  assert.equal((await race.client.query('select name from menu_categories')).rows[0].name, 'Concurrent fixture');
  pass('mark-test waits for concurrent writer and then refuses its committed data');

  const danger = exec('scripts/setup-local-db.js', { SAMAR_DB_PROFILE: 'local',
    DATABASE_URL: `${pg}/samar_local` }, ['--reset', '--yes'], networkTripwire);
  assert.match(danger.stderr, /محلية معزولة/);
  const empty = await fixture();
  const env = { ...empty.env, LOCAL_OWNER_EMAIL: 'owner@fixture.invalid', LOCAL_OWNER_PASSWORD: crypto.randomUUID() };
  let job = exec('scripts/setup-local-db.js', env, ['--test']);
  assert.equal(job.status, 0, job.stderr);
  assert.equal((await empty.client.query('select environment from db_meta')).rows[0].environment, 'test');
  job = exec('scripts/setup-local-db.js', env, ['--reset', '--yes']);
  assert.equal(job.status, 0, job.stderr);
  assert.equal((await empty.client.query('select count(*)::int as n from content_versions')).rows[0].n, 1);
  pass('default-only database can be marked and reseeded; protected target refused before connecting');

  const cleanup = await fixture();
  const bytes = Buffer.from('synthetic storage fixture');
  const preload = path.join(temp, 'inject-storage-fault.cjs');
  await fs.writeFile(preload, `
    const st=require(${JSON.stringify(path.join(root, 'src/media/storage'))}).storage();
    const remove=st.remove.bind(st);
    st.remove=async (container,key)=>{
      if(container!==process.env.FAULT_CONTAINER||key!==process.env.FAULT_KEY)return remove(container,key);
      if(process.env.FAULT_CODE==='invalid-info-after-delete'){
        const { SupabaseStorage }=require(${JSON.stringify(path.join(root, 'src/media/storage/supabase'))});
        const originalFetch=global.fetch;
        let deleted=false;
        global.fetch=async (url,options)=>{
          if(new URL(url).origin!=='http://127.0.0.1:49282')throw Error('unexpected fixture destination');
          if(options.method==='DELETE'){
            await remove(container,key);
            deleted=true;
            return Response.json({});
          }
          return Response.json(deleted ? null : { size:0 });
        };
        try { return await new SupabaseStorage({url:'http://127.0.0.1:49282',key:'sb_secret_test'}).remove(container,key); }
        finally { global.fetch=originalFetch; }
      }
      if(process.env.FAULT_CODE==='reply-lost')await remove(container,key);
      throw Object.assign(new Error('synthetic storage fault'),{code:process.env.FAULT_CODE});
    };
  `);
  async function put(container, key, content = bytes) {
    const dest = path.join(cleanup.env.MEDIA_SIM_ROOT, container, key);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.writeFile(dest, content);
    return dest;
  }
  async function asset(key, status = 'pending') {
    const { rows: [row] } = await cleanup.client.query(`insert into media_assets
      (storage_key,url,mime_type,size_bytes,sha256,status,created_at)
      values ($1,$2,'image/png',$3,$4,$5,now()-interval '2 days') returning id`,
    [key, '/uploads/' + key, bytes.length, digest(bytes), status]);
    return row.id;
  }
  const status = async id => (await cleanup.client.query('select status from media_assets where id=$1', [id])).rows[0].status;
  const maint = fault => {
    const run = exec('scripts/media-maintenance.js', { ...cleanup.env, ...fault }, [], fault ? preload : null);
    assert.equal(run.status, fault ? 1 : 0, run.stderr);
    return JSON.parse(run.stdout);
  };
  for (const code of ['ECONNRESET', 'EACCES', 'reply-lost']) {
    const key = `${code}.png`;
    const id = await asset(key);
    const file = await put('private', key);
    const unrelated = await put('private', 'untouched.png');
    const failed = maint({ FAULT_KEY: key, FAULT_CONTAINER: 'private', FAULT_CODE: code });
    assert.equal(failed.ok, false);
    assert.equal(failed.pending.orphans, 1);
    assert.equal(failed.failures[0].code, code);
    assert.equal(await status(id), 'pending');
    if (code === 'reply-lost') await assert.rejects(fs.stat(file), { code: 'ENOENT' });
    else assert.equal(digest(await fs.readFile(file)), digest(bytes));
    assert.equal(maint().cleaned.length, 1);
    assert.equal(await status(id), 'deleted');
    await assert.rejects(fs.stat(file), { code: 'ENOENT' });
    assert.equal(digest(await fs.readFile(unrelated)), digest(bytes));
    assert.equal(maint().cleaned.length, 0);
    pass(`orphan cleanup ${code}: pending until confirmed and restarted without duplicate deletion`);
  }

  const key = 'multi-file.png';
  const assetId = await asset(key, 'purging');
  await cleanup.client.query(`insert into media_operations(operation_id,operation_type,request_hash,asset_id)
    values ('fixture-purge','purge','fixture',$1)`, [assetId]);
  const pub = await put('public', key);
  const privateFile = await put('private', key);
  const trash = await put('trash', key);
  const partial = maint({ FAULT_KEY: key, FAULT_CONTAINER: 'private', FAULT_CODE: 'EIO' });
  assert.equal(partial.pending.recovery, 1);
  await assert.rejects(fs.stat(pub), { code: 'ENOENT' });
  assert.equal(digest(await fs.readFile(privateFile)), digest(bytes));
  assert.equal(digest(await fs.readFile(trash)), digest(bytes));
  assert.equal(await status(assetId), 'purging');
  assert.equal((await cleanup.client.query('select 1 from audit_log')).rowCount, 0);
  assert.equal(maint().recovered.length, 1);
  assert.equal(await status(assetId), 'deleted');
  assert.equal((await cleanup.client.query('select 1 from audit_log')).rowCount, 1);
  assert.equal(maint().recovered.length, 0);
  assert.equal((await cleanup.client.query('select 1 from audit_log')).rowCount, 1);
  pass('partial purge is not audited as success and completes once after restarting');

  const uncertainKey = 'invalid-info-purge.png';
  const uncertainId = await asset(uncertainKey, 'purging');
  await cleanup.client.query(`insert into media_operations(operation_id,operation_type,request_hash,asset_id)
    values ('fixture-invalid-info','purge','fixture',$1)`, [uncertainId]);
  const uncertainFile = await put('private', uncertainKey);
  const operationStatus = async () => (await cleanup.client.query(
    "select status from media_operations where operation_id='fixture-invalid-info'")).rows[0].status;
  const pending = maint({ FAULT_KEY:uncertainKey, FAULT_CONTAINER:'private', FAULT_CODE:'invalid-info-after-delete' });
  assert.equal(pending.pending.recovery, 1);
  assert.equal(pending.failures[0].code, 'storage_delete_unconfirmed');
  await assert.rejects(fs.stat(uncertainFile), { code:'ENOENT' });
  assert.equal(await status(uncertainId), 'purging');
  assert.equal(await operationStatus(), 'pending');
  assert.equal(maint().recovered.length, 1);
  assert.equal(await status(uncertainId), 'deleted');
  assert.equal(await operationStatus(), 'completed');
  assert.equal(maint().recovered.length, 0);
  pass('purge remains pending after invalid Supabase info and completes once on verified retry');

  const moveKey = 'corrupt-copy.png';
  const moving = await asset(moveKey, 'trashing');
  const source = await put('private', moveKey);
  const invalid = await put('trash', moveKey, Buffer.from('different bytes'));
  job = exec('scripts/media-maintenance.js', cleanup.env);
  assert.equal(job.status, 1);
  assert.equal(await status(moving), 'trashing');
  assert.equal(digest(await fs.readFile(source)), digest(bytes));
  await fs.unlink(invalid);
  assert.equal(maint().recovered.length, 1);
  assert.equal(await status(moving), 'trashed');
  await assert.rejects(fs.stat(source), { code: 'ENOENT' });
  assert.equal(digest(await fs.readFile(invalid)), digest(bytes));
  pass('trash copy with wrong fingerprint preserves the source until a verified retry');

  const liveKey = 'active-with-stale-intent.png';
  const live = await asset(liveKey, 'active');
  const uploadId = crypto.randomUUID();
  await cleanup.client.query(`insert into media_uploads
    (upload_id,token_hash,asset_id,storage_key,declared_mime,declared_size,expires_at)
    values ($1,$2,$3,$4,'image/png',1,now()-interval '1 hour')`,
  [uploadId, crypto.randomUUID(), live, liveKey]);
  const liveFile = await put('private', liveKey);
  const staged = await put('staging', 'upload-' + uploadId);
  job = exec('scripts/media-maintenance.js', cleanup.env);
  assert.equal(job.status, 1);
  assert.equal(JSON.parse(job.stdout).failures[0].code, 'upload_cleanup_conflict');
  assert.equal(await status(live), 'active');
  assert.equal(digest(await fs.readFile(liveFile)), digest(bytes));
  assert.equal(digest(await fs.readFile(staged)), digest(bytes));
  pass('inconsistent expired intent never deletes a live asset or marks cleanup complete');
}

main().catch(err => {
  console.error(err.stack);
  process.exitCode = 1;
}).finally(async () => {
  await Promise.allSettled(clients.map(client => client.end()));
  console.log('SUMMARY ' + JSON.stringify({ passed, failed: process.exitCode ? 1 : 0 }));
});
