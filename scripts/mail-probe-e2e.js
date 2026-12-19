// Disposable PostgreSQL via the same isolated test dependency as security-mail-e2e.
'use strict';
const {PGlite}=require('@electric-sql/pglite');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const crypto=require('node:crypto');
const p=new PGlite();
let passed=0;
function check(ok,name){assert.ok(ok,name);passed++;}
async function run(){
  await p.exec('create role anon;create role authenticated;create role service_role;create role authenticator;');
  const dir=path.resolve(__dirname,'../supabase/migrations');
  for(const file of fs.readdirSync(dir).sort().filter(x=>/_(samar_schema|samar_runtime_access|samar_security_mail|samar_mail_probe)\.sql$/.test(x))){
    await p.exec('begin;'+fs.readFileSync(path.join(dir,file),'utf8')+';commit;');
  }
  const key=crypto.randomBytes(32).toString('hex');
  const digest=crypto.createHash('sha256').update(key).digest('hex');
  const probe=async token=>p.transaction(async tx=>{
    await tx.exec('set local role anon');
    await tx.query("select set_config('request.headers',$1,true)",[JSON.stringify({'x-samar-probe':token})]);
    return (await tx.query("select public.samar_mail_status() as result")).rows[0].result;
  });
  check(await probe(key)===null,'no activation');
  await p.query("update samar_alerts.sender set fingerprint=sha256('mail'::bytea),probe_fingerprint=decode($1,'hex')",[digest]);
  check(await probe()===null,'missing');
  check(await probe(digest)===null,'fingerprint cannot be replayed');
  check(await probe('untrusted')===null,'malformed');
  const ok=await probe(key);
  check(ok.ready===true&&!ok.pending,'valid content state');
  check(Object.keys(ok).sort().join(',')==='boot,checksum,deadlock,fatal,killed,pending,ready,reset,rollback','allowlist only');
  await p.exec("insert into samar_alerts.outbox(event,recipient,address_hash) values('login', gen_random_uuid(),sha256('x'::bytea))");
  check((await probe(key)).pending,'pending');
  check((await p.query('select attempts from samar_alerts.outbox')).rows[0].attempts===0,'no claims');
  await p.exec("update samar_alerts.outbox set lease_until=now()+interval '1 minute'");
  check(!(await probe(key)).pending,'leased');
  for (const role of ['anon','authenticated','service_role','samar_web','samar_worker']){
    const x=(await p.query("select has_schema_privilege($1,'samar_alerts','usage') as access,has_function_privilege($1,'public.samar_mail_status()','execute') as api,has_table_privilege($1,'samar_alerts.outbox','select') as data",[role])).rows[0];
    check(!x.access&&!x.data&&x.api===(role==='anon'),role);
  }
  console.log(JSON.stringify({passed,failed:0}));
}
run().catch(e=>{console.error(e.message,e.code,e.where);process.exitCode=1;}).finally(()=>p.close());
