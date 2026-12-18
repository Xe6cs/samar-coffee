/* Run once on the owner's machine, before any web or admin instance starts. */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const db = require('../src/db');
const auth = require('../src/auth');
const store = require('../src/content-store');
const { storage } = require('../src/media/storage');
const { collectRefs } = require('../src/media/refs');
const { lockMedia } = require('../src/media/validate');

const project = 'jiamcqbmtzjmdwocfwqj';
const operationId = 'samar-cloud-initial-import-v1';
const sourceRoot = path.join(__dirname, '..');

function fail(code, message) { throw db.httpError(409, code, message); }

async function main() {
  const { SAMAR_DB_PROFILE: profile, SAMAR_DB_ROLE: role, CONTENT_SOURCE: mode } = process.env;
  const [action, ...extra] = process.argv.slice(2);
  if (action === '--describe-source' && !extra.length) {
    const content = readSource();
    console.log(JSON.stringify({ sourceSha256: store.checksumOf(content) }));
    return;
  }
  const test = action === '--migration-test' && profile === 'migration-test';
  const cloud = action === '--initialize' && profile === 'cloud' && db.cloudProject() === project;
  if (extra.length || (!test && !cloud) || role !== 'admin' || mode !== 'db') {
    fail('bootstrap_target', 'التهيئة تتطلب موافقة صريحة واتصال admin بالمشروع المحدد أو اختبار ترحيل محلي');
  }
  const instance = process.env.SAMAR_BOOTSTRAP_INSTANCE_ID;
  const email = String(process.env.SAMAR_BOOTSTRAP_OWNER_EMAIL || '').trim().toLowerCase();
  const password = process.env.SAMAR_BOOTSTRAP_OWNER_PASSWORD;
  const displayName = (process.env.SAMAR_BOOTSTRAP_OWNER_NAME || 'مالك سَمر').trim();
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(instance || '') ||
      email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ||
      (cloud && /(?:^|\.)(?:invalid|test|localhost|example|local)$/i.test(email.split('@')[1])) ||
      !password || password.length < 16 || password.length > 256 || !displayName || displayName.length > 120) {
    fail('bootstrap_input', 'أدخل معرف القاعدة وبريد المالك وكلمة مرور قوية واسم عرض صالح');
  }
  const content = readSource();
  const checksum = store.checksumOf(content);
  if (process.env.SAMAR_BOOTSTRAP_SOURCE_SHA256?.toLowerCase() !== checksum) {
    fail('bootstrap_checksum', 'بصمة المحتوى المعتمدة لا تطابق المصدر');
  }
  if (cloud && !(await storage().health()).ok) fail('bootstrap_storage', 'الحاويتان الخاصتان غير جاهزتين');
  await db.assertRuntimeRole();
  const result = await db.withTransaction(async client => {
    await lockMedia(client);
    const { rows: [identity] } = await client.query('select environment, instance_id from db_meta where id=1');
    if (identity?.environment !== 'cloud' || identity.instance_id !== instance.toLowerCase()) {
      fail('bootstrap_instance', 'هوية قاعدة البيانات لا تطابق الهوية المعتمدة');
    }
    const { rows: [state] } = await client.query('select * from site_state where id=1 for update');
    const { rows: [existing] } = await client.query(`select operation_id from operations where operation_id=$1`, [operationId]);
    const { rows: users } = await client.query('select id,email,role,is_active,password_hash from app_users limit 2');
    let ownerId;
    if (existing) {
      const [owner] = users;
      if (users.length !== 1 || owner.email !== email || owner.role !== 'owner' || !owner.is_active ||
          !auth.verifyPassword(password, owner.password_hash)) {
        fail('bootstrap_owner_conflict', 'بيانات المالك لا تطابق إيصال التهيئة');
      }
      ownerId = owner.id;
    } else {
      const { rows: [used] } = await client.query(`select exists (
        select 1 from content_versions union all select 1 from content_drafts union all
        select 1 from content_blocks union all select 1 from menu_categories union all
        select 1 from menu_items union all select 1 from operations union all
        select 1 from admin_sessions union all select 1 from media_assets union all
        select 1 from media_uploads union all select 1 from media_references union all
        select 1 from media_operations union all select 1 from media_reference_scans union all
        select 1 from audit_log where id is not null union all select 1 from analytics_events union all
        select 1 from menu_settings where data <> '{}'::jsonb or row_version <> 1 or updated_by is not null
        union all select 1 from site_status where status <> 'running' or revision <> 0 or message is not null
      ) as occupied`);
      if (users.length || used.occupied || Number(state?.revision) !== 0 ||
          Number(state?.draft_revision) !== 0 || state.published_version_id || state.published_by || state.published_at) {
        fail('bootstrap_not_empty', 'القاعدة تحتوي بيانات أو حالة تشغيل سابقة؛ لم تُستبدل');
      }
      const inserted = await client.query(`insert into app_users(email,password_hash,display_name,role)
        values ($1,$2,$3,'owner') returning id`, [email, auth.hashPassword(password), displayName]);
      ownerId = inserted.rows[0].id;
    }

    const receipt = await store.initialImport({
      content, userId: ownerId, operationId,
      requestHash: db.sha256({ type: 'import', ownerId, checksum })
    }, client);
    const { rows: [published] } = await client.query(`select s.revision, v.version_no, v.checksum, v.document
      from site_state s join content_versions v on v.id=s.published_version_id
      where s.id=1 and v.id=$1 and v.created_by=$2`, [receipt.body.versionId, ownerId]);
    if (receipt.httpStatus !== 200 || Number(published?.revision) !== 1 || Number(published.version_no) !== 1 ||
        published.checksum !== checksum || store.checksumOf(published.document) !== checksum ||
        store.checksumOf(await store.documentFromDb(client)) !== checksum) {
      fail('bootstrap_verification', 'تعذّر إثبات الإصدار الأول وبصمته؛ لم تُستبدل البيانات');
    }
    return { ok: true, replay: Boolean(receipt.body.replay), revision: 1, sourceSha256: checksum };
  });
  console.log(JSON.stringify(result));
}

function readSource() {
  const content = JSON.parse(fs.readFileSync(path.join(sourceRoot, 'data', 'content.json'), 'utf8'));
  store.assertDocument(content);
  const { refs, ids } = collectRefs(content);
  if (ids.length || refs.some(ref => !ref.builtin ||
      !fs.statSync(path.join(sourceRoot, 'public', ref.url), { throwIfNoEntry: false })?.isFile())) {
    fail('bootstrap_assets', 'المصدر يتطلب صوراً غير مضمّنة في الأصول الأصلية');
  }
  return content;
}

main().catch(err => {
  // SQL errors can include email addresses or submitted values in detail.
  console.error('Bootstrap failed:', err.code || 'unexpected_error');
  process.exitCode = 1;
}).finally(db.close);
