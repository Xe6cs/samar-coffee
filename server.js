'use strict';
const http = require('http');
const app = require('./src/app');

const PORT = Number(process.env.PORT) || 3000;
const server = http.createServer((req, res) => {
  app.handle(req, res).catch(err => app.handleError(req, res, err));
});

server.on('error', err => {
  if (err.code === 'EADDRINUSE') console.error(`\n✗ المنفذ ${PORT} مستخدم. أغلق النسخة الأخرى أو شغّل: set PORT=3001 && node server.js\n`);
  else console.error(err);
  process.exit(1);
});

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log('Shutting down (' + signal + ')…');
  const timer = setTimeout(() => process.exit(1), 10000);
  timer.unref();
  server.close(async () => {
    try { await app.close(); } catch (e) { /* ignore */ }
    clearTimeout(timer);
    process.exit(0);
  });
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

app.startServer(server, PORT).catch(err => {
  console.error('✗ فشل بدء التشغيل:', app.isRestrictedDb() ? (err.code || 'connection_or_configuration_error') : err.message);
  process.exit(1);
});
