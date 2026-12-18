/* Read-only probe for one Samar runtime role. Never prints connection details. */
'use strict';

const db = require('../src/db');

async function main() {
  const [action, ...extra] = process.argv.slice(2);
  const { SAMAR_DB_PROFILE: profile, SAMAR_DB_ROLE: role, SAMAR_EXPECTED_INSTANCE_ID: instance } = process.env;
  const cloud = action === '--cloud-read-only' && profile === 'cloud';
  const test = action === '--migration-test' && profile === 'migration-test';
  if (extra.length || (!cloud && !test) || !['web', 'admin', 'worker'].includes(role) ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(instance || '')) {
    throw db.httpError(400, 'runtime_probe_config', 'إعداد فحص الاتصال غير صالح');
  }
  if (cloud && db.cloudProject() !== 'jiamcqbmtzjmdwocfwqj') {
    throw db.httpError(400, 'runtime_probe_project', 'هدف الفحص لا يطابق مشروع سَمر');
  }
  const result = await db.withTransaction(async client => {
    await db.assertRuntimeRole(client);
    const { rows: [identity] } = await client.query('select environment, instance_id from db_meta where id=1');
    if (identity?.environment !== 'cloud' || identity.instance_id !== instance.toLowerCase()) {
      throw db.httpError(409, 'runtime_probe_instance', 'هوية القاعدة غير متطابقة');
    }
    if (role === 'worker') {
      const { rows: [work] } = await client.query(`select exists
        (select 1 from media_operations where status='pending') as pending`);
      return { ok: true, role, pending: work.pending };
    }
    const { rows: [state] } = await client.query('select revision::text as revision from site_state where id=1');
    if (!state) throw db.httpError(409, 'runtime_probe_state', 'حالة النشر غير موجودة');
    return { ok: true, role, revision: state.revision };
  }, { consistentRead: true });
  console.log(JSON.stringify(result));
}

main().catch(err => {
  console.error('Runtime DB check failed:', err.code || 'invalid_or_unavailable');
  process.exitCode = 1;
}).finally(db.close);
