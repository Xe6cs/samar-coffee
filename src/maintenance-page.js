/* Standalone maintenance / temporary-unavailable page.
   It is deliberately self-contained: inline CSS only, no images, fonts, CSS
   files, scripts or other external resources. The owner message is rendered
   as escaped text, never as markup. */
'use strict';

function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
}

function renderMaintenancePage(options) {
  const opts = options || {};
  const message = escapeHtml(opts.message || '');
  const title = escapeHtml(opts.title || 'الموقع تحت الصيانة');
  const kind = opts.kind === 'unavailable' ? 'unavailable' : 'maintenance';
  const note = opts.note ? `<p class="note">${escapeHtml(opts.note)}</p>` : '';
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <meta name="color-scheme" content="dark">
  <title>${title} | سَمر</title>
  <style>
    :root{color-scheme:dark}
    *{box-sizing:border-box}
    html,body{height:100%}
    body{margin:0;background:radial-gradient(circle at 50% 0,#223a63 0,#132542 48%,#0b1729 100%);color:#f4efe4;
      font-family:"Segoe UI",Tahoma,"Noto Sans Arabic",Arial,sans-serif;display:flex;align-items:center;justify-content:center;padding:24px}
    main{width:100%;max-width:560px;text-align:center;background:rgba(12,25,44,.72);border:1px solid rgba(214,167,96,.34);
      border-radius:22px;padding:clamp(28px,6vw,52px);box-shadow:0 24px 70px rgba(0,0,0,.38)}
    .mark{width:58px;height:58px;margin:0 auto 20px;border-radius:50%;border:2px solid #d6a760;display:grid;place-items:center;
      color:#d6a760;font-size:26px;line-height:1}
    .brand{font-size:1.05rem;letter-spacing:.14em;color:#d6a760;margin:0 0 10px}
    h1{font-size:clamp(1.45rem,4vw,2rem);line-height:1.4;margin:0 0 14px;font-weight:600}
    .message{font-size:clamp(1rem,2.6vw,1.16rem);line-height:1.95;color:#f4efe4;margin:0;white-space:pre-line;overflow-wrap:anywhere}
    .note{margin:18px 0 0;font-size:.9rem;line-height:1.8;color:#b9c4d6}
    .bar{width:64px;height:3px;border-radius:2px;background:#d6a760;margin:24px auto 0;opacity:.7}
    .unavailable h1{color:#ffd8a8}
  </style>
</head>
<body>
  <main class="${kind}" data-state="${kind}">
    <div class="mark" aria-hidden="true">☾</div>
    <p class="brand">سَمر | SAMAR</p>
    <h1>${title}</h1>
    <p class="message">${message}</p>
    ${note}
    <div class="bar" aria-hidden="true"></div>
  </main>
</body>
</html>`;
}

module.exports = { renderMaintenancePage, escapeHtml };
