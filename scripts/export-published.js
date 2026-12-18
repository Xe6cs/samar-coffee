/* Export the last published document from PostgreSQL into data/content.json.
   This is the supported way to roll back to file mode without showing an
   older file. Stop the applications that write content, but keep PostgreSQL
   running because this tool reads from it:
     1. stop the DB-mode app and every other content writer,
     2. run this tool while PostgreSQL stays available,
     3. start the server with CONTENT_SOURCE=file and check the visitor page.

   Usage (PowerShell):
     $env:DATABASE_URL = 'postgres://...'
     node scripts/export-published.js
     node scripts/export-published.js --version <uuid>
     node scripts/export-published.js --checksum <expected-hex>

   Safety:
   - the document checksum is recomputed from the document itself and compared
     with the checksum stored by the publish transaction;
   - a mismatch aborts before touching the destination file;
   - the previous content file is copied to data/backups first;
   - the replacement is written atomically (temp file + rename). */
'use strict';

const fs = require('fs');
const path = require('path');
const db = require('../src/db');
const store = require('../src/content-store');

const ROOT = path.join(__dirname, '..');
const CONTENT_FILE = path.join(ROOT, 'data', 'content.json');
const BACKUPS = path.join(ROOT, 'data', 'backups');

function argValue(name) {
  const args = process.argv.slice(2);
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : null;
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function writeJsonAtomic(file, value) {
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}

async function main() {
  const versionId = argValue('--version');
  const outFile = path.resolve(argValue('--out') || CONTENT_FILE);
  const expectedOverride = argValue('--checksum');

  const before = await store.currentRevision();
  let record;
  if (versionId) {
    const row = await store.getVersion(versionId);
    if (!row) throw new Error('الإصدار غير موجود: ' + versionId);
    record = {
      document: row.document,
      checksum: row.checksum,
      versionNo: Number(row.version_no),
      revision: null,
      versionId: row.id
    };
  } else {
    const published = await store.getPublished();
    record = {
      document: published.document,
      checksum: published.checksum,
      versionNo: published.versionNo,
      revision: published.revision,
      versionId: published.versionId
    };
  }
  const after = await store.currentRevision();
  if (!versionId && before !== after) {
    throw new Error('تغيّرت المراجعة أثناء التصدير (' + before + ' → ' + after + '). أوقف الكتابات وأعد المحاولة.');
  }

  const actual = store.checksumOf(record.document);
  const expected = expectedOverride || record.checksum;
  if (!expected) throw new Error('لا توجد بصمة مخزنة لهذا الإصدار؛ رفض التصدير');
  if (expected !== actual) {
    throw new Error('فشل التحقق من البصمة: المتوقع ' + expected + ' لكن المحسوب ' + actual);
  }

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.mkdirSync(BACKUPS, { recursive: true });

  let backup = null;
  if (fs.existsSync(outFile)) {
    backup = path.join(BACKUPS, 'content-' + stamp() + '-pre-export.json');
    fs.copyFileSync(outFile, backup);
  }

  writeJsonAtomic(outFile, record.document);
  const bytes = fs.statSync(outFile).size;

  console.log(JSON.stringify({
    ok: true,
    source: versionId ? 'version' : 'published',
    versionNo: record.versionNo,
    revision: record.revision,
    versionId: record.versionId,
    checksum: actual,
    output: outFile,
    backup,
    bytes
  }, null, 2));
}

main().then(() => db.close()).catch(async err => {
  console.error('export failed: ' + err.message);
  try { await db.close(); } catch (e) { /* ignore */ }
  process.exit(1);
});
