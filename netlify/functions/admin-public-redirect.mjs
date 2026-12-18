import app from '../../src/app.js';
import { handleNetlifyRequest } from '../../src/netlify-bridge.js';
export default async (request, context) => handleNetlifyRequest(request, context, app, { role:"admin" });
export const config = { path: ["/","/index.html"] };
