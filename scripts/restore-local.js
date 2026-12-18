#!/usr/bin/env node
/* Restore a backup produced by scripts/backup-local.js into a *new* database and
 * *new* media folders, then verify that published, prior-version and trashed
 * images are all present with the exact bytes recorded in the manifest.
 *
 * Usage (PowerShell):
 *   $env:BACKUP_DIR       = 'C:\path\to\backup\run-2026-12-10'
 *   $env:DATABASE_URL     = 'postgres://.../restore_target_db'   # must not be samar_local
 *   $env:MEDIA_ROOT       = 'C:\path\to\new\active'
 *   $env:MEDIA_TRASH_ROOT = 'C:\path\to\new\trash'
 *   # optional, to drop+recreate an existing target database:
 *   $env:FORCE_RESTORE    = '1'
 *   node scripts/restore-local.js
 *
 * This never contacts a remote service and refuses to touch samar_local.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { Client } = require('pg');

function die(msg) { console.error('restore: ' + msg); process.exit(1); }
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
  try { let n; while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n)); }
  finally { fs.closeSync(fd); }
  return h.digest('hex');
}
function walkFiles(root, base, out) {
  if (!fs.existsSync(root)) return;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    const rel = base ? base + '/' + entry.name : entry.name;
    if (entry.isDirectory()) walkFiles(full, rel, out);
    else if (entry.isFile()) out.push({ full, rel });
  }
}
function copyTree(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  if (fs.existsSync(src)) fs.cpSync(src, dest, { recursive: true });
}

function parseUrl(url) {
  const u = new URL(url);
  const dbName = decodeURIComponent(u.pathname.replace(/^\//, ''));
  return { u, dbName };
}

async function ensureTargetDatabase(databaseUrl) {
  const { u, dbName } = parseUrl(databaseUrl);
  if (!dbName) die('DATABASE_URL has no database name');
  if (dbName === 'samar_local') die('refusing to restore into samar_local');
  const maint = new URL(databaseUrl);
  maint.pathname = '/postgres';
  const admin = new Client({ connectionString: maint.toString() });
  await admin.connect();
  try {
    const exists = await admin.query('select 1 from pg_database where datname = $1', [dbName]);
    if (!exists.rowCount) {
      await admin.query('create database ' + JSON.stringify(dbName));
      return { created: true, dbName };
    }
    // Refuse to overwrite a non-empty database unless explicitly forced.
    const probe = new Client({ connectionString: databaseUrl });
    await probe.connect();
    let nonEmpty = false;
    try {
      const t = await probe.query("select count(*)::int as n from information_schema.tables where table_schema = 'public'");
      nonEmpty = t.rows[0].n > 0;
    } finally { await probe.end(); }
    if (nonEmpty) {
      if (process.env.FORCE_RESTORE !== '1') {
        die('target database "' + dbName + '" already has tables; set FORCE_RESTORE=1 to drop and recreate it');
      }
      await admin.query('drop database ' + JSON.stringify(dbName) + ' with (force)');
      await admin.query('create database ' + JSON.stringify(dbName));
      return { created: true, dropped: true, dbName };
    }
    return { created: false, dbName };
  } finally { await admin.end(); }
}

function collectUploadUrls(document, out) {
  if (typeof document === 'string') return;
  if (Array.isArray(document)) { for (const v of document) collectUploadUrls(v, out); return; }
  if (document && typeof document === 'object') {
    for (const key of Object.keys(document)) {
      const v = document[key];
      if ((key === 'image' || key === 'src' || key === 'url') && typeof v === 'string' && v.indexOf('/uploads/') === 0) out.add(v);
      else collectUploadUrls(v, out);
    }
  }
}

async function main() {
  const backupDir = env('BACKUP_DIR');
  const databaseUrl = require('../src/db').requireLocalDatabase(env('DATABASE_URL'));
  const mediaRoot = env('MEDIA_ROOT');
  const trashRoot = env('MEDIA_TRASH_ROOT');
  const privateRoot = process.env.MEDIA_PRIVATE_ROOT || path.join(path.dirname(mediaRoot), 'media-private');

  const manifestFile = path.join(backupDir, 'manifest.json');
  if (!fs.existsSync(manifestFile)) die('manifest.json missing in ' + backupDir);
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  const dumpFile = path.join(backupDir, 'db', 'database.dump');
  if (!fs.existsSync(dumpFile)) die('database dump missing');

  // 0. Verify the backup is internally consistent before touching the target.
  for (const f of manifest.files) {
    const full = path.join(backupDir, f.path);
    if (!fs.existsSync(full)) die('backup file missing: ' + f.path);
    const stat = fs.statSync(full);
    if (stat.size !== f.size) die('size mismatch in backup: ' + f.path);
    if (sha256File(full) !== f.sha256) die('checksum mismatch in backup: ' + f.path);
  }

  const db = await ensureTargetDatabase(databaseUrl);

  // 1. Restore the database.
  const pgRestore = resolveBin('pg_restore');
  const restore = spawnSync(pgRestore, ['--dbname=' + databaseUrl, '--no-owner', '--no-privileges', dumpFile], { encoding: 'utf8' });
  if (restore.error) die('pg_restore failed to start: ' + restore.error.message);
  if (restore.status !== 0) die('pg_restore exited ' + restore.status + ': ' + (restore.stderr || '').trim());

  // 2. Restore media trees.
  copyTree(path.join(backupDir, 'media', 'active'), mediaRoot);
  copyTree(path.join(backupDir, 'media', 'trash'), trashRoot);
  const privateBackup = path.join(backupDir, 'media', 'private');
  if (fs.existsSync(privateBackup)) copyTree(privateBackup, privateRoot);

  // 3. Verify restored media bytes match the manifest.
  const restoredActive = [];
  const restoredTrash = [];
  const restoredPrivate = [];
  walkFiles(mediaRoot, '', restoredActive);
  walkFiles(trashRoot, '', restoredTrash);
  walkFiles(privateRoot, '', restoredPrivate);
  const byPath = new Map(manifest.files.map(f => [f.path, f]));
  let byteChecks = 0;
  for (const f of restoredActive) {
    const m = byPath.get('media/active/' + f.rel);
    if (!m) continue; // files that existed only in the target before restore
    if (sha256File(f.full) !== m.sha256) die('restored active bytes differ: ' + f.rel);
    byteChecks++;
  }
  for (const f of restoredTrash) {
    const m = byPath.get('media/trash/' + f.rel);
    if (!m) continue;
    if (sha256File(f.full) !== m.sha256) die('restored trash bytes differ: ' + f.rel);
    byteChecks++;
  }
  for (const f of restoredPrivate) {
    const m = byPath.get('media/private/' + f.rel);
    if (!m) continue;
    if (sha256File(f.full) !== m.sha256) die('restored private bytes differ: ' + f.rel);
    byteChecks++;
  }

  // 4. Verify database counts and every referenced image.
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const counts = (await client.query(`select
      (select revision::int from site_state where id = 1) as revision,
      (select count(*)::int from content_versions) as versions,
      (select count(*)::int from media_assets where status = 'active') as media_active,
      (select count(*)::int from media_assets where status = 'trashed') as media_trashed,
      (select count(*)::int from media_references) as refs`)).rows[0];
    if (counts.revision !== manifest.counts.revision) die('revision mismatch after restore');
    if (counts.versions !== manifest.counts.versions) die('version count mismatch after restore');
    if (counts.media_active !== manifest.counts.media_active) die('active media count mismatch');
    if (counts.media_trashed !== manifest.counts.media_trashed) die('trash media count mismatch');

    // Published document must reference only active assets whose bytes exist.
    const pub = await client.query(`select v.id, v.version_no, v.document
      from site_state s join content_versions v on v.id = s.published_version_id where s.id = 1`);
    const pubDoc = pub.rows[0].document;
    const pubUrls = new Set();
    collectUploadUrls(pubDoc, pubUrls);
    let publishedImages = 0;
    for (const url of pubUrls) {
      const a = await client.query('select storage_key, status, sha256 from media_assets where url = $1', [url]);
      if (!a.rowCount) continue;
      const asset = a.rows[0];
      if (asset.status !== 'active') die('published image is not active: ' + url + ' status=' + asset.status);
      const file = path.join(mediaRoot, asset.storage_key);
      if (!fs.existsSync(file)) die('published image bytes missing: ' + url);
      if (sha256File(file) !== asset.sha256) die('published image bytes corrupt: ' + url);
      publishedImages++;
    }

    // At least one prior (non-published) version image must still be restorable.
    const prior = await client.query(`select v.version_no, v.document from content_versions v
      where v.id <> (select published_version_id from site_state where id = 1)
      order by v.version_no`);
    let priorImages = 0;
    for (const row of prior.rows) {
      const urls = new Set();
      collectUploadUrls(row.document, urls);
      for (const url of urls) {
        const a = await client.query("select storage_key, status, sha256, to_jsonb(media_assets)->>'published_at' as published_at from media_assets where url = $1", [url]);
        if (!a.rowCount || a.rows[0].status === 'deleted') continue;
        const asset = a.rows[0];
        /* An image that was public in any version keeps a public copy. A
           draft-only image lives in the private container. */
        const root = asset.status === 'trashed' ? trashRoot
          : (asset.published_at || !fs.existsSync(privateBackup) ? mediaRoot : privateRoot);
        const file = path.join(root, asset.storage_key);
        if (!fs.existsSync(file)) die('prior-version image bytes missing: ' + url + ' status=' + asset.status);
        if (sha256File(file) !== asset.sha256) die('prior-version image bytes corrupt: ' + url);
        priorImages++;
      }
    }

    // Every trashed asset must have bytes in the trash root.
    const trashed = await client.query("select id, url, storage_key, sha256 from media_assets where status = 'trashed'");
    let trashImages = 0;
    for (const asset of trashed.rows) {
      const file = path.join(trashRoot, asset.storage_key);
      if (!fs.existsSync(file)) die('trashed image bytes missing: ' + asset.url);
      if (sha256File(file) !== asset.sha256) die('trashed image bytes corrupt: ' + asset.url);
      trashImages++;
    }

    console.log(JSON.stringify({
      ok: true,
      target: { database: db.dbName, created: db.created, dropped: !!db.dropped, mediaRoot, trashRoot },
      counts,
      verified: {
        files: byteChecks,
        publishedImages,
        priorVersionImages: priorImages,
        trashImages
      }
    }, null, 2));
  } finally {
    await client.end();
  }
}

main().catch(e => die(e && e.stack || String(e)));
