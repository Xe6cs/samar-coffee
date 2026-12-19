'use strict';
const fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const fake='owner@example.invalid';
const kv=new Map([['mailKey',crypto.randomBytes(32).toString('hex')]]),sent=[],calls=[],logs=[];
let now=1760000000000,passed=0,quota=100,probeStatus=200,appStatus=200,transient=false,delay=0,reject=false;
const stats={ready:true,pending:false,boot:'boot1',reset:null,fatal:0,checksum:0,killed:0,rollback:0,deadlock:0};
const check=(cond,name)=>{assert.ok(cond,name);passed++;};
const props={getProperty:k=>kv.get(k),setProperty:(k,v)=>kv.set(k,v),deleteProperty:k=>kv.delete(k)};
const context=vm.createContext({
  Date:class extends Date{static now(){return now;}},
  console:{log:x=>logs.push(x)},LockService:{getScriptLock:()=>({waitLock(){},tryLock:()=>true,releaseLock(){}})},
  PropertiesService:{getScriptProperties:()=>props},
  Utilities:{getUuid:crypto.randomUUID,DigestAlgorithm:{SHA_256:'sha256'},computeDigest:(alg,k)=>Array.from(crypto.createHash(alg).update(k).digest()),formatDate:()=>'time'},
  MailApp:{getRemainingDailyQuota:()=>quota,sendEmail:m=>{if(reject)throw new Error('mail');sent.push(m);}},
  UrlFetchApp:{fetch(url,o){
    const probe=url.includes('samar_mail_status');
    calls.push(probe?'probe':'app');
    assert.equal(o.followRedirects,false);
    assert.equal(o.validateHttpsCertificates,true);
    if(probe){
      assert.equal(o.headers['x-samar-probe'],kv.get('probeKey'));
      assert.ok(!JSON.stringify(o).includes(kv.get('mailKey')));
      if(transient){transient=false;throw new Error('mock network');}
      now+=delay;
    }
    const status=probe?probeStatus:appStatus;
    return {getResponseCode:()=>status,getContentText:()=>JSON.stringify(probe?stats:status===503?{code:'db_unavailable'}:{messages:[]})};
  }}
});
vm.runInContext(fs.readFileSync(__dirname+'/samar-security-mail.gs','utf8').replace('__SAMAR_OWNER__',fake),context);
const tick=(m=1)=>{now+=60000*m;context.sendSamarAlerts();};
const state=()=>JSON.parse(kv.get('healthState'));
context.prepareSamarProbe();context.prepareSamarProbe();
check(logs[0]===logs[1]&&!logs[0].includes(kv.get('probeKey')),'safe probe setup');
tick();check(calls.join()==='app','fallback before activation');
context.enableSamarProbe();
check(state().snapshot.ready&&!sent.length,'baseline');
tick();check(calls.at(-1)==='probe','light poll');
stats.pending=true;tick();check(calls.at(-1)==='app','queue dispatch');
stats.pending=false;transient=true;tick();check(!sent.length,'transient failure');
probeStatus=503;appStatus=502;tick();
check(sent.length===1&&sent[0].body.includes('متوقفة'),'both paths down');
tick(2);check(sent.length===1,'dedupe');
probeStatus=200;appStatus=200;tick(2);check(sent.length===2&&sent[1].subject.includes('عودة'),'recovery');
tick();check(sent.length===2,'no repeated recovery');
appStatus=503;tick(5);check(sent.at(-1).body.includes('خطأ اتصال'),'db error');
appStatus=200;tick(2);probeStatus=503;tick();check(sent.at(-1).body.includes('القاعدة يعمل'),'probe issue');
probeStatus=200;tick(2);appStatus=502;tick(5);check(sent.at(-1).body.includes('الاستضافة'),'app failure');
appStatus=200;tick(2);appStatus=401;tick(5);check(sent.at(-1).subject.includes('ربط'),'pairing');
appStatus=200;tick(2);stats.fatal++;stats.deadlock++;stats.killed++;stats.checksum++;stats.boot='boot2';tick();
check(sent.at(-1).body.includes('جسيم')&&sent.at(-1).body.includes('إعادة تشغيل'),'fault summary');
const n=sent.length;
stats.fatal++;tick();check(sent.length===n,'coalesce');
tick(11);check(sent.length===n+1,'deferred');
stats.rollback++;tick(31);check(sent.at(-1).body.includes('مقصوداً'),'rollback not outage');
const a=sent.length;
stats.reset='reset';stats.deadlock+=2;tick(35);check(sent.length===a,'stats reset');
quota=0;stats.ready=false;tick();check(sent.length===a,'quota protected');
quota=2;tick(2);check(sent.length===a+1,'retry on quota');
stats.ready=true;reject=true;tick(2);check(sent.length===a+1,'failed recovery');
reject=false;tick(2);check(sent.length===a+2,'retry recovery');
delay=18000;tick();const scale=calls.length;tick();check(calls.length===scale,'slow runtime backoff');
check(sent.every(m=>m.to===fake&&!m.cc&&!m.bcc),'owner only');
check(!JSON.stringify([sent,logs,state()]).includes(kv.get('mailKey'))&&!JSON.stringify([sent,logs,state()]).includes(kv.get('probeKey')),'credential isolation');
console.log(JSON.stringify({passed,failed:0}));
