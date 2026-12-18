/* سَمر | Samar — site interactions */
(function () {
  'use strict';

  /* أوقات العمل تأتي من لوحة التحكم (window.SAMAR.hours) */
  var HOURS = Object.assign({
    open: '08:00', close: '00:00', label: '', short: '', closedDays: [], timeZone: 'Asia/Baghdad'
  }, (window.SAMAR && window.SAMAR.hours) || {});

  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- Header state ---------- */
  var header = document.querySelector('.site-header');
  function onScroll() { header.classList.toggle('is-scrolled', window.scrollY > 24); }
  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });

  /* ---------- Mobile nav ---------- */
  var toggle = document.querySelector('.nav-toggle');
  var nav = document.getElementById('main-nav');
  function setNav(open) {
    document.body.classList.toggle('nav-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'إغلاق القائمة' : 'فتح القائمة');
  }
  toggle.addEventListener('click', function () { setNav(!document.body.classList.contains('nav-open')); });
  nav.addEventListener('click', function (e) { if (e.target.closest('a')) setNav(false); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && document.body.classList.contains('nav-open')) { setNav(false); toggle.focus(); } });

  /* ---------- Active nav link ---------- */
  var navLinks = Array.prototype.slice.call(document.querySelectorAll('.main-nav ul a'));
  var sections = navLinks.map(function (a) {
    var h = a.getAttribute('href') || '';
    if (!/^#[\w-]+$/.test(h)) return null;
    return document.getElementById(h.slice(1));
  }).filter(Boolean);
  if ('IntersectionObserver' in window) {
    var navObs = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        navLinks.forEach(function (a) { a.classList.toggle('is-active', a.getAttribute('href') === '#' + entry.target.id); });
      });
    }, { rootMargin: '-45% 0px -50% 0px' });
    sections.forEach(function (s) { navObs.observe(s); });
  }

  /* ---------- Reveal on scroll ---------- */
  var reveals = document.querySelectorAll('.reveal');
  if (!('IntersectionObserver' in window) || reduceMotion) {
    reveals.forEach(function (el) { el.classList.add('is-visible'); });
  } else {
    var revealObs = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        var el = entry.target;
        var siblings = Array.prototype.slice.call(el.parentElement.children).filter(function (c) { return c.classList.contains('reveal'); });
        el.style.transitionDelay = Math.min(siblings.indexOf(el), 5) * 80 + 'ms';
        el.classList.add('is-visible');
        revealObs.unobserve(el);
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
    reveals.forEach(function (el) { revealObs.observe(el); });
  }

  /* ---------- Menu tabs ---------- */
  var tabs = Array.prototype.slice.call(document.querySelectorAll('.menu-tabs [role="tab"]'));
  function selectTab(tab, focus) {
    tabs.forEach(function (t) {
      var selected = t === tab;
      t.setAttribute('aria-selected', String(selected));
      t.tabIndex = selected ? 0 : -1;
      document.getElementById(t.getAttribute('aria-controls')).hidden = !selected;
    });
    if (focus) tab.focus();
  }
  tabs.forEach(function (tab, i) {
    tab.addEventListener('click', function () { selectTab(tab); });
    tab.addEventListener('keydown', function (e) {
      // RTL: ArrowLeft moves forward, ArrowRight moves back
      var next = null;
      if (e.key === 'ArrowLeft') next = tabs[(i + 1) % tabs.length];
      else if (e.key === 'ArrowRight') next = tabs[(i - 1 + tabs.length) % tabs.length];
      else if (e.key === 'Home') next = tabs[0];
      else if (e.key === 'End') next = tabs[tabs.length - 1];
      if (next) { e.preventDefault(); selectTab(next, true); }
    });
  });

  /* ---------- Quotes rotator ---------- */
  var quotes = Array.prototype.slice.call(document.querySelectorAll('[data-quotes] .quote'));
  var dotsWrap = document.querySelector('.quote-dots');
  var qIndex = 0, qTimer = null;
  var dots = !dotsWrap || quotes.length < 2 ? [] : quotes.map(function (_, i) {
    var b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-label', 'التعليق ' + (i + 1));
    b.setAttribute('aria-pressed', String(i === 0));
    b.addEventListener('click', function () { showQuote(i); restartQuotes(); });
    dotsWrap.appendChild(b);
    return b;
  });
  function showQuote(i) {
    qIndex = i;
    quotes.forEach(function (q, k) { q.classList.toggle('is-active', k === i); q.setAttribute('aria-hidden', String(k !== i)); });
    dots.forEach(function (d, k) { d.setAttribute('aria-pressed', String(k === i)); });
  }
  function restartQuotes() {
    clearInterval(qTimer);
    if (!reduceMotion && quotes.length > 1) qTimer = setInterval(function () { showQuote((qIndex + 1) % quotes.length); }, 5200);
  }
  if (quotes.length) { showQuote(0); restartQuotes(); }

  /* ---------- Lightbox ---------- */
  var tiles = Array.prototype.slice.call(document.querySelectorAll('.tile[data-full]'));
  var lb = document.querySelector('.lightbox');
  var lbImg = lb.querySelector('.lb-img');
  var lbIndex = 0, lastFocus = null;
  function openLb(i) {
    lbIndex = (i + tiles.length) % tiles.length;
    var img = tiles[lbIndex].querySelector('img');
    lbImg.src = tiles[lbIndex].getAttribute('data-full');
    lbImg.alt = img ? img.alt : '';
    if (lb.hidden) { lastFocus = document.activeElement; lb.hidden = false; document.body.style.overflow = 'hidden'; lb.querySelector('.lb-close').focus(); }
  }
  function closeLb() { lb.hidden = true; document.body.style.overflow = ''; if (lastFocus) lastFocus.focus(); }
  tiles.forEach(function (t, i) { t.addEventListener('click', function () { openLb(i); }); });
  lb.querySelector('.lb-close').addEventListener('click', closeLb);
  lb.querySelector('.lb-prev').addEventListener('click', function () { openLb(lbIndex - 1); });
  lb.querySelector('.lb-next').addEventListener('click', function () { openLb(lbIndex + 1); });
  lb.addEventListener('click', function (e) { if (e.target === lb) closeLb(); });
  document.addEventListener('keydown', function (e) {
    if (lb.hidden) return;
    if (e.key === 'Escape') closeLb();
    else if (e.key === 'ArrowLeft') openLb(lbIndex + 1);
    else if (e.key === 'ArrowRight') openLb(lbIndex - 1);
    else if (e.key === 'Tab') {
      var f = Array.prototype.slice.call(lb.querySelectorAll('button'));
      var idx = f.indexOf(document.activeElement);
      e.preventDefault();
      f[(idx + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
    }
  });

  /* ---------- Opening hours / open-now ---------- */
  function toMinutes(hhmm) { var p = String(hhmm || '0:0').split(':'); return (+p[0] || 0) * 60 + (+p[1] || 0); }
  var WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  function nowParts() {
    try {
      var parts = new Intl.DateTimeFormat('en-GB', { timeZone: HOURS.timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date());
      var h = 0, m = 0, d = 0;
      parts.forEach(function (p) { if (p.type === 'hour') h = +p.value % 24; if (p.type === 'minute') m = +p.value; if (p.type === 'weekday') d = WD[p.value] || 0; });
      return { min: h * 60 + m, day: d };
    } catch (err) { var x = new Date(); return { min: x.getHours() * 60 + x.getMinutes(), day: x.getDay() }; }
  }
  function isOpen() {
    var o = toMinutes(HOURS.open), c = toMinutes(HOURS.close), n = nowParts();
    var closed = (HOURS.closedDays || []).map(Number);
    var openDay = function (d) { return closed.indexOf(d) === -1; };
    if (c <= o) { // closes after midnight
      if (n.min >= o) return openDay(n.day);
      if (n.min < c) return openDay((n.day + 6) % 7);
      return false;
    }
    return openDay(n.day) && n.min >= o && n.min < c;
  }
  function renderHours() {
    var open = isOpen();
    document.querySelectorAll('[data-hours-full]').forEach(function (el) { if (HOURS.label) el.textContent = HOURS.label; });
    document.querySelectorAll('[data-hours-short]').forEach(function (el) { if (HOURS.short) el.textContent = HOURS.short; });
    document.querySelectorAll('[data-open-status]').forEach(function (el) { el.textContent = open ? 'مفتوح الآن' : 'مغلق الآن'; });
    document.querySelectorAll('[data-open-pill]').forEach(function (el) {
      el.textContent = open ? 'مفتوح الآن' : 'مغلق الآن';
      el.classList.toggle('open', open);
      el.classList.toggle('closed', !open);
    });
  }
  renderHours();
  setInterval(renderHours, 60000);

  /* ---------- Year ---------- */
  document.querySelectorAll('[data-year]').forEach(function (el) { el.textContent = new Date().getFullYear(); });
})();
