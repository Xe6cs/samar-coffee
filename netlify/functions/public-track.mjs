import app from '../../src/app.js';
import { handleNetlifyRequest } from '../../src/netlify-bridge.js';
export default async (request, context) => handleNetlifyRequest(request, context, app, { role:"web", force404Prefixes:['/admin','/admin-static','/api/admin','/api/auth'] });
export const config = { path: ["/api/track"], method: ["POST","OPTIONS"] };
