#!/usr/bin/env node
/* Samar Coffee - Cloud Storage acceptance helper.

   SAFE DEFAULT
   ------------
   --self-test                 Local loopback mock + a real headless browser. No cloud, no creds.

   FUTURE, ONLY WITH SEPARATE APPROVAL
   -----------------------------------
   --direct-smoke --i-understand-live    Hidden prompt; direct Storage REST smoke.
   --browser-live --_local-test         Loopback browser simulation only.

   Secrets are prompted on a TTY, held in process memory only, never written to disk,
   never echoed, and never passed through a child process environment. The tool checks
   project/bucket identity and refuses insecure TLS flags.

   DIRECT STORAGE is separate from the FULL MEDIA CYCLE. This tool does not write
   application tables and does not run bootstrap. Use scripts/cloud-readiness-e2e.js
   on an isolated local database for the full media lifecycle.
*/
'use strict';

const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const fsp = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const ROOT = path.join(__dirname, '..');
const REF = 'jiamcqbmtzjmdwocfwqj';
const EXPECTED = {
  ref: REF,
  url: `https://${REF}.supabase.co`,
  published: 'samar-published',
  private: 'samar-private',
  maxBytes: 8 * 1024 * 1024,
};
const PLAYWRIGHT_DEFAULT = 'C:\\Users\\DELL\\AppData\\Local\\Temp\\opencode\\samar-draft-phase\\browser-tools\\node_modules\\playwright';
const nativeFetch = global.fetch;
let interruptRequested = false;
let interruptController = new AbortController();

function resetInterruptState() {
  interruptRequested = false;
  interruptController = new AbortController();
}
function requestAbort() {
  interruptRequested = true;
  interruptController.abort();
}

const SENSITIVE_KEYS = new Set(['token', 'signedUrl', 'signedURL', 'uploadUrl', 'authorization', 'apikey', 'serviceKey', 'secret', 'password']);
const SAFE_ERROR_CODES = new Set([
  'unexpected', 'interrupted', 'secret_input_required', 'unsafe_environment', 'tls_disabled',
  'live_not_confirmed', 'project_ref_mismatch', 'supabase_url_mismatch', 'bucket_mismatch',
  'mode_required', 'test_base_not_local', 'missing_secret', 'local_test_only', 'invalid_run_id',
  'bucket_check_failed', 'bucket_size_limit_unverified', 'credential_input_invalid', 'production_browser_deferred',
  'precondition_exists', 'precondition_unknown', 'signed_upload_create_failed',
  'upload_put_failed', 'upload_put_conflict', 'upload_uncertain', 'sha_mismatch',
  'storage_delete_unconfirmed', 'storage_error', 'not_found', 'storage_exists', 'storage_forbidden'
]);

function safeFailure(err) {
  const rawCode = err && typeof err.code === 'string' ? err.code : '';
  const code = SAFE_ERROR_CODES.has(rawCode) ? rawCode : 'unexpected';
  return { code, message: `Operation failed (${code}).` };
}

function out(value) { process.stdout.write(JSON.stringify(sanitizeReport(value)) + '\n'); }
function has(name) { return process.argv.includes(name); }
function arg(name) { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined; }
function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function acceptedSize(body) {
  const raw = body?.size ?? body?.contentLength ?? body?.['content-length'] ?? body?.metadata?.size ?? body?.metadata?.contentLength;
  const value = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : raw;
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}
function isLoopback(url) {
  try {
    const u = new URL(url);
    return ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password
      && (u.hostname === '127.0.0.1' || u.hostname === 'localhost');
  }
  catch { return false; }
}
function sanitizeReport(value, ancestors = new Set()) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    if (/([?&](token|apikey|authorization)=)|(^https?:\/\/[^/]+\/storage\/v1\/object\/upload\/sign\/.+token=)|(sb_secret_|sb_publishable_)/i.test(value)) return '[redacted]';
    return value;
  }
  if (typeof value !== 'object') return value;
  if (ancestors.has(value)) return '[circular]';
  ancestors.add(value);
  try {
    if (Array.isArray(value)) return value.map(v => sanitizeReport(v, ancestors));
    const outObj = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEYS.has(k) || SENSITIVE_KEYS.has(String(k).toLowerCase())) { outObj[k] = '[redacted]'; continue; }
      outObj[k] = sanitizeReport(v, ancestors);
    }
    return outObj;
  } finally {
    ancestors.delete(value);
  }
}

class AcceptanceError extends Error {
  constructor(code, message, extra) {
    super(message);
    this.name = 'AcceptanceError';
    this.code = code;
    this.extra = extra || {};
  }
}
function fail(code, message, extra) { throw new AcceptanceError(code, message, extra); }

async function hidden(label, io={}) {
  const stdin = io.stdin || process.stdin;
  const stdout = io.stdout || process.stderr; // never echo secrets to stdout report stream
  const isTTY = io.forceTTY !== undefined ? !!io.forceTTY : !!stdin.isTTY;
  if (!isTTY) fail('secret_input_required', `${label} must be entered interactively from a hidden local TTY, not from chat or a file.`);
  stdout.write(`${label}: `);
  const wasRaw = !!stdin.isRaw;
  if (typeof stdin.setRawMode === 'function') stdin.setRawMode(true);
  if (typeof stdin.isPaused === 'function' && stdin.isPaused()) stdin.resume();
  if (typeof stdin.setEncoding === 'function') stdin.setEncoding('utf8');
  return await new Promise((resolve, reject) => {
    let value = '';
    let done = false;
    const cleanup = (err) => {
      if (done) return;
      done = true;
      try { stdin.removeListener('data', onData); } catch {}
      try { stdin.removeListener('error', onErr); } catch {}
      try { if (typeof stdin.setRawMode === 'function') stdin.setRawMode(wasRaw); } catch {}
      try { if (typeof stdin.pause === 'function') stdin.pause(); } catch {}
      try { stdout.write('\n'); } catch {}
      if (err) reject(err); else resolve(value);
    };
    const onErr = (err) => cleanup(err);
    const onData = (chunk) => {
      const s = String(chunk);
      for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (ch === '\u0003') { // Ctrl+C
          cleanup(new AcceptanceError('interrupted', 'Input cancelled by user.', { interrupted: true }));
          return;
        }
        if (ch === '\r' || ch === '\n') { cleanup(); return; }
        if (ch === '\u0008' || ch === '\u007f') { value = value.slice(0, -1); continue; }
        if (ch === '\u001b') { continue; } // escape sequences (arrows) ignored
        if (ch.charCodeAt(0) < 32) { continue; }
        value += ch;
      }
      // handle pasted text that included CR/LF; cleanup already called when seen
    };
    stdin.on('data', onData);
    stdin.on('error', onErr);
  });
}

function ensureLivePreconditions(opts={}) {
  refuseEnvSecrets();
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') fail('tls_disabled', 'NODE_TLS_REJECT_UNAUTHORIZED=0 is not allowed.');
  checkIdentity({
    SUPABASE_PROJECT_REF: process.env.SUPABASE_PROJECT_REF,
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_BUCKET_PUBLIC: process.env.SUPABASE_BUCKET_PUBLIC || EXPECTED.published,
    SUPABASE_BUCKET_PRIVATE: process.env.SUPABASE_BUCKET_PRIVATE || EXPECTED.private,
  });
  if (!opts._testBypassApproval && !has('--i-understand-live')) fail('live_not_confirmed', 'Live mode requires explicit approval: --i-understand-live after separate authorization.');
}

function refuseEnvSecrets(opts={}) {
  const allow = new Set(opts.allow || []);
  for (const name of ['SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_PUBLISHABLE_KEY',
    'SUPABASE_STORAGE_READER_PASSWORD', 'DATABASE_URL', 'NODE_TLS_REJECT_UNAUTHORIZED']) {
    if (allow.has(name)) continue;
    if (process.env[name]) fail('unsafe_environment', `${name} in this test session is not allowed; secrets are never read from the environment.`);
  }
}
function checkIdentity(env) {
  if (env.SUPABASE_PROJECT_REF !== REF) fail('project_ref_mismatch', 'Project ref does not match.');
  if (env.SUPABASE_URL !== EXPECTED.url) fail('supabase_url_mismatch', 'Supabase URL does not match.');
  if ((env.SUPABASE_BUCKET_PUBLIC || EXPECTED.published) !== EXPECTED.published ||
      (env.SUPABASE_BUCKET_PRIVATE || EXPECTED.private) !== EXPECTED.private) fail('bucket_mismatch', 'Bucket names do not match.');
}
function makeRunId() {
  return crypto.randomBytes(16).toString('hex');
}

function safeRunId(value) {
  if (value === undefined || value === null) return makeRunId();
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(value) || value.includes('..')) {
    fail('invalid_run_id', 'Run ID must start with an alphanumeric character and contain at most 80 safe characters.');
  }
  return value;
}

function cleanPlan(runId) {
  const prefix = `acceptance/${runId}/`;
  return {
    runId, prefix,
    createsOnly: [`${EXPECTED.private}/staging/${prefix}*`, `${EXPECTED.private}/drafts/${prefix}*`, `${EXPECTED.published}/${prefix}*`],
    neverTouches: ['existing objects', 'application DB rows', 'policies', 'buckets', 'owner/content/history'],
    steps: ['Use the exact keys recorded by this run.', 'Verify each object before issuing an exact-key DELETE.', 'Confirm object absence through the info endpoint.', 'Report unresolved keys; never widen the prefix.'],
  };
}

function png(width, height, seed) {
  const sig = Buffer.from([137,80,78,71,13,10,26,10]);
  const crcTable = Array.from({length:256}, (_,n) => { let c=n; for(let k=0;k<8;k++) c=(c>>>1)^(0xedb88320&-(c&1)); return c>>>0; });
  const crc = buf => { let c=~0; for(const b of buf) c=crcTable[(c^b)&255]^(c>>>8); return (~c)>>>0; };
  const chunk = (type,data) => { const len=Buffer.alloc(4); len.writeUInt32BE(data.length); const body=Buffer.concat([Buffer.from(type),data]); const tail=Buffer.alloc(4); tail.writeUInt32BE(crc(body)); return Buffer.concat([len,body,tail]); };
  const ihdr=Buffer.alloc(13); ihdr.writeUInt32BE(width); ihdr.writeUInt32BE(height,4); ihdr[8]=8; ihdr[9]=2;
  const raw=Buffer.alloc((1+width*3)*height);
  for(let y=0;y<height;y++) for(let x=0;x<width;x++){ const o=y*(1+width*3)+1+x*3; const n=crypto.createHash('sha256').update(`${seed}:${x}:${y}`).digest(); raw[o]=n[0]; raw[o+1]=n[1]; raw[o+2]=n[2]; }
  return { sig, chunk, ihdr, idat: zlib.deflateSync(raw), iend: Buffer.alloc(0) };
}
function assemblePng(parts, padToBytes) {
  const { sig, chunk, ihdr, idat, iend } = parts;
  let extra = Buffer.alloc(0);
  if (padToBytes && padToBytes > 0) {
    // Add a tEXt ancillary chunk before IEND. Format: keyword\0text
    const keyword = Buffer.from('samar', 'latin1');
    const overhead = 4 /*len*/ + 4 /*type*/ + keyword.length + 1 /*null*/ + 4 /*crc*/;
    const base = Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', iend)]);
    const need = padToBytes - base.length;
    if (need > overhead) {
      const text = Buffer.alloc(need - overhead, 0x61); // 'a'
      const data = Buffer.concat([keyword, Buffer.from([0]), text]);
      extra = chunk('tEXt', data);
    } else if (need > 0) {
      // fallback: grow by adding a small tEXt chunk then recurse not needed; just return base
      const text = Buffer.alloc(Math.max(0, need + 64), 0x61);
      extra = chunk('tEXt', Buffer.concat([keyword, Buffer.from([0]), text]));
    }
  }
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), extra, chunk('IEND', iend)]);
}
function pngBuffer(width, height, seed, padToBytes) {
  return assemblePng(png(width, height, seed), padToBytes);
}
function makePngAtLeastBytes(minBytes, seed) {
  let w = 256, h = 256;
  let chosen = null;
  for (let i = 0; i < 20; i++) {
    const parts = png(w, h, `${seed}:${i}:${w}x${h}`);
    const base = assemblePng(parts);
    if (base.length >= minBytes) { chosen = { parts, base, width:w, height:h }; break; }
    if (!chosen || base.length > chosen.base.length) chosen = { parts, base, width:w, height:h };
    w += 128; h += 128;
  }
  if (!chosen) { const parts = png(1024,1024,seed); chosen = { parts, base: assemblePng(parts), width:1024, height:1024 }; }
  if (chosen.base.length === minBytes) return { buf: chosen.base, width: chosen.width, height: chosen.height, exact: true };
  if (chosen.base.length < minBytes) {
    const padded = assemblePng(chosen.parts, minBytes);
    if (padded.length === minBytes) return { buf: padded, width: chosen.width, height: chosen.height, exact: true, padded: true };
    // if padding overshot by chunk overhead, regenerate by walking sizes
    if (padded.length > minBytes) {
      // rebuild with adjusted text payload
      const parts = chosen.parts;
      const sig=parts.sig, chunk=parts.chunk, ihdr=parts.ihdr, idat=parts.idat, iend=parts.iend;
      const base = Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', iend)]);
      const overhead = 4+4+5+1+4; // len+type+"samar"+null+crc
      const textLen = minBytes - base.length - overhead;
      if (textLen >= 0) {
        const data = Buffer.concat([Buffer.from('samar','latin1'), Buffer.from([0]), Buffer.alloc(textLen, 0x61)]);
        const buf = Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('tEXt', data), chunk('IEND', iend)]);
        return { buf, width: chosen.width, height: chosen.height, exact: buf.length===minBytes, padded:true };
      }
    }
    return { buf: padded, width: chosen.width, height: chosen.height, exact: padded.length===minBytes, padded:true };
  }
  // base already >= minBytes (shouldn't happen in loop logic), return smallest overage
  return { buf: chosen.base, width: chosen.width, height: chosen.height, exact: chosen.base.length===minBytes };
}
function makePngOfExactBytes(targetBytes, seed) {
  // Build a valid PNG then pad with tEXt chunk to exact size.
  let w=256,h=256;
  for (let i=0;i<30;i++) {
    const parts = png(w,h,`${seed}:exact:${i}:${w}x${h}`);
    const base = assemblePng(parts);
    if (base.length > targetBytes) { w = Math.max(16, w-64); h=Math.max(16,h-64); continue; }
    const overhead = 12 + 6; // chunk wrapper + "samar\0"
    const textLen = targetBytes - base.length - overhead;
    if (textLen < 0) { w += 32; h += 32; continue; }
    const data = Buffer.concat([Buffer.from('samar','latin1'), Buffer.from([0]), Buffer.alloc(textLen, 0x62)]);
    const buf = assemblePng({ ...parts, _padChunkData:data });
    // assemble with explicit data
    const sig=parts.sig, chunk=parts.chunk, ihdr=parts.ihdr, idat=parts.idat, iend=parts.iend;
    const exact = Buffer.concat([sig, chunk('IHDR',ihdr), chunk('IDAT',idat), chunk('tEXt', data), chunk('IEND',iend)]);
    if (exact.length === targetBytes) return { buf: exact, width:w, height:h, exact:true };
    w += 16; h += 16;
  }
  // fallback deterministic
  const parts = png(64,64,seed+':fallback');
  const base = assemblePng(parts);
  const overhead = 12 + 6;
  const textLen = Math.max(0, targetBytes - base.length - overhead);
  const data = Buffer.concat([Buffer.from('samar','latin1'), Buffer.from([0]), Buffer.alloc(textLen, 0x62)]);
  const sig=parts.sig, chunk=parts.chunk, ihdr=parts.ihdr, idat=parts.idat, iend=parts.iend;
  const exact = Buffer.concat([sig, chunk('IHDR',ihdr), chunk('IDAT',idat), chunk('tEXt', data), chunk('IEND',iend)]);
  return { buf: exact, width:64, height:64, exact: exact.length===targetBytes };
}

function encodePath(p) { return String(p).split('/').map(encodeURIComponent).join('/'); }
function storageHeaders(key, extra) {
  const h={ apikey:key, ...(extra||{}) };
  if (!String(key).startsWith('sb_secret_')) h.Authorization='Bearer '+key;
  return h;
}
async function request(url, options = {}) {
  if (interruptRequested || (options.signal && options.signal.aborted)) {
    throw new AcceptanceError('interrupted', 'Request interrupted.');
  }
  const { signal: external, timeoutMs = 15000, ...fetchOptions } = options;
  const interrupt = interruptController.signal;
  const deadline = AbortSignal.timeout(timeoutMs);
  const signal = AbortSignal.any(external ? [interrupt, external, deadline] : [interrupt, deadline]);
  try {
    return await fetch(url, { ...fetchOptions, redirect:'error', signal });
  } catch (e) {
    if (interrupt.aborted || external?.aborted) throw new AcceptanceError('interrupted', 'Request interrupted.');
    throw e;
  }
}
function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

async function storageRequest(base, key, route, options={}) {
  return request(base+route, { ...options, headers:storageHeaders(key, options.headers) });
}
async function apiJson(res) { const text=await res.text(); try{return text?JSON.parse(text):{}}catch{return {raw:text.slice(0,200)}} }
async function bodyJson(req) {
  const chunks=[]; for await(const chunk of req) chunks.push(chunk);
  const text=Buffer.concat(chunks).toString('utf8');
  try{return text?JSON.parse(text):{}}catch{return {raw:text.slice(0,200)}}
}

function normalizeSignedUploadUrl(rawUrl, baseUrl, bucket, expectedKey) {
  const { normalizeSignedUploadTarget } = require('../src/media/storage/signed-upload');
  const r = normalizeSignedUploadTarget(rawUrl, baseUrl, {
    bucket,
    key: expectedKey,
    allowInsecureLoopback: isLoopback(baseUrl),
  });
  // preserve legacy shape used by this script
  return { ...r, tokenPresent: !!r.tokenPresent, key: r.ok ? expectedKey : r.gotKey };
}

function classifyDeleteConfirmation(res, body, opts = {}) {
  // Only an explicit object-missing code on the checked object path proves absence.
  // Generic not_found/NotFound and free text are deliberately NOT accepted.
  const code = String(body?.code || body?.errorCode || body?.error || '');
  const bucketMissing = code === 'NoSuchBucket' || code === 'BucketNotFound'
    || /bucket.*(not found|missing)|no such bucket/i.test(String(body?.message || ''));
  if (bucketMissing) return { confirmed: false, state: 'unknown', reason: 'bucket_missing' };
  const explicitObjectMissing = code === 'NoSuchKey' || code === 'ObjectNotFound' || code === 'NoSuchObject';
  if (res.status === 404 || res.status === 400) {
    if (explicitObjectMissing) {
      const expectedKey = opts.objectKey ? String(opts.objectKey) : null;
      const name = body?.name ? String(body.name) : null;
      if (expectedKey && name && name !== expectedKey && name !== expectedKey.split('/').pop()) {
        return { confirmed: false, state: 'unknown', reason: 'name_mismatch' };
      }
      return { confirmed: true, state: 'absent', reason: 'explicit_object_missing', httpStatus: res.status };
    }
    return { confirmed: false, state: 'unknown', reason: res.status === 400 ? 'bad_request' : 'generic_404' };
  }
  if (res.status === 200) {
    if (body && typeof body === 'object' && (body.name || body.id || acceptedSize(body) !== null)) return { confirmed: false, state: 'present', reason: 'object_exists' };
    return { confirmed: false, state: 'unknown', reason: 'ambiguous_200' };
  }
  if (res.status === 401 || res.status === 403) return { confirmed: false, state: 'unknown', reason: 'auth_error' };
  if (res.status >= 500) return { confirmed: false, state: 'unknown', reason: 'server_error' };
  return { confirmed: false, state: 'unknown', reason: `http_${res.status}` };
}


async function loadPlaywright() {
  const candidates=[process.env.PLAYWRIGHT_PATH, PLAYWRIGHT_DEFAULT, 'playwright'].filter(Boolean);
  for(const candidate of candidates){
    try { const mod=require(candidate); if(mod.chromium) return mod; } catch(e) {}
  }
  return null;
}

async function browserPut(url, bytes, contentType, channel, opts={}) {
  if (!isLoopback(url) || !isLoopback(opts.gotoUrl)) {
    fail('production_browser_deferred', 'The browser simulation requires a loopback upload URL and page.');
  }
  const pw = await loadPlaywright();
  if (!pw) return { ok:false, skipped:true, code:'browser_unavailable', message:'Playwright is unavailable.' };
  const browser = await pw.chromium.launch({
    channel: channel || 'chrome', headless:true,
    args:['--proxy-server=http://127.0.0.1:9', '--proxy-bypass-list=127.0.0.1;localhost']
  });
  const context = await browser.newContext();
  const closeOnInterrupt = () => { void context.close().catch(()=>{}); };
  const signal = opts.signal || interruptController.signal;
  signal.addEventListener('abort', closeOnInterrupt, { once:true });
  try {
    if (signal.aborted) return { status:0, ok:false, networkError:true, transport:'xhr' };
    const page = await context.newPage();
    // Simulate the admin upload request shape used by admin/admin.js putBytes():
    // XHR PUT with Content-Type header and the raw bytes body. No x-upsert header
    // (signed upload URL already encodes upsert in token/URL). No secrets.
    const origins = new Set([new URL(url).origin, new URL(opts.gotoUrl).origin]);
    const cdp = await context.newCDPSession(page);
    cdp.on('Fetch.requestPaused', event => {
      const { requestId, request, responseStatusCode } = event;
      const reject = !origins.has(new URL(request.url).origin)
        || (responseStatusCode >= 300 && responseStatusCode < 400);
      const method = reject ? 'Fetch.failRequest'
        : responseStatusCode ? 'Fetch.continueResponse' : 'Fetch.continueRequest';
      void cdp.send(method, reject ? { requestId, errorReason:'BlockedByClient' } : { requestId }).catch(()=>{});
    });
    await cdp.send('Fetch.enable', { patterns:[{ requestStage:'Request' }, { requestStage:'Response' }] });
    await page.goto(opts.gotoUrl, { waitUntil: 'domcontentloaded' });
    return await page.evaluate(async ({url, bytes, contentType}) => {
      // Use XMLHttpRequest to match admin/admin.js putBytes() transport shape.
      return await new Promise((resolve) => {
        const xhr = new XMLHttpRequest();
        xhr.open('PUT', url, true);
        xhr.setRequestHeader('Content-Type', contentType);
        xhr.timeout = 120000;
        xhr.onload = () => {
          resolve({ status:xhr.status, ok:xhr.status>=200&&xhr.status<300, method:'PUT', contentType, transport:'xhr' });
        };
        xhr.onerror = () => resolve({ status:0, ok:false, networkError:true, method:'PUT', transport:'xhr' });
        xhr.ontimeout = xhr.onerror;
        xhr.send(new Blob([new Uint8Array(bytes)], { type: contentType }));
      });
    }, { url, bytes:Array.from(bytes), contentType });
  } catch {
    return { status:0, ok:false, networkError:true, transport:'xhr' };
  } finally {
    signal.removeEventListener('abort', closeOnInterrupt);
    await context.close().catch(()=>{});
    await browser.close().catch(()=>{});
  }
}


/* ------------------------- local signed-URL mock ------------------------- */
async function mockServer(opts = {}) {
  // Bucket and key are both part of object identity. Legacy one-argument access
  // from older tests is treated as the private bucket only.
  const map = new Map();
  const objectKey = (bucket, key) => bucket + '\u0000' + key;
  const normalize = (key, bucket) => (String(key).includes('\u0000') ? String(key) : objectKey(bucket || EXPECTED.private, key));
  const objects = {
    set(key, value, bucket) { map.set(normalize(key, bucket), value); return this; },
    get(key, bucket) { return map.get(normalize(key, bucket)); },
    has(key, bucket) { return map.has(normalize(key, bucket)); },
    delete(key, bucket) { return map.delete(normalize(key, bucket)); },
    get size() { return map.size; },
    entries() { return map.entries(); },
    raw() { return map; },
    keyOf: objectKey
  };
  const events = [];
  let failDeleteCount = Number(opts.failDeleteCount || 0);
  let infoBehavior = opts.infoBehavior || null;
  let deleteBehavior = opts.deleteBehavior || null;
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    events.push({ method:req.method, path:u.pathname, search:u.search, origin:req.headers.origin || null,
      accessControlRequestMethod:req.headers['access-control-request-method'] || null });
    const json = (status, body, extra = {}) => {
      res.writeHead(status, { 'content-type':'application/json', 'access-control-allow-origin':opts.allowOrigin || '*',
        'access-control-allow-methods':'PUT,POST,GET,DELETE,OPTIONS',
        'access-control-allow-headers':'content-type,x-upsert,apikey,authorization', ...extra });
      res.end(JSON.stringify(body));
    };
    const sleepLocal = (ms) => new Promise((r) => setTimeout(r, ms));

    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'access-control-allow-origin':opts.allowOrigin || '*',
        'access-control-allow-methods':'PUT,POST,GET,DELETE,OPTIONS',
        'access-control-allow-headers':'content-type,x-upsert,apikey,authorization',
        'access-control-max-age':'600' });
      res.end();
      return;
    }
    if (req.method === 'GET' && (u.pathname === '/' || u.pathname === '/upload-page')) {
      res.writeHead(200, { 'content-type':'text/html; charset=utf-8' });
      res.end('<!doctype html><meta charset="utf-8"><title>upload probe</title>');
      return;
    }
    if (req.method === 'GET' && u.pathname === '/auth/v1/health') return json(200, { status:'ok' });

    const bucketMatch = /^\/storage\/v1\/bucket\/([^/]+)$/.exec(u.pathname);
    if (req.method === 'GET' && bucketMatch) {
      const id = decodeURIComponent(bucketMatch[1]);
      if (opts.buckets && opts.buckets[id]) return json(200, opts.buckets[id]);
      return json(200, { id, public:false, file_size_limit:EXPECTED.maxBytes });
    }

    const signMatch = /^\/storage\/v1\/object\/upload\/sign\/([^/]+)\/(.+)$/.exec(u.pathname);
    if (req.method === 'POST' && signMatch) {
      const bucket = decodeURIComponent(signMatch[1]);
      const key = decodeURIComponent(signMatch[2]);
      if (opts.signRedirectTo && !opts.signRedirectTo.includes('://')) {
        return json(200, { url:opts.signRedirectTo + '?token=redirect' });
      }
      const token = crypto.randomBytes(12).toString('hex');
      const url = opts.forceSignPathStyle === 'object-relative'
        ? '/object/upload/sign/' + encodeURIComponent(bucket) + '/' + encodePath(key) + '?token=' + token
        : 'http://127.0.0.1:' + server.address().port + '/storage/v1/object/upload/sign/' + encodeURIComponent(bucket) + '/' + encodePath(key) + '?token=' + token;
      if (opts.signRedirectTo) {
        res.writeHead(302, { location:opts.signRedirectTo, 'access-control-allow-origin':opts.allowOrigin || '*' });
        res.end();
        return;
      }
      return json(200, { url });
    }

    const signedPut = /^\/storage\/v1\/object\/upload\/sign\/([^/]+)\/(.+)$/.exec(u.pathname);
    if (req.method === 'PUT' && signedPut && u.searchParams.get('token')) {
      const bucket = decodeURIComponent(signedPut[1]);
      const key = decodeURIComponent(signedPut[2]);
      const chunks = []; for await (const chunk of req) chunks.push(chunk);
      const buf = Buffer.concat(chunks);
      if (opts.putRedirectTo) return json(307, {}, { location:opts.putRedirectTo });
      if (opts.putDelayMs) await sleepLocal(opts.putDelayMs);
      if (opts.failPutOnce && !opts._putFailed) { opts._putFailed = true; return json(500, { error:'simulated_put_failure' }); }
      if (opts.abortPutMidway) { req.socket.destroy(); return; }
      if (opts.requireOrigin && req.headers.origin !== opts.requireOrigin) return json(403, { code:'AccessDenied', message:'origin denied' });
      if (buf.length > (opts.maxBytes || EXPECTED.maxBytes)) return json(413, { error:'Payload too large', code:'EntityTooLarge' });
      if (objects.has(key, bucket) && !opts.allowReplace) return json(409, { code:'Duplicate', message:'Object exists' });
      objects.set(key, { buf, type:req.headers['content-type'] || 'application/octet-stream', bucket }, bucket);
      return json(200, { Key:key });
    }

    const infoMatch = /^\/storage\/v1\/object\/info\/([^/]+)\/(.+)$/.exec(u.pathname);
    if (req.method === 'GET' && infoMatch) {
      const bucket = decodeURIComponent(infoMatch[1]);
      const key = decodeURIComponent(infoMatch[2]);
      if (typeof infoBehavior === 'function') { const b = await infoBehavior(key, req, bucket); if (b) return json(b.status, b.body); }
      const item = objects.get(key, bucket);
      if (!item) return json(404, { statusCode:'404', error:'not_found', message:'Object not found', code:'NoSuchKey' });
      const variant = opts.infoVariant || 'metadata.size';
      const body = { name:key.split('/').pop(), bucket_id:bucket, metadata:{ size:item.buf.length, mimetype:item.type, contentLength:item.buf.length } };
      if (variant === 'size') { body.size = item.buf.length; delete body.metadata.size; }
      if (variant === 'contentLength') { body.contentLength = item.buf.length; delete body.metadata.size; }
      if (variant === 'content-length') { body['content-length'] = item.buf.length; delete body.metadata.size; }
      if (variant === 'metadata.contentLength') { body.metadata.contentLength = item.buf.length; delete body.metadata.size; }
      return json(200, body);
    }

    const authMatch = /^\/storage\/v1\/object\/authenticated\/([^/]+)\/(.+)$/.exec(u.pathname) ||
      (opts.serviceReads && req.headers.apikey === 'sb_secret_test'
        ? /^\/storage\/v1\/object\/(samar-(?:private|published))\/(.+)$/.exec(u.pathname) : null);
    if (req.method === 'GET' && authMatch) {
      const bucket = decodeURIComponent(authMatch[1]);
      const key = decodeURIComponent(authMatch[2]);
      const role = req.headers['x-reader-role'];
      if (opts.requireReaderRole && role !== 'service' && !(role === 'published-reader' && bucket === EXPECTED.published)) {
        return json(403, { code:'AccessDenied', message:'read policy denied' });
      }
      const item = objects.get(key, bucket);
      if (!item) return json(404, { statusCode:'404', error:'not_found', code:'NoSuchKey', message:'Object not found' });
      res.writeHead(200, { 'content-type':item.type, 'content-length':item.buf.length, 'access-control-allow-origin':opts.allowOrigin || '*' });
      res.end(item.buf); return;
    }

    const publicMatch = /^\/storage\/v1\/object\/public\/([^/]+)\/(.+)$/.exec(u.pathname);
    if (req.method === 'GET' && publicMatch) {
      const bucket = decodeURIComponent(publicMatch[1]);
      const key = decodeURIComponent(publicMatch[2]);
      if (typeof opts.publicReadBehavior === 'function') { const b = await opts.publicReadBehavior(req, bucket, key); return json(b.status, b.body); }
      if (opts.publicReadBehavior) return json(opts.publicReadBehavior.status, opts.publicReadBehavior.body);
      return json(403, { statusCode:'403', code:'AccessDenied', error:'Forbidden', message:'access denied for private bucket' });
    }

    if (req.method === 'POST' && u.pathname === '/storage/v1/object/copy') {
      const body = await bodyJson(req);
      const srcBucket = String(body.bucketId || '');
      const dstBucket = String(body.destinationBucket || '');
      const src = String(body.sourceKey || '');
      const dst = String(body.destinationKey || '');
      const item = objects.get(src, srcBucket);
      if (!item) return json(404, { statusCode:'404', error:'not_found', code:'NoSuchKey', message:'Object not found' });
      objects.set(dst, { ...item, bucket:dstBucket }, dstBucket);
      return json(200, { Key:dst });
    }

    const exactDelete = /^\/storage\/v1\/object\/([^/]+)\/(.+)$/.exec(u.pathname);
    if (req.method === 'DELETE' && exactDelete) {
      const bucket = decodeURIComponent(exactDelete[1]);
      const key = decodeURIComponent(exactDelete[2]);
      if (typeof deleteBehavior === 'function') { const b = await deleteBehavior({ prefixes:[key], bucket, exact:true }); if (b) return json(b.status, b.body); }
      if (opts.deleteDelayMs) await sleepLocal(opts.deleteDelayMs);
      if (failDeleteCount > 0) { failDeleteCount--; return json(opts.deleteFailStatus || 503, opts.deleteFailBody || { error:'simulated_delete_failure' }); }
      objects.delete(key, bucket);
      return json(200, { message:'Successfully deleted' });
    }
    if (req.method === 'DELETE' && u.pathname.startsWith('/storage/v1/object/')) {
      const body = await bodyJson(req);
      if (typeof deleteBehavior === 'function') { const b = await deleteBehavior(body); if (b) return json(b.status, b.body); }
      if (failDeleteCount > 0) { failDeleteCount--; return json(opts.deleteFailStatus || 503, opts.deleteFailBody || { error:'simulated_delete_failure' }); }
      for (const pfx of body.prefixes || []) objects.delete(pfx, EXPECTED.private);
      return json(200, { message:'Successfully deleted' });
    }
    return json(404, { error:'not_found', code:'NoSuchKey' });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, base:'http://127.0.0.1:' + server.address().port, objects, events, close:() => new Promise((r) => server.close(r)) };
}


async function verifyOwnedObject(base, key, bucket, objectKey, expectedSha, expectedBytes, opts = {}) {
  try {
    const infoRes = await storageRequest(base, key, '/storage/v1/object/info/' + encodeURIComponent(bucket) + '/' + encodePath(objectKey), { signal:opts.signal });
    const info = await apiJson(infoRes).catch(() => null);
    const name = info?.name ? String(info.name) : null;
    const nameOk = !name || name === objectKey || name === objectKey.split('/').pop();
    const bucketOk = !info?.bucket_id || String(info.bucket_id) === bucket;
    const sizeOk = acceptedSize(info) === expectedBytes;
    if (infoRes.status !== 200 || !nameOk || !bucketOk || !sizeOk) {
      return { ok:false, reason:'object_identity_or_size_mismatch', httpStatus:infoRes.status };
    }
    const readRes = await storageRequest(base, key, '/storage/v1/object/authenticated/' + encodeURIComponent(bucket) + '/' + encodePath(objectKey), { signal:opts.signal });
    if (readRes.status !== 200) return { ok:false, reason:'authorized_read_failed', httpStatus:readRes.status };
    const bytes = Buffer.from(await readRes.arrayBuffer());
    if (bytes.length !== expectedBytes || sha256(bytes) !== expectedSha) return { ok:false, reason:'byte_integrity_mismatch', httpStatus:readRes.status };
    return { ok:true, reason:'owner_and_bytes_verified', httpStatus:readRes.status };
  } catch (e) {
    return { ok:false, reason: (e && e.code === 'interrupted') ? 'interrupted' : 'verification_error' };
  }
}

async function confirmObjectAbsent(base, key, bucket, objectKey, label, opts = {}) {
  const attempts = Math.min(5, Math.max(1, Math.floor(Number(opts.attempts) || 2)));
  let last = null;
  for (let i = 0; i < attempts; i++) {
    const infoRes = await storageRequest(base, key, '/storage/v1/object/info/' + encodeURIComponent(bucket) + '/' + encodePath(objectKey), { signal:opts.signal });
    let body = null;
    try { body = await apiJson(infoRes); } catch { body = null; }
    const c = classifyDeleteConfirmation(infoRes, body, { objectKey });
    last = { ok:c.confirmed, status:'checked', confirmation:c, httpStatus:infoRes.status, label, attempts:i + 1 };
    if (c.confirmed || c.state === 'present') return last;
    if (i + 1 < attempts) await sleep(Number(opts.retryDelayMs || 100));
  }
  return last;
}

function cleanupTargetAllowed(base, item, runId) {
  if (typeof runId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(runId)
      || runId.includes('..') || item.runId !== runId) return false;
  const prefix = `acceptance/${runId}/`;
  if (item.bucket === EXPECTED.private && item.objectKey === `staging/${prefix}probe.png`) return true;
  if (!isLoopback(base) || !/^SELFTEST-[a-f0-9]{6}$/.test(runId)) return false;
  return (item.bucket === EXPECTED.private && item.objectKey === `staging/${prefix}exact-8mib-private.png`)
    || (item.bucket === EXPECTED.published && [`${prefix}probe.png`, `${prefix}exact-8mib-published.png`].includes(item.objectKey));
}

async function cleanupKeys(base, serviceKey, keys, report = {}, opts = {}) {
  const planned = [];
  const result = { attempted:[], confirmed:[], pending:[], unknown:[], errors:[], planned, ok:false, status:'unknown' };
  for (const item of keys) {
    const { bucket, objectKey, reason } = item;
    const entry = { bucket, objectKey, reason: reason || 'acceptance-probe', state:'planned',
      expectedSha:item.expectedSha, expectedBytes:item.expectedBytes };
    planned.push({ bucket, objectKey, reason:entry.reason });
    if (item.skipDelete || item.verified !== true || !cleanupTargetAllowed(base, item, report.runId)
        || typeof item.expectedSha !== 'string' || !/^[a-f0-9]{64}$/.test(item.expectedSha)
        || !Number.isSafeInteger(item.expectedBytes) || item.expectedBytes < 0) {
      entry.state = 'unknown';
      entry.reasonCode = item.reasonCode || 'cleanup_evidence_missing';
      result.pending.push(entry);
      result.unknown.push(entry);
      continue;
    }
    try {
      const owned = await verifyOwnedObject(base, serviceKey, bucket, objectKey, item.expectedSha, item.expectedBytes, opts);
      entry.verification = owned;
      if (!owned.ok) {
        entry.state = 'unknown';
        entry.reasonCode = owned.reason;
        result.pending.push(entry);
        result.unknown.push(entry);
        result.attempted.push(entry);
        continue;
      }
      // Exact object path only. No prefixes body, wildcard or bulk delete is ever sent.
      const del = await storageRequest(base, serviceKey, '/storage/v1/object/' + encodeURIComponent(bucket) + '/' + encodePath(objectKey), {
        method:'DELETE',
        signal: opts.signal
      });
      const deletionAccepted = del.status >= 200 && del.status < 300;
      const confirmed = await confirmObjectAbsent(base, serviceKey, bucket, objectKey, 'post-delete', opts);
      entry.deleteStatus = del.status;
      entry.deletionAccepted = deletionAccepted;
      entry.confirmation = confirmed.confirmation;
      entry.httpStatusAfter = confirmed.httpStatus;
      if (deletionAccepted && confirmed.ok) {
        entry.state = 'confirmed';
        result.confirmed.push(entry);
      } else {
        entry.state = confirmed.confirmation?.state === 'present' ? 'present' : 'unknown';
        entry.reasonCode = deletionAccepted ? (confirmed.confirmation?.reason || 'absence_unconfirmed') : 'delete_not_accepted';
        result.pending.push(entry);
        result.unknown.push(entry);
      }
      result.attempted.push(entry);
    } catch (e) {
      const f = safeFailure(e);
      entry.errorCode = f.code;
      entry.state = 'unknown';
      entry.reasonCode = 'cleanup_error';
      result.pending.push(entry);
      result.unknown.push(entry);
      result.attempted.push(entry);
      result.errors.push({ bucket, objectKey, code:f.code });
    }
  }
  result.ok = result.pending.length === 0 && result.errors.length === 0;
  result.status = result.ok ? 'pass' : 'unknown';
  return result;
}

function assertSafeBucketName(name) {
  return name === EXPECTED.private || name === EXPECTED.published;
}

function ensureObjectAbsentOrFailing(objects, key, bucket) {
  // local mock helper
  if (objects.has(key, bucket)) fail('precondition_exists', 'Target key already exists before acceptance: ' + key);
}


function summarizeChecks(checks, opts={}) {
  const optional = new Set(opts.optional || []);
  const entries = Object.entries(checks || {}).filter(([k,v]) => v && typeof v === 'object' && ('status' in v || 'ok' in v || v.skipped === true));
  const summary = { pass:0, fail:0, skipped:0, unknown:0, total: entries.length, optional: [...optional] };
  for (const [name,v] of entries) {
    const st = v.status || (v.skipped ? 'skipped' : (v.ok === true ? 'pass' : (v.ok === false ? 'fail' : 'unknown')));
    if (st === 'pass') { summary.pass++; continue; }
    if (optional.has(name)) {
      // optional checks never turn the run green; they remain visible.
      if (st === 'skipped') summary.skipped++; else if (st === 'unknown') summary.unknown++; else summary.fail++;
      continue;
    }
    if (st === 'fail') summary.fail++;
    else if (st === 'skipped') summary.skipped++;
    else summary.unknown++;
  }
  // PASS only when there are no fails/unknowns/skips among required checks.
  const required = entries.filter(([name]) => !optional.has(name));
  const requiredBad = required.some(([name,v]) => {
    const st = v.status || (v.skipped ? 'skipped' : (v.ok === true ? 'pass' : 'unknown'));
    return st !== 'pass' && st !== 'info';
  });
  const requiredPass = required.some(([name,v]) => (v.status || (v.ok===true?'pass':'')) === 'pass');
  summary.ok = !requiredBad && requiredPass;
  summary.requiredTotal = required.length;
  return summary;
}

function mark(ok, extra={}) { return { ...extra, ok: !!ok, status: ok ? 'pass' : 'fail' }; }
function skip(extra={}) { return { ...extra, ok:false, skipped:true, status:'skipped' }; }
function unknown(extra={}) { return { ...extra, ok:false, status:'unknown' }; }
function infoCheck(label) { return { ...label, ok:true, status:'info' }; }


/* ------------------------------- self test ------------------------------- */
async function selfTest(opts={}) {
  const tmp=await fsp.mkdtemp(path.join(os.tmpdir(),'samar-storage-acceptance-'));
  const checks={};
  const meta={};
  const { SupabaseStorage }=require('../src/media/storage/supabase');
  const sClient=new SupabaseStorage({url:EXPECTED.url,key:'sb_secret_test',publicBucket:EXPECTED.published,privateBucket:EXPECTED.private});
  const shapes=[{size:12},{contentLength:34},{'content-length':'56'},{metadata:{size:78}},{metadata:{contentLength:90}}];
  const values=[];
  for(const body of shapes){global.fetch=async()=>new Response(JSON.stringify(body),{status:200,headers:{'content-type':'application/json'}});values.push(await sClient.size('public','a.png'));}
  global.fetch=async()=>new Response('{}',{status:200,headers:{'content-type':'application/json'}});
  let missing=null; try{await sClient.size('public','a.png')}catch(e){missing=e.code}
  checks.infoSizeShapes=mark(JSON.stringify(values)==='[12,34,56,78,90]'&&missing==='storage_error',{values,missing,accepts:['size','contentLength','content-length','metadata.size','metadata.contentLength']});
  global.fetch=nativeFetch;

  global.fetch=async(url)=>{
    const u=new URL(String(url));
    if(u.pathname.startsWith('/storage/v1/bucket/')) return new Response(JSON.stringify({id:u.pathname.split('/').pop(),public:false}),{status:200,headers:{'content-type':'application/json'}});
    return new Response(JSON.stringify({url:'/object/upload/sign/' + EXPECTED.private + '/staging/demo.png?token=test-token'}),{status:200,headers:{'content-type':'application/json'}});
  };
  const signed=await sClient.signedUploadUrl('demo.png');
  const normalized=normalizeSignedUploadUrl('/object/upload/sign/' + EXPECTED.private + '/staging/demo.png?token=test-token', EXPECTED.url, EXPECTED.private, 'staging/demo.png');
  checks.signedUploadShape=mark(signed===EXPECTED.url + '/storage/v1/object/upload/sign/' + EXPECTED.private + '/staging/demo.png?token=test-token' && normalized.ok, {url:signed,browserMethod:'PUT',contentType:'image/png',normalized:normalized.ok});
  global.fetch=nativeFetch;

  const mock=await mockServer({ infoVariant:'metadata.size' });
  const runId='SELFTEST-' + crypto.randomBytes(3).toString('hex');
  const plan=cleanPlan(runId);
  const createdKeys=[];
  const recordUpload = (bucket, objectKey, bytes) => createdKeys.push({
    bucket, objectKey, runId, verified:true, expectedSha:sha256(bytes), expectedBytes:bytes.length
  });
  try {
    const key='staging/' + plan.prefix + 'probe.png';
    ensureObjectAbsentOrFailing(mock.objects, key);
    const bytes=pngBuffer(32,24,'samar-self-test');
    meta.synthetic={bytes:bytes.length,sha256:sha256(bytes),key,width:32,height:24};
    const create=await storageRequest(mock.base,'sb_secret_test','/storage/v1/object/upload/sign/' + EXPECTED.private + '/' + encodePath(key),{method:'POST',headers:{'Content-Type':'application/json','x-upsert':'false'},body:'{}'});
    const createBody=await apiJson(create);
    const signedNorm=normalizeSignedUploadUrl(createBody.url, mock.base, EXPECTED.private, key);
    checks.signCreate=mark(create.status===200 && signedNorm.ok, {httpStatus:create.status, originOk:!!signedNorm.ok, tokenPresent:!!signedNorm.tokenPresent, keyMatched:signedNorm.key===key});
    if(!signedNorm.ok) throw new AcceptanceError('signed_upload_invalid','signed upload URL invalid', {reason:signedNorm.reason});

    const put=await browserPut(signedNorm.url, bytes, 'image/png', process.env.BROWSER_CHANNEL||'chrome', {gotoUrl: mock.base + '/upload-page'});
    if (put.skipped) checks.browserDirectPut=skip({code:put.code,message:put.message,method:'PUT',browser:'chrome'});
    else checks.browserDirectPut=mark(put.ok===true && put.status===200, {httpStatus:put.status,method:'PUT',browser:'chrome',transport:'xhr-like'});
    if (put && put.ok===false && !put.skipped) throw new AcceptanceError('selftest_put_failed','browser put failed',{status:put.status});
    if (checks.browserDirectPut.ok) recordUpload(EXPECTED.private, key, bytes);

    const infoRes=await storageRequest(mock.base,'sb_secret_test','/storage/v1/object/info/' + EXPECTED.private + '/' + encodePath(key));
    const info=await apiJson(infoRes);
    checks.infoResponse=mark(acceptedSize(info)===bytes.length, {httpStatus:infoRes.status,size:acceptedSize(info)});
    const read=await storageRequest(mock.base,'sb_secret_test','/storage/v1/object/authenticated/' + EXPECTED.private + '/' + encodePath(key));
    const readBytes=Buffer.from(await read.arrayBuffer());
    checks.readSha256=mark(read.status===200 && sha256(readBytes)===sha256(bytes), {httpStatus:read.status,sha256:sha256(readBytes).slice(0,16),bytes:readBytes.length});

    const anon=await request(mock.base + '/storage/v1/object/public/' + EXPECTED.private + '/' + encodePath(key),{headers:{apikey:'sb_publishable_test'}});
    const anonBody=await apiJson(anon).catch(()=>null);
    const privacy = classifyPrivateAccess(anon, anonBody, { authorizedReadPassed: checks.readSha256.ok });
    checks.anonymousPrivateRead = privacy.status === 'pass'
      ? mark(true, { httpStatus:anon.status, reason:privacy.reason, objectProvenBy:'authenticated_read',
          note:'404/5xx/timeout/ambiguous-400/credential errors are not accepted as proof' })
      : privacy.status === 'fail'
        ? mark(false, { httpStatus:anon.status, reason:privacy.reason, objectProvenBy:'authenticated_read' })
        : unknown({ httpStatus:anon.status, reason:privacy.reason, objectProvenBy:'authenticated_read',
          note:'Ambiguous or transient status is not privacy proof.' });

    const pubKey=plan.prefix + 'probe.png';
    const copy=await storageRequest(mock.base,'sb_secret_test','/storage/v1/object/copy',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({bucketId:EXPECTED.private,sourceKey:key,destinationBucket:EXPECTED.published,destinationKey:pubKey})});
    checks.crossBucketCopy=mark(copy.status===200 && mock.objects.has(pubKey, EXPECTED.published), {httpStatus:copy.status});
    if (checks.crossBucketCopy.ok) recordUpload(EXPECTED.published, pubKey, bytes);

    const exact8 = makePngOfExactBytes(EXPECTED.maxBytes, 'samar-8mib-exact');
    const over = makePngOfExactBytes(EXPECTED.maxBytes + 1, 'samar-over-limit');
    checks.largeLimitEvidence=mark(exact8.buf.length===EXPECTED.maxBytes && over.buf.length===EXPECTED.maxBytes+1, {exactBytes:exact8.buf.length,overBytes:over.buf.length,width:exact8.width,height:exact8.height,limit:EXPECTED.maxBytes, note:'valid PNG padded with ancillary tEXt chunk to exact sizes'});

    async function proveLimitOnBucket(bucket, label) {
      const bigKey = (bucket===EXPECTED.private ? 'staging/' : '') + plan.prefix + 'exact-8mib-' + label + '.png';
      const bigSign=await storageRequest(mock.base,'sb_secret_test','/storage/v1/object/upload/sign/' + bucket + '/' + encodePath(bigKey),{method:'POST',headers:{'Content-Type':'application/json','x-upsert':'false'},body:'{}'});
      const bigSignBody=await apiJson(bigSign);
      const bigNorm=normalizeSignedUploadUrl(bigSignBody.url, mock.base, bucket, bigKey);
      let bigPutStatus=null; let bigReadSha=null;
      if(bigNorm.ok){
        const bigPut=await request(bigNorm.url,{method:'PUT',headers:{'Content-Type':'image/png'},body:exact8.buf});
        bigPutStatus=bigPut.status;
        if (bigPut.ok) recordUpload(bucket, bigKey, exact8.buf);
        const readBack=await storageRequest(mock.base,'sb_secret_test','/storage/v1/object/authenticated/' + bucket + '/' + encodePath(bigKey));
        if(readBack.status===200) bigReadSha = sha256(Buffer.from(await readBack.arrayBuffer()));
      }
      let overStatus=null;
      const overKey = (bucket===EXPECTED.private ? 'staging/' : '') + plan.prefix + 'over-8mib-plus1-' + label + '.png';
      const overSign=await storageRequest(mock.base,'sb_secret_test','/storage/v1/object/upload/sign/' + bucket + '/' + encodePath(overKey),{method:'POST',headers:{'Content-Type':'application/json','x-upsert':'false'},body:'{}'});
      const overBody=await apiJson(overSign);
      const overNorm=normalizeSignedUploadUrl(overBody.url, mock.base, bucket, overKey);
      if(overNorm.ok){ const overPut=await request(overNorm.url,{method:'PUT',headers:{'Content-Type':'image/png'},body:over.buf}); overStatus=overPut.status; }
      return { bucket, bigPutStatus, bigBytes: exact8.buf.length, shaMatch: bigReadSha===sha256(exact8.buf), overStatus, overBytes: over.buf.length };
    }

    const privateLimit = await proveLimitOnBucket(EXPECTED.private, 'private');
    const publishedLimitProof = await proveLimitOnBucket(EXPECTED.published, 'published');
    checks.largeUploadAccepted=mark(privateLimit.bigPutStatus===200 && privateLimit.shaMatch, {private: privateLimit, published: publishedLimitProof});
    checks.largeUploadAcceptedPublished=mark(publishedLimitProof.bigPutStatus===200 && publishedLimitProof.shaMatch, {bucket:EXPECTED.published, httpStatus:publishedLimitProof.bigPutStatus, bytes:publishedLimitProof.bigBytes, shaMatch:publishedLimitProof.shaMatch});
    checks.overLimitRejected=mark(privateLimit.overStatus===413, {private: privateLimit, published: publishedLimitProof, limit:EXPECTED.maxBytes});
    checks.overLimitRejectedPublished=mark(publishedLimitProof.overStatus===413, {bucket:EXPECTED.published, httpStatus:publishedLimitProof.overStatus, bytes:publishedLimitProof.overBytes, limit:EXPECTED.maxBytes});

    meta.cleanupPlan=plan;
    checks.cleanupPlanShape=mark(plan.prefix==='acceptance/' + runId + '/' && Array.isArray(plan.createsOnly) && plan.neverTouches.includes('application DB rows'), {prefix:plan.prefix});

    const cleanup = await cleanupKeys(mock.base,'sb_secret_test',createdKeys,{ runId });
    checks.cleanup=cleanup.ok ? mark(true,{deleted:cleanup.confirmed.length,details:cleanup.confirmed.map(x=>({bucket:x.bucket,key:x.objectKey,status:x.deleteStatus,after:x.httpStatusAfter}))}) : unknown({deleted:cleanup.confirmed.length,pending:cleanup.pending,errors:cleanup.errors});

  } finally {
    await mock.close().catch(()=>{});
  }


  // local full media lifecycle simulation (separate from live storage) - optional but kept
  let readiness = { status: null, skipped: true };
  const optional = [];
  if (!opts.skipReadiness) {
    const pgAdminUrl = process.env.PG_ADMIN_URL || 'postgres://postgres@127.0.0.1:55432/postgres';
    readiness = spawnSync(process.execPath, ['scripts/cloud-readiness-e2e.js'], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 10 * 60 * 1000,
      env: { ...process.env, PG_ADMIN_URL: pgAdminUrl, CONTENT_SOURCE:'db', SAMAR_DB_PROFILE:'local', MEDIA_STORAGE_DRIVER:'simulator', KEEP_TEMP:'0' }
    });
    await fsp.writeFile(path.join(tmp,'cloud-readiness.stdout.txt'), readiness.stdout || '');
    await fsp.writeFile(path.join(tmp,'cloud-readiness.stderr.txt'), readiness.stderr || '');
    const readinessSummary = /^SUMMARY \{"checks":(\d+),"passed":(\d+),"skipped":0,"failed":0\}\r?$/m.exec(readiness.stdout || '');
    checks.fullMediaCycleSimulation = mark(readiness.status===0 && !!readinessSummary
      && Number(readinessSummary[1]) > 0 && readinessSummary[1] === readinessSummary[2], {
      exitCode: readiness.status,
      summary: String(readiness.stdout||'').split(/\r?\n/).filter(l=>l.startsWith('SUMMARY')||l.startsWith('FAIL')||l.includes('"failed"')).slice(-10)
    });
  } else {
    optional.push('fullMediaCycleSimulation');
    checks.fullMediaCycleSimulation = skip({ reason:'skipReadiness option set by caller', note:'Partial run: full media cycle simulation was not executed.' });
  }

  // Failure-path proof: unconfirmed deletion must not be reported as success.
  // The fetch stub is scoped to this probe only; leaking it would corrupt later checks.
  const probe=new SupabaseStorage({url:EXPECTED.url,key:'sb_secret_test'});
  let repeatedBody=0;
  let unconfirmed=null;
  global.fetch=async()=>{repeatedBody++;return new Response(JSON.stringify({size:10}),{status:200,headers:{'content-type':'application/json'}})};
  try { await probe.remove('private','target.png'); } catch(e) { unconfirmed=e.code; }
  finally { global.fetch=nativeFetch; }
  checks.deleteConfirmationFailure=mark(unconfirmed==='storage_delete_unconfirmed'&&repeatedBody===3,{code:unconfirmed,requests:repeatedBody});

  // delete confirmation classifier regression
  checks.deleteClassifier404NoSuchKey = mark(classifyDeleteConfirmation({status:404},{code:'NoSuchKey'}).confirmed === true, {case:'404+NoSuchKey'});
  checks.deleteClassifier400Generic = mark(classifyDeleteConfirmation({status:400},{error:'InvalidRequest'}).confirmed === false, {case:'400 generic'});
  checks.deleteClassifier503 = mark(classifyDeleteConfirmation({status:503},{error:'upstream'}).confirmed === false, {case:'503'});
  checks.deleteClassifier404BucketMissing = mark(classifyDeleteConfirmation({status:404},{error:'NoSuchBucket',message:'Bucket not found'}).confirmed === false, {case:'404 bucket missing'});

  const summary = summarizeChecks(checks, { optional });
  const partial = opts.skipReadiness === true;
  const result={ok: summary.ok && !partial, overallStatus: partial ? 'partial' : (summary.ok ? 'pass' : 'fail'), partial, mode:'self-test', temp:tmp, summary, meta, checks};
  if (partial) result.note = 'Partial result: fullMediaCycleSimulation was skipped by explicit request (--skip-readiness). This is not a full or cloud acceptance.';
  return result;
}


async function verifyBucket(base, key, bucketId) {
  const r = await storageRequest(base, key, '/storage/v1/bucket/' + encodeURIComponent(bucketId));
  const b = await apiJson(r).catch(()=> ({}));
  return { httpStatus:r.status, id:b?.id === bucketId ? bucketId : null,
    public:typeof b?.public === 'boolean' ? b.public : null,
    fileSizeLimit:acceptedSize({ size:b?.file_size_limit ?? b?.fileSizeLimit }) };
}

async function signedUploadTarget(base, service, bucket, objectKey) {
  const create = await storageRequest(base, service, '/storage/v1/object/upload/sign/' + encodeURIComponent(bucket) + '/' + encodePath(objectKey), {
    method:'POST', headers:{'Content-Type':'application/json','x-upsert':'false'}, body:'{}'
  });
  const body = await apiJson(create).catch(()=>null);
  const normalized = normalizeSignedUploadUrl(body?.url, base, bucket, objectKey);
  return { createStatus:create.status, body, normalized };
}

function classifyPrivateAccess(res, body, context = {}) {
  const code = String(body?.code || body?.errorCode || body?.error || '');
  const text = String(body?.message || body?.error_description || body?.msg || '');
  if (res.status === 200) return { status:'fail', reason:'publicly_readable' };
  const evidence = [code, text, body?.code, body?.errorCode, body?.error, body?.message,
    body?.error_description, body?.msg, res.headers?.get('www-authenticate')].join(' ');
  const credential = '(?:jwt|api[ _-]?key|token|credential|signature)';
  const defect = '(?:invalid|expired|missing|malformed|revoked|not valid|not yet valid|bad|incorrect)';
  const credentialError = new RegExp(`${credential}.{0,25}${defect}|${defect}.{0,25}${credential}`, 'i');
  if (res.status === 401 || /\bPGRST30[123]\b/i.test(evidence) || credentialError.test(evidence)) {
    return { status:'unknown', reason:'credential_error' };
  }
  const explicitDeny = /^(AccessDenied|AccessDeniedError|storage_forbidden|permission_denied|row_level_security_violation)$/i.test(code)
    || /access denied|row-level security|private bucket|policy.*denied/i.test(text);
  if (res.status === 403 && explicitDeny && context.authorizedReadPassed === true) {
    return { status:'pass', reason:'explicit_policy_deny' };
  }
  if (res.status === 400 || res.status === 404 || res.status === 429 || res.status === 0 || res.status >= 500) {
    return { status:'unknown', reason:'ambiguous_or_transient' };
  }
  if (res.status === 401 || res.status === 403) return { status:'unknown', reason:'ambiguous_auth_error' };
  return { status:'unknown', reason:'unexpected_status' };
}

async function doPut(url, bytes, contentType, useBrowser, browserChannel, gotoUrl, opts = {}) {
  if (useBrowser) {
    const r = await browserPut(url, bytes, contentType, browserChannel, { gotoUrl, signal:opts.signal });
    return r;
  }
  try {
    const r = await request(url, { method:'PUT', headers:{'Content-Type':contentType}, body:bytes, signal:opts.signal });
    let body=null; try { body = await apiJson(r); } catch {}
    return { status:r.status, ok:r.status>=200 && r.status<300, body, method:'PUT', transport:'node' };
  } catch (e) {
    const interrupted = e && e.code === 'interrupted';
    return { status:0, ok:false, body:null, method:'PUT', transport:'node', networkError:true,
      error: interrupted ? 'interrupted' : 'network_error' };
  }
}

async function live(useBrowser, opts = {}) {
  const testMode = !!opts._localTest;
  if (!testMode) {
    ensureLivePreconditions(opts);
    if (useBrowser) fail('production_browser_deferred', 'Production admin-origin CORS is a separate acceptance test.');
  }
  else {
    if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') fail('tls_disabled', 'Unsafe TLS flag is not allowed.');
    refuseEnvSecrets();
  }
  resetInterruptState();
  const base = opts.baseUrl || EXPECTED.url;
  if (testMode && (!isLoopback(base) || String(base).includes(REF) || String(base).includes('supabase.co'))) {
    fail('test_base_not_local', 'Local live simulation must use a loopback base.');
  }
  if (!testMode && base !== EXPECTED.url) fail('supabase_url_mismatch', 'Storage base does not match the expected project.');
  if (opts.signal && opts.signal.aborted) requestAbort();
  else if (opts.signal) opts.signal.addEventListener('abort', requestAbort, { once:true });

  const service = opts.serviceKey ?? await hidden('SUPABASE_SECRET_KEY (service_role secret)');
  const publishable = opts.publishableKey !== undefined ? opts.publishableKey : await hidden('SUPABASE_PUBLISHABLE_KEY (publishable key)');

  const runId = safeRunId(opts.runId);
  const plan = cleanPlan(runId);
  const key = plan.prefix + 'probe.png';
  const stagingObject = 'staging/' + key;
  const publishedObject = key;
  const bytes = opts.bytes || pngBuffer(64, 48, 'samar-live-' + runId);
  const bytesSha = sha256(bytes);
  const checks = {};
  const meta = { runId, key, stagingObject, publishedObject, bytes:bytes.length, sha256:bytesSha };
  const report = { ok:false, mode:useBrowser ? 'browser-live' : 'direct-smoke', runId, projectRef:REF, plan, checks, meta };
  const created = [];
  const uncertain = [];
  let fatal = null;
  let cleanup = null;

  try {
    const serviceValid = typeof service === 'string' && /^sb_secret_[A-Za-z0-9_-]+$/.test(service);
    const publishableValid = typeof publishable === 'string' && /^sb_publishable_[A-Za-z0-9_-]+$/.test(publishable);
    checks.credentialInputs = mark(serviceValid && publishableValid, { serviceValid, publishableValid });
    if (!checks.credentialInputs.ok) fail('credential_input_invalid', 'Storage credentials are missing or have an unexpected format.');
    checks.tls = mark(process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0', { verification:'node_default_full_chain_and_hostname' });

    const buckets = {};
    for (const [label, id] of [['published', EXPECTED.published], ['private', EXPECTED.private]]) {
      buckets[label] = await verifyBucket(base, service, id);
    }
    const identityOk = buckets.published.httpStatus === 200 && buckets.private.httpStatus === 200
      && buckets.published.id === EXPECTED.published && buckets.private.id === EXPECTED.private
      && buckets.published.public === false && buckets.private.public === false;
    checks.buckets = mark(identityOk, { published:buckets.published, private:buckets.private });
    if (!checks.buckets.ok) throw new AcceptanceError('bucket_check_failed', 'Bucket identity or privacy check failed.');

    const publishedLimit = buckets.published.fileSizeLimit;
    const privateLimit = buckets.private.fileSizeLimit;
    checks.bucketSizeLimit = (publishedLimit === null || privateLimit === null)
      ? unknown({ reason:'bucket_file_size_limit_missing', published:publishedLimit, private:privateLimit,
          note:'Both buckets must report the 8 MiB limit; a missing value is not success.' })
      : mark(publishedLimit === EXPECTED.maxBytes && privateLimit === EXPECTED.maxBytes,
           { published:publishedLimit, private:privateLimit, required:EXPECTED.maxBytes });
    if (!checks.bucketSizeLimit.ok) fail('bucket_size_limit_unverified', 'Both buckets must report exactly 8 MiB before writing.');

    for (const [bucket, objectKey] of [[EXPECTED.private, stagingObject], [EXPECTED.published, publishedObject]]) {
      const pre = await storageRequest(base, service, '/storage/v1/object/info/' + encodeURIComponent(bucket) + '/' + encodePath(objectKey), { signal:opts.signal });
      const preBody = await apiJson(pre).catch(() => null);
      const cls = classifyDeleteConfirmation(pre, preBody, { objectKey });
      if (cls.state === 'present') throw new AcceptanceError('precondition_exists', 'Target key already exists.', { bucket, objectKey });
      if (cls.state !== 'absent') throw new AcceptanceError('precondition_unknown', 'Target key absence cannot be proven.', { bucket, objectKey, httpStatus:pre.status, reason:cls.reason });
    }
    checks.preconditions = mark(true, { checked:[stagingObject, publishedObject] });

    opts.onPlan?.({ runId, bucket:EXPECTED.private, objectKey:stagingObject,
      expectedSha:bytesSha, expectedBytes:bytes.length });
    const sign = await signedUploadTarget(base, service, EXPECTED.private, stagingObject);
    checks.signedUpload = mark(sign.createStatus === 200 && sign.normalized.ok,
      { httpStatus:sign.createStatus, originOk:!!sign.normalized.ok, keyMatched:sign.normalized.key === stagingObject, tokenPresent:!!sign.normalized.tokenPresent });
    if (!checks.signedUpload.ok) throw new AcceptanceError('signed_upload_create_failed', 'Signed upload URL could not be created.', { reason:sign.normalized.reason, httpStatus:sign.createStatus });

    const pendingUpload = { bucket:EXPECTED.private, objectKey:stagingObject, expectedSha:bytesSha,
      expectedBytes:bytes.length, reason:'upload_unverified', reasonCode:'upload_uncertain', verified:false };
    uncertain.push(pendingUpload);
    const put = await doPut(sign.normalized.url, bytes, 'image/png', useBrowser,
      opts.browserChannel || process.env.BROWSER_CHANNEL || 'chrome',
      testMode ? (opts.gotoUrl || base + '/upload-page') : undefined, { signal:opts.signal });
    const putSucceeded = put.ok === true && (put.status === 200 || put.status === 201);
    checks.put = put.skipped ? skip({ reason:put.code })
      : mark(putSucceeded, { httpStatus:put.status, browser:useBrowser, method:'PUT', transport:put.transport || null });
    if (!putSucceeded) {
      if (put.status === 409) pendingUpload.reason = pendingUpload.reasonCode = 'upload_conflict';
      throw new AcceptanceError(put.status === 409 ? 'upload_put_conflict' : put.networkError ? 'upload_uncertain' : 'upload_put_failed',
        'Direct PUT did not complete.', { httpStatus:put.status });
    }

    const infoRes = await storageRequest(base, service, '/storage/v1/object/info/' + EXPECTED.private + '/' + encodePath(stagingObject), { signal:opts.signal });
    const info = await apiJson(infoRes).catch(() => null);
    const infoOk = infoRes.status === 200 && acceptedSize(info) === bytes.length;
    checks.info = mark(infoOk, { httpStatus:infoRes.status, size:acceptedSize(info), expected:bytes.length });

    const readRes = await storageRequest(base, service, '/storage/v1/object/authenticated/' + EXPECTED.private + '/' + encodePath(stagingObject), { signal:opts.signal });
    const readBuf = Buffer.from(await readRes.arrayBuffer());
    const readOk = readRes.status === 200 && sha256(readBuf) === bytesSha;
    checks.read = mark(readOk, { httpStatus:readRes.status, sha256:sha256(readBuf), bytes:readBuf.length });
    if (!readOk) {
      // The key may now hold different bytes. Do not delete an unverified object;
      // leave it pending with its exact key and the integrity failure reason.
      pendingUpload.reasonCode = readRes.status === 200 ? 'byte_integrity_mismatch' : 'authorized_read_failed';
      throw new AcceptanceError('sha_mismatch', 'Authorized read hash did not match.', { httpStatus:readRes.status });
    }

    if (!infoOk) pendingUpload.reasonCode = 'object_identity_or_size_mismatch';
    else {
      uncertain.pop();
      created.push({ ...pendingUpload, reason:'staging-probe', reasonCode:undefined, verified:true, runId });
    }

    if (publishable && String(publishable).startsWith('sb_publishable_')) {
      try {
        const anon = await request(base + '/storage/v1/object/public/' + EXPECTED.private + '/' + encodePath(stagingObject),
          { headers:{ apikey:publishable }, signal:opts.signal });
        const anonBody = await apiJson(anon).catch(() => null);
        const c = classifyPrivateAccess(anon, anonBody, { authorizedReadPassed:checks.read.ok });
        checks.anonymousPrivateRead = (c.status === 'pass') ? mark(true, { httpStatus:anon.status, reason:c.reason, objectProvenBy:'authenticated_read' })
          : (c.status === 'fail') ? mark(false, { httpStatus:anon.status, reason:c.reason, objectProvenBy:'authenticated_read' })
            : unknown({ httpStatus:anon.status, reason:c.reason, objectProvenBy:'authenticated_read', note:'Local simulation cannot prove cloud policy.' });
      } catch (e) {
        checks.anonymousPrivateRead = unknown({ httpStatus:0, reason:(e && e.code === 'interrupted') ? 'interrupted' : 'network_error', note:'Network/timeout is not privacy proof.' });
      }
    } else {
      checks.anonymousPrivateRead = skip({ reason:'publishable_key_not_provided' });
    }

    if (testMode && opts.includeOverLimitProbe) {
      const over = makePngOfExactBytes(EXPECTED.maxBytes + 1, 'samar-over-limit-' + runId).buf;
      const overKey = plan.prefix + 'over.png';
      const overObj = 'staging/' + overKey;
      const overSign = await signedUploadTarget(base, service, EXPECTED.private, overObj);
      if (overSign.normalized.ok && checks.bucketSizeLimit.ok) {
        const pending = { bucket:EXPECTED.private, objectKey:overObj, expectedSha:sha256(over),
          expectedBytes:over.length, reason:'over_limit_probe_unverified', reasonCode:'upload_uncertain', verified:false };
        uncertain.push(pending);
        const overPut = await request(overSign.normalized.url, { method:'PUT', headers:{'Content-Type':'image/png','x-upsert':'false'}, body:over, signal:opts.signal });
        checks.overLimitRejected = mark(overPut.status === 413, { httpStatus:overPut.status, bytes:over.length, limit:EXPECTED.maxBytes });
        if (overPut.status === 413) uncertain.pop();
        else if (overPut.ok) pending.reasonCode = 'over_limit_accepted';
      } else {
        checks.overLimitRejected = unknown({ reason:'could_not_create_over_limit_signed_url' });
      }
    }

    report.note = 'Direct Storage check only; no application tables were written and no content was created.';
  } catch (e) {
    fatal = e;
    const f = safeFailure(e);
    report.error = f;
    checks.fatal = mark(false, { code:f.code });
  } finally {
    cleanup = await cleanupKeys(base, service, created.concat(uncertain), report, {
      signal:opts.signal,
      attempts:opts.cleanupAttempts,
      retryDelayMs:opts.cleanupRetryDelayMs
    }).catch((e) => {
      const f = safeFailure(e);
      return { ok:false, status:'unknown', attempted:[], confirmed:[], pending:created.concat(uncertain).map(k => ({ ...k, state:'unknown', reasonCode:'cleanup_error' })), unknown:[], errors:[{ code:f.code }], planned:[] };
    });
    report.cleanup = cleanup;
    checks.cleanup = cleanup.ok ? mark(true, { deleted:cleanup.confirmed.length }) : unknown({ pending:cleanup.pending, errors:cleanup.errors });
    report.cleanupPending = cleanup.pending.map(p => ({ bucket:p.bucket, objectKey:p.objectKey, reason:p.reasonCode || p.reason || 'unknown', state:p.state || 'unknown' }));
    report.resumePlan = { runId, exactKeys:cleanup.pending.map(p => ({ bucket:p.bucket, objectKey:p.objectKey,
      expectedSha:p.expectedSha, expectedBytes:p.expectedBytes, reasonCode:p.reasonCode })),
      note:'Read-only review of pending keys first. Never delete a conflict or widen the prefix.' };
  }

  report.summary = summarizeChecks(checks);
  report.ok = !fatal && report.summary.ok && !!(cleanup && cleanup.ok);
  if (fatal) report.failure = safeFailure(fatal);
  if (interruptRequested) {
    report.ok = false;
    report.summary.ok = false;
    report.interrupted = true;
  }
  return sanitizeReport(report);
}

async function main() {
  const onSigint = () => {
    requestAbort();
    try { process.stderr.write('\nInterrupt requested; waiting for cleanup.\n'); } catch {}
  };
  process.on('SIGINT', onSigint);
  try {
    if (has('--help')) {
      out({ ok:true, usage:[
        'node scripts/cloud-storage-acceptance.js --self-test',
        'node scripts/cloud-storage-acceptance.js --print-cleanup-plan --run-id <id>',
        'node scripts/cloud-storage-acceptance.js --direct-smoke --i-understand-live',
        '--browser-live is available only in the loopback test harness.',
      ], notes:[
        'Live modes require explicit separate approval and hidden local input.',
        'Full media cycle remains a separate local test (cloud-readiness-e2e.js).',
        'No secrets are written to disk or passed to child process env.',
        'SIGINT during upload leaves exact keys pending; use the resume plan, never a wildcard delete.'
      ]});
      return;
    }
    if (has('--print-cleanup-plan')) {
      out({ ok:true, cleanupPlan:cleanPlan(safeRunId(arg('--run-id'))) });
      return;
    }
    if (has('--self-test')) {
      const result = await selfTest({ skipReadiness:has('--skip-readiness') });
      out(result);
      if (!result.ok) process.exit(1);
      return;
    }
    if (has('--direct-smoke') || has('--browser-live')) {
      const useBrowser = has('--browser-live');
      const localTest = has('--_local-test');
      const baseUrl = arg('--base-url') || undefined;
      const runId = arg('--run-id');
      const onPlan = plan => process.stderr.write(JSON.stringify(sanitizeReport({ event:'planned_upload', ...plan })) + '\n');
      if (localTest) {
        if (!baseUrl) fail('test_base_not_local', '--_local-test requires --base-url=http://127.0.0.1:...');
        if (!isLoopback(baseUrl) || String(baseUrl).includes(REF) || String(baseUrl).includes('supabase.co')) fail('test_base_not_local', 'Local test base must be loopback.');
        refuseEnvSecrets();
        const serviceKey = process.env.SAMAR_TEST_SECRET_KEY || '';
        const publishableKey = process.env.SAMAR_TEST_PUBLISHABLE_KEY || '';
        const admin = useBrowser ? await mockServer() : null;
        let result;
        try {
          result = await live(useBrowser, { _localTest:true, baseUrl, serviceKey, publishableKey, runId, onPlan,
            gotoUrl:admin ? admin.base + '/upload-page' : undefined });
        } finally {
          if (admin) await admin.close();
        }
        out(result);
        if (!result.ok) process.exitCode = interruptRequested ? 130 : 1;
        return;
      }
      ensureLivePreconditions();
      const result = await live(useBrowser, { runId, onPlan });
      out(result);
      if (!result.ok) process.exitCode = interruptRequested ? 130 : 1;
      return;
    }
    throw new AcceptanceError('mode_required', 'Choose --self-test or --print-cleanup-plan.');
  } finally {
    process.removeListener('SIGINT', onSigint);
    if (interruptRequested && process.exitCode === 0) process.exitCode = 130;
  }
}

module.exports = {
  EXPECTED, cleanPlan, normalizeSignedUploadUrl, classifyDeleteConfirmation, classifyPrivateAccess, confirmObjectAbsent, requestAbort, resetInterruptState, request,
  cleanupKeys, summarizeChecks, mark, skip, unknown, hidden, browserPut, doPut, live, selfTest,
  makePngAtLeastBytes, makePngOfExactBytes, pngBuffer, png, sha256, sanitizeReport, signedUploadTarget, ensureLivePreconditions,
  mockServer,
};

if (require.main === module) {
  main().then((code) => {
    if (typeof code === 'number' && code !== 0) process.exit(code);
  }).catch(err => {
    const payload = { ok:false, ...safeFailure(err) };
    if (err && err.extra) Object.assign(payload, sanitizeReport(err.extra));
    out(payload);
    process.exit(1);
  });
}
