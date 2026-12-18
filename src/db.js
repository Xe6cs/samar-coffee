/* PostgreSQL connection and small helpers for the local database mode. */
'use strict';

const crypto = require('crypto');
const { Pool } = require('pg');
const maintenanceBudget = require('./maintenance-budget');

const PROFILE = process.env.SAMAR_DB_PROFILE || 'local';
const ROLE = process.env.SAMAR_DB_ROLE;
const runtimeRoles = { web: 'samar_web', admin: 'samar_admin', worker: 'samar_worker' };
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

let pool = null;

function connectionString() {
  if (!process.env.DATABASE_URL) {
    throw Object.assign(new Error('DATABASE_URL غير مضبوط'), { status: 500, code: 'db_not_configured' });
  }
  return process.env.DATABASE_URL;
}

function requireLocalDatabase(value = process.env.DATABASE_URL, { allowPrimary = false } = {}) {
  let target;
  try { target = new URL(value); }
  catch { throw new Error('عنوان قاعدة البيانات المحلية غير صالح'); }
  const database = decodeURIComponent(target.pathname.slice(1));
  if (PROFILE !== 'local' || process.env.MEDIA_STORAGE_DRIVER?.toLowerCase() === 'supabase' || !LOOPBACK.has(target.hostname) ||
      !['postgres:', 'postgresql:'].includes(target.protocol) ||
      !database || /^(postgres|template[01]|.*c[-_]?cafe.*)$/i.test(database) ||
      (!allowPrimary && database.toLowerCase() === 'samar_local') ||
      [...target.searchParams.keys()].some(key => !['sslmode', 'application_name'].includes(key))) {
    throw new Error('أدوات الإعداد والاختبار تتطلب قاعدة محلية معزولة ومخصصة');
  }
  return target.href;
}

function timeout(name, fallback, max) {
  const raw = process.env[name];
  const value = raw === undefined || raw === '' ? fallback : Number(raw);
  if (!Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new Error('قيمة غير صالحة لمتغير الاتصال: ' + name);
  }
  return value;
}

function remoteOptions(url) {
  let target;
  try { target = new URL(url); }
  catch { throw new Error('عنوان اتصال Samar غير صالح'); }
  if (!Object.hasOwn(runtimeRoles, ROLE) || !['postgres:', 'postgresql:'].includes(target.protocol) ||
      target.search || target.hash) {
    throw new Error('إعداد اتصال Samar غير صالح');
  }
  if (PROFILE === 'migration-test') {
    if (!LOOPBACK.has(target.hostname) || !/^\/samar_migration_[a-z0-9_]+$/.test(target.pathname) ||
        target.username !== runtimeRoles[ROLE]) throw new Error('هدف اختبار الترحيل المحلي غير صالح');
    return {};
  }
  const ref = process.env.SUPABASE_PROJECT_REF || '';
  if (PROFILE !== 'cloud' || !/^[a-z]{20}$/.test(ref) ||
      !/^[a-z0-9-]+\.pooler\.supabase\.com$/.test(target.hostname) ||
      target.port !== '6543' || target.pathname !== '/postgres' ||
      target.username !== `${runtimeRoles[ROLE]}.${ref}` || process.env.PGOPTIONS) {
    throw new Error('يلزم اتصال Transaction Pooler لدور Samar ومشروع Supabase المحدّد');
  }
  return {
    ssl: { rejectUnauthorized: true, ...(process.env.PGSSLROOTCERT_PEM ? { ca: process.env.PGSSLROOTCERT_PEM } : {}) }
  };
}

function cloudProject() {
  if (PROFILE !== 'cloud') throw new Error('إعداد التخزين السحابي يتطلب SAMAR_DB_PROFILE=cloud');
  remoteOptions(connectionString());
  return process.env.SUPABASE_PROJECT_REF;
}

function getPool() {
  if (!pool) {
    const url = connectionString();
    const local = PROFILE === 'local';
    if (local) {
      const target = new URL(url);
      if (!LOOPBACK.has(target.hostname) || target.searchParams.has('host')) {
        throw new Error('اتصال PostgreSQL غير المحلي يتطلب SAMAR_DB_PROFILE=cloud');
      }
    }
    const poolOptions = {
      connectionString: url,
      max: timeout('PGPOOL_MAX', local ? 8 : 2, local ? 100 : 4),
      connectionTimeoutMillis: timeout('PGCONNECT_TIMEOUT_MS', 3000, ROLE === 'worker' ? 3000 : 30000),
      idleTimeoutMillis: timeout('PGIDLE_TIMEOUT_MS', local ? 30000 : 10000, 59000),
      keepAlive: process.env.PGKEEPALIVE !== '0',
      ...(local ? { application_name: process.env.PGAPPNAME || 'samar-local' } : remoteOptions(url))
    };
    if (local && process.env.PGSTATEMENT_TIMEOUT_MS) {
      poolOptions.statement_timeout = timeout('PGSTATEMENT_TIMEOUT_MS', 15000, 120000);
    }
    const sslFlag = String(process.env.DATABASE_SSL || process.env.PGSSL || '').toLowerCase();
    if (local && sslFlag && !['0', 'false', 'off', 'disable'].includes(sslFlag)) {
      poolOptions.ssl = sslFlag === 'no-verify'
        ? { rejectUnauthorized: false }
        : { rejectUnauthorized: process.env.PGSSL_REJECT_UNAUTHORIZED !== 'false' };
    }
    pool = new Pool(poolOptions);
    /* A stopped/restarted PostgreSQL emits on idle pool clients. Without a
       listener Node treats it as an unhandled 'error' event and exits, which
       would defeat the 503 path. Keep serving; the next query reconnects. */
    pool.on('error', err => {
      console.error('PostgreSQL pool error:', err.code || 'connection_error');
    });
  }
  return pool;
}

async function query(text, params) {
  if (PROFILE !== 'local' || Number.isFinite(maintenanceBudget.remaining())) {
    return withTransaction(client => client.query(text, params));
  }
  return getPool().query(text, params);
}

async function withTransaction(fn, { consistentRead = false } = {}) {
  const bounded = Number.isFinite(maintenanceBudget.remaining());
  if (bounded) maintenanceBudget.timeFor(1);
  const client = await getPool().connect();
  // pg-pool handles errors only while this client is idle. During a
  // transaction a broken socket can both reject the query and emit 'error'.
  let connectionError;
  const onError = err => { connectionError ||= err; };
  client.on('error', onError);
  async function runQuery(text, values, cleanup = false) {
    if (!bounded) return client.query(text, values);
    const queryTimeout = cleanup ? 500 : maintenanceBudget.timeFor(15000);
    try {
      return await client.query({ text, values, query_timeout: queryTimeout });
    } catch (error) {
      if (error.message === 'Query read timeout') {
        // pg's client timer does not cancel the statement. Release with an
        // error so the connection is destroyed instead of being reused.
        connectionError = error;
        if (!cleanup && maintenanceBudget.remaining() < 1500) throw maintenanceBudget.expired();
      }
      throw error;
    }
  }
  try {
    await runQuery(consistentRead ? 'begin isolation level repeatable read read only' : 'begin');
    if (PROFILE !== 'local') {
      await runQuery(`set local search_path = pg_catalog, samar, pg_temp;
        set local statement_timeout = '${timeout('PGSTATEMENT_TIMEOUT_MS', 15000, 60000)}ms';
        set local lock_timeout = '${timeout('PGLOCK_TIMEOUT_MS', 4000, 60000)}ms';
        set local idle_in_transaction_session_timeout = '${timeout('PGTX_IDLE_TIMEOUT_MS', 20000, 120000)}ms'`);
    }
    const executor = bounded ? {
      async query(text, params) {
        const ms = Math.max(1, maintenanceBudget.timeFor(15000) - 50);
        await runQuery(`select set_config('statement_timeout', $1, true),
          set_config('lock_timeout', $2, true)`, [`${ms}ms`, `${Math.min(ms, 4000)}ms`]);
        try { return await runQuery(text, params); }
        catch (error) {
          if (['57014', '55P03'].includes(error.code) && maintenanceBudget.remaining() < 1500) {
            throw maintenanceBudget.expired();
          }
          throw error;
        }
      }
    } : client;
    const result = await fn(executor);
    await runQuery('commit');
    return result;
  } catch (err) {
    if (isUnavailable(err)) connectionError ||= err;
    if (!connectionError) {
      try { await runQuery('rollback', undefined, true); } catch (rollbackError) { connectionError ||= rollbackError; }
    }
    throw err.code === 'maintenance_budget_exceeded' ? err : connectionError || err;
  } finally {
    client.release(connectionError);
    client.removeListener('error', onError);
  }
}

async function close() {
  if (pool) { const p = pool; pool = null; await p.end(); }
}

function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
  }
  return JSON.stringify(value);
}

function sha256(value) {
  return crypto.createHash('sha256').update(typeof value === 'string' ? value : canonical(value)).digest('hex');
}

function httpError(status, code, message, extra) {
  return Object.assign(new Error(message), { status, code }, extra || {});
}

const UNAVAILABLE_CODES = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EHOSTUNREACH', 'EAI_AGAIN', 'EPIPE',
  '57P01', '57P02', '57P03',
  '08000', '08001', '08003', '08004', '08006', '08007', '08P01',
  '53300', '53400', '57014', '55P03',
  'CERT_HAS_EXPIRED', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'ERR_TLS_CERT_ALTNAME_INVALID'
]);

/* True when the error means PostgreSQL is unreachable or shutting down, so the
   HTTP layer can answer 503 instead of misreporting it as a bad session. */
function isUnavailable(err) {
  if (!err) return false;
  const code = err.code || (err.cause && err.cause.code);
  if (UNAVAILABLE_CODES.has(code)) return true;
  return /ECONNREFUSED|ECONNRESET|ETIMEDOUT|timeout expired|terminating connection|the database system is|connection terminated|Connection terminated/i
    .test(String(err.message || ''));
}

/* Environment marker + instance id stored inside the database itself. */
async function identity() {
  const r = await query('select environment, instance_id from db_meta where id = 1');
  if (!r.rowCount) return null;
  return { environment: r.rows[0].environment, instanceId: r.rows[0].instance_id };
}

async function assertRuntimeRole(client = { query }) {
  if (PROFILE === 'local') return;
  const r = await client.query(`select current_user as "role", session_user as login,
    (r.rolbypassrls or r.rolsuper or r.rolcreatedb or r.rolcreaterole or r.rolreplication or
     exists (select 1 from pg_catalog.pg_auth_members m where m.member = r.oid)) as elevated
    from pg_catalog.pg_roles r where r.rolname = current_user`);
  const row = r.rows[0];
  if (!row || row.role !== runtimeRoles[ROLE] || row.login !== row.role ||
      row.elevated) {
    throw new Error('اتصال PostgreSQL لا يستخدم دور Samar المحدود المطلوب');
  }
}

module.exports = {
  getPool,
  query,
  withTransaction,
  close,
  canonical,
  sha256,
  httpError,
  isUnavailable,
  identity,
  requireLocalDatabase,
  assertRuntimeRole,
  cloudProject
};
