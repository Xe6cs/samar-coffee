'use strict';

const db = require('./db');
const { storage } = require('./media/storage');

const profile = process.env.SAMAR_DB_PROFILE || 'local';
const restricted = profile !== 'local';
const expectedId = process.env.SAMAR_EXPECTED_INSTANCE_ID;
let validUntil = 0;
let checking;

async function verifyRuntime() {
  try {
    if (profile === 'cloud') {
      db.cloudProject();
      if (!/^[0-9a-f-]{36}$/i.test(expectedId || '')) throw new Error('Database instance must be pinned');
    }
    await db.assertRuntimeRole();
    const identity = await db.identity();
    if (identity?.environment !== (restricted ? 'cloud' : 'test') ||
        (expectedId && identity.instanceId !== expectedId)) {
      throw new Error('Unexpected database identity');
    }
    const health = await storage().health();
    if (!health.ok) throw Object.assign(new Error('Storage is not ready'), { code: health.error });
  } catch (cause) {
    throw Object.assign(new Error('خدمة سَمر غير جاهزة', { cause }), { status: 503, code: 'runtime_not_ready' });
  }
}

async function ensureRuntimeReady() {
  if (!restricted && !process.env.LAMBDA_TASK_ROOT) return;
  if (Date.now() < validUntil) return;
  if (!checking) {
    checking = verifyRuntime().then(() => { validUntil = Date.now() + 60000; })
      .finally(() => { checking = undefined; });
  }
  await checking;
}

function allowDeployContext(role, context) {
  if (role === 'web') return true;
  const deploy = context?.deploy?.context || process.env.CONTEXT || process.env.SAMAR_DEPLOY_CONTEXT;
  if (deploy) return deploy === 'production';
  return profile !== 'cloud';
}

module.exports = { ensureRuntimeReady, allowDeployContext };
