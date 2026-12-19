// Offline only. Run with @electric-sql/pglite available on the test NODE_PATH.
// No cloud services, real credentials or outgoing email.
'use strict';
const { PGlite } = require('@electric-sql/pglite');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const p = new PGlite();
let passed = 0;
function check(cond, name) { assert.ok(cond, name); passed++; }
const query = async (sql, params) => (await p.query(sql, params)).rows;
const count = async () => (await query('select count(*)::int as n from samar_alerts.outbox'))[0].n;
async function run() {
  await p.exec('create role anon; create role authenticated;create role service_role;create role authenticator;');
  const dir = path.resolve(__dirname, '../supabase/migrations');
  for (const file of fs.readdirSync(dir).sort().filter(x => /_(samar_schema|samar_runtime_access|samar_security_mail)\.sql$/.test(x))) {
    await p.exec('begin;'+fs.readFileSync(path.join(dir,file),'utf8')+';commit;');
  }
  await p.exec('set search_path=pg_catalog,samar,pg_temp;');
  for (const role of ['anon','authenticated','service_role','samar_web','samar_worker','samar_admin']) {
    const perm = (await query("select has_schema_privilege($1,'samar_alerts','usage') u, has_table_privilege($1,'samar_alerts.outbox','select') r, has_function_privilege($1,'samar_alerts.enqueue(text,uuid)','execute') q", [role]))[0];
    check(!perm.r && !perm.q && perm.u === (role === 'samar_admin'), role);
  }
  Object.assign(process.env, { CONTENT_SOURCE:'db', SAMAR_DB_PROFILE:'cloud', SAMAR_DB_ROLE:'admin',
    SAMAR_PUBLIC_ORIGIN:'https://public.invalid', CONTEXT:'production' });
  const db = require('../src/db'), auth = require('../src/auth');
  const password = crypto.randomUUID();
  for (const role of ['owner','editor','viewer']) {
    await query('insert into app_users(email,role,password_hash) values($1,$2,$3)', [role+'@example.invalid',role,auth.hashPassword(password)]);
  }
  await p.exec("insert into app_users(email,role,is_active,password_hash) values('inactive@example.invalid','owner',false,'x'),('bad,foo@example.invalid','editor',true,'x')");
  db.query = async (sql,args) => {
    const rows = await p.transaction(async tx => {
      await tx.exec('set local role samar_admin;');
      return (await tx.query(sql,args)).rows;
    });
    return {rows, rowCount:rows.length};
  };
  require('../src/runtime-readiness').ensureRuntimeReady = async () => {};
  const app = require('../src/app'), {handleNetlifyRequest} = require('../src/netlify-bridge');
  async function post(route, data, key) {
    const req = new Request('https://admin.invalid/api/auth/'+route, {
      method:'POST',headers:key? {authorization:'Bearer '+key}:{}, body:JSON.stringify(data)
    });
    const response = await handleNetlifyRequest(req,{},app,{role:'admin'});
    return { status:response.status, body:await response.json(), cache:response.headers.get('cache-control') };
  }
  const key = crypto.randomBytes(32).toString('hex');
  const batch = (capacity=10,receipts=[],token=key)=>post('security-mail',{capacity,receipts},token);
  check((await batch()).status===401, 'disabled before pairing');
  await db.query("insert into audit_log(action) values('history_clear')");
  check(await count()===0,'disabled queue');
  const proof = crypto.createHash('sha256').update(key).digest('hex');
  await query("update samar_alerts.sender set fingerprint=decode($1,'hex')",[proof]);
  check((await batch(10,[],proof)).status===401, 'digest cannot authenticate');
  check((await batch(11)).status===400 && (await batch(1,['bad'])).status===400, 'invalid batch');
  check((await post('security-mail',{})).status===401, 'no key');
  await p.exec("update samar_alerts.failures set attempts=array[now()-interval '11 minutes']");
  for (let i=0;i<5;i++) {
    const r=await post('login',{email:i%2?'unknown@example.invalid':'owner@example.invalid', password:'wrong'});
    check(r.status===401 && await count()===(i===4?3:0),'failure '+(i+1));
  }
  await post('login',{email:'unknown@example.invalid', password:'wrong'});
  check(await count()===3, 'cooldown');
  await p.exec("update samar_alerts.failures set last_alert=now()-interval '11 minutes'");
  for(let i=0;i<5;i++) await db.query('select samar_alerts.record_failure()');
  check(await count()===6,'new window');
  await p.exec('delete from samar_alerts.outbox');
  const login=()=>post('login',{email:'owner@example.invalid',password});
  check((await login()).status===200 && await count()===3, 'login fanout');
  check((await login()).status===200 && await count()===6, 'every login');
  await p.exec("update app_users set is_active=false where role='viewer';update app_users set email='changed@example.invalid' where role='editor' and email like 'editor@%'");
  const first=await batch();
  const jobs=first.body.messages;
  check(first.status===200 && first.cache==='no-store' && jobs.length===2 && jobs.every(m=>m.email==='owner@example.invalid' && m.role==='owner' && m.kind==='login'), 'recheck access');
  check((await batch()).body.messages.length===0,'no overlapping delivery');
  await batch(0,[jobs[0].lease]);
  check(await count()===1,'ack one');
  await p.exec("update samar_alerts.outbox set lease_until=now()-interval '1 minute'");
  const retry=(await batch()).body.messages[0];
  await batch(0,[jobs[1].lease]);
  check(retry.lease!==jobs[1].lease && await count()===1,'stale receipt');
  await batch(0,[retry.lease]);
  check(await count()===0,'retry confirmed');
  await p.exec("begin;insert into audit_log(action) values('history_clear');rollback");
  check(await count()===0,'rolled back');
  await db.query("insert into audit_log(action) values('media_trash'),('draft_save'),('restore'),('builtin_trash')");
  check(await count()===0,'non destructive actions ignored');
  const actions=['media_purge','version_delete','history_clear','site_start','site_stop'];
  for (const action of actions) await db.query('insert into audit_log(action) values($1)',[action]);
  await db.query('delete from analytics_events');
  for(const action of [...actions,'analytics_clear']) {
    check((await query('select id from samar_alerts.outbox where event=$1',[action])).length===2,action);
  }
  await p.exec("update samar_alerts.outbox set created_at=now()-interval '49 hours'");
  await batch(0);
  check(await count()===0,'retention');
  const kv=new Map(), sent=[], triggers=[], calls=[], logs=[];
  let quota=2, ackLost=true;
  const ctx=vm.createContext({
    Utilities:{getUuid:crypto.randomUUID,DigestAlgorithm:{SHA_256:'sha256'},computeDigest:(alg,k)=>Array.from(crypto.createHash(alg).update(k).digest())},
    ScriptApp:{getProjectTriggers:()=>triggers,newTrigger:f=>({timeBased(){return this;},everyMinutes(n){assert.equal(n,1);return this;},create(){triggers.push({getHandlerFunction:()=>f});}})},
    LockService:{getScriptLock:()=>({waitLock(){},tryLock:()=>true, releaseLock(){}})},
    PropertiesService:{getScriptProperties:()=>({getProperty:k=>kv.get(k),setProperty:(k,v)=>kv.set(k,v),deleteProperty:k=>kv.delete(k)})},
    console:{log:x=>logs.push(x)},
    MailApp:{getRemainingDailyQuota:()=>quota,sendEmail:m=>sent.push(m)},
    UrlFetchApp:{fetch:(url,opt)=>{
      assert.equal(url,'https://samar-management.netlify.app/api/auth/security-mail');
      assert.equal(opt.followRedirects,false);
      const {capacity,receipts}=JSON.parse(opt.payload);
      calls.push(receipts);
      if(receipts.length && ackLost){ackLost=false; throw new Error('lost');}
      return {getResponseCode:()=>200,getContentText:()=>JSON.stringify({messages:calls.length===1?jobs.slice(0,capacity):[]})};
    }}
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname,'samar-security-mail.gs'),'utf8'),ctx);
  ctx.setupSamarAlerts();ctx.setupSamarAlerts();
  check(triggers.length===1 && logs[0]===logs[1] && !logs[0].includes(kv.get('mailKey')), 'safe pairing');
  assert.throws(()=>ctx.sendSamarAlerts(),/lost/);
  check(sent.length===2 && sent.every(m=>m.to==='owner@example.invalid' && !m.cc && !m.bcc),'one mail per recipient');
  quota=0;ctx.sendSamarAlerts();
  check(calls[2].length===2 && !kv.has('receipts') && sent.length===2,'retry acknowledgement without resending');
  for(const kind of [...actions,'analytics_clear','login_failures']) ctx.deliverSamarMessage_({...jobs[0],kind});
  check(sent.length===9 && sent.every(m=>m.body.includes('بغداد') && !m.body.includes(key)),'Arabic templates');
  assert.throws(()=>ctx.deliverSamarMessage_({...jobs[0],email:'a@test.invalid,b@test.invalid'}));
  check(sent.length===9, 'no extra recipients');
  console.log(JSON.stringify({passed,failed:0}));
}
run().catch(e=>{console.error(e.message,e.where,e.stack?.split('\n').slice(1,4));process.exitCode=1;}).finally(()=>p.close());
