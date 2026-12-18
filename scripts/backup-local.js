#!/usr/bin/env node
/* Consistent local backup of the Samar database + media trees.
 *
 * Captures, into one self-contained directory:
 *   - a PostgreSQL custom-format dump (all tables, including media_assets,
 *     media_references, content_versions and the links between them);
 *   - a byte-for-byte copy of the active media root (uploads);
 *   - a byte-for-byte copy of the media trash root;
 *   - a readable JSON export of the media <-> content/version links;
 *   - manifest.json with the size and SHA-256 of every captured file.
 *
 * Usage (PowerShell):
 *   $env:DATABASE_URL       = 'postgres://.../source_db'
 *   $env:MEDIA_ROOT         = 'C:\path\to\public\uploads'
 *   $env:MEDIA_TRASH_ROOT   = 'C:\path\to\data\media-trash'
 *   $env:BACKUP_DIR         = 'C:\path\to\backup\run-2026-12-10'
 *   node scripts/backup-local.js
 *
 * Restore with scripts/restore-local.js. Never point this at production; it is
 * a local/offline utility and performs no uploads to any remote service.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { Client } = require('pg');

function die(msg) { console.error('backup: ' + msg); process.exit(1); }
function env(name) { const v = process.env[name]; if (!v) die('missing env ' + name); return v; }

function resolveBin(name) {
  const candidates = [];
  if (process.env.PG_BIN) candidates.push(path.join(process.env.PG_BIN, name + '.exe'));
  candidates.push(path.join('C:\\Program Files\\PostgreSQL\\16\\bin', name + '.exe'));
  candidates.push(name);
  for (const c of candidates) {
    if (c === name) return c;
    if (fs.existsSync(c)) return c;
  }
  return name;
}

function sha256File(file) {
  const h = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.allocUnsafe(1024 * 1024);
  try {
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n));
  } finally {
    fs.closeSync(fd);
  }
  return h.digest('hex');
}

function walk(root, base, out) {
  if (!fs.existsSync(root)) return;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    const rel = base ? base + '/' + entry.name : entry.name;
    if (entry.isDirectory()) walk(full, rel, out);
    else if (entry.isFile()) out.push({ full, rel, size: fs.statSync(full).size });
  }
}

function copyTree(src, dest) {
  if (!fs.existsSync(src)) { fs.mkdirSync(dest, { recursive: true }); return []; }
  fs.cpSync(src, dest, { recursive: true });
  const files = [];
  walk(dest, '', files);
  return files;
}

async function main() {
  const databaseUrl = require('../src/db').requireLocalDatabase(env('DATABASE_URL'), { allowPrimary: true });
  const mediaRoot = env('MEDIA_ROOT');
  const trashRoot = env('MEDIA_TRASH_ROOT');
  const privateRoot = process.env.MEDIA_PRIVATE_ROOT || path.join(path.dirname(mediaRoot), 'media-private');
  const backupDir = env('BACKUP_DIR');

  if (!fs.existsSync(mediaRoot)) die('MEDIA_ROOT does not exist: ' + mediaRoot);
  if (!fs.existsSync(trashRoot)) die('MEDIA_TRASH_ROOT does not exist: ' + trashRoot);
  if (!fs.existsSync(privateRoot)) die('MEDIA_PRIVATE_ROOT does not exist: ' + privateRoot);
  if (fs.existsSync(backupDir) && fs.readdirSync(backupDir).length) {
    die('BACKUP_DIR already exists and is not empty: ' + backupDir);
  }

  const dbDir = path.join(backupDir, 'db');
  const activeDest = path.join(backupDir, 'media', 'active');
  const trashDest = path.join(backupDir, 'media', 'trash');
  const privateDest = path.join(backupDir, 'media', 'private');
  fs.mkdirSync(dbDir, { recursive: true });
  fs.mkdirSync(activeDest, { recursive: true });
  fs.mkdirSync(trashDest, { recursive: true });
  fs.mkdirSync(privateDest, { recursive: true });

  // 1. Database dump (links, versions and media metadata all live here).
  const dumpFile = path.join(dbDir, 'database.dump');
  const pgDump = resolveBin('pg_dump');
  const dump = spawnSync(pgDump, ['--dbname=' + databaseUrl, '--format=custom', '--file=' + dumpFile], { encoding: 'utf8' });
  if (dump.error) die('pg_dump failed to start: ' + dump.error.message);
  if (dump.status !== 0) die('pg_dump exited ' + dump.status + ': ' + (dump.stderr || '').trim());
  if (!fs.existsSync(dumpFile)) die('pg_dump produced no file');

  // 2. Media trees (bytes stay on local disk, never in the database).
  const activeFiles = copyTree(mediaRoot, activeDest);
  const trashFiles = copyTree(trashRoot, trashDest);
  const privateFiles = copyTree(privateRoot, privateDest);

  // 3. Readable link export + counts from the live database.
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  let counts;
  let links;
  try {
    const meta = await client.query('select environment, instance_id from db_meta where id = 1');
    counts = (await client.query(`select
      (select revision::int from site_state where id = 1) as revision,
      (select count(*)::int from content_versions) as versions,
      (select count(*)::int from menu_items) as menu_items,
      (select count(*)::int from media_assets where status = 'active') as media_active,
      (select count(*)::int from media_assets where status = 'trashed') as media_trashed,
      (select count(*)::int from media_assets where status = 'deleted') as media_deleted,
      (select count(*)::int from media_assets where status = 'active' and published_at is null) as media_draft_only,
      (select count(*)::int from media_references) as references`)).rows[0];
    counts.environment = meta.rowCount ? meta.rows[0].environment : null;
    counts.instanceId = meta.rowCount ? meta.rows[0].instance_id : null;

    links = {
      assets: (await client.query(`select id, original_name, storage_key, url, mime_type, size_bytes::text, width, height, sha256, status, storage_class, published_at, created_at
        from media_assets order by created_at`)).rows,
      references: (await client.query(`select asset_id, source_type, source_id, path, url from media_references order by source_type, source_id, path`)).rows
    };
    // Attach the version number so a reader can correlate references to versions.
    links.versions = (await client.query('select id, version_no, checksum, reason, created_at from content_versions order by version_no')).rows;
  } finally {
    await client.end();
  }
  const linksFile = path.join(dbDir, 'media-links.json');
  fs.writeFileSync(linksFile, JSON.stringify({ counts, links }, null, 2));

  // 4. Manifest of every captured file (size + SHA-256).
  const files = [];
  const push = (list, prefix) => {
    for (const f of list) files.push({ path: prefix + '/' + f.rel, size: f.size, sha256: sha256File(f.full) });
  };
  push(activeFiles, 'media/active');
  push(trashFiles, 'media/trash');
  push(privateFiles, 'media/private');
  files.push({ path: 'db/database.dump', size: fs.statSync(dumpFile).size, sha256: sha256File(dumpFile) });
  files.push({ path: 'db/media-links.json', size: fs.statSync(linksFile).size, sha256: sha256File(linksFile) });

  const manifest = {
    format: 'samar-local-backup/1',
    createdAt: new Date().toISOString(),
    source: { environment: counts.environment, instanceId: counts.instanceId },
    counts,
    media: { activeRoot: mediaRoot, trashRoot: trashRoot, privateRoot: privateRoot },
    totals: {
      files: files.length,
      bytes: files.reduce((n, f) => n + f.size, 0),
      activeFiles: activeFiles.length,
      trashFiles: trashFiles.length,
      privateFiles: privateFiles.length
    },
    files: files.sort((a, b) => a.path.localeCompare(b.path))
  };
  fs.writeFileSync(path.join(backupDir, 'manifest.json'), JSON.stringify(manifest, null, 2));

  console.log(JSON.stringify({
    ok: true,
    backupDir,
    revision: counts.revision,
    versions: counts.versions,
    media: { active: counts.media_active, trashed: counts.media_trashed, deleted: counts.media_deleted, draftOnly: counts.media_draft_only },
    files: manifest.totals
  }, null, 2));
}

main().catch(e => die(e && e.stack || String(e)));
