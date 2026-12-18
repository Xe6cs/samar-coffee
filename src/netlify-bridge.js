'use strict';
const { Readable } = require('stream');
const { allowDeployContext } = require('./runtime-readiness');

function headersToNode(headers) {
  const out = {};
  for (const [k, v] of headers.entries()) out[k.toLowerCase()] = v;
  return out;
}

function makeReq(request, context) {
  const url = new URL(request.url);
  const method = request.method || 'GET';
  // Stream request body when present (avoid buffering large bodies unnecessarily).
  let body = null;
  if (method !== 'GET' && method !== 'HEAD' && request.body) {
    body = Readable.fromWeb(request.body);
  } else {
    body = Readable.from([]);
  }
  body.method = method;
  body.url = url.pathname + url.search;
  body.headers = headersToNode(request.headers);
  body.headers.host = url.host;
  body.socket = { remoteAddress: context?.ip || '127.0.0.1' };
  return { req: body, url };
}

function makeRes(req) {
  let body;
  const headers = {};
  let statusCode = 200;
  let resolveDone;
  const done = new Promise(r => { resolveDone = r; });
  return {
    headersSent: false,
    req,
    setHeader(k,v){ headers[String(k).toLowerCase()] = v; },
    getHeader(k){ return headers[String(k).toLowerCase()]; },
    writeHead(status, extra){
      this.headersSent = true;
      statusCode = status;
      if (extra) for (const [k,v] of Object.entries(extra)) headers[String(k).toLowerCase()] = v;
    },
    end(value){
      this.headersSent = true;
      if (value !== undefined && value !== null) {
        body = value instanceof Uint8Array ? value : Buffer.from(String(value));
      }
      resolveDone({ statusCode, headers, body });
    },
    get result(){ return done; }
  };
}

async function handleNetlifyRequest(request, context, app, { role, force404Prefixes=[] } = {}) {
  if (role && !allowDeployContext(role, context)) {
    return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
  }
  if (role && process.env.SAMAR_DB_ROLE !== role) {
    return new Response('Service role misconfigured', { status: 503, headers: { 'cache-control': 'no-store' } });
  }
  const { req, url } = makeReq(request, context);
  const res = makeRes(req);

  let p;
  try { p = decodeURIComponent(url.pathname); }
  catch { return new Response('Bad request', { status: 400 }); }
  if (force404Prefixes.some(prefix => p === prefix || p.startsWith(prefix))) {
    return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
  }

  try {
    await app.handle(req, res);
  } catch (err) {
    app.handleError(req, res, err);
  }
  const out = await res.result;
  const h = new Headers();
  for (const [k,v] of Object.entries(out.headers)) h.set(k, Array.isArray(v) ? v.join(', ') : String(v));
  const nullBody = (request.method === 'HEAD' || [204,205,304].includes(out.statusCode));
  let body = null;
  if (!nullBody && out.body?.length) {
    const bytes = out.body;
    let offset = 0;
    body = new ReadableStream({
      pull(controller) {
        const end = Math.min(offset + 65536, bytes.length);
        controller.enqueue(bytes.subarray(offset, end));
        offset = end;
        if (offset === bytes.length) controller.close();
      }
    });
  }
  return new Response(body, { status: out.statusCode, headers: h });
}

module.exports = { handleNetlifyRequest };
