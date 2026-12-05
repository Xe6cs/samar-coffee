/* إحصاءات سَمر — مجهولة الهوية: لا كوكيز، لا عناوين IP، لا بيانات شخصية.
   يُرسل: مشاهدة الصفحة، الأقسام التي وصلها الزائر، النقرات المهمة، ومدة البقاء. */
(function () {
  'use strict';
  var cfg = window.SAMAR || {};
  if (!cfg.track || !window.JSON) return;
  try { if (localStorage.getItem('samar_admin') === '1') return; } catch (e) { /* ignore */ }
  if (navigator.doNotTrack === '1' || window.doNotTrack === '1') return;
  if (navigator.webdriver || /bot|crawl|spider|headless|lighthouse/i.test(navigator.userAgent)) return;

  var ENDPOINT = '/api/track';
  var SESSION_IDLE = 30 * 60 * 1000;

  function rid() {
    var s = '';
    try {
      var a = new Uint8Array(12);
      (window.crypto || window.msCrypto).getRandomValues(a);
      for (var i = 0; i < a.length; i++) s += (a[i] % 36).toString(36);
    } catch (e) { s = Math.random().toString(36).slice(2) + Date.now().toString(36); }
    return s.slice(0, 16);
  }
  function store(kind) { try { return window[kind]; } catch (e) { return null; } }
  var ls = store('localStorage'), ss = store('sessionStorage');
  function get(st, k) { try { return st && st.getItem(k); } catch (e) { return null; } }
  function set(st, k, v) { try { if (st) st.setItem(k, v); } catch (e) { /* ignore */ } }

  var newVisitor = 0;
  var vid = get(ls, 'samar_vid');
  if (!vid) { vid = rid(); newVisitor = 1; set(ls, 'samar_vid', vid); }

  var now = Date.now();
  var sid = get(ss, 'samar_sid');
  var last = Number(get(ss, 'samar_last') || 0);
  if (!sid || now - last > SESSION_IDLE) { sid = rid(); set(ss, 'samar_sid', sid); }
  set(ss, 'samar_last', String(now));

  function send(type, data) {
    var p = { t: type, v: vid, s: sid };
    for (var k in data) if (Object.prototype.hasOwnProperty.call(data, k)) p[k] = data[k];
    var body = JSON.stringify(p);
    set(ss, 'samar_last', String(Date.now()));
    try {
      if (navigator.sendBeacon && navigator.sendBeacon(ENDPOINT, new Blob([body], { type: 'text/plain' }))) return;
    } catch (e) { /* fall through */ }
    try { fetch(ENDPOINT, { method: 'POST', body: body, keepalive: true, headers: { 'Content-Type': 'text/plain' } }); } catch (e) { /* ignore */ }
  }

  /* ---- page view ---- */
  var ref = '';
  try { if (document.referrer && new URL(document.referrer).host !== location.host) ref = document.referrer; } catch (e) { /* ignore */ }
  var q = new URLSearchParams(location.search);
  var utm = {};
  ['source', 'medium', 'campaign'].forEach(function (k) { var v = q.get('utm_' + k); if (v) utm[k] = v; });
  var tz = '';
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { /* ignore */ }
  send('pageview', {
    p: location.pathname, r: ref, u: utm, l: navigator.language || '', z: tz,
    w: screen.width, h: screen.height, n: newVisitor
  });

  /* ---- sections reached ---- */
  if ('IntersectionObserver' in window) {
    var seen = {};
    var obs = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        var name = en.target.getAttribute('data-track-section');
        if (seen[name]) return;
        seen[name] = 1;
        send('section', { sec: name });
        obs.unobserve(en.target);
      });
    }, { threshold: 0.35 });
    var secs = document.querySelectorAll('[data-track-section]');
    for (var i = 0; i < secs.length; i++) obs.observe(secs[i]);
  }

  /* ---- clicks ---- */
  function classify(a) {
    var href = a.getAttribute('href') || '';
    if (/maps\.(app\.)?goo\.gl|google\.[a-z.]+\/maps|maps\.google|maps\.apple/i.test(href)) return 'maps';
    if (/instagram\.com|instagr\.am/i.test(href)) return 'instagram';
    if (/wa\.me|whatsapp\.com/i.test(href)) return 'whatsapp';
    if (/^tel:/i.test(href)) return 'phone';
    if (/^mailto:/i.test(href)) return 'email';
    if (/^https?:/i.test(href)) return 'external';
    return null;
  }
  document.addEventListener('click', function (e) {
    var el = e.target.closest ? e.target.closest('a, [data-track]') : null;
    if (!el) return;
    var action = el.tagName === 'A' ? classify(el) : null;
    var declared = el.getAttribute('data-track');
    if (!action) action = declared;
    if (!action) return;
    var label = el.getAttribute('data-track-label') || (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (action === 'external') { try { label = new URL(el.href).hostname; } catch (err) { /* ignore */ } }
    send('click', { a: action, lb: label.slice(0, 120) });
  }, true);

  /* ---- engagement time ---- */
  var active = 0, since = document.visibilityState === 'visible' ? Date.now() : 0, maxScroll = 0;
  function tick() { if (since) { active += Date.now() - since; since = Date.now(); } }
  window.addEventListener('scroll', function () {
    var h = document.documentElement;
    var pct = Math.round((h.scrollTop + window.innerHeight) / Math.max(1, h.scrollHeight) * 100);
    if (pct > maxScroll) maxScroll = Math.min(100, pct);
  }, { passive: true });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') { tick(); since = 0; send('leave', { d: active, sc: maxScroll }); }
    else { since = Date.now(); }
  });
  window.addEventListener('pagehide', function () { tick(); send('leave', { d: active, sc: maxScroll }); });
  setInterval(function () {
    if (document.visibilityState !== 'visible') return;
    tick();
    send('ping', { d: active, sc: maxScroll });
  }, 60000);
})();
