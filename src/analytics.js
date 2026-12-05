/* تتبع الزوار — تخزين الأحداث وتجميعها.
   لا يُخزَّن عنوان IP ولا أي بيانات شخصية: فقط معرّف عشوائي للمتصفح، ونوع الجهاز، والمصدر، والأقسام والنقرات. */
'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

const TZ_OFFSET_MS = 3 * 3600 * 1000; // بغداد UTC+3 (بدون توقيت صيفي)
const DAY = 86400000;
const MAX_LINE = 2000;

let DIR = null;
function init(dir) { DIR = dir; fs.mkdirSync(DIR, { recursive: true }); }

/* ---------- time helpers (Baghdad) ---------- */
function local(ts) { return new Date(ts + TZ_OFFSET_MS); }
function dayKey(ts) { return local(ts).toISOString().slice(0, 10); }
function hourOf(ts) { return local(ts).getUTCHours(); }
function weekdayOf(ts) { return local(ts).getUTCDay(); } // 0 = الأحد
function dayStart(key) { return Date.parse(key + 'T00:00:00Z') - TZ_OFFSET_MS; }

/* ---------- user agent ---------- */
const BOT_RE = /bot|crawl|spider|slurp|facebookexternalhit|embedly|preview|headless|lighthouse|pingdom|monitor|curl|wget|python|node-fetch|axios|go-http|java\/|httpclient|whatsapp\/|telegrambot/i;
function parseUA(ua) {
  ua = String(ua || '');
  let device = 'desktop';
  if (/iPad|Tablet|PlayBook|Silk|Kindle/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) device = 'tablet';
  else if (/Mobi|iPhone|iPod|Android|Windows Phone/i.test(ua)) device = 'mobile';
  let os = 'أخرى';
  if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/CrOS/i.test(ua)) os = 'ChromeOS';
  else if (/Linux/i.test(ua)) os = 'Linux';
  let br = 'أخرى';
  if (/Instagram/i.test(ua)) br = 'متصفح إنستغرام';
  else if (/FBAN|FBAV|FB_IAB/i.test(ua)) br = 'متصفح فيسبوك';
  else if (/Snapchat/i.test(ua)) br = 'متصفح سناب شات';
  else if (/musical_ly|BytedanceWebview|TikTok/i.test(ua)) br = 'متصفح تيك توك';
  else if (/Edg\//i.test(ua)) br = 'Edge';
  else if (/OPR\/|Opera/i.test(ua)) br = 'Opera';
  else if (/SamsungBrowser/i.test(ua)) br = 'Samsung Internet';
  else if (/Firefox|FxiOS/i.test(ua)) br = 'Firefox';
  else if (/Chrome|CriOS/i.test(ua)) br = 'Chrome';
  else if (/Safari/i.test(ua)) br = 'Safari';
  return { device, os, br };
}

/* ---------- source classification ---------- */
const SOURCE_HOSTS = [
  [/(^|\.)instagram\.com$|(^|\.)ig\.me$/, 'إنستغرام'],
  [/(^|\.)google\.[a-z.]+$/, 'Google'],
  [/(^|\.)facebook\.com$|(^|\.)fb\.me$|(^|\.)fb\.com$/, 'فيسبوك'],
  [/(^|\.)whatsapp\.com$|(^|\.)wa\.me$/, 'واتساب'],
  [/(^|\.)tiktok\.com$/, 'تيك توك'],
  [/(^|\.)snapchat\.com$/, 'سناب شات'],
  [/(^|\.)t\.co$|(^|\.)x\.com$|(^|\.)twitter\.com$/, 'X'],
  [/(^|\.)t\.me$|(^|\.)telegram\.(org|me)$/, 'تيليغرام'],
  [/(^|\.)bing\.com$/, 'Bing'],
  [/(^|\.)yahoo\.com$/, 'Yahoo'],
  [/(^|\.)duckduckgo\.com$/, 'DuckDuckGo']
];
const UTM_ALIASES = {
  ig: 'إنستغرام', instagram: 'إنستغرام', insta: 'إنستغرام', fb: 'فيسبوك', facebook: 'فيسبوك',
  wa: 'واتساب', whatsapp: 'واتساب', tiktok: 'تيك توك', snap: 'سناب شات', snapchat: 'سناب شات',
  google: 'Google', qr: 'رمز QR', 'qr-code': 'رمز QR', qrcode: 'رمز QR', menu: 'رمز QR'
};
function classifySource(e) {
  if (e.us) { const k = String(e.us).toLowerCase(); return UTM_ALIASES[k] || e.us; }
  if (e.rf) {
    for (const [re, name] of SOURCE_HOSTS) if (re.test(e.rf)) return name;
    return e.rf;
  }
  if (e.br === 'متصفح إنستغرام') return 'إنستغرام';
  if (e.br === 'متصفح فيسبوك') return 'فيسبوك';
  if (e.br === 'متصفح سناب شات') return 'سناب شات';
  if (e.br === 'متصفح تيك توك') return 'تيك توك';
  return 'مباشر';
}

/* ---------- ingest ---------- */
const TYPES = new Set(['pageview', 'section', 'click', 'ping', 'leave']);
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : undefined);
const num = (v, max) => { const n = Number(v); return isFinite(n) && n >= 0 ? Math.min(Math.round(n), max) : undefined; };
const idOk = v => typeof v === 'string' && /^[a-z0-9]{8,40}$/i.test(v);

let queue = Promise.resolve();
function append(key, line) {
  queue = queue.then(() => fsp.appendFile(path.join(DIR, key + '.ndjson'), line + '\n')).catch(err => console.error('analytics write failed:', err.message));
  return queue;
}

function ingest(raw, ua) {
  if (BOT_RE.test(ua || '')) return false;
  let d;
  try { d = JSON.parse(raw); } catch (e) { return false; }
  if (!d || !TYPES.has(d.t) || !idOk(d.v) || !idOk(d.s)) return false;
  const ts = Date.now();
  const u = parseUA(ua);
  const e = { ts, t: d.t, v: d.v, s: d.s, dv: u.device, os: u.os, br: u.br };
  if (d.t === 'pageview') {
    e.p = str(d.p, 200) || '/';
    if (typeof d.r === 'string' && d.r) {
      try { e.rf = new URL(d.r).hostname.replace(/^www\./, '').slice(0, 100); } catch (err) { /* ignore */ }
    }
    if (d.u && typeof d.u === 'object') {
      e.us = str(d.u.source, 60); e.um = str(d.u.medium, 60); e.uc = str(d.u.campaign, 80);
    }
    e.l = str(d.l, 20); e.z = str(d.z, 50);
    e.w = num(d.w, 10000); e.h = num(d.h, 10000);
    if (d.n === 1) e.nv = 1;
  } else if (d.t === 'section') {
    e.sec = str(d.sec, 40);
    if (!e.sec) return false;
  } else if (d.t === 'click') {
    e.a = str(d.a, 40); e.lb = str(d.lb, 120);
    if (!e.a) return false;
  } else {
    e.d = num(d.d, 4 * 3600 * 1000); e.sc = num(d.sc, 100);
  }
  for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
  const line = JSON.stringify(e);
  if (line.length > MAX_LINE) return false;
  append(dayKey(ts), line);
  return true;
}

/* ---------- read ---------- */
async function readDay(key) {
  try {
    const txt = await fsp.readFile(path.join(DIR, key + '.ndjson'), 'utf8');
    const out = [];
    for (const line of txt.split('\n')) {
      if (!line) continue;
      try { out.push(JSON.parse(line)); } catch (e) { /* skip */ }
    }
    return out;
  } catch (e) { return []; }
}
async function readDays(keys) {
  const all = await Promise.all(keys.map(readDay));
  return [].concat(...all).sort((a, b) => a.ts - b.ts);
}
function rangeKeys(days, endTs) {
  const keys = [];
  for (let i = days - 1; i >= 0; i--) keys.push(dayKey(endTs - i * DAY));
  return keys;
}

/* ---------- sessions ---------- */
function buildSessions(events) {
  const map = new Map();
  for (const e of events) {
    let s = map.get(e.s);
    if (!s) {
      s = { sid: e.s, vid: e.v, start: e.ts, end: e.ts, pv: 0, dur: 0, sc: 0, sections: new Set(), actions: [],
        dv: e.dv, os: e.os, br: e.br, src: null, lang: '', tz: '', nv: false, w: 0 };
      map.set(e.s, s);
    }
    s.end = Math.max(s.end, e.ts);
    if (e.t === 'pageview') {
      s.pv++;
      if (!s.src) { s.src = classifySource(e); s.lang = e.l || ''; s.tz = e.z || ''; s.w = e.w || 0; }
      if (e.nv) s.nv = true;
    } else if (e.t === 'section') s.sections.add(e.sec);
    else if (e.t === 'click') s.actions.push({ a: e.a, lb: e.lb || '', ts: e.ts });
    else { if (e.d) s.dur = Math.max(s.dur, e.d); if (e.sc) s.sc = Math.max(s.sc, e.sc); }
  }
  for (const s of map.values()) {
    if (!s.src) s.src = classifySource({ br: s.br });
    s.seconds = Math.min(7200, Math.round(Math.max(s.dur, s.end - s.start) / 1000));
  }
  return [...map.values()].sort((a, b) => a.start - b.start);
}

function countBy(items, fn) {
  const m = new Map();
  for (const it of items) { const k = fn(it); if (k == null || k === '') continue; m.set(k, (m.get(k) || 0) + 1); }
  return [...m.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
}

function kpis(sessions) {
  const visitors = new Set(sessions.map(s => s.vid)).size;
  const n = sessions.length;
  const pageviews = sessions.reduce((a, s) => a + s.pv, 0);
  const avgSeconds = n ? Math.round(sessions.reduce((a, s) => a + s.seconds, 0) / n) : 0;
  const has = a => sessions.filter(s => s.actions.some(x => x.a === a)).length;
  const contact = sessions.filter(s => s.actions.some(x => ['instagram', 'whatsapp', 'phone', 'email', 'social'].includes(x.a))).length;
  const engaged = sessions.filter(s => s.seconds >= 10 || s.sections.size >= 3).length;
  const newVisitors = new Set(sessions.filter(s => s.nv).map(s => s.vid)).size;
  return { visitors, sessions: n, pageviews, avgSeconds, maps: has('maps'), contact,
    engagedRate: n ? Math.round(engaged / n * 100) : 0, newVisitors, returning: Math.max(0, visitors - newVisitors) };
}

const ACTION_NAMES = {
  maps: 'فتح خرائط Google (الاتجاهات)', instagram: 'فتح إنستغرام', whatsapp: 'فتح واتساب', phone: 'اتصال هاتفي',
  email: 'إرسال بريد', social: 'أيقونات التواصل', 'menu-tab': 'تصفح تبويب في المنيو', gallery: 'فتح صورة في المعرض',
  cta: 'زر في الصفحة', nav: 'رابط في القائمة', external: 'رابط خارجي'
};

async function aggregate(range, sectionOrder) {
  const now = Date.now();
  const days = { today: 1, '7d': 7, '30d': 30, '90d': 90 }[range] || 7;
  const keys = rangeKeys(days, now);
  const prevKeys = rangeKeys(days, now - days * DAY);
  const [events, prevEvents] = await Promise.all([readDays(keys), readDays(prevKeys)]);
  const sessions = buildSessions(events);
  const prevSessions = buildSessions(prevEvents);

  // time series
  let buckets;
  if (days === 1) {
    const curHour = hourOf(now);
    buckets = Array.from({ length: curHour + 1 }, (_, h) => ({ key: String(h), label: String(h).padStart(2, '0') + ':00', visitors: new Set(), sessions: 0, pageviews: 0 }));
    for (const s of sessions) { const b = buckets[hourOf(s.start)]; if (b) { b.visitors.add(s.vid); b.sessions++; b.pageviews += s.pv; } }
  } else {
    const idx = new Map(keys.map((k, i) => [k, i]));
    buckets = keys.map(k => ({ key: k, label: k, visitors: new Set(), sessions: 0, pageviews: 0 }));
    for (const s of sessions) { const b = buckets[idx.get(dayKey(s.start))]; if (b) { b.visitors.add(s.vid); b.sessions++; b.pageviews += s.pv; } }
  }
  const series = buckets.map(b => ({ key: b.key, label: b.label, visitors: b.visitors.size, sessions: b.sessions, pageviews: b.pageviews }));

  const hours = Array.from({ length: 24 }, (_, h) => ({ label: String(h), value: 0 }));
  const weekdays = Array.from({ length: 7 }, (_, d) => ({ label: String(d), value: 0 }));
  for (const s of sessions) { hours[hourOf(s.start)].value++; weekdays[weekdayOf(s.start)].value++; }

  const n = sessions.length || 1;
  const order = (sectionOrder || []).filter(id => id !== 'marquee');
  const sections = order.map(id => ({ id, value: sessions.filter(s => s.sections.has(id)).length }))
    .map(x => ({ id: x.id, value: x.value, pct: Math.round(x.value / n * 100) }));

  const allActions = [].concat(...sessions.map(s => s.actions));
  const actions = countBy(allActions, a => a.a).map(x => ({ id: x.label, label: ACTION_NAMES[x.label] || x.label, value: x.value }));
  const labelsOf = a => countBy(allActions.filter(x => x.a === a), x => x.lb).slice(0, 12);

  const active = buildSessions(await readDay(dayKey(now))).filter(s => now - s.end < 5 * 60 * 1000);

  const recent = sessions.slice(-60).reverse().map(s => ({
    start: s.start, seconds: s.seconds, pv: s.pv, src: s.src, dv: s.dv, os: s.os, br: s.br, lang: s.lang,
    nv: s.nv, sections: [...s.sections], actions: s.actions.map(a => ({ a: a.a, lb: a.lb }))
  }));

  return {
    range, days, generatedAt: now, timeZone: 'Asia/Baghdad',
    kpis: kpis(sessions), prev: kpis(prevSessions),
    series, hours, weekdays, sections,
    sources: countBy(sessions, s => s.src).slice(0, 10),
    devices: countBy(sessions, s => s.dv),
    browsers: countBy(sessions, s => s.br).slice(0, 8),
    os: countBy(sessions, s => s.os).slice(0, 8),
    languages: countBy(sessions, s => (s.lang || '').split('-')[0] || null).slice(0, 6),
    actions,
    menuTabs: labelsOf('menu-tab'),
    galleryTop: labelsOf('gallery'),
    ctas: labelsOf('cta'),
    active: { count: active.length, visitors: active.map(s => ({ dv: s.dv, src: s.src, last: [...s.sections].pop() || 'hero', since: s.start })) },
    recent
  };
}

async function exportCsv(range) {
  const days = { today: 1, '7d': 7, '30d': 30, '90d': 90 }[range] || 30;
  const sessions = buildSessions(await readDays(rangeKeys(days, Date.now())));
  const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const rows = [['وقت البدء (بغداد)', 'المدة (ثانية)', 'مشاهدات', 'المصدر', 'الجهاز', 'النظام', 'المتصفح', 'اللغة', 'زائر جديد', 'الأقسام', 'النقرات'].map(q).join(',')];
  for (const s of sessions) {
    rows.push([local(s.start).toISOString().replace('T', ' ').slice(0, 19), s.seconds, s.pv, s.src, s.dv, s.os, s.br, s.lang,
      s.nv ? 'نعم' : 'لا', [...s.sections].join(' | '), s.actions.map(a => a.a + (a.lb ? ':' + a.lb : '')).join(' | ')].map(q).join(','));
  }
  return '﻿' + rows.join('\r\n');
}

async function clearAll() {
  await queue;
  const files = await fsp.readdir(DIR);
  await Promise.all(files.filter(f => f.endsWith('.ndjson')).map(f => fsp.unlink(path.join(DIR, f))));
}

module.exports = { init, ingest, aggregate, exportCsv, clearAll, dayStart };
