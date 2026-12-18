#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import db from '../src/db.js';
import media from '../src/media/media-service.js';
import readiness from '../src/runtime-readiness.js';
import budget from '../src/maintenance-budget.js';

export default async function run() {
  const started = Date.now();
  const budgetMs = Math.max(5000, Math.min(25000, Number(process.env.MEDIA_MAINTENANCE_BUDGET_MS) || 25000));
  if (process.env.SAMAR_DB_ROLE !== 'worker') throw new Error('SAMAR_DB_ROLE must be worker');
  const deadline = started + budgetMs - 2000;
  try {
    await budget.run(deadline, () => readiness.ensureRuntimeReady());
    return await budget.run(deadline, async () => {
      const shouldStop = () => budget.remaining() < 1500;
      const result = await media.ensureMediaReady({
        index: false,
        repairLegacy: false,
        limit: 25,
        reconcileLimit: Number(process.env.MEDIA_RECONCILE_LIMIT) || 25,
        shouldStop
      });
      return { ...result, deferred: !result.ok && !result.failures.length, elapsedMs: Date.now() - started, budgetMs };
    });
  } catch (error) {
    if (error.code !== 'maintenance_budget_exceeded' &&
        error.cause?.code !== 'maintenance_budget_exceeded') throw error;
    return { ok: false, deferred: true, failures: [], elapsedMs: Date.now() - started, budgetMs };
  } finally {
    await db.close();
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  run().then(result => {
    console.log(JSON.stringify(result));
    if (result.failures.length) process.exitCode = 1;
  }).catch(err => { console.error(err); process.exitCode = 1; });
}
