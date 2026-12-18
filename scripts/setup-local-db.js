/* Prepare the isolated local PostgreSQL database and import data/content.json.
   Usage (PowerShell):
     $env:DATABASE_URL = 'postgres://...'
     $env:LOCAL_OWNER_EMAIL = '...'
     $env:LOCAL_OWNER_PASSWORD = '...'
     node scripts/setup-local-db.js
     node scripts/setup-local-db.js --reset --yes
     node scripts/setup-local-db.js --test        # empty database only
   Never prints passwords or session tokens. */
'use strict';

const fs = require('fs');
const path = require('path');
const db = require('../src/db');
const auth = require('../src/auth');
const store = require('../src/content-store');
const mediaService = require('../src/media/media-service');
const { storage } = require('../src/media/storage');
const { lockMedia } = require('../src/media/validate');

const ROOT = path.join(__dirname, '..');

function clone(value) { return JSON.parse(JSON.stringify(value)); }

function isObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value);
}

function deepMerge(base, over) {
  if (!isObject(base) || !isObject(over)) return over === undefined ? base : over;
  const out = Object.assign({}, base);
  for (const key of Object.keys(over)) {
    out[key] = isObject(base[key]) && isObject(over[key]) ? deepMerge(base[key], over[key]) : over[key];
  }
  return out;
}

function effectiveContent() {
  const defaults = require('../src/defaults');
  const saved = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'content.json'), 'utf8'));
  return deepMerge(clone(defaults), saved);
}

const dataTables = [
  'analytics_events', 'audit_log', 'operations', 'content_versions', 'content_drafts', 'content_blocks',
  'media_references', 'media_reference_scans', 'media_operations', 'media_uploads', 'media_assets',
  'menu_items', 'menu_categories', 'admin_sessions', 'app_users'
];
const singletonTables = {
  menu_settings: "id <> 1 or data <> '{}'::jsonb or row_version <> 1 or updated_by is not null",
  site_status: "id <> 1 or status <> 'running' or revision <> 0 or message is not null or updated_by is not null",
  site_state: `id <> 1 or revision <> 0 or draft_revision <> 0 or published_version_id is not null
    or published_at is not null or published_by is not null`
};
const appTables = [...dataTables, ...Object.keys(singletonTables)];

async function resetDatabase(client) {
  await client.query(`truncate table ${appTables.join(', ')} restart identity`);
  await client.query('insert into site_state (id) values (1)');
  await client.query('insert into menu_settings (id) values (1)');
  await client.query("insert into site_status (id, status, message, revision) values (1, 'running', null, 0)");
}

async function readIdentity(client) {
  const r = await client.query('select environment, instance_id from db_meta where id = 1');
  return r.rowCount ? { environment: r.rows[0].environment, instanceId: r.rows[0].instance_id } : null;
}

/* Marking a database as test is only allowed on an empty database (or when it
   is already test). This prevents a populated local database from being
   reclassified as test and then wiped through the documented db:reset flow.
   Test databases must be provisioned as separate, empty databases. */
async function markAsTest(client) {
  const before = await readIdentity(client);
  if (before && before.environment === 'test') {
    return { identity: before, already: true };
  }
  const checks = appTables.map(table =>
    `exists (select 1 from ${table}${singletonTables[table] ? ' where ' + singletonTables[table] : ''}) as ${table}`);
  const { rows: [used] } = await client.query('select ' + checks.join(', '));
  const populated = appTables.filter(table => used[table]);
  if (populated.length) throw new Error('رفض تحويل قاعدة مأهولة إلى اختبار: ' + populated.join(', '));
  await client.query("update db_meta set environment = 'test', updated_at = now() where id = 1");
  return { identity: await readIdentity(client), already: false };
}

/* Creates a user only when the email is new. Existing accounts keep their
   password, role, active flag and live sessions: setup is idempotent and never
   promotes an account silently. */
async function ensureUser({ email, password, displayName, role }) {
  if (!email) return null;
  const normalized = String(email).trim().toLowerCase();
  const found = await db.query(
    'select id, role from app_users where lower(email) = $1',
    [normalized]
  );
  if (found.rowCount) {
    return { id: found.rows[0].id, created: false, role: found.rows[0].role };
  }
  if (!password) {
    throw new Error('كلمة المرور مطلوبة لإنشاء الحساب ' + normalized);
  }
  const inserted = await db.query(
    `insert into app_users (email, password_hash, display_name, role)
     values ($1, $2, $3, $4) returning id`,
    [normalized, auth.hashPassword(password), displayName || normalized, role]
  );
  return { id: inserted.rows[0].id, created: true, role };
}

async function verifyImport(source) {
  const version = await db.query('select document from content_versions where version_no = 1');
  if (!version.rowCount) throw new Error('لم تُنشأ النسخة الأولى');
  const snapshot = version.rows[0].document;
  const assembled = await store.documentFromDb(db.getPool());
  const counts = await db.query(`
    select
      (select count(*)::int from menu_categories) as categories,
      (select count(*)::int from menu_items) as items,
      (select count(*)::int from menu_items where price_text <> '') as priced,
      (select count(*)::int from content_versions) as versions
  `);
  const c = counts.rows[0];
  const sourceCanonical = db.canonical(source);
  const snapshotMatches = db.canonical(snapshot) === sourceCanonical;
  const assembledMatches = db.canonical(assembled) === sourceCanonical;
  const result = {
    categories: c.categories,
    items: c.items,
    pricedItems: c.priced,
    versions: c.versions,
    snapshotMatches,
    assembledMatches,
    referenceItem: null
  };
  const ref = await db.query(
    `select c.name as category, i.name, i.price_text, i.sort_order
       from menu_items i join menu_categories c on c.id = i.category_id
      where i.name = 'سبانش لاتيه بالهيل'`
  );
  result.referenceItem = ref.rowCount ? ref.rows[0] : null;
  console.log(JSON.stringify(result, null, 2));
  if (!snapshotMatches || !assembledMatches) throw new Error('المحتوى المستورد لا يطابق المصدر بنيوياً');
  if (c.categories !== 4 || c.items !== 16) throw new Error('عدد الأقسام أو الأصناف غير متوقع');
  if (c.priced !== 0) throw new Error('يوجد سعر غير فارغ بعد الاستيراد');
  return result;
}

async function main() {
  const args = process.argv.slice(2);
  const reset = args.includes('--reset');
  const consent = args.includes('--yes');
  const markTest = args.includes('--test');
  db.requireLocalDatabase(undefined, { allowPrimary: !markTest && !reset });
  storage();
  if (reset && !consent) {
    throw new Error('db:reset يمسح كل البيانات. استخدم --yes فقط مع قاعدة اختبار معزولة');
  }
  const source = effectiveContent();
  const schema = fs.readFileSync(path.join(ROOT, 'db', 'schema.sql'), 'utf8');
  const { marked, identity } = await db.withTransaction(async client => {
    await client.query('set local search_path = public, pg_catalog, pg_temp');
    const markers = await client.query(`select
      to_regnamespace('samar') is not null
      or to_regnamespace('supabase_migrations') is not null
      or (to_regnamespace('auth') is not null and to_regnamespace('storage') is not null) as hosted`);
    if (markers.rows[0].hosted) throw new Error('رفض الإعداد المحلي: الهدف يحتوي مخطط الترحيل أو مخططات Supabase');
    await lockMedia(client);
    // Serialize with concurrent writers before reading the database identity.
    const existing = await client.query(`select tablename from pg_tables
      where schemaname = 'public' and tablename = any($1::text[]) order by tablename`, [[...appTables, 'db_meta']]);
    if (existing.rowCount) {
      await client.query('lock table ' + existing.rows.map(row => 'public.' + row.tablename).join(', ') + ' in access exclusive mode');
    }
    if (reset && (!existing.rows.some(row => row.tablename === 'db_meta') ||
        (await readIdentity(client))?.environment !== 'test')) {
      throw new Error('رفض المسح: قاعدة البيانات غير معلَّمة كاختبار');
    }
    await client.query(schema);
    const result = markTest ? await markAsTest(client) : null;
    if (reset) await resetDatabase(client);
    return { marked: result, identity: await readIdentity(client) };
  });
  if (marked) console.log((marked.already ? 'database is already a test environment: ' :
    'marked empty database as test environment: ') + marked.identity.instanceId);
  if (reset) console.log('reset database: all tables cleared (db_meta kept as test)');

  const ownerEmail = process.env.LOCAL_OWNER_EMAIL;
  const ownerPassword = process.env.LOCAL_OWNER_PASSWORD;
  let ownerId = null;

  if (ownerEmail) {
    const existing = await db.query(
      'select id, role from app_users where lower(email) = $1',
      [String(ownerEmail).trim().toLowerCase()]
    );
    if (existing.rowCount && existing.rows[0].role !== 'owner') {
      throw new Error('الحساب ' + ownerEmail + ' موجود بدور "' + existing.rows[0].role +
        '" ولم يُرقَّ إلى مالك. اختر بريدًا آخر أو عدّل الدور يدويًا.');
    }
    const seeded = await ensureUser({
      email: ownerEmail,
      password: ownerPassword,
      displayName: process.env.LOCAL_OWNER_NAME || 'مالك سَمر التجريبي',
      role: 'owner'
    });
    ownerId = seeded.id;
    console.log(seeded.created
      ? 'created owner: ' + ownerEmail
      : 'kept existing owner (password, role, sessions unchanged): ' + ownerEmail);
  } else {
    const existingOwner = await db.query("select id from app_users where role = 'owner' limit 1");
    if (!existingOwner.rowCount) {
      throw new Error('LOCAL_OWNER_EMAIL وLOCAL_OWNER_PASSWORD مطلوبان لإنشاء حساب المالك المحلي');
    }
    ownerId = existingOwner.rows[0].id;
    console.log('kept existing owner (no owner environment variables provided)');
  }

  if (process.env.LOCAL_EDITOR_EMAIL) {
    const seeded = await ensureUser({
      email: process.env.LOCAL_EDITOR_EMAIL,
      password: process.env.LOCAL_EDITOR_PASSWORD,
      displayName: process.env.LOCAL_EDITOR_NAME || 'محرر سَمر التجريبي',
      role: 'editor'
    });
    console.log(seeded.created
      ? 'created editor: ' + process.env.LOCAL_EDITOR_EMAIL
      : 'kept existing account for editor email (role=' + seeded.role + ', unchanged)');
  }

  if (markTest && process.env.LOCAL_VIEWER_EMAIL) {
    await ensureUser({
      email: process.env.LOCAL_VIEWER_EMAIL,
      password: process.env.LOCAL_VIEWER_PASSWORD,
      displayName: 'مشاهد سَمر التجريبي',
      role: 'viewer'
    });
  }

  const mediaReady = await mediaService.ensureMediaReady();
  console.log('media: indexed=' + mediaReady.created.length + ' scanned=' + mediaReady.scanned + ' recovered=' + mediaReady.recovered.length);

  const count = await db.query('select count(*)::int as n from content_versions');
  if (count.rows[0].n === 0) {
    const actor = await db.query("select id from app_users where role = 'owner' order by created_at limit 1");
    const requestHash = db.sha256(db.canonical({ type: 'import', userId: ownerId, content: source }));
    const result = await store.initialImport({
      content: source,
      userId: actor.rowCount ? actor.rows[0].id : ownerId,
      operationId: 'initial-import-v1',
      requestHash
    });
    console.log('imported version=' + result.body.versionNo + ' revision=' + result.body.revision);
    console.log('verification:');
    await verifyImport(source);
  } else {
    const current = await db.query(`select
      (select count(*)::int from menu_categories) as categories,
      (select count(*)::int from menu_items) as items,
      (select count(*)::int from content_versions) as versions,
      (select revision::int from site_state where id = 1) as revision`);
    const currentVersion = await db.query('select document from content_versions order by version_no desc limit 1');
    const ref = await db.query(
      `select c.name as category, i.name, i.price_text
         from menu_items i join menu_categories c on c.id = i.category_id
        where i.name = 'سبانش لاتيه بالهيل'`
    );
    console.log('existing content kept (import skipped): ' + JSON.stringify(Object.assign({}, current.rows[0], {
      latestDocumentChecksum: db.sha256(db.canonical(currentVersion.rows[0].document)),
      referenceItem: ref.rowCount ? ref.rows[0] : null,
      environment: identity ? identity.environment : null
    })));
  }
}

main().then(() => db.close()).catch(async err => {
  console.error('setup failed:', err.message);
  try { await db.close(); } catch (e) { /* ignore */ }
  process.exit(1);
});
