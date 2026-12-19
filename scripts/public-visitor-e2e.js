'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { mock } = require('node:test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.resolve(__dirname, '..');
const instanceId = randomUUID();
const production = { deploy: { context: 'production' } };
const visitor = 'https://visitor.fixture.invalid';
const menuItem = 'سبانش لاتيه';
const document = require('../data/content.json');
const pages = ['/', '/index.html'];
const methods = ['GET', 'HEAD'];
const unavailable = () => Object.assign(new Error('fixture outage'), { code: 'ECONNRESET' });

async function main() {
  Object.assign(process.env, {
    CONTENT_SOURCE: 'db', SAMAR_DB_PROFILE: 'cloud', SAMAR_DB_ROLE: 'web',
    LAMBDA_TASK_ROOT: root, SAMAR_EXPECTED_INSTANCE_ID: instanceId
  });
  const rejectNetwork = () => { throw new Error('Unexpected network in visitor fixture'); };
  mock.method(require('node:net').Socket.prototype, 'connect', rejectNetwork);
  mock.method(globalThis, 'fetch', rejectNetwork);
  let stage;
  let time = 1700000000000;
  mock.method(Date, 'now', () => time);
  const db = require('../src/db');
  mock.method(db, 'cloudProject', () => {});
  mock.method(db, 'assertRuntimeRole', async () => {
    if (stage === 'cold-db') throw unavailable();
  });
  mock.method(db, 'identity', async () => ({ environment: 'cloud', instanceId }));
  mock.method(require('../src/media/storage'), 'storage', () => ({
    health: async () => ({ ok: stage !== 'cold-storage' })
  }));
  mock.method(db, 'query', async () => {
    if (stage === 'status') throw unavailable();
    return { rowCount: 1, rows: [{ status: stage === 'stopped' ? 'stopped' : 'running', revision: 1 }] };
  });
  mock.method(require('../src/content-store'), 'getPublished', async () => {
    if (stage === 'content') throw unavailable();
    if (stage === 'content-503') throw db.httpError(503, 'content_not_initialized', 'fixture');
    if (stage === 'content-bug') throw new TypeError('fixture programming error');
    return { revision: 1, document };
  });

  const load = async name => (await import(pathToFileURL(path.join(root, 'netlify', 'functions', `${name}.mjs`)))).default;
  const handle = await load('public-site');
  let passed = 0;
  for (const scenario of ['cold-db', 'cold-storage', 'stopped', 'status', 'up', 'content', 'back',
    'cold-storage', 'back', 'content-503']) {
    stage = scenario;
    if (stage.startsWith('cold')) time += 61000;
    for (const page of pages) {
      for (const method of methods) {
        const response = await handle(new Request(visitor + page, { method }), production);
        const body = await response.text();
        const online = stage === 'up' || stage === 'back';
        const stopped = stage === 'stopped';
        const label = `${stage} ${method} ${page}`;
        assert.equal(response.status, online ? 200 : 503, label);
        assert.match(response.headers.get('content-type'), /^text\/html\b/, label);
        if (!online) {
          assert.equal(response.headers.get('retry-after'), stopped ? '300' : '60', label);
          assert.match(response.headers.get('cache-control'), /\bno-store\b/, label);
          assert(!body.includes(menuItem) && !body.includes('track.js'), label);
        }
        if (method === 'HEAD') assert.equal(body, '', label);
        else assert(body.includes(online ? menuItem : stopped ? 'الموقع تحت الصيانة' : 'الموقع غير متاح'), label);
        passed++;
      }
    }
    console.log(`PASS ${scenario}: GET/HEAD on both visitor pages`);
  }

  stage = 'content-bug';
  const unexpected = await handle(new Request(visitor), production);
  assert.equal(unexpected.status, 500);
  assert.match(unexpected.headers.get('content-type'), /^application\/json\b/);
  assert.equal(unexpected.headers.get('retry-after'), null);
  passed++;

  stage = 'cold-db';
  time += 61000;
  for (const [fn, route, method] of [
    [handle, '/api/health', 'GET'],
    [await load('public-track'), '/api/track', 'POST']
  ]) {
    const response = await fn(new Request(visitor + route, { method }), production);
    assert.equal(response.status, 503);
    assert.match(response.headers.get('content-type'), /^application\/json\b/);
    assert.equal((await response.json()).code, 'runtime_not_ready');
    assert.equal(response.headers.get('retry-after'), null);
    passed++;
  }

  process.env.SAMAR_DB_ROLE = 'admin';
  process.env.SAMAR_PUBLIC_ORIGIN = visitor;
  delete require.cache[require.resolve('../src/app')];
  const admin = require('../src/app');
  const { handleNetlifyRequest } = require('../src/netlify-bridge');
  for (const method of methods) {
    const request = new Request('https://admin.fixture.invalid/index.html', { method });
    const response = await handleNetlifyRequest(request, production, admin, { role: 'admin' });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), `${visitor}/index.html`);
    assert.equal(await response.text(), '');
    passed++;
  }
  stage = 'up';
  time += 61000;
  const pagesFn = await import('../netlify/functions/admin-pages.mjs');
  const redirectFn = await import('../netlify/functions/admin-public-redirect.mjs');
  assert(pagesFn.config.path.includes('/') && !redirectFn.config.path.includes('/'));
  const management = 'https://admin.fixture.invalid';
  // The visitor function above already imported the web app in this process.
  // Pass the fresh admin instance explicitly so the ESM cache cannot reuse it.
  const adminRequest = (request, context) => handleNetlifyRequest(request, context, admin, { role: 'admin' });
  const original = await adminRequest(new Request(management + '/admin/'), production);
  const login = await original.text();
  assert(login.includes('class="sb-site" href="' + visitor + '/"'));
  assert(login.includes('window.ADMIN_BOOT={"mode":"db"') && !login.includes('track.js'));
  for (const method of methods) {
    const res = await adminRequest(new Request(management + '/?from=netlify', { method }), production);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('location'), null);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.match(res.headers.get('x-robots-tag'), /noindex/);
    assert.equal(await res.text(), method === 'HEAD' ? '' : login);
    passed++;
  }
  const preview = await adminRequest(new Request(management), { deploy: { context: 'deploy-preview' } });
  assert.equal(preview.status, 404);
  passed++;
  console.log('SUMMARY ' + JSON.stringify({ passed, failed: 0 }));
}

main().catch(error => {
  console.error(error.stack);
  process.exitCode = 1;
}).finally(() => mock.restoreAll());
