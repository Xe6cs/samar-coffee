/* Filesystem storage driver.

   Containers are intentionally separate directories:
     public  -> images that have been published at least once
     private -> draft-only images
     trash   -> media moved to the trash (never served publicly)
     staging -> bytes received by a direct upload before completion

   The database remains the source of truth for whether an object may be
   served; the public route checks media_assets.published_at before reading
   from the public directory. A private object can never be fetched through
   /uploads/<key> just because its key is known. */
'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { safeKey, storageError } = require('./keys');

const ROOT = path.join(__dirname, '..', '..', '..');

class LocalStorage {
  constructor(options) {
    const opts = options || {};
    this.driver = 'local';
    this.signedUploadSupported = false;
    this.activeRoot = path.resolve(opts.activeRoot || process.env.MEDIA_ROOT || path.join(ROOT, 'public', 'uploads'));
    this.privateRoot = path.resolve(opts.privateRoot || process.env.MEDIA_PRIVATE_ROOT || path.join(ROOT, 'data', 'media-private'));
    this.trashRoot = path.resolve(opts.trashRoot || process.env.MEDIA_TRASH_ROOT || path.join(ROOT, 'data', 'media-trash'));
    this.stagingRoot = path.resolve(opts.stagingRoot || process.env.MEDIA_STAGING_ROOT || path.join(this.privateRoot, 'staging'));
    this.urlBase = (opts.urlBase || process.env.MEDIA_URL_BASE || '/uploads/').replace(/\/?$/, '/');
    this.roots = {
      public: this.activeRoot,
      private: this.privateRoot,
      trash: this.trashRoot,
      staging: this.stagingRoot
    };
    this._ready = new Set();
  }

  rootFor(container) {
    const name = String(container || '');
    const root = this.roots[name];
    if (!root) throw storageError('حاوية تخزين غير معروفة: ' + name, 'unknown_container', 500);
    return root;
  }

  ensure(container) {
    const root = this.rootFor(container);
    if (!this._ready.has(container)) {
      fs.mkdirSync(root, { recursive: true });
      this._ready.add(container);
    }
    return root;
  }

  pathFor(container, key) {
    const root = this.rootFor(container);
    const file = path.resolve(root, safeKey(key));
    if (!file.startsWith(path.resolve(root) + path.sep)) {
      throw storageError('مسار تخزين خارج المجلد المسموح', 'invalid_storage_key', 400);
    }
    return file;
  }

  publicUrl(key) { return this.urlBase + safeKey(key); }
  keyFromUrl(url) {
    const value = String(url || '');
    if (!value.startsWith(this.urlBase)) return null;
    try { return safeKey(value.slice(this.urlBase.length)); } catch (e) { return null; }
  }

  async exists(container, key) {
    return (await this.size(container, key)) !== null;
  }
  async size(container, key) {
    try {
      const file = await fsp.lstat(this.pathFor(container, key));
      if (!file.isFile()) throw storageError('مسار الوسيط ليس ملفاً عادياً', 'storage_invalid_object', 503);
      return file.size;
    } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw e;
    }
  }
  async read(container, key) {
    return fsp.readFile(this.pathFor(container, key));
  }
  async write(container, key, buffer) {
    this.ensure(container);
    const file = this.pathFor(container, key);
    await fsp.mkdir(path.dirname(file), { recursive: true });
    try {
      await fsp.writeFile(file, buffer, { flag: 'wx' });
    } catch (e) {
      if (e.code === 'EEXIST') {
        const err = storageError('الكائن موجود مسبقاً', 'storage_exists', 409);
        err.code = 'EEXIST';
        throw err;
      }
      throw e;
    }
    return file;
  }
  async copy(srcContainer, srcKey, dstContainer, dstKey) {
    const src = this.pathFor(srcContainer, srcKey);
    const dst = this.pathFor(dstContainer, dstKey);
    if (src === dst) return true;
    this.ensure(dstContainer);
    await fsp.mkdir(path.dirname(dst), { recursive: true });
    try {
      await fsp.copyFile(src, dst, fs.constants.COPYFILE_EXCL);
    } catch (e) {
      if (e.code === 'ENOENT') return false;
      if (e.code === 'EEXIST') return true;
      throw e;
    }
    return true;
  }
  async remove(container, key) {
    await fsp.unlink(this.pathFor(container, key)).catch(e => { if (e.code !== 'ENOENT') throw e; });
  }
  async list(container, prefix) {
    const root = this.rootFor(container);
    let names = [];
    try { names = await fsp.readdir(root); }
    catch (e) { if (e.code === 'ENOENT') return []; throw e; }
    const p = String(prefix || '');
    return names.filter(name => !p || name.startsWith(p));
  }
  async sha256(container, key) {
    const buf = await this.read(container, key);
    return crypto.createHash('sha256').update(buf).digest('hex');
  }
  async health() {
    const result = { ok: true, driver: this.driver, containers: {} };
    for (const name of Object.keys(this.roots)) {
      try {
        this.ensure(name);
        await fsp.access(this.roots[name], fs.constants.W_OK);
        result.containers[name] = { ok: true, root: this.roots[name] };
      } catch (e) {
        result.ok = false;
        result.containers[name] = { ok: false, root: this.roots[name], error: e.code || e.message };
      }
    }
    return result;
  }
}

module.exports = { LocalStorage };
