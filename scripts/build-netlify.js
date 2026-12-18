#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const { fingerprintedAssets } = require('../src/static-assets');

const root = path.resolve(__dirname, '..');
const role = process.env.SAMAR_DB_ROLE;
const context = process.env.CONTEXT;
const out = path.join(root, 'dist', 'publish');
const fnOut = path.join(root, 'netlify', 'functions-runtime');
for (const d of [out, fnOut]) fs.rmSync(d, { recursive: true, force: true });
if (!['web', 'admin', 'worker'].includes(role)) throw new Error('SAMAR_DB_ROLE must be web, admin, or worker');
const local = !context && process.argv.includes('--local') && !process.env.NETLIFY;
if (!local && !['production', 'deploy-preview', 'branch-deploy'].includes(context)) {
  throw new Error('Set a supported CONTEXT or use --local outside Netlify');
}
if (!local && context !== 'production' && role !== 'web') {
  throw new Error(`${role} is unavailable in ${context}`);
}
const roleOut = path.join(root, 'dist', role);
fs.rmSync(roleOut, { recursive: true, force: true });
for (const d of [out, roleOut, fnOut]) fs.mkdirSync(d, { recursive: true });

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name);
    const d = path.join(dest, ent.name);
    if (ent.isDirectory()) copyDir(s,d); else fs.copyFileSync(s,d);
  }
}
function writeBoth(name, content) {
  fs.writeFileSync(path.join(out,name), content);
  fs.writeFileSync(path.join(roleOut,name), content);
}

// Public static assets served by CDN. No index.html to avoid bypassing maintenance/dynamic render.
if (role !== 'worker') {
  copyDir(path.join(root,'public','assets'), path.join(out,'assets'));
  copyDir(path.join(root,'public','assets'), path.join(roleOut,'assets'));
  for (const [file, href] of Object.entries(fingerprintedAssets(root))) {
    for (const dir of [out, roleOut]) {
      const target = path.join(dir, href.slice(1));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.join(root, 'public', 'assets', file), target);
    }
  }
}
if (role === 'web') {
  writeBoth('robots.txt', 'User-agent: *\nDisallow: /admin\nDisallow: /api/\n');
  writeBoth('404.html', '<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>Not found</title>');
} else if (role === 'admin') {
  writeBoth('robots.txt', 'User-agent: *\nDisallow: /\n');
  writeBoth('404.html', '<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>Not found</title>');
} else {
  fs.writeFileSync(path.join(out,'404.html'), '<!doctype html><meta charset="utf-8"><title>Not found</title>');
  fs.writeFileSync(path.join(roleOut,'404.html'), '<!doctype html><meta charset="utf-8"><title>Not found</title>');
}

// Role-specific function bundle selection.
const fnSrc = path.join(root, 'netlify', 'functions');
const webFns = ['public-site.mjs','public-track.mjs'];
const adminFns = ['admin-pages.mjs','admin-api.mjs','admin-public-redirect.mjs'];
const workerFns = ['maintenance-scheduled.mjs'];
const selected = role === 'web' ? webFns : role === 'admin' ? adminFns : workerFns;
for (const name of selected) {
  const src = path.join(fnSrc, name);
  if (!fs.existsSync(src)) throw new Error('Missing function: ' + name);
  fs.copyFileSync(src, path.join(fnOut, name));
}
// Never ship the old Netlify Server entry in function bundles.
console.log('Built static publish dir for', role, '->', out);
console.log('Selected functions:', selected.join(', '));
