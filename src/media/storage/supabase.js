/* Supabase Storage driver over the Storage REST API.

   Only admin and worker receive the Storage API secret. The browser receives a
   short-lived capability URL for a single direct upload, or a signed preview
   URL for a private object; it never receives the service key.

   Both buckets are private at the provider; the /uploads route is the public
   read boundary. This keeps prepared copies behind PostgreSQL until commit.
   Buckets:
     public  -> published images
     private -> draft-only images under drafts/<key>
     trash   -> deleted media under trash/<key> (private bucket)
     staging -> in-progress uploads under staging/<key> (private bucket)

   Request/response shapes follow the documented Storage REST endpoints:
   POST /object/{bucket}/{path}, POST /object/copy,
   DELETE /object/{bucket}/{path}, GET /object/info/{bucket}/{path},
   POST /object/sign/{bucket}/{path}. Cloud behaviour still needs a live test;
   local tests use the simulator driver. */
'use strict';

const { safeKey, storageError } = require('./keys');
const maintenanceBudget = require('../../maintenance-budget');

function required(name) {
  if (!process.env[name]) throw storageError('متغير البيئة ' + name + ' مطلوب لمشغل Supabase', 'storage_not_configured', 500);
  return process.env[name];
}

function encodePath(value) {
  return String(value).split('/').map(encodeURIComponent).join('/');
}

function infoSize(info) {
  const sizes = [info.size, info.contentLength, info['content-length'],
    info.metadata?.size, info.metadata?.contentLength]
    .filter(value => value !== undefined)
    .map(value => typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value);
  const size = sizes[0];
  if (!Number.isSafeInteger(size) || size < 0 || sizes.some(value => value !== size)) {
    throw storageError('حجم كائن التخزين غير صالح', 'storage_error', 503);
  }
  return size;
}

class SupabaseStorage {
  constructor(options) {
    const opts = options || {};
    this.driver = 'supabase';
    this.signedUploadSupported = true;
    this.baseUrl = (opts.url || required('SUPABASE_URL')).replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(this.baseUrl)) throw storageError('SUPABASE_URL غير صالح', 'storage_not_configured', 500);
    if (process.env.SAMAR_DB_PROFILE === 'cloud' &&
        this.baseUrl !== `https://${process.env.SUPABASE_PROJECT_REF}.supabase.co`) {
      throw storageError('عنوان التخزين لا يطابق مشروع قاعدة البيانات', 'storage_not_configured', 500);
    }
    this.key = opts.key || process.env.SUPABASE_SECRET_KEY || required('SUPABASE_SERVICE_ROLE_KEY');
    if (!opts.key && process.env.SUPABASE_SECRET_KEY && !this.key.startsWith('sb_secret_')) {
      throw storageError('نوع مفتاح التخزين غير صالح', 'storage_not_configured', 500);
    }
    this.publicBucket = opts.publicBucket || process.env.SUPABASE_BUCKET_PUBLIC || 'samar-published';
    this.privateBucket = opts.privateBucket || process.env.SUPABASE_BUCKET_PRIVATE || 'samar-private';
    if (this.privateBucket === this.publicBucket) throw storageError('يلزم فصل حاويتي التخزين', 'storage_not_configured', 500);
    this.urlBase = (opts.urlBase || process.env.MEDIA_URL_BASE || '/uploads/').replace(/\/?$/, '/');
    this.prefixes = { public: '', private: 'drafts', trash: 'trash', staging: 'staging' };
  }

  headers(extra) {
    const headers = { apikey: this.key };
    if (!this.key.startsWith('sb_secret_')) headers.Authorization = 'Bearer ' + this.key;
    return Object.assign(headers, extra || {});
  }

  objectPath(container, key) {
    const prefix = this.prefixes[container];
    if (prefix === undefined) throw storageError('حاوية تخزين غير معروفة: ' + container, 'unknown_container', 500);
    return prefix ? prefix + '/' + safeKey(key) : safeKey(key);
  }

  bucketFor(container) {
    return container === 'public' ? this.publicBucket : this.privateBucket;
  }

  objectUrl(container, key) {
    return this.baseUrl + '/storage/v1/object/' + encodeURIComponent(this.bucketFor(container)) + '/' + encodePath(this.objectPath(container, key));
  }

  async request(url, options) {
    const signal = AbortSignal.timeout(maintenanceBudget.timeFor(15000));
    let response;
    try {
      response = await fetch(url, { ...options, redirect: 'error', signal });
    } catch {
      if (maintenanceBudget.remaining() === 0) throw maintenanceBudget.expired();
      throw storageError('تعذّر الوصول إلى تخزين Supabase', 'storage_unreachable', 503);
    }
    if (response.ok) return response;
    let providerCode;
    let conflictingFailure = false;
    try {
      const body = await response.json();
      providerCode = body.code || body.errorCode || body.error;
      conflictingFailure = [body.code, body.errorCode, body.error, body.message].some(value =>
        typeof value === 'string' && /NoSuchBucket|BucketNotFound|bucket not found|invalid[ _-]?(?:jwt|token|api[ _-]?key)|(?:jwt|token) expired|accessdenied|forbidden/i.test(value));
    } catch (e) { /* non-json */ }
    const code = response.status === 401 || response.status === 403 ? 'storage_forbidden'
      : (response.status === 400 || response.status === 404) && providerCode === 'NoSuchKey' && !conflictingFailure ? 'not_found'
        : response.status === 409 || providerCode === 'Duplicate' ? 'storage_exists'
          : 'storage_error';
    const err = storageError('تخزين Supabase: HTTP ' + response.status, code, code === 'not_found' ? 404 : 503);
    err.httpStatus = response.status;
    return Promise.reject(err);
  }

  publicUrl(key) { return this.urlBase + safeKey(key); }
  keyFromUrl(url) {
    const value = String(url || '');
    if (!value.startsWith(this.urlBase)) return null;
    try { return safeKey(value.slice(this.urlBase.length)); } catch (e) { return null; }
  }

  async info(container, key) {
    const bucket = this.bucketFor(container);
    const objectKey = this.objectPath(container, key);
    const endpoint = this.baseUrl + '/storage/v1/object/info/' +
      encodeURIComponent(bucket) + '/' + encodePath(objectKey);
    try {
      const response = await this.request(endpoint, { headers: this.headers() });
      const info = await response.json().catch(() => null);
      if (response.status !== 200 || !info || typeof info !== 'object' || Array.isArray(info)
          || (info.name !== undefined && info.name !== objectKey && info.name !== key)
          || (info.bucket_id !== undefined && info.bucket_id !== bucket)
          || (info.bucketId !== undefined && info.bucketId !== bucket)
          || (info.statusCode !== undefined && info.statusCode !== 200 && info.statusCode !== '200')
          || info.error || info.errorCode || info.code) {
        throw storageError('بيانات كائن التخزين غير صالحة', 'storage_error', 503);
      }
      infoSize(info);
      return info;
    } catch (e) {
      if (e.code === 'not_found') return null;
      throw e;
    }
  }

  async exists(container, key) { return (await this.info(container, key)) !== null; }

  async size(container, key) {
    const info = await this.info(container, key);
    return info === null ? null : infoSize(info);
  }

  async read(container, key) {
    const response = await this.request(this.objectUrl(container, key), { method: 'GET', headers: this.headers() });
    return Buffer.from(await response.arrayBuffer());
  }

  async sha256(container, key) {
    return require('crypto').createHash('sha256').update(await this.read(container, key)).digest('hex');
  }

  async signedUploadUrl(key) {
    await this.assertPrivate(this.privateBucket);
    const endpoint = this.baseUrl + '/storage/v1/object/upload/sign/' +
      encodeURIComponent(this.privateBucket) + '/' + encodePath(this.objectPath('staging', key));
    const response = await this.request(endpoint, {
      method: 'POST', headers: this.headers({ 'x-upsert': 'false', 'Content-Type': 'application/json' }),
      body: '{}'
    });
    const body = await response.json();
    const { normalizeSignedUploadTarget } = require('./signed-upload');
    const normalized = normalizeSignedUploadTarget(body.url, this.baseUrl, {
      bucket: this.privateBucket,
      key: this.objectPath('staging', key),
      allowInsecureLoopback: process.env.NODE_ENV === 'test' || process.env.SAMAR_DB_PROFILE === 'local'
    });
    if (!normalized.ok) {
      throw storageError('رابط الرفع الموقّع غير صالح', 'storage_error', 502);
    }
    return normalized.url;
  }

  async write(container, key, buffer, options) {
    const opts = options || {};
    await this.assertPrivate(this.bucketFor(container));
    try {
      await this.request(this.objectUrl(container, key), {
        method: 'POST',
        headers: this.headers({
          'Content-Type': opts.contentType || 'application/octet-stream',
          'x-upsert': 'false',
          'cache-control': opts.cacheControl || 'max-age=31536000'
        }),
        body: buffer
      });
    } catch (e) {
      if (e.code === 'storage_exists' || e.httpStatus === 409) {
        const err = storageError('الكائن موجود مسبقاً', 'storage_exists', 409);
        err.code = 'EEXIST';
        throw err;
      }
      throw e;
    }
    return this.objectPath(container, key);
  }

  async assertPrivate(bucket) {
    const response = await this.request(this.baseUrl + '/storage/v1/bucket/' + encodeURIComponent(bucket), {
      headers: this.headers()
    });
    if ((await response.json()).public !== false) {
      throw storageError('يجب ضبط حاوية الوسائط على private', 'storage_bucket_public', 503);
    }
  }

  async copy(srcContainer, srcKey, dstContainer, dstKey) {
    if (dstContainer === 'public') await this.assertPrivate(this.publicBucket);
    if (srcContainer === dstContainer && srcKey === dstKey) return true;
    if (await this.exists(dstContainer, dstKey)) return true;
    try {
      await this.request(this.baseUrl + '/storage/v1/object/copy', {
        method: 'POST',
        headers: this.headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          bucketId: this.bucketFor(srcContainer),
          sourceKey: this.objectPath(srcContainer, srcKey),
          destinationBucket: this.bucketFor(dstContainer),
          destinationKey: this.objectPath(dstContainer, dstKey)
        })
      });
      return true;
    } catch (e) {
      if (e.code === 'not_found') return false;
      throw e;
    }
  }

  async remove(container, key) {
    const bucket = this.bucketFor(container);
    const objectKey = this.objectPath(container, key);
    if (!await this.exists(container, key)) return;
    // Exact object path only: no prefixes body, no wildcard, no bulk delete.
    await this.request(this.baseUrl + '/storage/v1/object/' + encodeURIComponent(bucket) + '/' + encodePath(objectKey), {
      method: 'DELETE',
      headers: this.headers()
    });
    let stillExists;
    try { stillExists = await this.exists(container, key); }
    catch { throw storageError('حالة الحذف غير محسومة', 'storage_delete_unconfirmed', 503); }
    if (stillExists) {
      throw storageError('لم يؤكد التخزين حذف الكائن', 'storage_delete_unconfirmed', 503);
    }
  }

  async list(container, prefix) {
    try {
      const response = await this.request(this.baseUrl + '/storage/v1/object/list/' + encodeURIComponent(this.bucketFor(container)), {
        method: 'POST',
        headers: this.headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ prefix: this.prefixes[container] ? this.prefixes[container] + '/' : '', limit: 1000, offset: 0 })
      });
      const rows = await response.json();
      return (Array.isArray(rows) ? rows : []).map(row => String(row.name || '')).filter(Boolean);
    } catch (e) {
      return [];
    }
  }

  /* Used only for admin preview of a private object. The URL is short-lived and
     scoped to one object; it never contains the service key. */
  async signedReadUrl(container, key, expiresIn) {
    const response = await this.request(this.baseUrl + '/storage/v1/object/sign/' + encodeURIComponent(this.bucketFor(container)) + '/' + encodePath(this.objectPath(container, key)), {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ expiresIn: Math.max(30, Math.min(Number(expiresIn) || 600, 3600)) })
    });
    const body = await response.json();
    const signed = body.signedURL || body.signedUrl || body.url;
    if (!signed) throw storageError('لم يُرجع التخزين رابطاً موقّعاً', 'storage_error', 502);
    return /^https?:\/\//i.test(signed) ? signed : this.baseUrl + '/storage/v1' + (signed.startsWith('/') ? '' : '/') + signed;
  }

  async health() {
    try {
      await Promise.all([this.assertPrivate(this.publicBucket), this.assertPrivate(this.privateBucket)]);
      return { ok: true, driver: this.driver, buckets: { public: this.publicBucket, private: this.privateBucket } };
    } catch (e) {
      return { ok: false, driver: this.driver, error: e.code || e.message };
    }
  }
}

module.exports = { SupabaseStorage };
