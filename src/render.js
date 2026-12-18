/* يبني صفحة الموقع العامة (HTML) من المحتوى المحفوظ في data/content.json.
   كل النصوص تُهرَّب (escape) وكل الروابط تُنقّى قبل الإخراج. */
'use strict';

const fs = require('fs');
const path = require('path');
const ICONS = require('./icons');
const { fingerprintedAssets } = require('./static-assets');
// Only bundles rendering HTML include these files. Resolve when rendering.
let versionedAssets;

const MARK_FILE = path.join(process.env.LAMBDA_TASK_ROOT || path.resolve(__dirname, '..'),
  'public', 'assets', 'img', 'samar-mark.svg');
let MARK = { viewBox: '0 0 100 40', paths: '' };
try {
  const svg = fs.readFileSync(MARK_FILE, 'utf8');
  MARK = {
    viewBox: (svg.match(/viewBox="([^"]+)"/) || [])[1] || MARK.viewBox,
    paths: svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '')
  };
} catch (e) { /* mark missing — logo falls back to text */ }

const SECTION_NAMES = {
  hero: 'الواجهة', marquee: 'الشريط المتحرك', story: 'حكايتنا', signatures: 'الأطباق المميزة',
  menu: 'المنيو', craft: 'الصنعة', voices: 'آراء الزوار', gallery: 'المعرض', visit: 'زورونا'
};

/* ---------- helpers ---------- */
function esc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
/* نص منسّق بسيط: **غامق** وأسطر جديدة */
function rich(v) {
  return esc(v).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\r?\n/g, '<br>');
}
function isColor(v) { return typeof v === 'string' && /^#[0-9a-f]{3,8}$/i.test(v); }
function safeUrl(v) {
  const s = String(v || '').trim();
  if (!s) return '';
  if (/^(https?:|mailto:|tel:)/i.test(s)) return s;
  if (/^[#/]/.test(s) && !/^\/\//.test(s)) return s;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) return s; // relative path
  return '';
}
function safeImg(v, opts) {
  const s = String(v || '').trim();
  if (/^\/(assets|uploads)\/[^"'<>\s]+$/.test(s)) return s;
  if (opts?.preview && /^\/media\/preview\/[a-f0-9-]{36}\?exp=\d+&sig=[A-Za-z0-9_-]{43}$/.test(s)) return s;
  if (/^https:\/\/[^"'<>\s]+$/.test(s)) return s;
  return '';
}
function digits(v) { return String(v || '').replace(/[^\d]/g, ''); }

/* روابط مرجعية مثل @maps و @instagram تُحل من صفحة «التواصل» */
function resolveHref(href, c) {
  const h = String(href || '').trim();
  const L = c.links || {};
  if (h.charAt(0) === '@') {
    switch (h.slice(1)) {
      case 'maps': return safeUrl(L.maps);
      case 'instagram': return safeUrl(L.instagram);
      case 'whatsapp': return digits(L.whatsapp) ? 'https://wa.me/' + digits(L.whatsapp) : '';
      case 'phone': return L.phone ? 'tel:' + String(L.phone).replace(/[^\d+]/g, '') : '';
      case 'email': return L.email ? 'mailto:' + String(L.email).trim() : '';
      case 'tiktok': return safeUrl(L.tiktok);
      case 'snapchat': return safeUrl(L.snapchat);
      case 'facebook': return safeUrl(L.facebook);
      default: return '';
    }
  }
  return safeUrl(h);
}
function linkAttrs(href, c, track) {
  const url = resolveHref(href, c) || '#';
  const ext = /^https?:/i.test(url);
  let a = ' href="' + esc(url) + '"' + (ext ? ' target="_blank" rel="noopener"' : '');
  if (track) a += ' data-track="' + esc(track) + '"';
  return a;
}
function icon(name, cls) {
  const ic = ICONS[name];
  if (!ic) return '';
  return '<svg class="' + (cls || 'icon') + '" viewBox="0 0 24 24" aria-hidden="true">' + ic.svg + '</svg>';
}
function title(sec, light) {
  if (!sec) return '';
  const parts = [esc(sec.title || '')];
  if (sec.titleAccent) parts.push('<span>' + esc(sec.titleAccent) + '</span>');
  if (sec.titleEnd) parts.push(esc(sec.titleEnd));
  return parts.filter(Boolean).join(' ');
}
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
function arNum(n) { return String(n).replace(/\d/g, d => AR_DIGITS[d]); }
function list(arr) { return Array.isArray(arr) ? arr : []; }

/* ---------- logo ---------- */
function logo(c, cls, opts) {
  const b = c.brand || {};
  const label = esc(b.nameAr || 'سَمر');
  if (b.logoType === 'image' && safeImg(b.logoImage, opts)) {
    return '<img class="' + cls + ' logo-img" src="' + esc(safeImg(b.logoImage, opts)) + '" alt="' + (opts && opts.decorative ? '' : label) + '">';
  }
  if (MARK.paths) {
    return '<svg class="' + cls + '" viewBox="' + MARK.viewBox + '"' + (opts && opts.decorative ? ' aria-hidden="true"' : ' role="img" aria-label="' + label + '"') + '><use href="#samar-mark"/></svg>';
  }
  return '<span class="' + cls + ' logo-text">' + label + '</span>';
}

/* ---------- sections ---------- */
function hoursMeta(c) {
  return '<li><strong data-open-status>—</strong><span data-hours-short>' + esc((c.hours || {}).short || '') + '</span></li>';
}

function renderHero(c, opts) {
  const h = c.hero || {};
  const b = c.brand || {};
  const meta = list(h.meta).map(m => m.kind === 'hours'
    ? hoursMeta(c)
    : '<li><strong>' + esc(m.title) + '</strong><span>' + esc(m.text) + '</span></li>').join('');
  const stamp = h.showStamp !== false
    ? `<div class="hero-stamp">
            <svg viewBox="0 0 120 120">
              <defs><path id="stamp-circle" d="M60,60 m-46,0 a46,46 0 1,1 92,0 a46,46 0 1,1 -92,0"/></defs>
              <text text-anchor="middle"><textPath href="#stamp-circle" startOffset="50%">${esc(Array(3).fill((h.stampText || '').trim()).join(' · ') + ' ·')}</textPath></text>
            </svg>
            ${logo(c, 'stamp-mark', { decorative: true })}
          </div>` : '';
  return `
    <section class="hero" id="hero" data-track-section="hero" aria-labelledby="hero-title">
      <div class="hero-sky" aria-hidden="true"></div>
      <div class="container hero-grid">
        <div class="hero-copy">
          ${h.eyebrow ? `<p class="eyebrow reveal"><span class="dot"></span> ${esc(h.eyebrow)}</p>` : ''}
          <h1 class="hero-logo reveal" id="hero-title">
            ${logo(c, 'hero-mark')}
            ${b.showLatin !== false && b.nameLatin ? `<span class="hero-latin" aria-hidden="true">${esc(b.nameLatin)}</span>` : ''}
          </h1>
          <p class="hero-tagline reveal">${esc(h.tagline)}${h.taglineAccent ? ' <em>' + esc(h.taglineAccent) + '</em>' : ''}</p>
          ${h.lead ? `<p class="hero-lead reveal">${rich(h.lead)}</p>` : ''}
          <div class="hero-actions reveal">
            ${h.primaryCta && h.primaryCta.label ? `<a class="btn btn-caramel"${linkAttrs(h.primaryCta.href, c, 'cta')}>${esc(h.primaryCta.label)}</a>` : ''}
            ${h.secondaryCta && h.secondaryCta.label ? `<a class="btn btn-ghost"${linkAttrs(h.secondaryCta.href, c, 'cta')}>${icon(h.secondaryCta.icon)} ${esc(h.secondaryCta.label)}</a>` : ''}
          </div>
          ${meta ? `<ul class="hero-meta reveal" aria-label="معلومات سريعة">${meta}</ul>` : ''}
        </div>
        <div class="hero-visual reveal" aria-hidden="true">
          ${safeImg(h.mainImage, opts) ? `<figure class="arch arch-lg"><img src="${esc(safeImg(h.mainImage, opts))}" alt="" fetchpriority="high"></figure>` : ''}
          ${safeImg(h.secondaryImage, opts) ? `<figure class="arch-sm"><img src="${esc(safeImg(h.secondaryImage, opts))}" alt=""></figure>` : ''}
          ${h.showMoon !== false ? '<div class="moon"></div>' : ''}
          ${stamp}
        </div>
      </div>
      <a class="scroll-cue" href="#marquee-end" aria-label="انزل للأسفل"><span></span></a>
    </section>`;
}

function renderMarquee(c) {
  const items = list((c.marquee || {}).items).filter(Boolean);
  if (!items.length) return '';
  const one = items.map(t => '<span>' + esc(t) + '</span><i>✦</i>').join('');
  return `
    <div class="marquee" aria-hidden="true">
      <div class="marquee-track">${one}${one}</div>
    </div>`;
}

function renderStory(c, opts) {
  const s = c.story || {};
  const paras = list(s.paragraphs).filter(Boolean).map(p => `<p class="reveal">${rich(p)}</p>`).join('');
  const pillars = list(s.pillars).map(p => `
            <li class="reveal">
              <span class="pillar-icon" aria-hidden="true">${icon(p.icon, 'pi')}</span>
              <div><h3>${esc(p.title)}</h3><p>${esc(p.text)}</p></div>
            </li>`).join('');
  return `
    <section class="section story" id="story" data-track-section="story" aria-labelledby="story-title">
      <div class="container story-grid">
        <div class="story-media reveal">
          ${safeImg(s.image, opts) ? `<figure class="arch arch-story"><img src="${esc(safeImg(s.image, opts))}" alt="${esc(s.imageAlt)}" loading="lazy"></figure>` : ''}
          ${s.badgeNumber || s.badgeText ? `<div class="story-badge"><span class="num">${esc(s.badgeNumber)}</span><span class="txt">${esc(s.badgeText)}</span></div>` : ''}
        </div>
        <div class="story-copy">
          ${s.kicker ? `<p class="kicker reveal">${esc(s.kicker)}</p>` : ''}
          <h2 class="section-title reveal" id="story-title">${title(s)}</h2>
          ${paras}
          ${pillars ? `<ul class="pillars">${pillars}</ul>` : ''}
        </div>
      </div>
    </section>`;
}

function renderSignatures(c, opts) {
  const s = c.signatures || {};
  const items = list(s.items);
  const cards = items.map((it, i) => `
          <article class="sig-card${items.length === 3 && i === 1 ? ' sig-card--tall' : ''} reveal">
            ${safeImg(it.image, opts) ? `<figure><img src="${esc(safeImg(it.image, opts))}" alt="${esc(it.alt)}" loading="lazy"${it.imagePosition && it.imagePosition !== 'center' ? ` style="object-position:${esc(it.imagePosition.replace(/[^\w\s%.-]/g, ''))}"` : ''}></figure>` : ''}
            <div class="sig-body">
              ${it.tag ? `<span class="tag${it.tagStyle === 'accent' ? ' tag-caramel' : ''}">${esc(it.tag)}</span>` : ''}
              <h3>${esc(it.title)}</h3>
              ${it.text ? `<p>${rich(it.text)}</p>` : ''}
            </div>
          </article>`).join('');
  return `
    <section class="section signatures" id="signatures" data-track-section="signatures" aria-labelledby="sig-title">
      <div class="container">
        <header class="section-head center">
          ${s.kicker ? `<p class="kicker reveal">${esc(s.kicker)}</p>` : ''}
          <h2 class="section-title reveal" id="sig-title">${title(s)}</h2>
          ${s.subtitle ? `<p class="section-sub reveal">${esc(s.subtitle)}</p>` : ''}
        </header>
        <div class="sig-grid sig-count-${Math.min(items.length, 4)}">${cards}</div>
      </div>
    </section>`;
}

function renderMenu(c, opts) {
  const m = c.menu || {};
  const cats = list(m.categories).filter(cat => cat && cat.name);
  const tabs = cats.map((cat, i) => `<button role="tab" id="tab-${i}" aria-controls="panel-${i}" aria-selected="${i === 0}"${i ? ' tabindex="-1"' : ''} data-track="menu-tab">${esc(cat.name)}</button>`).join('');
  const price = p => {
    const v = String(p || '').trim();
    if (!v) return '';
    const cur = m.currency && !/[^\d\s.,٠-٩]/.test(v) ? ' ' + esc(m.currency) : '';
    return esc(v) + cur;
  };
  const panels = cats.map((cat, i) => `
          <div class="menu-panel" role="tabpanel" id="panel-${i}" aria-labelledby="tab-${i}"${i ? ' hidden' : ''}>
            <ul class="menu-list">${list(cat.items).map(it => {
              const img = safeImg(it.image, opts);
              return `
              <li class="menu-item${it.featured ? ' featured' : ''}${img ? ' has-image' : ''}">
                ${img ? `<figure class="menu-item-pic"><img src="${esc(img)}" alt="${esc(it.name)}" loading="lazy" decoding="async"></figure>` : ''}
                <div class="menu-item-body">
                  <div class="mi-head"><h3>${esc(it.name)}</h3><span class="leader"></span><span class="price">${price(it.price)}</span></div>
                  ${it.desc ? `<p>${esc(it.desc)}</p>` : ''}
                  ${it.badge ? `<span class="badge">${esc(it.badge)}</span>` : ''}
                </div>
              </li>`;
            }).join('')}
            </ul>
          </div>`).join('');
  const note = m.note || (m.noteLink && m.noteLink.label)
    ? `<p class="menu-note reveal">${esc(m.note)}${m.noteLink && m.noteLink.label ? ` <a${linkAttrs(m.noteLink.href, c)}>${esc(m.noteLink.label)}</a>` : ''}.</p>` : '';
  return `
    <section class="section menu" id="menu" data-track-section="menu" aria-labelledby="menu-title">
      <div class="container">
        <header class="section-head center">
          ${m.kicker ? `<p class="kicker kicker-light reveal">${esc(m.kicker)}</p>` : ''}
          <h2 class="section-title light reveal" id="menu-title">${title(m)}</h2>
          ${m.subtitle ? `<p class="section-sub light reveal">${esc(m.subtitle)}</p>` : ''}
        </header>
        ${cats.length > 1 ? `<div class="menu-tabs reveal" role="tablist" aria-label="أقسام المنيو">${tabs}</div>` : ''}
        <div class="menu-panels">${panels}</div>
        ${note}
      </div>
    </section>`;
}

function renderCraft(c, opts) {
  const s = c.craft || {};
  const steps = list(s.steps).map((st, i) => `
            <li class="reveal">
              <span class="step-num">${arNum(i + 1)}</span>
              <div><h3>${esc(st.title)}</h3><p>${esc(st.text)}</p></div>
            </li>`).join('');
  return `
    <section class="section craft" id="craft" data-track-section="craft" aria-labelledby="craft-title">
      <div class="container craft-grid">
        <div class="craft-copy">
          ${s.kicker ? `<p class="kicker reveal">${esc(s.kicker)}</p>` : ''}
          <h2 class="section-title reveal" id="craft-title">${title(s)}</h2>
          ${s.intro ? `<p class="reveal">${rich(s.intro)}</p>` : ''}
          ${steps ? `<ol class="steps">${steps}</ol>` : ''}
        </div>
        <div class="craft-media reveal">
          ${safeImg(s.mainImage, opts) ? `<figure class="craft-main"><img src="${esc(safeImg(s.mainImage, opts))}" alt="${esc(s.mainAlt)}" loading="lazy"></figure>` : ''}
          ${safeImg(s.sideImage, opts) ? `<figure class="craft-side arch"><img src="${esc(safeImg(s.sideImage, opts))}" alt="${esc(s.sideAlt)}" loading="lazy"></figure>` : ''}
        </div>
      </div>
    </section>`;
}

function renderVoices(c, opts) {
  const v = c.voices || {};
  const quotes = list(v.quotes).filter(Boolean);
  if (!quotes.length) return '';
  return `
    <section class="voices" id="voices" data-track-section="voices" aria-labelledby="voices-title">
      ${safeImg(v.bgImage, opts) ? `<div class="voices-bg" aria-hidden="true"><img src="${esc(safeImg(v.bgImage, opts))}" alt="" loading="lazy"></div>` : '<div class="voices-bg" aria-hidden="true"></div>'}
      <div class="container">
        <h2 class="visually-hidden" id="voices-title">من تعليقات زوارنا</h2>
        <div class="quotes" data-quotes>
          ${quotes.map((q, i) => `<blockquote class="quote${i === 0 ? ' is-active' : ''}"><p>${esc(q)}</p></blockquote>`).join('')}
        </div>
        ${v.source ? `<p class="quote-source">${esc(v.source)}</p>` : ''}
        <div class="quote-dots" role="group" aria-label="اختر تعليقاً"></div>
      </div>
    </section>`;
}

function renderGallery(c, opts) {
  const g = c.gallery || {};
  const items = list(g.items).filter(it => safeImg(it.image, opts));
  const btn = g.button && g.button.show !== false && g.button.label
    ? `<a class="btn btn-outline reveal"${linkAttrs(g.button.href, c)}>${icon(g.button.icon)} <bdi>${esc(g.button.label)}</bdi></a>` : '';
  return `
    <section class="section gallery" id="gallery" data-track-section="gallery" aria-labelledby="gallery-title">
      <div class="container">
        <header class="section-head split">
          <div>
            ${g.kicker ? `<p class="kicker reveal">${esc(g.kicker)}</p>` : ''}
            <h2 class="section-title reveal" id="gallery-title">${title(g)}</h2>
          </div>
          ${btn}
        </header>
        <div class="masonry">
          ${items.map(it => `<button class="tile${it.size === 'tall' ? ' t-tall' : it.size === 'wide' ? ' t-wide' : ''} reveal" data-full="${esc(safeImg(it.image, opts))}" data-track="gallery" aria-label="عرض الصورة: ${esc(it.alt)}"><img src="${esc(safeImg(it.image, opts))}" alt="${esc(it.alt)}" loading="lazy"></button>`).join('\n          ')}
        </div>
      </div>
    </section>`;
}

function renderVisit(c, opts) {
  const v = c.visit || {};
  const rows = list(v.rows).map(r => {
    let dd;
    if (r.kind === 'hours') {
      dd = `<span data-hours-full>${esc((c.hours || {}).label || '')}</span> <span class="status-pill" data-open-pill>—</span>`;
    } else if (r.href && resolveHref(r.href, c)) {
      dd = `<a${linkAttrs(r.href, c)}><bdi>${rich(r.text)}</bdi></a>`;
    } else {
      dd = rich(r.text);
    }
    return `
            <div>
              <dt>${icon(r.icon)} ${esc(r.title)}</dt>
              <dd>${dd}</dd>
            </div>`;
  }).join('');
  const buttons = list(v.buttons).filter(b => b.label).map(b =>
    `<a class="btn ${b.style === 'ghost' ? 'btn-ghost' : 'btn-caramel'}"${linkAttrs(b.href, c)}>${esc(b.label)}</a>`).join('\n            ');
  const map = v.map || {};
  const lat = Number(map.lat), lng = Number(map.lng), zoom = Math.min(20, Math.max(3, Number(map.zoom) || 16));
  let mapHtml = '';
  if (map.show !== false && isFinite(lat) && isFinite(lng) && (lat || lng)) {
    mapHtml = opts.preview
      ? `<div class="map-wrap reveal map-placeholder">${icon('map')}<span>الخريطة: ${lat.toFixed(5)}, ${lng.toFixed(5)}</span></div>`
      : `<div class="map-wrap reveal"><iframe title="موقع ${esc((c.brand || {}).nameAr)} على الخريطة" src="https://maps.google.com/maps?q=${lat},${lng}&z=${zoom}&hl=ar&output=embed" loading="lazy" referrerpolicy="no-referrer-when-downgrade" allowfullscreen></iframe></div>`;
  }
  return `
    <section class="section visit" id="visit" data-track-section="visit" aria-labelledby="visit-title">
      <div class="container visit-grid${mapHtml ? '' : ' no-map'}">
        <div class="visit-card reveal">
          ${v.kicker ? `<p class="kicker kicker-light">${esc(v.kicker)}</p>` : ''}
          <h2 class="section-title light" id="visit-title">${title(v)}</h2>
          ${rows ? `<dl class="visit-info">${rows}</dl>` : ''}
          ${buttons ? `<div class="visit-actions">${buttons}</div>` : ''}
        </div>
        ${mapHtml}
      </div>
    </section>`;
}

const RENDERERS = {
  hero: renderHero, marquee: renderMarquee, story: renderStory, signatures: renderSignatures,
  menu: renderMenu, craft: renderCraft, voices: renderVoices, gallery: renderGallery, visit: renderVisit
};

/* ---------- page ---------- */
function themeCss(t) {
  t = t || {};
  const map = {
    primary: '--navy', primaryDark: '--navy-700', primaryDeep: '--navy-900', accent: '--caramel',
    accentDark: '--caramel-600', accentLight: '--caramel-200', cream: '--cream', paper: '--paper',
    sand: '--sand', text: '--ink'
  };
  const decl = Object.keys(map).filter(k => isColor(t[k])).map(k => map[k] + ':' + t[k]).join(';');
  return decl ? ':root{' + decl + '}' : '';
}

function render(content, options) {
  const c = content || {};
  const opts = Object.assign({ preview: false, track: true, assetVersion: '1', staticExport: false }, options);
  const meta = c.meta || {};
  const b = c.brand || {};
  const v = '?v=' + encodeURIComponent(opts.assetVersion);
  if (process.env.LAMBDA_TASK_ROOT && !opts.staticExport) {
    versionedAssets ||= fingerprintedAssets(process.env.LAMBDA_TASK_ROOT);
  }
  const assetUrl = file => (!opts.staticExport && versionedAssets?.[file]) || `/assets/${file}${v}`;
  const layout = list(c.layout).filter(s => s && RENDERERS[s.id]);
  const visible = new Set(layout.filter(s => s.visible !== false).map(s => s.id));

  const navItems = list((c.nav || {}).items).filter(it => {
    const h = String(it.href || '');
    return it.label && !(h.charAt(0) === '#' && RENDERERS[h.slice(1)] && !visible.has(h.slice(1)));
  });
  const cta = (c.nav || {}).cta || {};
  const nav = navItems.map(it => `<li><a${linkAttrs(it.href, c)} data-track="nav">${esc(it.label)}</a></li>`).join('\n          ');

  let marqueeDone = false;
  const sections = layout.filter(s => s.visible !== false).map(s => {
    let html = RENDERERS[s.id](c, opts);
    if (s.id === 'marquee' && html) { marqueeDone = true; html += '\n    <span id="marquee-end"></span>'; }
    return html;
  }).join('\n');
  const body = marqueeDone ? sections : sections.replace('href="#marquee-end"', 'href="#story"');

  const social = list(c.social).filter(s => resolveHref(s.href, c));
  const footer = c.footer || {};
  const ogImage = safeImg(meta.ogImage);
  const siteUrl = String(meta.siteUrl || '').replace(/\/+$/, '');
  const abs = u => (u && u.charAt(0) === '/' && siteUrl ? siteUrl + u : u);
  const vEsc = s => esc(s);
  const map = (c.visit || {}).map || {};
  const L = c.links || {};

  const ld = {
    '@context': 'https://schema.org', '@type': 'CafeOrCoffeeShop',
    name: [b.nameAr, b.nameLatin].filter(Boolean).join(' | '),
    description: meta.description || '',
    address: { '@type': 'PostalAddress', streetAddress: String(footer.address || '').replace(/\n/g, '، '), addressCountry: 'IQ' },
    sameAs: [L.instagram, L.facebook, L.tiktok, L.snapchat].filter(Boolean)
  };
  if (isFinite(Number(map.lat)) && Number(map.lat)) ld.geo = { '@type': 'GeoCoordinates', latitude: Number(map.lat), longitude: Number(map.lng) };
  if (L.maps) ld.hasMap = L.maps;
  if (siteUrl) ld.url = siteUrl;

  const config = {
    hours: c.hours || {},
    track: !opts.preview && !opts.staticExport && opts.track && (c.tracking || {}).enabled !== false
  };

  const previewExtras = opts.preview ? `
  <style>.reveal{opacity:1!important;transform:none!important;transition:none!important}.map-placeholder{display:flex;align-items:center;justify-content:center;gap:10px;color:var(--navy);font-family:var(--font-display)}.map-placeholder .icon{width:28px;height:28px}</style>
  <script>document.addEventListener('click',function(e){var a=e.target.closest('a');if(a&&!/^#/.test(a.getAttribute('href')||'')){e.preventDefault();}},true);</script>` : '';

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${vEsc(meta.title)}</title>
  <meta name="description" content="${vEsc(meta.description)}">
  <meta name="theme-color" content="${isColor((c.theme || {}).primary) ? c.theme.primary : '#14284d'}">
  ${safeImg(meta.favicon) ? `<link rel="icon" href="${esc(safeImg(meta.favicon))}">` : ''}
  ${safeImg(meta.appleIcon) ? `<link rel="apple-touch-icon" href="${esc(safeImg(meta.appleIcon))}">` : ''}
  <meta property="og:type" content="website">
  <meta property="og:locale" content="ar_IQ">
  <meta property="og:title" content="${vEsc(meta.title)}">
  <meta property="og:description" content="${vEsc(meta.description)}">
  ${ogImage ? `<meta property="og:image" content="${esc(abs(ogImage))}">` : ''}
  ${siteUrl ? `<link rel="canonical" href="${esc(siteUrl)}/">` : ''}
  <meta name="twitter:card" content="summary_large_image">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@500;600;700&family=El+Messiri:wght@400;500;600;700&family=IBM+Plex+Sans+Arabic:wght@300;400;500;600&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="${assetUrl('css/style.css')}">
  ${themeCss(c.theme) ? `<style>${themeCss(c.theme)}</style>` : ''}
  <script>document.documentElement.classList.add('js');window.SAMAR=${JSON.stringify(config).replace(/</g, '\\u003c')};</script>
  <script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>${previewExtras}
</head>
<body>
  <svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false">
    <defs><g id="samar-mark">${MARK.paths}</g></defs>
  </svg>

  <a class="skip-link" href="#main">تخطَّ إلى المحتوى</a>

  <header class="site-header" id="top">
    <div class="container header-inner">
      <a class="brand" href="#top" aria-label="${esc(b.nameAr)} — الصفحة الرئيسية">
        ${logo(c, 'brand-mark', { preview: opts.preview, decorative: true })}
        ${b.showLatin !== false && b.nameLatin ? `<span class="brand-latin">${esc(b.nameLatin)}</span>` : ''}
      </a>
      <nav class="main-nav" id="main-nav" aria-label="القائمة الرئيسية">
        <ul>
          ${nav}
        </ul>
        ${cta.show !== false && cta.label ? `<a class="btn btn-caramel nav-cta"${linkAttrs(cta.href, c, 'cta')}>${icon(cta.icon)} ${esc(cta.label)}</a>` : ''}
      </nav>
      <button class="nav-toggle" type="button" aria-controls="main-nav" aria-expanded="false" aria-label="فتح القائمة">
        <span></span><span></span><span></span>
      </button>
    </div>
  </header>

  <main id="main">
${body}
  </main>

  <footer class="site-footer">
    <div class="container footer-grid">
      <div class="footer-brand">
        ${logo(c, 'footer-mark', opts)}
        ${b.showLatin !== false && b.nameLatin ? `<span class="brand-latin">${esc(b.nameLatin)}</span>` : ''}
        ${footer.text ? `<p>${esc(footer.text)}</p>` : ''}
      </div>
      ${footer.showNav !== false && navItems.length ? `<nav class="footer-nav" aria-label="روابط التذييل">
        ${navItems.map(it => `<a${linkAttrs(it.href, c)}>${esc(it.label)}</a>`).join('\n        ')}
      </nav>` : '<div></div>'}
      <div class="footer-contact">
        ${footer.address ? `<p>${rich(footer.address)}</p>` : ''}
        ${social.length ? `<div class="footer-social">${social.map(s => `<a class="social"${linkAttrs(s.href, c, 'social')} aria-label="${esc(s.label)}">${icon(s.icon)}</a>`).join('')}</div>` : ''}
      </div>
    </div>
    <div class="container footer-bottom">
      <p>${esc(String(footer.copyright || '').replace('{year}', String(new Date().getFullYear())))}</p>
      ${footer.toTopLabel ? `<a href="#top" class="to-top">${esc(footer.toTopLabel)}</a>` : ''}
    </div>
  </footer>

  <div class="lightbox" role="dialog" aria-modal="true" aria-label="عارض الصور" hidden>
    <button class="lb-close" type="button" aria-label="إغلاق">×</button>
    <button class="lb-nav lb-prev" type="button" aria-label="الصورة السابقة">›</button>
    <img class="lb-img" alt="">
    <button class="lb-nav lb-next" type="button" aria-label="الصورة التالية">‹</button>
  </div>

  <script src="${assetUrl('js/main.js')}" defer></script>
  ${config.track ? `<script src="${assetUrl('js/track.js')}" defer></script>` : ''}
</body>
</html>
`;
}

module.exports = { render, resolveHref, SECTION_NAMES, esc };
