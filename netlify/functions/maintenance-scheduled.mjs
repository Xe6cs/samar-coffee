import runMaintenance from '../../scripts/media-maintenance.mjs';
import { allowDeployContext } from '../../src/runtime-readiness.js';

export default async (_request, context) => {
  if (!allowDeployContext('worker', context)) return new Response(null, { status: 404 });
  const result = await runMaintenance();
  console.log(JSON.stringify(result));
  return result.deferred ? Response.json(result, { status: 202 }) :
    new Response(null, { status: result.failures.length ? 503 : 204 });
};

export const config = { schedule: '@hourly' };
