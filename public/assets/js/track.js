/* Counts public page impressions, section reaches and categorized clicks. */
(function () {
  'use strict';
  var cfg = window.SAMAR || {};
  var page = location.pathname;
  if (!cfg.track || window.top !== window.self || (page !== '/' && page !== '/index.html')) return;
  if (!window.fetch || !window.crypto || !window.crypto.getRandomValues) return;
  try { if (localStorage.getItem('samar_admin') === '1') return; } catch (_) { /* storage can be disabled */ }
  if (navigator.doNotTrack === '1' || window.doNotTrack === '1' || navigator.globalPrivacyControl === true) return;
  if (navigator.webdriver || /bot|crawl|spider|headless|lighthouse/i.test(navigator.userAgent)) return;

  function eventId() {
    var bytes = window.crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    var hex = Array.from(bytes, function (n) { return n.toString(16).padStart(2, '0'); }).join('');
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
  }

  var queue = [];
  var flushTimer = null;
  var flushing = false;

  function scheduleFlush() {
    if (flushTimer) return;
    flushTimer = setTimeout(function () { flushTimer = null; flush(); }, 1500);
  }

  async function postBatch(batch) {
    for (var attempt = 0; attempt < 2; attempt++) {
      var controller = window.AbortController ? new AbortController() : null;
      var timeout = controller && setTimeout(function () { controller.abort(); }, 3500);
      try {
        var result = await fetch('/api/track', {
          method: 'POST', body: JSON.stringify({ events: batch }), keepalive: true, mode: 'same-origin', credentials: 'omit',
          referrer: location.origin + page, referrerPolicy: 'same-origin',
          headers: { 'Content-Type': 'application/json' }, signal: controller ? controller.signal : undefined
        });
        if (result.status === 204) return;
        if (result.status === 200) {
          var receipt = await result.json();
          if (receipt.ok) return;
          if (Array.isArray(receipt.results) && receipt.results.length === batch.length) {
            batch = batch.filter(function (_, i) { return receipt.results[i].retryable === true; });
            if (!batch.length) return;
          }
        } else if (result.status !== 429 && result.status < 500) return;
      } catch (_) { /* Activity must not affect the menu or link navigation. */ }
      finally { clearTimeout(timeout); }
      if (!attempt) await new Promise(function (resolve) { setTimeout(resolve, 600); });
    }
  }

  async function flush() {
    if (flushing || !queue.length) return;
    flushing = true;
    var batch = queue.splice(0, 20);
    try {
      await postBatch(batch);
    } finally {
      flushing = false;
      if (queue.length) scheduleFlush();
    }
  }

  function send(type, detail) {
    // Preserve one event ID per logical event; retries reuse same body.
    if (queue.length >= 40) return;
    queue.push(Object.assign({ id: eventId(), type: type }, detail || {}));
    if (type === 'pageview') { flush(); return; }
    if (queue.length >= 8) { flush(); return; }
    scheduleFlush();
  }

  function flushOnLeave() {
    if (!queue.length) return;
    var batch = queue.splice(0, 20);
    var body = JSON.stringify({ events: batch });
    try {
      if (navigator.sendBeacon) {
        var blob = new Blob([body], { type: 'application/json' });
        if (navigator.sendBeacon('/api/track', blob)) return;
      }
    } catch (_) { /* fall through */ }
    // fallback keepalive fetch
    try { fetch('/api/track', { method: 'POST', body: body, keepalive: true, mode: 'same-origin', credentials: 'omit', headers: { 'Content-Type': 'application/json' } }); } catch (_) {}
  }

  var referrerHost;
  try {
    var from = new URL(document.referrer);
    if (from.origin !== location.origin && /^https?:$/.test(from.protocol)) referrerHost = from.hostname;
  } catch (_) { /* opening without a referrer is normal */ }
  var utm = (new URLSearchParams(location.search).get('utm_source') || '').trim().toLowerCase();
  var knownUtm = /^(qr|qr-code|qrcode|menu|ig|insta|instagram|fb|facebook|wa|whatsapp|snap|snapchat|tiktok|google|x|twitter|telegram|bing|yahoo|duckduckgo)$/;
  send('pageview', { referrerHost: referrerHost, utm: knownUtm.test(utm) ? utm : undefined });

  if ('IntersectionObserver' in window) {
    var seen = new Set();
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        observer.unobserve(entry.target);
        var section = entry.target.getAttribute('data-track-section');
        if (seen.has(section)) return;
        seen.add(section);
        send('section', { target: section });
      });
    });
    document.querySelectorAll('[data-track-section]').forEach(function (node) { observer.observe(node); });
  }

  function actionFor(element) {
    var declared = element.getAttribute('data-track');
    if (element.tagName !== 'A') return declared;
    var href = element.getAttribute('href') || '';
    if (/^tel:/i.test(href)) return 'phone';
    if (/^mailto:/i.test(href)) return 'email';
    try {
      var url = new URL(href);
      var host = url.hostname.toLowerCase();
      if (/^(maps(?:.app)?.goo.gl|goo.gl|maps.apple.com|maps.google.[a-z.]+)$/.test(host) ||
          (/(^|\.)google.[a-z.]+$/.test(host) && /^\/maps(?:\/|$)/.test(url.pathname))) return 'maps';
      if (/(^|\.)(instagram\.com|instagr\.am)$/.test(host)) return 'instagram';
      if (/(^|\.)(whatsapp\.com|wa\.me)$/.test(host)) return 'whatsapp';
      if (/^https?:$/.test(url.protocol)) return declared || 'external';
    } catch (_) { /* in-page navigation is represented by its declared category */ }
    return declared;
  }
  document.addEventListener('click', function (event) {
    var element = event.target.closest ? event.target.closest('a, [data-track]') : null;
    if (!element) return;
    var action = actionFor(element);
    if (action) send('click', { target: action });
  }, true);

  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') flushOnLeave(); });
  window.addEventListener('pagehide', flushOnLeave);
})();
