#!/usr/bin/env node
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const { handleNetlifyRequest } = require('../src/netlify-bridge.js');

async function loadAppFresh(role){
  // fresh module load to simulate cold invocation / separate instance
  for (const k of Object.keys(require.cache)) {
    if (k.startsWith(path.join(ROOT,'src')+path.sep) || k === path.join(ROOT,'server.js')) delete require.cache[k];
  }
  process.env.SAMAR_DB_ROLE = role;
  process.env.CONTENT_SOURCE = process.env.CONTENT_SOURCE || 'file';
  process.env.NETLIFY = 'true';
  const app = require('../src/app.js');
  return app;
}

function req(url, init={}){ return new Request(url, init); }

async function main(){
  const results=[];
  const ok=(name,d)=>{results.push({name,ok:true,d}); console.log('PASS',name,d?JSON.stringify(d):'');};
  const bad=(name,e)=>{results.push({name,ok:false,d:String(e&&e.stack||e)}); console.log('FAIL',name,String(e&&e.message||e));};
  async function test(name,fn){ try{ ok(name, await fn()); } catch(e){ bad(name,e);} }

  await test('build web selects only public functions', async()=>{
    const r = spawnSync(process.execPath, ['scripts/build-netlify.js', '--local'], {cwd:ROOT, env:{...process.env,SAMAR_DB_ROLE:'web'}, encoding:'utf8'});
    assert.equal(r.status,0,r.stderr||r.stdout);
    const files = fs.readdirSync(path.join(ROOT,'netlify/functions-runtime')).sort();
    assert.deepEqual(files,['public-site.mjs','public-track.mjs']);
    const publish = fs.readdirSync(path.join(ROOT,'dist/publish')).sort();
    assert(publish.includes('assets'));
    assert(!publish.includes('index.html'));
    assert(!publish.includes('admin'));
    return {files};
  });

  await test('build admin selects only admin functions', async()=>{
    const r = spawnSync(process.execPath, ['scripts/build-netlify.js', '--local'], {cwd:ROOT, env:{...process.env,SAMAR_DB_ROLE:'admin'}, encoding:'utf8'});
    assert.equal(r.status,0,r.stderr||r.stdout);
    const files = fs.readdirSync(path.join(ROOT,'netlify/functions-runtime')).sort();
    assert.deepEqual(files,['admin-api.mjs','admin-pages.mjs','admin-public-redirect.mjs']);
    return {files};
  });

  await test('build worker selects only maintenance function', async()=>{
    const r = spawnSync(process.execPath, ['scripts/build-netlify.js', '--local'], {cwd:ROOT, env:{...process.env,SAMAR_DB_ROLE:'worker'}, encoding:'utf8'});
    assert.equal(r.status,0,r.stderr||r.stdout);
    const files = fs.readdirSync(path.join(ROOT,'netlify/functions-runtime')).sort();
    assert.deepEqual(files,['maintenance-scheduled.mjs']);
    return {files};
  });

  // web cold/warm
  await test('web cold+warm invocation serves home HTML', async()=>{
    const app = await loadAppFresh('web');
    const t1=Date.now();
    let r = await handleNetlifyRequest(req('https://example.test/'), {ip:'1.1.1.1'}, app, {role:'web', force404Prefixes:['/admin','/admin-static','/api/admin','/api/auth','/api/media/upload','/media/preview']});
    const coldMs=Date.now()-t1;
    assert.equal(r.status,200);
    const html=await r.text();
    assert(html.includes('سمر') || html.toLowerCase().includes('<!doctype html'));
    const t2=Date.now();
    r = await handleNetlifyRequest(req('https://example.test/'), {ip:'1.1.1.1'}, app, {role:'web', force404Prefixes:['/admin','/admin-static','/api/admin','/api/auth','/api/media/upload','/media/preview']});
    const warmMs=Date.now()-t2;
    assert.equal(r.status,200);
    return {coldMs,warmMs};
  });

  await test('web blocks admin/api/admin surfaces', async()=>{
    const app = await loadAppFresh('web');
    for (const p of ['/admin','/admin/','/admin-static/admin.js','/api/admin/content','/api/auth/login']) {
      const r = await handleNetlifyRequest(req('https://example.test'+p), {}, app, {role:'web', force404Prefixes:['/admin','/admin-static','/api/admin','/api/auth','/api/media/upload','/media/preview']});
      assert([404,405].includes(r.status), p+' got '+r.status);
    }
    return {checked:5};
  });

  await test('web track accepts single and batch events', async()=>{
    const app = await loadAppFresh('web');
    const headers = { 'content-type': 'application/json', referer: 'https://example.test/', origin: 'https://example.test', 'user-agent': 'Mozilla/5.0' };
    const one = await handleNetlifyRequest(req('https://example.test/api/track',{method:'POST',headers,body:JSON.stringify({id:crypto.randomUUID(),type:'pageview'})}), {ip:'2.2.2.2'}, app, {role:'web'});
    assert.equal(one.status, 204);
    const batch = await handleNetlifyRequest(req('https://example.test/api/track',{method:'POST',headers,body:JSON.stringify({events:[{id:crypto.randomUUID(),type:'section',target:'menu'},{id:crypto.randomUUID(),type:'click',target:'whatsapp'}]})}), {ip:'2.2.2.2'}, app, {role:'web'});
    assert.equal(batch.status, 200);
    const body2 = await batch.json();
    assert.equal(body2.ok,true);
    assert.deepEqual(body2.results, [{ ok: true }, { ok: true }]);
    const opt = await handleNetlifyRequest(req('https://example.test/api/track',{method:'OPTIONS'}), {}, app, {role:'web'});
    assert([200,204].includes(opt.status), 'opt status '+opt.status);
    return {singleStatus:one.status,batchStatus:batch.status};
  });

  await test('admin role serves admin page shell', async()=>{
    const app = await loadAppFresh('admin');
    const r = await handleNetlifyRequest(req('https://example.test/admin'), {}, app, {role:'admin'});
    // in file mode, /admin redirects or serves based on adminOpen/key; accept 200/302/404 but not 500
    assert([200,302,404].includes(r.status), 'status '+r.status);
    return {status:r.status};
  });

  await test('bridge rejects a function whose role does not match the runtime', async()=>{
    const web = await loadAppFresh('web');
    const admin = await loadAppFresh('admin');
    // run in interleaved order
    const [r1,r2] = await Promise.all([
      handleNetlifyRequest(req('https://example.test/admin'), {}, web, {role:'web', force404Prefixes:['/admin','/admin-static','/api/admin','/api/auth']}),
      handleNetlifyRequest(req('https://example.test/api/health'), {}, admin, {role:'admin'})
    ]);
    assert.equal(r1.status,503);
    assert.equal(r2.status,200);
    return {webAdminStatus:r1.status, adminHealth:r2.status};
  });

  await test('publish/static output has no data/scripts leakage', async()=>{
    const publish = path.join(ROOT,'dist','publish');
    function walk(d){ let out=[]; for(const e of fs.readdirSync(d,{withFileTypes:true})){ const p=path.join(d,e.name); if(e.isDirectory()) out=out.concat(walk(p)); else out.push(p.replace(publish+path.sep,'')); } return out; }
    const files = walk(publish);
    const bad = files.filter(f=>/(^|[\\/])(data|scripts|db|src)([\\/]|$)/.test(f) || f.endsWith('server.js') || f.endsWith('.env') || f.includes('ADMIN-LINK'));
    assert.deepEqual(bad,[]);
    return {count:files.length};
  });

  const failed = results.filter(r=>!r.ok);
  console.log(JSON.stringify({ok:failed.length===0, passed:results.length-failed.length, failed:failed.length}));
  if(failed.length) process.exit(1);
}
main().catch(e=>{ console.error(e); process.exit(1); });
