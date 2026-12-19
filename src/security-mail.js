'use strict';

const crypto = require('node:crypto');
const db = require('./db');

async function recordFailure() {
  try {
    await db.query('select samar_alerts.record_failure()');
  } catch {
    // The notification service must never change an invalid login into a 500.
    console.warn('Security alert counting unavailable');
  }
}

// One machine credential, independent of all login sessions. Only its digest
// reaches the database. No caller-supplied recipients, content or URLs.
async function dispatch(header, readBatch) {
  const match = /^Bearer ([0-9a-f]{64})$/.exec(header || '');
  if (!match) return { status: 401 };
  const proof = crypto.createHash('sha256').update(match[1]).digest();
  const { receipts, capacity } = await readBatch() || {};
  if (!Number.isInteger(capacity) || capacity < 0 || capacity > 10 ||
      !Array.isArray(receipts) || receipts.length > 10 ||
      receipts.some(id => typeof id !== 'string' ||
        !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id))) {
    return { status: 400 };
  }
  const result = await db.query(
    'select samar_alerts.dispatch($1::bytea,$2::uuid[],$3::integer) as messages',
    [proof, receipts, capacity]);
  const messages = result.rows[0].messages;
  return Array.isArray(messages) ? { status: 200, messages } : { status: 401 };
}

module.exports = { dispatch, recordFailure };
