/* Storage driver factory.

   One singleton per process. Select the driver explicitly:
     MEDIA_STORAGE_DRIVER=local      (default; filesystem containers)
     MEDIA_STORAGE_DRIVER=simulator  (isolated filesystem + fault injection)
     MEDIA_STORAGE_DRIVER=supabase   (Supabase Storage REST)
   Container contract: public, private, trash, staging. The rest of the app
   only sees container + key, never a driver-specific path or secret. */
'use strict';

const { LocalStorage } = require('./local');
const { SimulatorStorage } = require('./simulator');
const { SupabaseStorage } = require('./supabase');
const { createPublishedReader } = require('./published-reader');
const { safeKey, storageError } = require('./keys');
const path = require('node:path');
const os = require('node:os');
const db = require('../../db');

let shared = null;

function createStorage(options) {
  const opts = options || {};
  const configured = process.env.MEDIA_STORAGE_DRIVER?.toLowerCase();
  const profile = process.env.SAMAR_DB_PROFILE || 'local';
  const driver = String(opts.driver || configured || 'local').toLowerCase();
  if (profile === 'cloud') {
    if (configured !== 'supabase' || driver !== configured || Object.keys(opts).length) {
      throw storageError('وضع cloud يتطلب MEDIA_STORAGE_DRIVER=supabase صراحةً', 'storage_not_configured', 500);
    }
    const ref = db.cloudProject();
    if (process.env.SUPABASE_URL !== `https://${ref}.supabase.co` ||
        (process.env.SUPABASE_BUCKET_PUBLIC || 'samar-published') !== 'samar-published' ||
        (process.env.SUPABASE_BUCKET_PRIVATE || 'samar-private') !== 'samar-private') {
      throw storageError('مشروع التخزين أو الحاويات لا يطابق إعداد Samar', 'storage_not_configured', 500);
    }
    if (process.env.SAMAR_DB_ROLE === 'web') return createPublishedReader();
    if (!process.env.MEDIA_PREVIEW_SECRET && !process.env.APP_SECRET) {
      throw storageError('مفتاح المعاينة المشترك مطلوب', 'storage_not_configured', 500);
    }
    return new SupabaseStorage();
  }
  if (profile === 'migration-test') {
    const root = process.env.MEDIA_SIM_ROOT;
    const relative = root && path.relative(os.tmpdir(), path.resolve(root));
    if (configured !== 'simulator' || driver !== configured || Object.keys(opts).length ||
        !relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
      throw storageError('migration-test يتطلب محاكياً بمجلد مستقل تحت مجلد الملفات المؤقتة', 'storage_not_configured', 500);
    }
  }
  if (driver === 'signed-fixture' && profile === 'local' && process.env.NODE_ENV === 'test') {
    const target = new URL(process.env.MEDIA_SIGNED_FIXTURE_ORIGIN);
    const database = new URL(db.requireLocalDatabase());
    if (target.protocol !== 'http:' || target.hostname !== '127.0.0.1' || !target.port ||
        target.origin !== process.env.MEDIA_SIGNED_FIXTURE_ORIGIN ||
        database.hostname !== '127.0.0.1' || Number(database.port) < 1024 || database.port === '5432' ||
        !database.pathname.startsWith('/samar_functions_test_')) {
      throw storageError('Invalid signed storage fixture target', 'storage_not_configured', 500);
    }
    return new SupabaseStorage({ url: target.origin, key: 'sb_secret_test' });
  }
  if (driver === 'supabase' || !['local', 'migration-test'].includes(profile)) {
    throw storageError('مشغل التخزين لا يطابق ملف التشغيل', 'storage_not_configured', 500);
  }
  if (driver === 'simulator') return new SimulatorStorage(opts);
  if (driver === 'local' || driver === '') return new LocalStorage(opts);
  throw Object.assign(new Error('مشغل تخزين غير معروف: ' + driver), { code: 'unknown_storage_driver', status: 500 });
}

function storage() {
  if (!shared) shared = createStorage();
  return shared;
}

function setStorage(next) {
  if ((process.env.SAMAR_DB_PROFILE || 'local') !== 'local') throw new Error('لا يسمح بتجاوز مشغل التخزين المقيّد');
  shared = next || null;
  return shared;
}

module.exports = { createStorage, storage, setStorage, safeKey, LocalStorage, SimulatorStorage, SupabaseStorage };
