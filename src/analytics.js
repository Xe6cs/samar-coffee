/* Public activity counters. Each new row represents one event, with an
   event-only id for deduplication and an hourly timestamp in both modes. */
'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const TIME_ZONE = 'Asia/Baghdad';
const HOUR = 3600000;
const DAY = 24 * HOUR;
const BAGHDAD_OFFSET = 3 * HOUR; // Baghdad has used UTC+3 year-round since 2007.
const local = ts => new Date(ts + BAGHDAD_OFFSET);
const dayKey = ts => local(ts).toISOString().slice(0, 10);
const hourStart = ts => Math.floor(ts / HOUR) * HOUR;
const dayStart = ts => Math.floor((ts + BAGHDAD_OFFSET) / DAY) * DAY - BAGHDAD_OFFSET;
const RANGES = new Map([['today', 1], ['7d', 7], ['30d', 30], ['90d', 90]]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DAY_FILE = /^\d{4}-\d{2}-\d{2}\.ndjson$/;
const BOT = /bot|crawl|spider|slurp|facebookexternalhit|embedly|preview|headless|lighthouse|pingdom|monitor|curl|wget|python|node-fetch|axios|go-http|java\/|httpclient|whatsapp\//i;

const SOURCES = {
  direct: 'مباشر', qr: 'رمز QR', instagram: 'إنستغرام', google: 'Google',
  facebook: 'فيسبوك', whatsapp: 'واتساب', tiktok: 'تيك توك', snapchat: 'سناب شات',
  x: 'X', telegram: 'تيليغرام', bing: 'Bing', yahoo: 'Yahoo', duckduckgo: 'DuckDuckGo', other: 'إحالة أخرى'
};
const DEVICES = { desktop: 'كمبيوتر', mobile: 'جوال', tablet: 'تابلت' };
const ACTIONS = {
  maps: 'الاتجاهات والخرائط', instagram: 'إنستغرام', whatsapp: 'واتساب', phone: 'اتصال هاتفي',
  email: 'بريد إلكتروني', social: 'أيقونات التواصل', 'menu-tab': 'تبويبات المنيو',
  gallery: 'فتح صورة في المعرض', cta: 'أزرار الصفحة', nav: 'روابط التنقل', external: 'روابط خارجية أخرى'
};
const SECTIONS = new Set(['hero', 'story', 'signatures', 'menu', 'craft', 'voices', 'gallery', 'visit']);
const CONTACT = new Set(['instagram', 'whatsapp', 'phone', 'email', 'social']);
const UTM_ALIASES = new Map(Object.entries({
  ig: 'instagram', insta: 'instagram', fb: 'facebook', wa: 'whatsapp', snap: 'snapchat',
  twitter: 'x', 'qr-code': 'qr', qrcode: 'qr', menu: 'qr'
}));
const SOURCE_HOSTS = [
  [/(^|\.)instagram\.com$|(^|\.)ig\.me$/, 'instagram'],
  [/(^|\.)google\.[a-z.]+$/, 'google'],
  [/(^|\.)(facebook\.com|fb\.me|fb\.com)$/, 'facebook'],
  [/(^|\.)(whatsapp\.com|wa\.me)$/, 'whatsapp'],
  [/(^|\.)tiktok\.com$/, 'tiktok'],
  [/(^|\.)snapchat\.com$/, 'snapchat'],
  [/(^|\.)(t\.co|x\.com|twitter\.com)$/, 'x'],
  [/(^|\.)(t\.me|telegram\.(org|me))$/, 'telegram'],
  [/(^|\.)bing\.com$/, 'bing'],
  [/(^|\.)yahoo\.com$/, 'yahoo'],
  [/(^|\.)duckduckgo\.com$/, 'duckduckgo']
];
const APP_SOURCES = [
  [/Instagram/i, 'instagram'], [/FBAN|FBAV|FB_IAB|متصفح فيسبوك/i, 'facebook'],
  [/Snapchat|متصفح سناب شات/i, 'snapchat'], [/musical_ly|BytedanceWebview|TikTok|متصفح تيك توك/i, 'tiktok'],
  [/متصفح إنستغرام/, 'instagram']
];

function sourceOf(utm, host, ua) {
  if (typeof utm === 'string') {
    const key = utm.trim().toLowerCase();
    if (Object.hasOwn(SOURCES, key)) return key;
    if (UTM_ALIASES.has(key)) return UTM_ALIASES.get(key);
  }
  if (typeof host === 'string' && /^[a-z0-9.-]{1,253}$/i.test(host)) {
    return SOURCE_HOSTS.find(([pattern]) => pattern.test(host.toLowerCase()))?.[1] || 'other';
  }
  return APP_SOURCES.find(([pattern]) => pattern.test(ua))?.[1] || 'direct';
}

function deviceOf(ua) {
  if (/iPad|Tablet|PlayBook|Silk|Kindle/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) return 'tablet';
  return /Mobi|iPhone|iPod|Android|Windows Phone/i.test(ua) ? 'mobile' : 'desktop';
}

function project(event, hour) {
  if (event.type === 'pageview') {
    return {
      hour, type: event.type,
      source: typeof event.source === 'string' && Object.hasOwn(SOURCES, event.source) ? event.source : 'other',
      device: typeof event.device === 'string' && Object.hasOwn(DEVICES, event.device) ? event.device : 'desktop'
    };
  }
  if (typeof event.target !== 'string') return null;
  if ((event.type === 'section' && SECTIONS.has(event.target)) ||
      (event.type === 'click' && Object.hasOwn(ACTIONS, event.target))) {
    return { hour, type: event.type, target: event.target };
  }
  return null;
}

function fromFile(row) {
  if (!row || typeof row !== 'object') return null;
  if (typeof row.id === 'string' && UUID.test(row.id) && Number.isSafeInteger(row.hour)) {
    const result = project(row, hourStart(row.hour));
    return result && { id: row.id.toLowerCase(), ...result };
  }
  // File mode projects old rows in place. Session IDs, free text, old
  // browser attributes, timings and scroll events never leave this reader.
  if (!Number.isSafeInteger(row.ts)) return null;
  return project({
    type: row.t, target: row.t === 'section' ? row.sec : row.a,
    device: row.dv, source: sourceOf(row.us, row.rf, row.br || '')
  }, hourStart(row.ts));
}

function databaseStore(db) {
  return {
    async write(event) {
      await db.query(
        `insert into analytics_events (event_id, hour_start, event_type, source, device, target)
         values ($1, $2, $3, $4, $5, $6) on conflict do nothing`,
        [event.id, new Date(event.hour), event.type, event.source ?? null, event.device ?? null, event.target ?? null]
      );
    },
    async read(from, to) {
      const { rows } = await db.query(
        `select date_trunc('hour', hour_start, 'Asia/Baghdad') as bucket,
                event_type as type, source, device, target, count(*) as total
           from analytics_events
          where hour_start >= $1 and hour_start <= $2
          group by 1, 2, 3, 4, 5`,
        [new Date(from), new Date(to)]
      );
      return rows.map(row => ({
        hour: row.bucket.getTime(), type: row.type, source: row.source,
        device: row.device, target: row.target, total: Number(row.total)
      }));
    },
    async clear() { await db.query('delete from analytics_events'); }
  };
}

function fileStore(dir) {
  let queue = Promise.resolve();
  let knownIds;

  function serialize(work) {
    const result = queue.then(work);
    queue = result.catch(() => {});
    return result;
  }

  async function files() {
    try { return (await fs.readdir(dir, { withFileTypes: true })).filter(f => f.isFile() && DAY_FILE.test(f.name)).map(f => f.name); }
    catch (err) { if (err.code === 'ENOENT') return []; throw err; }
  }

  async function readFile(name) {
    let text;
    try { text = await fs.readFile(path.join(dir, name), 'utf8'); }
    catch (err) {
      if (err.code === 'ENOENT' || err.code === 'ENOTDIR') {
        // A missing day file is normal. A broken storage path must surface.
        const probe = await fs.stat(dir).catch(() => null);
        if (probe && !probe.isDirectory()) throw err;
        if (err.code === 'ENOTDIR' && probe) throw err;
        return [];
      }
      throw err;
    }
    const events = [];
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      let row;
      try { row = JSON.parse(line); } catch (_) { continue; }
      const event = fromFile(row);
      if (event) events.push(event);
    }
    return events;
  }

  return {
    write(event) {
      return serialize(async () => {
        if (!knownIds) {
          const ids = new Set();
          for (const name of await files()) {
            for (const row of await readFile(name)) if (row.id) ids.add(row.id);
          }
          knownIds = ids;
        }
        if (knownIds.has(event.id)) return;
        await fs.mkdir(dir, { recursive: true });
        try {
          // A leading separator also isolates a partial final line from a failed write.
          await fs.appendFile(path.join(dir, dayKey(event.hour) + '.ndjson'), '\n' + JSON.stringify(event) + '\n');
        } catch (err) {
          knownIds = undefined; // The write outcome may be unknown; recheck disk on retry.
          throw err;
        }
        knownIds.add(event.id);
      });
    },
    read(from, to) {
      return serialize(async () => {
        const groups = new Map();
        const seen = new Set();
        for (let ts = from; ts <= to; ts += DAY) {
          for (const row of await readFile(dayKey(ts) + '.ndjson')) {
            if (row.hour < from || row.hour > to || (row.id && seen.has(row.id))) continue;
            if (row.id) seen.add(row.id);
            const key = JSON.stringify([row.hour, row.type, row.source, row.device, row.target]);
            const existing = groups.get(key);
            if (existing) existing.total++;
            else {
              const { id, ...bucket } = row;
              groups.set(key, { ...bucket, total: 1 });
            }
          }
        }
        return [...groups.values()];
      });
    },
    clear() {
      return serialize(async () => {
        knownIds = undefined;
        for (const name of await files()) await fs.unlink(path.join(dir, name));
      });
    }
  };
}

const counters = () => ({ pageviews: 0, sections: 0, clicks: 0, maps: 0, contact: 0 });

function tally(counts, row) {
  if (row.type === 'pageview') counts.pageviews += row.total;
  if (row.type === 'section') counts.sections += row.total;
  if (row.type === 'click') {
    counts.clicks += row.total;
    if (row.target === 'maps') counts.maps += row.total;
    if (CONTACT.has(row.target)) counts.contact += row.total;
  }
}

function add(map, key, count) { map.set(key, (map.get(key) || 0) + count); }
function breakdown(map, labels) {
  return [...map].map(([id, value]) => ({ id, label: labels ? labels[id] : id, value }))
    .sort((a, b) => b.value - a.value || a.id.localeCompare(b.id));
}

function createAnalytics({ db, dir }) {
  const store = db ? databaseStore(db) : fileStore(dir);

  async function ingest(payload, ua) {
    if (BOT.test(ua || '')) return true;
    if (!payload || typeof payload.id !== 'string' || !UUID.test(payload.id)) return false;
    const event = project({
      type: payload.type, target: payload.target,
      source: sourceOf(payload.utm, payload.referrerHost, ua || ''), device: deviceOf(ua || '')
    }, hourStart(Date.now()));
    if (!event) return false;
    await store.write({ id: payload.id.toLowerCase(), ...event });
    return true;
  }

  async function aggregate(requestedRange) {
    const now = Date.now();
    const range = RANGES.has(requestedRange) ? requestedRange : '7d';
    const days = RANGES.get(range);
    const start = dayStart(now) - (days - 1) * DAY;
    const previousStart = start - days * DAY;
    const period = { start, end: now, previousStart, previousEnd: start };
    const daily = new Map(Array.from({ length: days }, (_, i) => {
      const key = dayKey(start + i * DAY);
      return [key, { key, ...counters() }];
    }));
    const hourly = Array.from({ length: 24 }, counters);
    const weekdays = Array(7).fill(0);
    const kpis = counters(), prev = counters();
    const sources = new Map(), devices = new Map(), sections = new Map(), actions = new Map();

    for (const row of await store.read(previousStart, now)) {
      if (row.hour < start) {
        tally(prev, row);
        continue;
      }
      tally(kpis, row);
      tally(daily.get(dayKey(row.hour)), row);
      const when = local(row.hour);
      tally(hourly[when.getUTCHours()], row);
      if (row.type === 'pageview') {
        weekdays[when.getUTCDay()] += row.total;
        add(sources, row.source, row.total);
        add(devices, row.device, row.total);
      } else if (row.type === 'section') add(sections, row.target, row.total);
      else add(actions, row.target, row.total);
    }
    const dayBuckets = [...daily.values()];
    const series = range === 'today'
      ? hourly.slice(0, local(now).getUTCHours() + 1).map((row, hour) => ({ key: String(hour).padStart(2, '0') + ':00', ...row }))
      : dayBuckets;

    return {
      range, period, timeZone: TIME_ZONE, generatedAt: now, kpis, prev, daily: dayBuckets, series,
      hours: hourly.map(row => row.pageviews), weekdays,
      sources: breakdown(sources, SOURCES), devices: breakdown(devices, DEVICES),
      sections: breakdown(sections), actions: breakdown(actions, ACTIONS)
    };
  }

  async function exportCsv(range) {
    const report = await aggregate(RANGES.has(range) ? range : '30d');
    const rows = [['التاريخ (بغداد)', 'مشاهدات الصفحة', 'الوصول إلى الأقسام', 'النقرات', 'نقرات الاتجاهات', 'نقرات التواصل']];
    for (const day of report.daily) rows.push([day.key, day.pageviews, day.sections, day.clicks, day.maps, day.contact]);
    return '\uFEFF' + rows.map(row => row.join(',')).join('\r\n');
  }

  return { ingest, aggregate, exportCsv, clearAll: store.clear };
}

module.exports = { createAnalytics };
