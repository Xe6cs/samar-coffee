/* Independent object-store simulator.

   Uses the same filesystem contract as LocalStorage but adds explicit fault
   injection and latency. It is selected with MEDIA_STORAGE_DRIVER=simulator
   and pointed at a throw-away root, so side effects never touch the app or the
   real media directories. Tests can prove retry/idempotency and cleanup without
   a cloud account. */
'use strict';

const { LocalStorage } = require('./local');
const { storageError } = require('./keys');

const ROOT = require('path').join(__dirname, '..', '..', '..');

class SimulatorStorage extends LocalStorage {
  constructor(options) {
    const opts = options || {};
    const base = opts.baseRoot || process.env.MEDIA_SIM_ROOT || require('path').join(ROOT, 'data', 'media-sim');
    super(Object.assign({}, opts, {
      activeRoot: opts.activeRoot || require('path').join(base, 'public'),
      privateRoot: opts.privateRoot || require('path').join(base, 'private'),
      trashRoot: opts.trashRoot || require('path').join(base, 'trash'),
      stagingRoot: opts.stagingRoot || require('path').join(base, 'staging')
    }));
    this.driver = 'simulator';
    this.faults = new Map();
    this.latencyMs = Number(opts.latencyMs || process.env.MEDIA_SIM_LATENCY_MS) || 0;
  }

  injectFault(operation, code, count) {
    this.faults.set(String(operation), { code: code || 'EIO', remaining: count == null ? 1 : count });
    return this;
  }
  clearFaults() { this.faults.clear(); return this; }

  async _guard(operation) {
    if (this.latencyMs > 0) await new Promise(resolve => setTimeout(resolve, this.latencyMs));
    const fault = this.faults.get(operation);
    if (fault && fault.remaining > 0) {
      fault.remaining--;
      if (fault.remaining === 0) this.faults.delete(operation);
      throw storageError('فشل محاكى أثناء ' + operation, fault.code, 503);
    }
  }

  async exists(container, key) { await this._guard('exists'); return super.exists(container, key); }
  async size(container, key) { await this._guard('size'); return super.size(container, key); }
  async read(container, key) { await this._guard('read'); return super.read(container, key); }
  async write(container, key, buffer) { await this._guard('write'); return super.write(container, key, buffer); }
  async copy(a, b, c, d) { await this._guard('copy'); return super.copy(a, b, c, d); }
  async remove(container, key) { await this._guard('remove'); return super.remove(container, key); }
  async list(container, prefix) { await this._guard('list'); return super.list(container, prefix); }
}

module.exports = { SimulatorStorage };
