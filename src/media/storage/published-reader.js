'use strict';

const { safeKey, storageError } = require('./keys');

// Dedicated Supabase Auth service identity. This is not Samar user login.
// Its Storage RLS policy grants SELECT on samar-published only.
function createPublishedReader(fetcher = fetch) {
  const base = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  const email = process.env.SUPABASE_STORAGE_READER_EMAIL;
  const password = process.env.SUPABASE_STORAGE_READER_PASSWORD;
  if (!key?.startsWith('sb_publishable_') || !email || !password ||
      process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY) {
    throw storageError('دور web يتطلب اعتماد قارئ التخزين المحدود فقط', 'storage_not_configured', 500);
  }
  let session;
  let refresh;
  async function request(route, options = {}) {
    try {
      return await fetcher(base + route, { ...options, redirect: 'error', signal: AbortSignal.timeout(15000) });
    } catch {
      throw storageError('تعذّر الاتصال بقارئ التخزين', 'storage_unreachable', 503);
    }
  }
  async function getSession() {
    if (session?.expiresAt > Date.now() + 30000) return session;
    if (!refresh) {
      refresh = (async () => {
        const response = await request('/auth/v1/token?grant_type=password', {
          method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password })
        });
        if (!response.ok) throw storageError('تعذرت مصادقة قارئ التخزين', 'storage_forbidden', 503);
        const body = await response.json();
        if (!body.access_token || !Number.isFinite(body.expires_in)) {
          throw storageError('استجابة مصادقة التخزين غير صالحة', 'storage_error', 503);
        }
        session = { token: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 };
        return session;
      })().finally(() => { refresh = null; });
    }
    return refresh;
  }
  return {
    driver: 'supabase',
    async read(container, name) {
      if (container !== 'public') throw storageError('قارئ النشر لا يقرأ التخزين الخاص', 'storage_forbidden', 403);
      const route = '/storage/v1/object/authenticated/samar-published/' + encodeURIComponent(safeKey(name));
      const load = async () => {
        const used = await getSession();
        const response = await request(route, { headers: { apikey: key, Authorization: 'Bearer ' + used.token } });
        if (response.status === 401 && session === used) session = null;
        return response;
      };
      let response = await load();
      if (response.status === 401) response = await load();
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        if ((response.status === 400 || response.status === 404) && (error.code || error.error) === 'NoSuchKey') {
          throw storageError('كائن النشر غير موجود', 'not_found', 404);
        }
        throw storageError('تعذرت قراءة كائن النشر', 'storage_read_failed', 503);
      }
      return Buffer.from(await response.arrayBuffer());
    },
    async health() {
      try { await getSession(); return { ok: true, driver: 'supabase' }; }
      catch { return { ok: false, driver: 'supabase' }; }
    }
  };
}

module.exports = { createPublishedReader };
