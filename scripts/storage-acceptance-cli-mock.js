"use strict";
// Starts a local loopback mock Supabase Storage server, then runs the real CLI
// (cloud-storage-acceptance.js --direct-smoke/--browser-live --_local-test) as a child process.
// No external network. Uses fake test-only secrets via SAMAR_TEST_* env names.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const acc = require.main === module ? require('./cloud-storage-acceptance.js') : null;

const ROOT = path.join(__dirname, '..');
const CLI = path.join(__dirname, 'cloud-storage-acceptance.js');
const LOOPBACK_PRELOAD = `--require="${__filename.replace(/\\/g, '/')}"`;

function run(args, env={}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      cwd: ROOT,
      env: { ...process.env, ...env, NODE_OPTIONS:LOOPBACK_PRELOAD },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let out=''; let err='';
    child.stdout.on('data', d => out += d);
    child.stderr.on('data', d => err += d);
    child.on('close', (code, signal) => resolve({ code, signal, out, err }));
  });
}

// Sends SIGINT from the parent when the local mock observes a specific request.
// This exercises the real CLI signal path without touching any external network.
function runWithSigint(args, env, shouldInterrupt) {
  return new Promise((resolve) => {
    const windows = process.platform === 'win32';
    const executable = windows ? 'powershell.exe' : process.execPath;
    const parameters = windows
      ? ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'storage-acceptance-console-signal.ps1')]
      : [CLI, ...args];
    const child = spawn(executable, parameters, {
      cwd: ROOT,
      env: { ...process.env, ...env, NODE_OPTIONS:LOOPBACK_PRELOAD, ...(windows ? {
        SAMAR_SIGNAL_NODE:process.execPath,
        SAMAR_SIGNAL_ARGUMENTS:[CLI, ...args].map(value => `"${value}"`).join(' '),
      } : {}) },
      stdio: [windows ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let out=''; let err=''; let interrupted=false; let forced=false;
    child.stdout.on('data', d => out += d);
    child.stderr.on('data', d => err += d);
    const poll = setInterval(() => {
      if (!interrupted && shouldInterrupt()) {
        interrupted = true;
        clearInterval(poll);
        if (windows) child.stdin.end('Ctrl+C\n');
        else child.kill('SIGINT');
      }
    }, 5);
    const guard = setTimeout(() => {
      if (!forced) { forced = true; try { child.kill('SIGKILL'); } catch {} }
    }, 30000);
    child.on('close', (code, signal) => {
      clearInterval(poll); clearTimeout(guard);
      resolve({ code, signal, out, err, interrupted, forced });
    });
  });
}

function lastJson(text) {
  try { return JSON.parse(String(text).trim().split(/\r?\n/).filter(Boolean).slice(-1)[0]); }
  catch { return null; }
}

function recordInterruptEvidence(exitCode, report, stderr) {
  console.log('INTERRUPT ' + JSON.stringify({
    exitCode,
    windowsConsoleEvent: stderr.includes('Sent isolated console Ctrl+C.'),
    interrupted: report?.interrupted === true,
    summaryOk: report?.summary?.ok ?? null,
    runId: report?.runId,
    pending: report?.resumePlan?.exactKeys
  }));
}

async function main() {
  const results = [];
  function rec(name, ok, detail={}) { results.push({name,ok:!!ok,...detail}); console.log((ok?'PASS':'FAIL')+' '+name+(detail.note?' :: '+detail.note:'')+(ok?'':' :: '+JSON.stringify(detail))); if(!ok) process.exitCode=1; }
  function skipRec(name, note) {
    results.push({name, ok:false, skipped:true, note});
    console.log('SKIP ' + name + ' :: ' + note);
    process.exitCode = 1;
  }

  // Case 1: direct-smoke via real CLI path against local mock
  {
    const mock = await acc.mockServer();
    try {
      const r = await run(['--direct-smoke','--_local-test','--base-url',mock.base,'--run-id','CLI-DIRECT-SMOKE'], {
        SAMAR_TEST_SECRET_KEY: 'sb_secret_fake_local_only',
        SAMAR_TEST_PUBLISHABLE_KEY: 'sb_publishable_fake_local_only',
      });
      const leaked = (r.out + r.err).includes('sb_secret_fake_local_only') || (r.out + r.err).includes('sb_publishable_fake_local_only');
      let report = null;
      try { report = JSON.parse(r.out.trim().split(/\r?\n/).filter(Boolean).slice(-1)[0]); } catch {}
      rec('CLI direct-smoke local mock exits 0 with ok report', r.code === 0 && report && report.ok === true && report.mode === 'direct-smoke', {code:r.code, mode: report?.mode, ok: report?.ok});
      rec('CLI direct-smoke cleanup confirmed', !!(report && report.cleanup && report.cleanup.ok === true && report.cleanup.status === 'pass'));
      rec('CLI direct-smoke no secret leaked to stdout/stderr', !leaked);
      // The report may carry the static expected projectRef label, but actual network base must be local mock (no real supabase URL).
      rec('CLI direct-smoke uses loopback mock (no real supabase URL)', !(r.out+r.err).includes('https://jiamcqbmtzjmdwocfwqj.supabase.co') && !!report);
      rec('CLI direct-smoke mock objects cleaned', mock.objects.size === 0, {remaining: mock.objects.size});
    } finally { await mock.close(); }
  }

  // Case 2: browser-live via real CLI path against local mock
  {
    const mock = await acc.mockServer();
    try {
      const r = await run(['--browser-live','--_local-test','--base-url',mock.base,'--run-id','CLI-BROWSER-LIVE'], {
        SAMAR_TEST_SECRET_KEY: 'sb_secret_fake_local_only',
        SAMAR_TEST_PUBLISHABLE_KEY: 'sb_publishable_fake_local_only',
      });
      let report = null;
      try { report = JSON.parse(r.out.trim().split(/\r?\n/).filter(Boolean).slice(-1)[0]); } catch {}
      const leaked = (r.out + r.err).includes('sb_secret_fake_local_only') || (r.out + r.err).includes('sb_publishable_fake_local_only');
      if (report && report.checks && report.checks.put && report.checks.put.status === 'skipped') {
        skipRec('CLI browser-live local mock', report.checks.put.reason || 'browser unavailable');
      } else {
        rec('CLI browser-live local mock exits 0 with ok report', r.code === 0 && report && report.ok === true && report.mode === 'browser-live', {code:r.code, mode: report?.mode});
        rec('CLI browser-live cleanup confirmed', !!(report && report.cleanup && report.cleanup.ok === true));
        rec('CLI browser-live put transport is browser', !!(report && report.checks && report.checks.put && (report.checks.put.transport === 'xhr' || report.checks.put.browser === true)));
        rec('CLI browser-live no secret leaked', !leaked);
        rec('CLI browser-live mock objects cleaned', mock.objects.size === 0, {remaining: mock.objects.size});
      }
    } finally { await mock.close(); }
  }

  // Case 3: direct-smoke fails on mock PUT failure and cleanup still confirmed
  {
    const mock = await acc.mockServer({ failPutOnce: true });
    try {
      const r = await run(['--direct-smoke','--_local-test','--base-url',mock.base,'--run-id','CLI-PUTFAIL'], {
        SAMAR_TEST_SECRET_KEY: 'sb_secret_fake_local_only',
        SAMAR_TEST_PUBLISHABLE_KEY: 'sb_publishable_fake_local_only',
      });
      let report = null;
      try { report = JSON.parse(r.out.trim().split(/\r?\n/).filter(Boolean).slice(-1)[0]); } catch {}
      rec('CLI direct-smoke put failure exits nonzero', r.code !== 0);
      rec('CLI direct-smoke put failure reports not ok', !!(report && report.ok === false));
      // A 5xx response can hide a late write: cleanup must stay unknown/pending.
      rec('CLI direct-smoke put failure leaves cleanup unknown', !!(report && report.cleanup && report.cleanup.ok === false && report.cleanup.pending.length === 1));
      rec('CLI direct-smoke put failure no orphan objects', mock.objects.size === 0, {remaining: mock.objects.size});
    } finally { await mock.close(); }
  }

  // Case 4: hidden-input guard - piped stdin must be rejected (no secret read from pipe)
  {
    const r = await new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, '--direct-smoke','--_local-test','--base-url','http://127.0.0.1:9','--run-id','X'], {
        cwd: ROOT,
        env: { ...process.env },
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
      let out=''; let err='';
      child.stdout.on('data', d => out += d);
      child.stderr.on('data', d => err += d);
      // If it ever reads stdin, this would be bad; but it should reject before reading because _local-test uses env test key.
      // Real live mode (no _local-test) would require hidden TTY and should fail.
      child.on('close', (code) => resolve({code,out,err}));
    });
    // This case uses _local-test but missing SAMAR_TEST_SECRET_KEY, so should fail safely.
    const combined = r.out + r.err;
    rec('CLI missing test key fails safely (no prompt leak)', r.code !== 0 && !combined.includes('SUPABASE_SECRET_KEY (service_role secret): sb_secret'));
  }

  // Case 5: real live mode without _local-test rejects piped/non-TTY before reading/accepting secrets.
  // It may fail earlier on identity precondition (also safe) or at hidden() TTY guard.
  {
    const r = await new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, '--direct-smoke','--i-understand-live'], {
        cwd: ROOT,
        env: (() => { const e={...process.env}; delete e.SUPABASE_SECRET_KEY; delete e.SUPABASE_SERVICE_ROLE_KEY; delete e.SUPABASE_PUBLISHABLE_KEY; delete e.SUPABASE_STORAGE_READER_PASSWORD; delete e.DATABASE_URL; return e; })(),
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
      let out=''; let err='';
      child.stdout.on('data', d => out += d);
      child.stderr.on('data', d => err += d);
      child.stdin.write('FAKE_SHOULD_NOT_BE_ACCEPTED\n');
      setTimeout(() => { try { child.stdin.end(); } catch {} }, 200);
      child.on('close', (code) => resolve({code,out,err}));
    });
    let report = null;
    try { report = JSON.parse(r.out.trim().split(/\r?\n/).filter(Boolean).slice(-1)[0]); } catch {}
    const combined = (r.out + r.err);
    const safeCode = ['secret_input_required','project_ref_mismatch','supabase_url_mismatch','ref_mismatch','live_not_confirmed','unsafe_environment'].includes(report?.code);
    rec('CLI real live mode rejects safely before accepting piped fake secret', r.code !== 0 && (safeCode || /TTY|secret_input_required|mismatch/i.test(combined)), {code:r.code, reportCode: report?.code});
    rec('CLI real live mode did not echo or accept piped fake secret', !combined.includes('FAKE_SHOULD_NOT_BE_ACCEPTED'));
  }

  // Case 6: _local-test refuses non-loopback base
  {
    const r = await run(['--direct-smoke','--_local-test','--base-url','https://example.com','--run-id','X'], {
      SAMAR_TEST_SECRET_KEY: 'sb_secret_fake_local_only',
    });
    let report=null; try { report = JSON.parse(r.out.trim().split(/\r?\n/).filter(Boolean).slice(-1)[0]); } catch {}
    rec('CLI _local-test rejects non-loopback base', r.code !== 0 && (report?.code === 'test_base_not_local' || /loopback/i.test(String(report?.message||r.out+r.err))));
  }

  // Case 7: automatic run ID, direct mode, no external egress.
  {
    const mock = await acc.mockServer();
    try {
      const egressBlocked = {
        SAMAR_TEST_SECRET_KEY: 'sb_secret_fake_local_only',
        SAMAR_TEST_PUBLISHABLE_KEY: 'sb_publishable_fake_local_only',
        HTTP_PROXY: 'http://127.0.0.1:9',
        HTTPS_PROXY: 'http://127.0.0.1:9',
        NO_PROXY: '127.0.0.1,localhost',
      };
      const r = await run(['--direct-smoke','--_local-test','--base-url',mock.base], egressBlocked);
      const report = lastJson(r.out);
      const combined = r.out + r.err;
      rec('CLI direct-smoke without --run-id allocates a safe run ID', r.code === 0 && !!report && typeof report.runId === 'string' && report.runId.length > 0
        && report.plan.prefix === 'acceptance/' + report.runId + '/' && report.ok === true,
        { code:r.code, runId:report?.runId });
      rec('CLI direct-smoke automatic run ID cleanup is confirmed', !!(report && report.cleanup && report.cleanup.ok === true && mock.objects.size === 0));
      rec('CLI direct-smoke with egress blocked never names a real Supabase host', !combined.includes('https://jiamcqbmtzjmdwocfwqj.supabase.co') && !combined.includes('evil.example'));
      rec('CLI direct-smoke automatic run ID leaks no secret', !combined.includes('sb_secret_fake_local_only') && !combined.includes('sb_publishable_fake_local_only'));
    } finally { await mock.close(); }
  }

  // Case 8: automatic run ID, browser mode, no external egress.
  {
    const mock = await acc.mockServer();
    try {
      const egressBlocked = {
        SAMAR_TEST_SECRET_KEY: 'sb_secret_fake_local_only',
        SAMAR_TEST_PUBLISHABLE_KEY: 'sb_publishable_fake_local_only',
        HTTP_PROXY: 'http://127.0.0.1:9',
        HTTPS_PROXY: 'http://127.0.0.1:9',
        NO_PROXY: '127.0.0.1,localhost',
      };
      const r = await run(['--browser-live','--_local-test','--base-url',mock.base], egressBlocked);
      const report = lastJson(r.out);
      if (report && report.checks && report.checks.put && report.checks.put.status === 'skipped') {
        skipRec('CLI browser-live without --run-id', report.checks.put.reason || 'browser unavailable');
      } else {
        const combined = r.out + r.err;
        rec('CLI browser-live without --run-id allocates a safe run ID', r.code === 0 && !!report && typeof report.runId === 'string' && report.runId.length > 0
          && report.plan.prefix === 'acceptance/' + report.runId + '/' && report.ok === true, { code:r.code, runId:report?.runId });
        rec('CLI browser-live automatic run ID cleanup is confirmed', !!(report && report.cleanup && report.cleanup.ok === true && mock.objects.size === 0));
        rec('CLI browser-live with egress blocked never names a real Supabase host', !combined.includes('https://jiamcqbmtzjmdwocfwqj.supabase.co') && !combined.includes('evil.example'));
        rec('CLI browser-live automatic run ID leaks no secret', !combined.includes('sb_secret_fake_local_only') && !combined.includes('sb_publishable_fake_local_only'));
      }
    } finally { await mock.close(); }
  }

  // Case 9: SIGINT while a PUT is in flight must leave an exact pending key.
  {
    const mock = await acc.mockServer({ putDelayMs:600 });
    try {
      const r = await runWithSigint(
        ['--direct-smoke','--_local-test','--base-url',mock.base,'--run-id','CLI-SIGINT-REQ'],
        { SAMAR_TEST_SECRET_KEY:'sb_secret_fake_local_only', SAMAR_TEST_PUBLISHABLE_KEY:'sb_publishable_fake_local_only' },
        () => mock.events.some(e => e.method === 'PUT')
      );
      const report = lastJson(r.out);
      const combined = r.out + r.err;
      if (!report && r.signal === 'SIGINT') {
        const note = 'Windows child.kill(SIGINT) terminated the child before its JS handler ran; equivalent AbortSignal paths are covered in the regression suite';
        skipRec('CLI SIGINT during PUT is reported as interrupted', note);
        skipRec('CLI SIGINT during PUT leaves cleanup unknown with one exact pending key', note);
      } else {
        rec('CLI SIGINT during PUT is reported as interrupted', !!(report && report.ok === false && report.interrupted === true && r.interrupted && r.code === 130), { code:r.code, signal:r.signal, triggered:r.interrupted, forced:r.forced, consoleEvent:r.err.includes('Sent isolated console Ctrl+C.') });
        rec('CLI SIGINT during PUT leaves cleanup unknown with one exact pending key', !!(report && report.cleanup && report.cleanup.ok === false && report.cleanup.pending.length === 1
          && report.cleanup.pending[0].objectKey.includes('acceptance/CLI-SIGINT-REQ/')));
      }
      recordInterruptEvidence(r.code, report, r.err);
      rec('CLI SIGINT during PUT leaks no secret', !combined.includes('sb_secret_fake_local_only') && !combined.includes('sb_publishable_fake_local_only'));
    } finally { await mock.close(); }
  }

  // Case 10: SIGINT after the request, while cleanup is in progress.
  {
    const mock = await acc.mockServer({ deleteDelayMs:600 });
    try {
      const r = await runWithSigint(
        ['--direct-smoke','--_local-test','--base-url',mock.base,'--run-id','CLI-SIGINT-CLEAN'],
        { SAMAR_TEST_SECRET_KEY:'sb_secret_fake_local_only', SAMAR_TEST_PUBLISHABLE_KEY:'sb_publishable_fake_local_only' },
        () => mock.events.some(e => e.method === 'DELETE')
      );
      const report = lastJson(r.out);
      const combined = r.out + r.err;
      if (!report && r.signal === 'SIGINT') {
        const note = 'Windows child.kill(SIGINT) terminated the child before its JS handler ran; equivalent AbortSignal paths are covered in the regression suite';
        skipRec('CLI SIGINT during cleanup is reported as interrupted', note);
        skipRec('CLI SIGINT during cleanup never claims clean completion', note);
      } else {
        rec('CLI SIGINT during cleanup is reported as interrupted', !!(report && report.ok === false && report.interrupted === true && r.interrupted && r.code === 130), { code:r.code, signal:r.signal, triggered:r.interrupted, forced:r.forced, consoleEvent:r.err.includes('Sent isolated console Ctrl+C.') });
        rec('CLI SIGINT during cleanup never claims clean completion', !!(report && report.cleanup && report.cleanup.ok === false && report.cleanup.pending.length === 1));
      }
      recordInterruptEvidence(r.code, report, r.err);
      rec('CLI SIGINT during cleanup leaks no secret', !combined.includes('sb_secret_fake_local_only') && !combined.includes('sb_publishable_fake_local_only'));
    } finally { await mock.close(); }
  }

  const passed = results.filter(r=>r.ok).length;
  const failed = results.filter(r=>!r.ok && !r.skipped).length;
  const skipped = results.filter(r=>r.skipped).length;
  console.log('SUMMARY ' + JSON.stringify({passed, failed, skipped, total: results.length}));
  if (failed) process.exit(1);
}

if (require.main === module) {
  main().catch(e=>{ console.error(e && e.stack || e); process.exit(1); });
} else {
  // Preloaded in CLI subprocesses: enforce loopback before fetch can open a socket.
  const fetchLocal = global.fetch;
  global.fetch = (url, options) => {
    const { hostname, protocol } = new URL(url);
    if (hostname !== '127.0.0.1' || !['http:', 'https:'].includes(protocol)) {
      throw new Error('Test network guard blocked a non-loopback request.');
    }
    return fetchLocal(url, { ...options, redirect:'error' });
  };
}
