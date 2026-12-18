"use strict";
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const http = require('node:http');

const ROOT = path.join(__dirname, '..');
const acc = require('./cloud-storage-acceptance.js');
const { normalizeSignedUploadTarget } = require('../src/media/storage/signed-upload.js');

const results = [];
const cleanupFixture = {
  runId:'RUN1', bucket:acc.EXPECTED.private, objectKey:'staging/acceptance/RUN1/probe.png',
  verified:true, expectedBytes:1, expectedSha:acc.sha256(Buffer.from('x'))
};
async function checkCleanup(mock, item = cleanupFixture) {
  mock.objects.set(cleanupFixture.objectKey, { buf:Buffer.from('x'), type:'image/png' });
  try {
    return await acc.cleanupKeys(mock.base, 'sb_secret_test', [item], { runId:cleanupFixture.runId });
  } finally { await mock.close(); }
}
function assertDeleteReached(mock) {
  const read = mock.events.findIndex(event => event.path.includes('/authenticated/'));
  const del = mock.events.findIndex(event => event.method === 'DELETE');
  assert.ok(read >= 0 && del > read, 'delete must follow ownership verification');
}
function rec(name, ok, detail={}) { results.push({ name, ok: !!ok, ...detail }); console.log((ok?'PASS':'FAIL') + ' ' + name + (detail.note?(' :: '+detail.note):'')); if(!ok){ console.log('  DETAIL ' + JSON.stringify(detail).slice(0,1200)); process.exitCode = 1; } }
async function test(name, fn) {
  try { const r = await fn(); if (r && r.skipped) { results.push({name, ok:false, skipped:true, note:r.note}); console.log('SKIP ' + name + ' :: ' + r.note); return; } rec(name, true, r||{}); }
  catch (e) { rec(name, false, { error: e && e.message || String(e), stack: e && e.stack }); }
}

function makeFakeTtyInput(chunks) {
  const { EventEmitter } = require('node:events');
  const e = new EventEmitter();
  e.isTTY = true;
  e.isRaw = false;
  e.setRawMode = (v) => { e.isRaw = !!v; e.rawModes.push(!!v); };
  e.rawModes = [];
  e.isPaused = () => false;
  e.resume = () => { e.resumed = true; };
  e.pause = () => { e.paused = true; };
  e.setEncoding = () => {};
  process.nextTick(async () => {
    for (const c of chunks) { await new Promise(r=>setTimeout(r, c.delay||5)); e.emit('data', c.data); }
  });
  return e;
}
function makeOut() { let buf=''; return { write(s){ buf += String(s); }, get text(){ return buf; } }; }

async function main(){
  await test('hidden: normal entry + enter', async () => {
    const stdin = makeFakeTtyInput([{data:'secret123\r'}]);
    const err = makeOut();
    const v = await acc.hidden('KEY', { stdin, stdout: err, forceTTY:true });
    assert.equal(v, 'secret123');
    assert(!err.text.includes('secret123'));
    assert(err.text.includes('KEY:'));
    assert(err.text.endsWith('\n'));
    assert.equal(stdin.isRaw, false);
    assert.equal(stdin.paused, true);
  });

  await test('hidden: paste + CRLF', async () => {
    const stdin = makeFakeTtyInput([{data:'pa'}, {data:'sted-value\r\n'}]);
    const err = makeOut();
    const v = await acc.hidden('KEY', { stdin, stdout: err, forceTTY:true });
    assert.equal(v, 'pasted-value');
    assert(!err.text.includes('pasted-value'));
  });

  await test('hidden: backspace/delete', async () => {
    const stdin = makeFakeTtyInput([{data:'abc\b'}, {data:'d\u007f'}, {data:'e\n'}]);
    const err = makeOut();
    const v = await acc.hidden('KEY', { stdin, stdout: err, forceTTY:true });
    // abc, backspace => ab, d => abd, DEL => ab, e => abe
    assert.equal(v, 'abe');
    assert(!err.text.includes('abe'));
  });

  await test('hidden: Ctrl+C interrupts and restores tty', async () => {
    const stdin = makeFakeTtyInput([{data:'sec'}, {data:'\u0003'}]);
    const err = makeOut();
    await assert.rejects(() => acc.hidden('KEY', { stdin, stdout: err, forceTTY:true }), (e) => e && e.code === 'interrupted');
    assert.equal(stdin.isRaw, false);
    assert.equal(stdin.paused, true);
    assert(!err.text.includes('sec'));
  });

  await test('hidden: empty enter returns empty string', async () => {
    const stdin = makeFakeTtyInput([{data:'\r'}]);
    const err = makeOut();
    const v = await acc.hidden('KEY', { stdin, stdout: err, forceTTY:true });
    assert.equal(v, '');
  });

  await test('hidden: rejects non-tty', async () => {
    await assert.rejects(() => acc.hidden('KEY', { stdin: { isTTY:false }, stdout: makeOut(), forceTTY:false }), (e)=>e && e.code==='secret_input_required');
  });

  // URL normalization / target validation
  const base = acc.EXPECTED.url;
  const bucket = acc.EXPECTED.private;
  await test('signed URL: accepts /object/upload/sign relative path', async () => {
    const r = normalizeSignedUploadTarget('/object/upload/sign/' + bucket + '/staging/a.png?token=t1', base, { bucket, key:'staging/a.png' });
    assert.equal(r.ok, true);
    assert.equal(r.url, base + '/storage/v1/object/upload/sign/' + bucket + '/staging/a.png?token=t1');
  });
  await test('signed URL: accepts full https url', async () => {
    const full = base + '/storage/v1/object/upload/sign/' + bucket + '/staging/a.png?token=t1';
    const r = normalizeSignedUploadTarget(full, base, { bucket, key:'staging/a.png' });
    assert.equal(r.ok, true);
  });
  await test('signed URL: rejects origin mismatch', async () => {
    const r = normalizeSignedUploadTarget('https://evil.example/storage/v1/object/upload/sign/' + bucket + '/staging/a.png?token=t1', base, { bucket, key:'staging/a.png' });
    assert.equal(r.ok, false); assert.equal(r.reason, 'origin_mismatch');
  });
  await test('signed URL: rejects insecure protocol', async () => {
    const r = normalizeSignedUploadTarget('http://jiamcqbmtzjmdwocfwqj.supabase.co/storage/v1/object/upload/sign/' + bucket + '/staging/a.png?token=t1', base, { bucket, key:'staging/a.png' });
    assert.equal(r.ok, false);
  });
  await test('signed URL: rejects bucket mismatch', async () => {
    const r = normalizeSignedUploadTarget('/object/upload/sign/other/staging/a.png?token=t1', base, { bucket, key:'staging/a.png' });
    assert.equal(r.ok, false);
  });
  await test('signed URL: rejects key mismatch', async () => {
    const r = normalizeSignedUploadTarget('/object/upload/sign/' + bucket + '/staging/other.png?token=t1', base, { bucket, key:'staging/a.png' });
    assert.equal(r.ok, false); assert.equal(r.reason, 'key_mismatch');
  });
  await test('signed URL: rejects missing token', async () => {
    const r = normalizeSignedUploadTarget('/object/upload/sign/' + bucket + '/staging/a.png', base, { bucket, key:'staging/a.png' });
    assert.equal(r.ok, false); assert.equal(r.reason, 'missing_token');
  });
  await test('signed URL: rejects malformed url', async () => {
    const r = normalizeSignedUploadTarget('http://[bad', base, { bucket, key:'staging/a.png' });
    assert.equal(r.ok, false);
  });
  await test('signed URL: loopback http allowed only when explicitly enabled', async () => {
    const local = 'http://127.0.0.1:54321';
    const ok = normalizeSignedUploadTarget('/object/upload/sign/' + bucket + '/staging/a.png?token=t1', local, { bucket, key:'staging/a.png', allowInsecureLoopback:true });
    const bad = normalizeSignedUploadTarget('/object/upload/sign/' + bucket + '/staging/a.png?token=t1', local, { bucket, key:'staging/a.png', allowInsecureLoopback:false });
    assert.equal(ok.ok, true);
    assert.equal(bad.ok, false);
  });
  await test('signed URL: encoded key is matched safely', async () => {
    const key = 'staging/acceptance/x/ file%.png';
    const encoded = 'staging/acceptance/x/%20file%25.png';
    const r = normalizeSignedUploadTarget('/object/upload/sign/' + bucket + '/' + encoded + '?token=t1', base, { bucket, key });
    assert.equal(r.ok, true);
    assert.equal(r.url, base + '/storage/v1/object/upload/sign/' + bucket + '/' + encoded + '?token=t1');
  });

  // delete classifier
  await test('delete classifier: 404 NoSuchKey confirmed', async () => {
    const r = acc.classifyDeleteConfirmation({status:404},{code:'NoSuchKey',message:'Object not found'});
    assert.equal(r.confirmed, true);
  });
  await test('delete classifier: 400 InvalidRequest unknown', async () => {
    const r = acc.classifyDeleteConfirmation({status:400},{code:'InvalidRequest',message:'Bad request'});
    assert.equal(r.confirmed, false); assert.equal(r.state,'unknown');
  });
  await test('delete classifier: 404 NoSuchBucket unknown', async () => {
    const r = acc.classifyDeleteConfirmation({status:404},{code:'NoSuchBucket',message:'Bucket not found'});
    assert.equal(r.confirmed, false); assert.equal(r.reason, 'bucket_missing');
  });
  await test('delete classifier: 503 unknown', async () => {
    const r = acc.classifyDeleteConfirmation({status:503},{error:'service unavailable'});
    assert.equal(r.confirmed, false);
  });
  await test('delete classifier: 200 present unknown/not confirmed', async () => {
    const r = acc.classifyDeleteConfirmation({status:200},{name:'x.png',size:12});
    assert.equal(r.confirmed, false); assert.equal(r.state,'present');
  });

  // live() local mock: success path with cleanup
  await test('live direct-smoke local mock success + cleanup confirmed', async () => {
    const mock = await acc.mockServer();
    try {
      const report = await acc.live(false, { _localTest:true, baseUrl: mock.base, serviceKey:'sb_secret_test', publishableKey:'sb_publishable_test', runId:'RUN-SUCCESS', bytes: acc.pngBuffer(64,48,'ok') });
      assert.equal(report.ok, true);
      assert.equal(report.summary.fail, 0);
      assert.equal(report.summary.unknown, 0);
      assert.equal(report.cleanup.ok, true);
      assert.equal(report.checks.put.status, 'pass');
      assert.equal(report.checks.read.status, 'pass');
      assert.equal(report.checks.anonymousPrivateRead.status, 'pass');
      assert.equal(mock.objects.size, 0);
    } finally { await mock.close(); }
  });

  await test('live browser-live local mock success + xhr shape', async () => {
    const mock = await acc.mockServer();
    try {
      const report = await acc.live(true, { _localTest:true, baseUrl: mock.base, serviceKey:'sb_secret_test', publishableKey:'sb_publishable_test', runId:'RUN-BROWSER', bytes: acc.pngBuffer(64,48,'browser') });
      if (report.checks.put && report.checks.put.status === 'skipped') return { skipped:true, note:'Playwright/Chrome unavailable' };
      assert.equal(report.ok, true);
      assert.equal(report.cleanup.ok, true);
      assert.equal(mock.objects.size, 0);
    } finally { await mock.close(); }
  });

  await test('live fails when signed upload create fails but no orphan cleanup needed', async () => {
    const bad = http.createServer((req,res)=>{
      const u=new URL(req.url,'http://127.0.0.1');
      if(req.method==='GET' && /^\/storage\/v1\/bucket\//.test(u.pathname)) { res.writeHead(200,{'content-type':'application/json'}); return res.end(JSON.stringify({id:u.pathname.split('/').pop(), public:false, file_size_limit:8388608})); }
      const info=/^\/storage\/v1\/object\/info\/([^/]+)\/(.+)$/.exec(u.pathname);
      if(req.method==='GET'&&info) { res.writeHead(404,{'content-type':'application/json'}); return res.end(JSON.stringify({code:'NoSuchKey',message:'Object not found'})); }
      if(req.method==='POST' && /\/storage\/v1\/object\/upload\/sign\//.test(u.pathname)) { res.writeHead(500,{'content-type':'application/json'}); return res.end(JSON.stringify({error:'sign_failed'})); }
      res.writeHead(500,{'content-type':'application/json'}); res.end(JSON.stringify({error:'fail'}));
    });
    await new Promise(r=>bad.listen(0,'127.0.0.1',r));
    const base = 'http://127.0.0.1:' + bad.address().port;
    try {
      const report = await acc.live(false, { _localTest:true, baseUrl: base, serviceKey:'sb_secret_test', publishableKey:'sb_publishable_test', runId:'RUN-SIGNFAIL', bytes: acc.pngBuffer(32,32,'x') });
      assert.equal(report.ok, false);
      assert.equal(report.failure.code, 'signed_upload_create_failed');
      assert.equal((report.cleanup?.attempted||[]).length, 0);
    } finally { await new Promise(r=>bad.close(r)); }
  });

  await test('live put failure still runs cleanup (no false success)', async () => {
    const mock = await acc.mockServer({ failPutOnce:true });
    try {
      const report = await acc.live(false, { _localTest:true, baseUrl: mock.base, serviceKey:'sb_secret_test', publishableKey:'sb_publishable_test', runId:'RUN-PUTFAIL', bytes: acc.pngBuffer(64,48,'putfail') });
      assert.equal(report.ok, false);
      assert.equal(report.failure.code, 'upload_put_failed');
      // A 5xx response can hide a late write: never declare cleanup clean.
      assert.equal(mock.objects.size, 0);
      assert.equal(report.cleanup.ok, false);
      assert.equal(report.cleanup.pending.length, 1);
    } finally { await mock.close(); }
  });

  await test('live sha mismatch triggers cleanup and failure', async () => {
    const objects=new Map();
    const server=http.createServer(async(req,res)=>{
      const u=new URL(req.url,'http://127.0.0.1'); const json=(s,b)=>{res.writeHead(s,{'content-type':'application/json'});res.end(JSON.stringify(b));};
      const bucketMatch=/^\/storage\/v1\/bucket\/([^/]+)$/.exec(u.pathname); if(req.method==='GET'&&bucketMatch) return json(200,{id:decodeURIComponent(bucketMatch[1]),public:false,file_size_limit:8388608});
      const sign=/^\/storage\/v1\/object\/upload\/sign\/([^/]+)\/(.+)$/.exec(u.pathname);
      if(req.method==='POST'&&sign){ const token='tok'; return json(200,{url:'http://127.0.0.1:'+server.address().port+'/storage/v1/object/upload/sign/'+encodeURIComponent(decodeURIComponent(sign[1]))+'/'+encodeURIComponent(decodeURIComponent(sign[2]))+'?token='+token}); }
      const up=/^\/storage\/v1\/object\/upload\/sign\/([^/]+)\/(.+)$/.exec(u.pathname);
      if(req.method==='PUT'&&up&&u.searchParams.get('token')){ const chunks=[]; for await (const c of req) chunks.push(c); objects.set(decodeURIComponent(up[2]),{buf:Buffer.concat(chunks),type:req.headers['content-type']}); return json(200,{ok:true}); }
      const info=/^\/storage\/v1\/object\/info\/([^/]+)\/(.+)$/.exec(u.pathname);
      if(req.method==='GET'&&info){ const key=decodeURIComponent(info[2]); const o=objects.get(key); if(!o) return json(404,{code:'NoSuchKey',message:'Object not found'}); return json(200,{name:key.split('/').pop(),metadata:{size:o.buf.length}}); }
      const auth=/^\/storage\/v1\/object\/authenticated\/([^/]+)\/(.+)$/.exec(u.pathname);
      if(req.method==='GET'&&auth){ const key=decodeURIComponent(auth[2]); const o=objects.get(key); if(!o) return json(404,{code:'NoSuchKey',message:'Object not found'}); const bad=Buffer.from(o.buf); bad[0]=bad[0]^0xff; res.writeHead(200,{'content-type':o.type}); res.end(bad); return; }
      const pub=/^\/storage\/v1\/object\/public\/([^/]+)\/(.+)$/.exec(u.pathname);
      if(req.method==='GET'&&pub) return json(403,{error:'Forbidden',message:'access denied'});
      if(req.method==='DELETE'&&u.pathname.startsWith('/storage/v1/object/')){ const body=JSON.parse(await new Promise(r=>{let d='';req.on('data',c=>d+=c);req.on('end',()=>r(d||'{}'));})); for(const pfx of body.prefixes||[]) objects.delete(pfx); return json(200,{ok:true}); }
      return json(404,{error:'not_found'});
    });
    await new Promise(r=>server.listen(0,'127.0.0.1',r));
    const base='http://127.0.0.1:'+server.address().port;
    try {
      const report = await acc.live(false, { _localTest:true, baseUrl: base, serviceKey:'sb_secret_test', publishableKey:'sb_publishable_test', runId:'RUN-SHA', bytes: acc.pngBuffer(64,48,'sha') });
      assert.equal(report.ok, false);
      assert.equal(report.failure.code, 'sha_mismatch');
      // Corrupted bytes cannot be proven ours, so cleanup leaves them pending.
      assert.equal(report.cleanup.ok, false);
      assert.equal(report.cleanup.pending[0].reasonCode, 'byte_integrity_mismatch');
      assert.equal(objects.size, 1);
    } finally { await new Promise(r=>server.close(r)); }
  });

  await test('delete confirmation: 400 InvalidRequest is unknown (not confirmed)', async () => {
    const mock = await acc.mockServer({ infoBehavior: () => mock.events.some(e => e.method === 'DELETE') ? { status:400, body:{code:'InvalidRequest'} } : null });
    const r = await checkCleanup(mock);
    assertDeleteReached(mock);
    assert.equal(r.ok, false);
    assert.equal(r.pending[0].confirmation.reason, 'bad_request');
  });

  await test('delete confirmation: 404 NoSuchBucket is unknown', async () => {
    const mock = await acc.mockServer({ infoBehavior: () => mock.events.some(e => e.method === 'DELETE') ? { status:404, body:{code:'NoSuchBucket'} } : null });
    const r = await checkCleanup(mock);
    assertDeleteReached(mock);
    assert.equal(r.ok, false);
    assert.equal(r.pending[0].confirmation.reason, 'bucket_missing');
  });

  await test('delete confirmation: 404 NoSuchKey is confirmed absent', async () => {
    const mock = await acc.mockServer();
    const r = await checkCleanup(mock);
    assertDeleteReached(mock);
    assert.equal(r.ok, true);
    assert.equal(r.confirmed.length, 1);
  });

  await test('cleanup DELETE is an exact object path with no prefixes body', async () => {
    const seen = [];
    const server = http.createServer(async (req,res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      const json = (st,b) => { res.writeHead(st,{'content-type':'application/json'}); res.end(JSON.stringify(b)); };
      if (req.method === 'DELETE' && u.pathname.startsWith('/storage/v1/object/')) {
        let body = '';
        for await (const chunk of req) body += chunk;
        seen.push({ method:req.method, path:u.pathname, body });
        return json(200, { message:'Successfully deleted' });
      }
      if (req.method === 'GET' && u.pathname.startsWith('/storage/v1/object/info/')) {
        return seen.length ? json(404, { code:'NoSuchKey' }) : json(200, { size:1 });
      }
      if (req.method === 'GET' && u.pathname.includes('/authenticated/')) return res.end('x');
      return json(404, { code:'NoSuchKey', message:'Object not found' });
    });
    await new Promise(r => server.listen(0,'127.0.0.1',r));
    const base = 'http://127.0.0.1:' + server.address().port;
    try {
      const r = await acc.cleanupKeys(base, 'sb_secret_test', [cleanupFixture], { runId:cleanupFixture.runId });
      assert.equal(r.ok, true);
      assert.equal(seen.length, 1);
      assert.equal(seen[0].method, 'DELETE');
      assert.equal(seen[0].path, '/storage/v1/object/samar-private/' + cleanupFixture.objectKey);
      assert.equal(seen[0].body, '');
    } finally { await new Promise(r => server.close(r)); }
  });

  await test('cleanup refuses to claim success when delete returns 503 then info 200', async () => {
    const mock = await acc.mockServer({ failDeleteCount:1 });
    const r = await checkCleanup(mock);
    assertDeleteReached(mock);
    assert.equal(r.ok, false);
    assert.equal(r.pending[0].deleteStatus, 503);
    assert.equal(r.pending[0].confirmation.state, 'present');
  });

  // summarizeChecks policy
  await test('summarizeChecks: skipped required check fails overall', async () => {
    const s = acc.summarizeChecks({ a:{status:'pass',ok:true}, b:{status:'skipped',ok:false,skipped:true} });
    assert.equal(s.ok, false);
  });
  await test('summarizeChecks: optional skipped does not fail overall but is visible', async () => {
    const s = acc.summarizeChecks({ a:{status:'pass',ok:true}, b:{status:'skipped',ok:false,skipped:true} }, { optional:['b'] });
    assert.equal(s.ok, true);
    assert.equal(s.skipped, 1);
  });
  await test('summarizeChecks: unknown fails overall', async () => {
    const s = acc.summarizeChecks({ a:{status:'pass',ok:true}, b:{status:'unknown',ok:false} });
    assert.equal(s.ok, false);
  });

  // no secret leakage in report
  await test('sanitizeReport redacts token/url/keys', async () => {
    const r = acc.sanitizeReport({ signedUrl:'https://x.test/storage/v1/object/upload/sign/a/b.png?token=SECRET', token:'SECRET', nested:{apikey:'k'} });
    assert.equal(r.signedUrl, '[redacted]');
    assert.equal(r.token, '[redacted]');
    assert.equal(r.nested.apikey, '[redacted]');
  });

  // existing object precondition
  await test('live fails when target object already exists (no overwrite)', async () => {
    const mock = await acc.mockServer();
    try {
      mock.objects.set('staging/acceptance/RUN-EXISTS/probe.png', { buf: Buffer.from('old'), type:'image/png' });
      const report = await acc.live(false, { _localTest:true, baseUrl: mock.base, serviceKey:'sb_secret_test', publishableKey:'sb_publishable_test', runId:'RUN-EXISTS', bytes: acc.pngBuffer(64,48,'exists') });
      assert.equal(report.ok, false);
      assert.equal(report.failure.code, 'precondition_exists');
      // original object must remain
      assert.equal(Buffer.from(mock.objects.get('staging/acceptance/RUN-EXISTS/probe.png').buf).toString(), 'old');
    } finally { await mock.close(); }
  });

  // privacy: 500 must be unknown, not pass
  await test('privacy check treats 500 as unknown, not pass', async () => {
    const mock = await acc.mockServer({ publicReadBehavior: { status:500, body:{error:'boom'} } });
    try {
      const report = await acc.live(false, { _localTest:true, baseUrl: mock.base, serviceKey:'sb_secret_test', publishableKey:'sb_publishable_test', runId:'RUN-PRIV500', bytes: acc.pngBuffer(64,48,'priv') });
      assert.equal(report.checks.anonymousPrivateRead.status, 'unknown');
      assert.equal(report.ok, false);
    } finally { await mock.close(); }
  });

  await test('privacy check treats 404 as unknown (not proof)', async () => {
    const mock = await acc.mockServer({ publicReadBehavior: { status:404, body:{code:'NoSuchKey',message:'Object not found'} } });
    try {
      const report = await acc.live(false, { _localTest:true, baseUrl: mock.base, serviceKey:'sb_secret_test', publishableKey:'sb_publishable_test', runId:'RUN-PRIV404', bytes: acc.pngBuffer(64,48,'priv2') });
      assert.equal(report.checks.anonymousPrivateRead.status, 'unknown');
      assert.equal(report.ok, false);
    } finally { await mock.close(); }
  });

  await test('privacy check treats 429 as unknown (not proof)', async () => {
    const mock = await acc.mockServer({ publicReadBehavior: { status:429, body:{error:'rate_limited'} } });
    try {
      const report = await acc.live(false, { _localTest:true, baseUrl: mock.base, serviceKey:'sb_secret_test', publishableKey:'sb_publishable_test', runId:'RUN-PRIV429', bytes: acc.pngBuffer(64,48,'priv429') });
      assert.equal(report.checks.anonymousPrivateRead.status, 'unknown');
      assert.equal(report.ok, false);
    } finally { await mock.close(); }
  });

  await test('privacy check treats network error as unknown (not proof)', async () => {
    const http=require('node:http');
    const objects=new Map();
    const server=http.createServer(async(req,res)=>{
      const u=new URL(req.url,'http://127.0.0.1');
      const json=(st,b)=>{res.writeHead(st,{'content-type':'application/json'});res.end(JSON.stringify(b));};
      const bucketMatch=/^\/storage\/v1\/bucket\/([^/]+)$/.exec(u.pathname);
      if(req.method==='GET'&&bucketMatch) return json(200,{id:decodeURIComponent(bucketMatch[1]),public:false,file_size_limit:8388608});
      const sign=/^\/storage\/v1\/object\/upload\/sign\/([^/]+)\/(.+)$/.exec(u.pathname);
      if(req.method==='POST'&&sign){ return json(200,{url:'http://127.0.0.1:'+server.address().port+'/storage/v1/object/upload/sign/'+encodeURIComponent(decodeURIComponent(sign[1]))+'/'+encodeURIComponent(decodeURIComponent(sign[2]))+'?token=tok'}); }
      const up=/^\/storage\/v1\/object\/upload\/sign\/([^/]+)\/(.+)$/.exec(u.pathname);
      if(req.method==='PUT'&&up&&u.searchParams.get('token')){ const chunks=[]; for await (const c of req) chunks.push(c); objects.set(decodeURIComponent(up[2]),{buf:Buffer.concat(chunks),type:req.headers['content-type']}); return json(200,{ok:true}); }
      const info=/^\/storage\/v1\/object\/info\/([^/]+)\/(.+)$/.exec(u.pathname);
      if(req.method==='GET'&&info){ const key=decodeURIComponent(info[2]); const o=objects.get(key); if(!o) return json(404,{code:'NoSuchKey',message:'Object not found'}); return json(200,{name:key.split('/').pop(),metadata:{size:o.buf.length}}); }
      const auth=/^\/storage\/v1\/object\/authenticated\/([^/]+)\/(.+)$/.exec(u.pathname);
      if(req.method==='GET'&&auth){ const key=decodeURIComponent(auth[2]); const o=objects.get(key); if(!o) return json(404,{code:'NoSuchKey',message:'Object not found'}); res.writeHead(200,{'content-type':o.type}); res.end(o.buf); return; }
      const pub=/^\/storage\/v1\/object\/public\/([^/]+)\/(.+)$/.exec(u.pathname);
      if(req.method==='GET'&&pub){ req.socket.destroy(); return; }
      if(req.method==='DELETE'&&u.pathname.startsWith('/storage/v1/object/')){ const body=JSON.parse(await new Promise(r=>{let d='';req.on('data',c=>d+=c);req.on('end',()=>r(d||'{}'));})); for(const pfx of body.prefixes||[]) objects.delete(pfx); return json(200,{ok:true}); }
      return json(404,{error:'not_found'});
    });
    await new Promise(r=>server.listen(0,'127.0.0.1',r));
    const base='http://127.0.0.1:'+server.address().port;
    try {
      const report = await acc.live(false, { _localTest:true, baseUrl: base, serviceKey:'sb_secret_test', publishableKey:'sb_publishable_test', runId:'RUN-PRIVNET', bytes: acc.pngBuffer(64,48,'privnet') });
      assert.equal(report.checks.anonymousPrivateRead.status, 'unknown');
      assert.equal(report.ok, false);
    } finally { await new Promise(r=>server.close(r)); }
  });


  await test('live put failure leaves no stored object and cleanup is confirmed', async () => {
    const mock = await acc.mockServer({ failPutOnce:true });
    try {
      const report = await acc.live(false, { _localTest:true, baseUrl: mock.base, serviceKey:'sb_secret_test', publishableKey:'sb_publishable_test', runId:'RUN-PUTFAIL2', bytes: acc.pngBuffer(64,48,'putfail2') });
      assert.equal(report.ok, false);
      assert.equal(report.failure.code, 'upload_put_failed');
      assert.equal(mock.objects.size, 0);
      assert.equal(report.cleanup.ok, false);
      assert.equal(report.cleanup.pending.length, 1);
    } finally { await mock.close(); }
  });

  await test('live interrupted mid-put (socket destroy) does not report success and cleanup resolves absence', async () => {
    const mock = await acc.mockServer({ abortPutMidway:true });
    try {
      const report = await acc.live(false, { _localTest:true, baseUrl: mock.base, serviceKey:'sb_secret_test', publishableKey:'sb_publishable_test', runId:'RUN-ABORT', bytes: acc.pngBuffer(64,48,'abort') });
      assert.equal(report.ok, false);
      assert.notEqual(report.failure?.code, undefined);
      // An aborted request is an uncertain write; absence at this instant is not proof.
      assert.equal(mock.objects.size, 0);
      assert.equal(report.cleanup.ok, false);
      assert.equal(report.cleanup.pending.length, 1);
    } finally { await mock.close(); }
  });

  await test('delete confirmation: DELETE 200 but object still present => unknown pending', async () => {
    const mock = await acc.mockServer({ deleteBehavior: () => ({ status:200, body:{} }) });
    const r = await checkCleanup(mock);
    assertDeleteReached(mock);
    assert.equal(r.ok, false);
    assert.equal(r.pending[0].confirmation.state, 'present');
  });

  await test('no overwrite: pre-existing key is never deleted by cleanup path when precondition fails', async () => {
    const mock = await acc.mockServer();
    try {
      mock.objects.set('staging/acceptance/RUN-EXISTS2/probe.png', { buf: Buffer.from('original'), type:'image/png' });
      const report = await acc.live(false, { _localTest:true, baseUrl: mock.base, serviceKey:'sb_secret_test', publishableKey:'sb_publishable_test', runId:'RUN-EXISTS2', bytes: acc.pngBuffer(64,48,'exists2') });
      assert.equal(report.failure.code, 'precondition_exists');
      assert.equal(Buffer.from(mock.objects.get('staging/acceptance/RUN-EXISTS2/probe.png').buf).toString(), 'original');
      assert.equal((report.cleanup?.attempted||[]).length, 0);
    } finally { await mock.close(); }
  });

  await test('signed URL normalization blocks redirect-to-other-origin by rejecting origin mismatch before fetch', async () => {
    const bad = acc.normalizeSignedUploadUrl('https://example.com/storage/v1/object/upload/sign/samar-private/staging/x.png?token=t', acc.EXPECTED.url, acc.EXPECTED.private, 'staging/x.png');
    assert.equal(bad.ok, false);
    assert.equal(bad.reason, 'origin_mismatch');
  });

  await test('self-test --skip-readiness marks partial and does not claim full pass', async () => {
    const r = await acc.selfTest({ skipReadiness:true });
    assert.equal(r.partial, true);
    assert.equal(r.overallStatus, 'partial');
    assert.equal(r.ok, false);
    assert.equal(r.checks.fullMediaCycleSimulation.status, 'skipped');
  });

  await test('cleanup pending is reported when delete cannot be confirmed', async () => {
    const mock = await acc.mockServer({ infoBehavior: () => mock.events.some(e => e.method === 'DELETE') ? { status:500, body:{} } : null });
    const r = await checkCleanup(mock);
    assertDeleteReached(mock);
    assert.equal(r.ok, false);
    assert.equal(r.pending[0].objectKey, cleanupFixture.objectKey);
    assert.equal(r.pending[0].confirmation.confirmed, false);
  });

  await test('cleanup blocks incomplete or foreign evidence and changed object bytes', async () => {
    for (const override of [{ verified:false }, { runId:'OTHER' }, { bucket:acc.EXPECTED.published },
      { objectKey:'staging/acceptance/RUN1/foreign.png' }, { expectedSha:null },
      { expectedBytes:undefined }, { expectedSha:acc.sha256(Buffer.from('y')) }]) {
      const mock = await acc.mockServer();
      const r = await checkCleanup(mock, { ...cleanupFixture, ...override });
      assert.equal(r.ok, false);
      assert.equal(r.pending.length, 1);
      assert.equal(mock.events.some(e => e.method === 'DELETE'), false);
    }
  });

  await test('delete classifier: 400 not_found is not proof of absence', async () => {
    const r = acc.classifyDeleteConfirmation({status:400},{code:'not_found',message:'not found'});
    assert.equal(r.confirmed, false); assert.equal(r.state, 'unknown');
  });

  await test('signed URL: userinfo is rejected', async () => {
    const r = normalizeSignedUploadTarget('https://user:pass@jiamcqbmtzjmdwocfwqj.supabase.co/storage/v1/object/upload/sign/' + bucket + '/staging/a.png?token=t1', base, { bucket, key:'staging/a.png' });
    assert.equal(r.ok, false); assert.equal(r.reason, 'userinfo_not_allowed');
  });
  await test('signed URL: duplicate token is rejected', async () => {
    const r = normalizeSignedUploadTarget('/object/upload/sign/' + bucket + '/staging/a.png?token=t1&token=t2', base, { bucket, key:'staging/a.png' });
    assert.equal(r.ok, false); assert.equal(r.reason, 'duplicate_token');
  });
  await test('signed URL: whitespace-only token is rejected', async () => {
    const r = normalizeSignedUploadTarget('/object/upload/sign/' + bucket + '/staging/a.png?token=%20%20', base, { bucket, key:'staging/a.png' });
    assert.equal(r.ok, false); assert.equal(r.reason, 'empty_token');
  });
  await test('signed URL: malformed percent encoding never throws URIError', async () => {
    const r = normalizeSignedUploadTarget('/object/upload/sign/' + bucket + '/staging/bad%ZZ.png?token=t1', base, { bucket, key:'staging/bad%ZZ.png' });
    assert.equal(r.ok, false); assert.equal(r.reason, 'malformed_encoding');
    const invalidToken = normalizeSignedUploadTarget('/object/upload/sign/' + bucket + '/staging/a.png?token=%FF', base, { bucket, key:'staging/a.png' });
    assert.equal(invalidToken.ok, false); assert.equal(invalidToken.reason, 'malformed_encoding');
  });

  await test('privacy: 400 InvalidRequest is not proof', async () => {
    const mock = await acc.mockServer({ publicReadBehavior:{ status:400, body:{ code:'InvalidRequest', message:'InvalidRequest' } } });
    try {
      const report = await acc.live(false, { _localTest:true, baseUrl:mock.base, serviceKey:'sb_secret_test', publishableKey:'sb_publishable_test', runId:'RUN-PRIV400', bytes:acc.pngBuffer(32,24,'p400') });
      assert.notEqual(report.checks.anonymousPrivateRead.status, 'pass');
      assert.equal(report.ok, false);
    } finally { await mock.close(); }
  });
  await test('privacy: 400 Bucket not found is not proof', async () => {
    const mock = await acc.mockServer({ publicReadBehavior:{ status:400, body:{ message:'Bucket not found' } } });
    try {
      const report = await acc.live(false, { _localTest:true, baseUrl:mock.base, serviceKey:'sb_secret_test', publishableKey:'sb_publishable_test', runId:'RUN-PRIVNOBUCKET', bytes:acc.pngBuffer(32,24,'pnb') });
      assert.notEqual(report.checks.anonymousPrivateRead.status, 'pass');
      assert.equal(report.ok, false);
    } finally { await mock.close(); }
  });
  await test('privacy: 401 Invalid API key is not proof', async () => {
    const mock = await acc.mockServer({ publicReadBehavior:{ status:401, body:{ message:'Invalid API key' } } });
    try {
      const report = await acc.live(false, { _localTest:true, baseUrl:mock.base, serviceKey:'sb_secret_test', publishableKey:'sb_publishable_test', runId:'RUN-PRIVKEY', bytes:acc.pngBuffer(32,24,'pkey') });
      assert.notEqual(report.checks.anonymousPrivateRead.status, 'pass');
      assert.equal(report.ok, false);
    } finally { await mock.close(); }
  });
  await test('privacy: 403 Invalid JWT is not proof', async () => {
    const mock = await acc.mockServer({ publicReadBehavior:{ status:403, body:{ message:'Invalid JWT' } } });
    try {
      const report = await acc.live(false, { _localTest:true, baseUrl:mock.base, serviceKey:'sb_secret_test', publishableKey:'sb_publishable_test', runId:'RUN-PRIVJWT', bytes:acc.pngBuffer(32,24,'pjwt') });
      assert.notEqual(report.checks.anonymousPrivateRead.status, 'pass');
      assert.equal(report.ok, false);
    } finally { await mock.close(); }
  });

  await test('bucket size limit: missing one limit is not pass', async () => {
    const mock = await acc.mockServer({ buckets:{ [acc.EXPECTED.published]:{ id:acc.EXPECTED.published, public:false, file_size_limit:null }, [acc.EXPECTED.private]:{ id:acc.EXPECTED.private, public:false, file_size_limit:8388608 } } });
    try {
      const report = await acc.live(false, { _localTest:true, baseUrl:mock.base, serviceKey:'sb_secret_test', publishableKey:'sb_publishable_test', runId:'RUN-LIMIT', bytes:acc.pngBuffer(32,24,'lim') });
      assert.notEqual(report.checks.bucketSizeLimit.status, 'pass');
      assert.equal(report.ok, false);
      assert.equal(mock.events.some(e => e.method !== 'GET'), false);
    } finally { await mock.close(); }
  });

  await test('preflight rejects malformed credentials, wrong bucket identity and wrong limits without writing', async () => {
    const id = acc.EXPECTED.published;
    const valid = { id, public:false, file_size_limit:8388608 };
    for (const [bucket, credentials, failure] of [
      [valid, { serviceKey:'sb_publishable_fake' }, 'credential_input_invalid'],
      [valid, { publishableKey:'sb_secret_fake' }, 'credential_input_invalid'],
      [{ ...valid, id:'other' }, {}, 'bucket_check_failed'],
      [{ ...valid, public:true }, {}, 'bucket_check_failed'],
      [{ ...valid, file_size_limit:8388607 }, {}, 'bucket_size_limit_unverified']
    ]) {
      const mock = await acc.mockServer({ buckets:{ [id]:bucket } });
      try {
        const report = await acc.live(false, { _localTest:true, baseUrl:mock.base, serviceKey:'sb_secret_test',
          publishableKey:'sb_publishable_test', ...credentials });
        assert.equal(report.failure.code, failure);
        assert.equal(report.ok, false);
        assert.equal(mock.events.some(e => e.method !== 'GET'), false);
        if (failure === 'credential_input_invalid') assert.equal(mock.events.length, 0);
      } finally { await mock.close(); }
    }
  });

  await test('bucket+key state is separated and public path cannot read private', async () => {
    const mock = await acc.mockServer({ requireReaderRole:true });
    try {
      const sameKey = 'acceptance/shared.png';
      mock.objects.set(sameKey, { buf:Buffer.from('PUBLIC'), type:'image/png' }, acc.EXPECTED.published);
      mock.objects.set(sameKey, { buf:Buffer.from('PRIVATE'), type:'image/png' }, acc.EXPECTED.private);
      assert.equal(Buffer.from(mock.objects.get(sameKey, acc.EXPECTED.published).buf).toString(), 'PUBLIC');
      assert.equal(Buffer.from(mock.objects.get(sameKey, acc.EXPECTED.private).buf).toString(), 'PRIVATE');
      for (const [bucket, content] of [[acc.EXPECTED.published, 'PUBLIC'], [acc.EXPECTED.private, 'PRIVATE']]) {
        for (const role of [null, 'published-reader', 'other-user', 'service']) {
          const headers = role ? { 'x-reader-role':role } : {};
          const suffix = '/' + bucket + '/' + encodeURIComponent(sameKey);
          const publicRead = await acc.request(mock.base + '/storage/v1/object/public' + suffix, { headers });
          assert.equal(publicRead.status, 403);
          const authenticated = await acc.request(mock.base + '/storage/v1/object/authenticated' + suffix, { headers });
          if (role === 'service' || (role === 'published-reader' && bucket === acc.EXPECTED.published)) {
            assert.equal(authenticated.status, 200);
            assert.equal(await authenticated.text(), content);
          } else {
            assert.equal(authenticated.status, 403);
          }
        }
      }
    } finally { await mock.close(); }
  });

  await test('409 conflict preserves unrelated bytes and deletes nothing', async () => {
    let deletes = 0;
    const foreign = Buffer.from('UNRELATED-FILE');
    const server = http.createServer(async (req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      const json = (status, body) => { res.writeHead(status, { 'content-type':'application/json' }); res.end(JSON.stringify(body)); };
      if (req.method === 'GET' && /^\/storage\/v1\/bucket\//.test(u.pathname)) return json(200, { id:u.pathname.split('/').pop(), public:false, file_size_limit:8388608 });
      if (req.method === 'GET' && u.pathname.includes('/object/info/')) return json(404, { code:'NoSuchKey', message:'Object not found' });
      if (req.method === 'POST' && u.pathname.includes('/object/upload/sign/')) return json(200, { url:'http://127.0.0.1:' + server.address().port + u.pathname + '?token=fake' });
      if (req.method === 'PUT') { stored = foreign; return json(409, { code:'Duplicate' }); }
      if (req.method === 'DELETE') { deletes++; return json(200, { ok:true }); }
      return json(404, { code:'NoSuchKey' });
    });
    let stored = null;
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    try {
      const report = await acc.live(false, { _localTest:true, baseUrl:'http://127.0.0.1:' + server.address().port, serviceKey:'sb_secret_test', publishableKey:'sb_publishable_test', runId:'RUN-409', bytes:acc.pngBuffer(32,24,'conflict') });
      assert.equal(report.ok, false);
      assert.equal(deletes, 0);
      assert.equal(stored && stored.equals(foreign), true);
    } finally { await new Promise(r => server.close(r)); }
  });

  await test('late write after response loss remains pending', async () => {
    let deletes = 0;
    let stored = null;
    const server = http.createServer(async (req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      const json = (status, body) => { res.writeHead(status, { 'content-type':'application/json' }); res.end(JSON.stringify(body)); };
      if (req.method === 'GET' && /^\/storage\/v1\/bucket\//.test(u.pathname)) return json(200, { id:u.pathname.split('/').pop(), public:false, file_size_limit:8388608 });
      if (req.method === 'GET' && u.pathname.includes('/object/info/')) return stored ? json(200, { name:'probe.png', bucket_id:acc.EXPECTED.private, metadata:{ size:stored.length } }) : json(404, { code:'NoSuchKey' });
      if (req.method === 'POST' && u.pathname.includes('/object/upload/sign/')) return json(200, { url:'http://127.0.0.1:' + server.address().port + u.pathname + '?token=fake' });
      if (req.method === 'PUT') {
        for await (const c of req) {}
        setTimeout(() => { stored = Buffer.from('LATE'); }, 10);
        req.socket.destroy(); return;
      }
      if (req.method === 'DELETE') { deletes++; stored = null; return json(200, { ok:true }); }
      return json(404, { code:'NoSuchKey' });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    try {
      const report = await acc.live(false, { _localTest:true, baseUrl:'http://127.0.0.1:' + server.address().port, serviceKey:'sb_secret_test', publishableKey:'sb_publishable_test', runId:'RUN-LATE', bytes:acc.pngBuffer(32,24,'late'), cleanupAttempts:1 });
      assert.equal(report.ok, false);
      assert.equal(deletes, 0);
      assert.equal(report.cleanup.ok, false);
      assert.equal(report.cleanup.pending.length, 1);
    } finally { await new Promise(r => server.close(r)); }
  });

  await test('fatal error report is redacted and summary fails', async () => {
    const original = global.fetch;
    const sentinel = 'sb_secret_FAKE_SENTINEL_ONLY';
    global.fetch = async () => { throw new Error('test: ' + sentinel); };
    try {
      const report = await acc.live(false, { _localTest:true, baseUrl:'http://127.0.0.1:49999', serviceKey:sentinel, publishableKey:'sb_publishable_fake', runId:'RUN-ERROR', bytes:acc.pngBuffer(32,24,'err') });
      const text = JSON.stringify(report);
      assert.equal(report.ok, false);
      assert.equal(report.summary.ok, false);
      assert.equal(text.includes(sentinel), false);
    } finally { global.fetch = original; }
  });

  await test('AbortSignal during request is reported as uncertain pending', async () => {
    const mock = await acc.mockServer({ putDelayMs:250 });
    const controller = new AbortController();
    try {
      const p = acc.live(false, { _localTest:true, baseUrl:mock.base, serviceKey:'sb_secret_test', publishableKey:'sb_publishable_test', runId:'RUN-SIGINT-REQ', bytes:acc.pngBuffer(32,24,'sig'), signal:controller.signal });
      // Abort only after the PUT is observed, so the test always interrupts an in-flight request.
      const deadline = Date.now() + 5000;
      while (!mock.events.some(e => e.method === 'PUT') && Date.now() < deadline) {
        await new Promise(r => setTimeout(r, 5));
      }
      controller.abort();
      const report = await p;
      assert.equal(report.ok, false);
      assert.equal(report.interrupted, true);
      assert.equal(report.cleanup.ok, false);
      assert.equal(report.cleanup.pending.length, 1);
    } finally { await mock.close(); acc.resetInterruptState(); }
  });

  await test('AbortSignal after request during cleanup is not declared clean', async () => {
    const controller = new AbortController();
    const mock = await acc.mockServer({ deleteDelayMs:250, deleteBehavior:async () => { controller.abort(); return null; } });
    try {
      const report = await acc.live(false, { _localTest:true, baseUrl:mock.base, serviceKey:'sb_secret_test', publishableKey:'sb_publishable_test', runId:'RUN-SIGINT-CLEAN', bytes:acc.pngBuffer(32,24,'sig2'), signal:controller.signal });
      assert.equal(report.ok, false);
      assert.equal(report.interrupted, true);
      assert.equal(report.cleanup.ok, false);
      assert.equal(report.cleanup.pending.length, 1);
    } finally { await mock.close(); acc.resetInterruptState(); }
  });

  await test('browser XHR uses separate admin and storage loopback origins with CORS preflight', async () => {
    const admin = await acc.mockServer();
    const storage = await acc.mockServer({ requireOrigin:admin.base, allowOrigin:admin.base });
    const denyStorage = await acc.mockServer({ allowOrigin:'http://127.0.0.1:1' });
    const redirectStorage = await acc.mockServer({ allowOrigin:admin.base, putRedirectTo:admin.base + '/redirect-target' });
    acc.resetInterruptState();
    try {
      const bytes = acc.pngBuffer(32,24,'cors');
      const preflight = await acc.request(storage.base + '/storage/v1/object/upload/sign/' + acc.EXPECTED.private + '/staging/cors/preflight.png?token=x', {
        method:'OPTIONS', headers:{ Origin:admin.base, 'Access-Control-Request-Method':'PUT' }
      });
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers.get('access-control-allow-origin'), admin.base);
      assert.equal(preflight.headers.get('access-control-allow-methods').includes('PUT'), true);

      const sign = await acc.signedUploadTarget(storage.base, 'sb_secret_test', acc.EXPECTED.private, 'staging/cors/probe.png');
      assert.equal(sign.normalized.ok, true);
      await assert.rejects(acc.browserPut(sign.normalized.url, bytes, 'image/png', 'chrome', { gotoUrl:'about:blank' }),
        { code:'production_browser_deferred' });
      const put = await acc.browserPut(sign.normalized.url, bytes, 'image/png', process.env.BROWSER_CHANNEL || 'chrome', { gotoUrl:admin.base + '/upload-page' });
      if (put.skipped) return { skipped:true, note:put.code || 'browser unavailable' };
      assert.equal(put.ok, true);
      assert.equal(storage.events.some(e => e.method === 'OPTIONS' && e.origin === admin.base), true);
      assert.equal(storage.events.some(e => e.method === 'PUT' && e.origin === admin.base), true);
      assert.equal(storage.objects.size, 1);

      const deniedSign = await acc.signedUploadTarget(denyStorage.base, 'sb_secret_test', acc.EXPECTED.private, 'staging/cors/denied.png');
      assert.equal(deniedSign.normalized.ok, true);
      const denied = await acc.browserPut(deniedSign.normalized.url, bytes, 'image/png', process.env.BROWSER_CHANNEL || 'chrome', { gotoUrl:admin.base + '/upload-page' });
      assert.equal(denied.ok, false);
      assert.equal(denied.status, 0);
      assert.equal(denyStorage.events.some(e => e.method === 'OPTIONS' && e.origin === admin.base), true);
      assert.equal(denyStorage.events.some(e => e.method === 'PUT'), false);
      assert.equal(denyStorage.objects.size, 0);

      const redirect = await acc.signedUploadTarget(redirectStorage.base, 'sb_secret_test', acc.EXPECTED.private, 'staging/cors/redirect.png');
      assert.equal(redirect.normalized.ok, true);
      const redirected = await acc.browserPut(redirect.normalized.url, bytes, 'image/png', process.env.BROWSER_CHANNEL || 'chrome', { gotoUrl:admin.base + '/upload-page' });
      assert.equal(redirected.ok, false);
      assert.equal(redirectStorage.events.some(e => e.method === 'PUT'), true);
      assert.equal(admin.events.some(e => e.path === '/redirect-target'), false);
    } finally { await admin.close(); await storage.close(); await denyStorage.close(); await redirectStorage.close(); acc.resetInterruptState(); }
  });

  await test('signed URL redirect to another origin is never followed', async () => {
    const destination = await acc.mockServer();
    const mock = await acc.mockServer({ signRedirectTo:destination.base + '/redirect-target' });
    try {
      const report = await acc.live(false, { _localTest:true, baseUrl:mock.base, serviceKey:'sb_secret_test', publishableKey:'sb_publishable_test', runId:'RUN-REDIRECT', bytes:acc.pngBuffer(32,24,'redirect') });
      assert.equal(report.ok, false);
      assert.equal(destination.events.length, 0);
      assert.equal(mock.objects.size, 0);
    } finally { await mock.close(); await destination.close(); }
  });

  const passed = results.filter(r=>r.ok).length;
  const failed = results.filter(r=>r.ok===false && !r.skipped).length;
  const skipped = results.filter(r=>r.skipped).length;
  console.log('SUMMARY ' + JSON.stringify({passed, failed, skipped, total: results.length}));
  if (failed || skipped) process.exitCode = 1;
}

main().catch(e=>{ console.error(e); process.exit(1); });
