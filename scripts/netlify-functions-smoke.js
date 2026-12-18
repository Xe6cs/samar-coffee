#!/usr/bin/env node
'use strict';
const assert = require('assert');
const { handleNetlifyRequest } = require('../src/netlify-bridge.js');

async function main(){
  // fake app
  const calls=[];
  const app = {
    handle: async (req,res)=>{ calls.push({method:req.method,url:req.url,role:process.env.SAMAR_DB_ROLE,headers:req.headers}); res.writeHead(200, {'content-type':'application/json'}); res.end(JSON.stringify({ok:true,url:req.url,role:process.env.SAMAR_DB_ROLE})); },
    handleError: (req,res,err)=>{ res.writeHead(500); res.end(String(err&&err.message||err)); }
  };

  // GET
  process.env.SAMAR_DB_ROLE = 'web';
  let r = await handleNetlifyRequest(new Request('https://example.com/api/health?x=1'), {ip:'1.2.3.4'}, app, {role:'web'});
  assert.equal(r.status,200);
  let body = await r.json();
  assert.equal(body.role,'web');
  assert.equal(body.url,'/api/health?x=1');

  // POST JSON
  r = await handleNetlifyRequest(new Request('https://example.com/api/track',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({type:'pageview'})}), {ip:'2.2.2.2'}, app, {role:'web'});
  assert.equal((await r.json()).ok,true);
  const postCall = calls.find(c=>c.url==='/api/track');
  assert.equal(postCall.method,'POST');

  // force404
  r = await handleNetlifyRequest(new Request('https://example.com/admin/'), {}, app, {role:'web', force404Prefixes:['/admin']});
  assert.equal(r.status,404);

  // role switch for admin
  process.env.SAMAR_DB_ROLE = 'admin';
  r = await handleNetlifyRequest(new Request('https://example.com/api/admin/me'), {}, app, {role:'admin'});
  assert.equal((await r.json()).role,'admin');

  console.log(JSON.stringify({ok:true, checks:4}));
}
main().catch(e=>{ console.error(e); process.exit(1); });
