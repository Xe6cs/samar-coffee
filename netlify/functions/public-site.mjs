import app from '../../src/app.js';
import { handleNetlifyRequest } from '../../src/netlify-bridge.js';
export default async (request, context) => handleNetlifyRequest(request, context, app, { role:"web", force404Prefixes:['/admin','/admin-static','/api/admin','/api/auth','/api/media/upload','/media/preview'] });
export const config = { path: ["/","/index.html","/favicon.ico","/api/health","/uploads/*"] };
