/* لوحة تحكم سَمر — إدارة المحتوى والصور والأيقونات والروابط + إحصاءات الزوار */
(function () {
  'use strict';

  var BOOT = window.ADMIN_BOOT || {};
  var DB_MODE = BOOT.mode === 'db';
  var TOKEN_KEY = 'samar_db_token';
  var TOKEN = '';
  try { TOKEN = sessionStorage.getItem(TOKEN_KEY) || ''; } catch (e) { TOKEN = ''; }
  var ICONS = window.SAMAR_ICONS || {};
  var CH = window.SamarCharts;
  var NF = new Intl.NumberFormat('ar-u-nu-latn');

  /* ======================================================================
     Small helpers
     ====================================================================== */
  var UI = {
    chart: '<path d="M3 20h18"/><path d="M6 16v-5M11 16V6M16 16v-8M21 16v-3"/>',
    palette: '<path d="M12 21a9 9 0 1 1 9-9c0 2.5-2 3.5-4 3.5h-2a2 2 0 0 0-1.3 3.5c.6.6.3 2-1.7 2Z"/><circle cx="7.5" cy="11" r="1.2" class="fill"/><circle cx="10.5" cy="7" r="1.2" class="fill"/><circle cx="15.5" cy="7.5" r="1.2" class="fill"/>',
    nav: '<path d="M4 6h16M4 12h16M4 18h10"/>',
    home: '<path d="M4 11 12 4l8 7v9h-5v-6H9v6H4z"/>',
    marquee: '<rect x="3" y="8" width="18" height="8" rx="2"/><path d="M7 12h2M11 12h2M15 12h2"/>',
    footer: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M3 15h18"/>',
    layers: '<path d="M12 3 3 8l9 5 9-5z"/><path d="m3 13 9 5 9-5"/>',
    media: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
    backup: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 8v4l3 2"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>',
    seo: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
    up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
    down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    chev: '<path d="M15 6l-6 6 6 6"/>',
    upload: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
    download: '<path d="M12 4v12M7 11l5 5 5-5"/><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
    refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.7L20 8"/><path d="M20 3v5h-5"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    alert: '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17h.01"/>',
    ext: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>'
  };
  function svg(name) {
    var body = UI[name] || (ICONS[name] && ICONS[name].svg) || '';
    return '<svg viewBox="0 0 24 24" aria-hidden="true">' + body + '</svg>';
  }
  function h(tag, attrs) {
    var n = document.createElement(tag);
    if (attrs) {
      for (var k in attrs) {
        var v = attrs[k];
        if (v == null || v === false) continue;
        if (k === 'class') n.className = v;
        else if (k === 'text') n.textContent = v;
        else if (k === 'html') n.innerHTML = v;
        else if (k.slice(0, 2) === 'on' && typeof v === 'function') n.addEventListener(k.slice(2), v);
        else if (k === 'value') n.value = v;
        else if (k === 'checked') n.checked = !!v;
        else n.setAttribute(k, v === true ? '' : v);
      }
    }
    for (var i = 2; i < arguments.length; i++) append(n, arguments[i]);
    return n;
  }
  function append(n, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { append(n, x); }); return; }
    n.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  /* Reconcile a server document into the existing draft graph in place.
     Replacing state.draft wholesale after a save leaves every form control
     bound to the previous object graph, so later edits (image picker, text,
     price, links…) mutate detached objects and never reach the preview or the
     publish request. Keeping object identity fixes that class of bug for all
     fields, not just images. */
  function syncInto(target, source) {
    if (Array.isArray(source)) {
      if (!Array.isArray(target)) target = [];
      for (var i = 0; i < source.length; i++) target[i] = syncInto(target[i], source[i]);
      target.length = source.length;
      return target;
    }
    if (source && typeof source === 'object') {
      if (!target || typeof target !== 'object' || Array.isArray(target)) target = {};
      Object.keys(target).forEach(function (k) { if (!Object.prototype.hasOwnProperty.call(source, k)) delete target[k]; });
      Object.keys(source).forEach(function (k) { target[k] = syncInto(target[k], source[k]); });
      return target;
    }
    return source;
  }
  function getIn(obj, path) {
    if (!path) return obj;
    return path.split('.').reduce(function (o, k) { return o == null ? undefined : o[k]; }, obj);
  }
  function setIn(obj, path, val) {
    var ks = path.split('.'), o = obj;
    for (var i = 0; i < ks.length - 1; i++) { if (o[ks[i]] == null || typeof o[ks[i]] !== 'object') o[ks[i]] = {}; o = o[ks[i]]; }
    o[ks[ks.length - 1]] = val;
  }
  var uid = 0;
  function nid() { return 'f' + (++uid); }
  function fmtBytes(n) { return n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }
  var DATE_LONG = new Intl.DateTimeFormat('ar-IQ-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  var DT_BAGHDAD = new Intl.DateTimeFormat('ar-IQ-u-nu-latn', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Baghdad' });
  var TIME_BAGHDAD = new Intl.DateTimeFormat('ar-IQ-u-nu-latn', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Baghdad' });

  /* ======================================================================
     API
     ====================================================================== */
  function authHeaders(extra) {
    var out = Object.assign({}, extra || {});
    if (DB_MODE) {
      if (TOKEN) out.Authorization = 'Bearer ' + TOKEN;
    } else {
      out['X-Admin-Key'] = BOOT.key || '';
    }
    return out;
  }
  function api(method, path, body, asText, signal) {
    var headers = authHeaders({ 'Content-Type': 'application/json' });
    return fetch('/api/admin/' + path, {
      method: method,
      headers: headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: signal
    }).then(function (r) {
      if (r.status === 401 && DB_MODE) authExpired();
      if (asText) {
        if (r.ok) return r.text();
        var textErr = new Error('خطأ ' + r.status);
        textErr.status = r.status;
        return Promise.reject(textErr);
      }
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) {
          var err = new Error(j.error || ('خطأ ' + r.status));
          err.status = r.status;
          err.code = j.code;
          err.body = j;
          throw err;
        }
        return j;
      });
    });
  }
  function download(path, filename) {
    return fetch('/api/admin/' + path, { headers: authHeaders() })
      .then(function (r) { if (!r.ok) throw new Error('تعذّر التنزيل'); return r.blob(); })
      .then(function (b) {
        var a = h('a', { href: URL.createObjectURL(b), download: filename });
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
      }).catch(function (e) { toast(e.message, 'error'); });
  }

  /* Stable operation ids: a retried request reuses the id so the server can
     return the stored result before checking the revision again. */
  function stable(value) {
    if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
    if (value && typeof value === 'object') {
      return '{' + Object.keys(value).sort().map(function (k) { return JSON.stringify(k) + ':' + stable(value[k]); }).join(',') + '}';
    }
    return JSON.stringify(value);
  }
  function newOperationId() {
    var a = Math.random() * 0xffffffff >>> 0, b = Math.random() * 0xffffffff >>> 0;
    try {
      var buf = crypto.getRandomValues(new Uint32Array(2));
      a = buf[0]; b = buf[1];
    } catch (e) { /* fall back to Math.random */ }
    return 'op-' + Date.now().toString(36) + '-' + a.toString(36) + b.toString(36);
  }
  var pendingOp = null;
  function operationFor(kind, payload) {
    var sig = kind + ':' + stable(payload);
    if (pendingOp && pendingOp.sig === sig) return pendingOp.id;
    pendingOp = { id: newOperationId(), sig: sig };
    return pendingOp.id;
  }
  function clearOperation() { pendingOp = null; }

  /* ======================================================================
     State
     ====================================================================== */
  var state = {
    saved: null,        // published content
    draft: null,
    defaults: null,
    sectionNames: {},
    dirty: false,
    page: 'analytics',
    device: 'desktop',
    revision: 0,        // published site revision
    draftRevision: 0,   // shared draft token, including the empty state
    hasDraft: false,
    user: null,
    conflict: null,
    draftError: false,
    editSeq: 0
  };
  var $ = function (id) { return document.getElementById(id); };
  var editor = $('editor'), workspace = $('workspace'), frame = $('pv-frame'), stage = $('pv-stage');

  /* /uploads/<key> only serves published images. Draft-only images get a
     short-lived signed preview URL from the server; the editor shows that
     preview while still storing the stable /uploads URL in the document. */
  var previewUrls = {};
  function previewFor(url) { return (url && previewUrls[url]) || url; }

  /* exclude this browser's own visits from the statistics (default on) */
  try { if (localStorage.getItem('samar_admin_include') !== '1') localStorage.setItem('samar_admin', '1'); } catch (e) { /* ignore */ }

  /* ======================================================================
     Field constructors
     ====================================================================== */
  function F(type, key, label, o) { return Object.assign({ type: type, key: key, label: label }, o || {}); }
  var T = function (k, l, o) { return F('text', k, l, o); };
  var TA = function (k, l, o) { return F('textarea', k, l, o); };
  var NUM = function (k, l, o) { return F('number', k, l, o); };
  var TOG = function (k, l, o) { return F('toggle', k, l, o); };
  var SEL = function (k, l, options, o) { return F('select', k, l, Object.assign({ options: options }, o)); };
  var COLOR = function (k, l, o) { return F('color', k, l, o); };
  var TIME = function (k, l, o) { return F('time', k, l, o); };
  var DAYS = function (k, l, o) { return F('days', k, l, o); };
  var IMG = function (k, l, o) { return F('image', k, l, o); };
  var ICON = function (k, l, o) { return F('icon', k, l, o); };
  var HREF = function (k, l, o) { return F('href', k, l, o); };
  var URLF = function (k, l, o) { return F('text', k, l, Object.assign({ dir: 'ltr', placeholder: 'https://' }, o)); };
  var LIST = function (k, l, fields, o) { return F('list', k, l, Object.assign({ fields: fields }, o)); };
  var STRS = function (k, l, o) { return F('strings', k, l, o); };
  var GROUP = function (l, hint) { return { type: 'group', label: l, hint: hint }; };
  var ROW = function () { return { type: 'row', fields: Array.prototype.slice.call(arguments) }; };
  var NOTE = function (text, o) { return Object.assign({ type: 'note', text: text }, o); };
  var ACTION = function (label, run, o) { return Object.assign({ type: 'action', label: label, run: run }, o); };
  var COORDS = function (o) { return Object.assign({ type: 'coords' }, o); };

  function HEAD(o) {
    o = o || {};
    var f = [T('kicker', 'العنوان الصغير (فوق العنوان الرئيسي)'), ROW(T('title', 'العنوان'), T('titleAccent', 'الكلمة الملوّنة'))];
    if (o.end) f.push(T('titleEnd', 'تكملة بعد الكلمة الملوّنة (اختياري)'));
    return f;
  }
  var RICH = 'لجعل كلمة بخط عريض اكتبها هكذا: **كلمة**';

  /* ======================================================================
     Pages
     ====================================================================== */
  var PAGES = [
    { id: 'analytics', group: 'الإحصاءات', title: 'نشاط الزوار', sub: 'مشاهدات الموقع العام ومصادرها والنقرات', icon: 'chart', kind: 'analytics' },

    { id: 'identity', group: 'المحتوى', title: 'الهوية والألوان', sub: 'الاسم والشعار وألوان الموقع', icon: 'palette', kind: 'form', preview: true, anchor: '#hero', fields: [
      GROUP('الاسم'),
      ROW(T('brand.nameAr', 'اسم الكافيه بالعربي'), T('brand.nameLatin', 'الاسم باللاتيني')),
      TOG('brand.showLatin', 'إظهار الاسم اللاتيني تحت الشعار'),
      GROUP('الشعار', 'يظهر في أعلى الصفحة وفي الواجهة وفي التذييل.'),
      SEL('brand.logoType', 'نوع الشعار', [['mark', 'شعار سَمر الأصلي (متّجه وواضح بأي حجم)'], ['image', 'صورة شعار أرفعها بنفسي']]),
      IMG('brand.logoImage', 'صورة الشعار', { contain: true, hint: 'يُفضّل PNG بخلفية شفافة وبلون فاتح، لأن الشعار يظهر على خلفية داكنة.', showIf: function (o) { return o.brand.logoType === 'image'; } }),
      GROUP('الألوان', 'تُطبّق على الموقع كله فوراً في المعاينة.'),
      { type: 'colors', fields: [
        COLOR('theme.primary', 'اللون الأساسي (الكحلي)'), COLOR('theme.primaryDark', 'الأساسي الداكن'), COLOR('theme.primaryDeep', 'الأساسي الأغمق (التذييل)'),
        COLOR('theme.accent', 'لون الإبراز (الكراميل)'), COLOR('theme.accentDark', 'الإبراز الداكن'), COLOR('theme.accentLight', 'الإبراز الفاتح'),
        COLOR('theme.cream', 'الكريمي'), COLOR('theme.paper', 'خلفية الصفحة'), COLOR('theme.sand', 'الرملي'), COLOR('theme.text', 'لون النصوص')
      ] },
      ACTION('استعادة الألوان الأصلية', function (root) { root.theme = clone(state.defaults.theme); })
    ] },

    { id: 'contact', group: 'المحتوى', title: 'التواصل وأوقات العمل', sub: 'الروابط المركزية تُستخدم في كل الموقع', icon: 'phone', kind: 'form', preview: true, anchor: '#visit', fields: [
      GROUP('روابط التواصل', 'أي زر في الموقع مربوط بـ«خرائط Google» أو «إنستغرام» أو «واتساب» يتحدّث تلقائياً عندما تغيّر الرابط هنا.'),
      URLF('links.maps', 'رابط خرائط Google'),
      ROW(URLF('links.instagram', 'رابط إنستغرام'), T('links.instagramHandle', 'اسم الحساب', { dir: 'ltr', placeholder: '@samarcafe.iraq' })),
      ROW(T('links.whatsapp', 'رقم واتساب (مع رمز الدولة)', { dir: 'ltr', placeholder: '9647XXXXXXXXX' }), T('links.phone', 'رقم الهاتف', { dir: 'ltr', placeholder: '07XX XXX XXXX' })),
      T('links.email', 'البريد الإلكتروني', { dir: 'ltr', placeholder: 'name@example.com' }),
      ROW(URLF('links.tiktok', 'تيك توك'), URLF('links.snapchat', 'سناب شات')),
      URLF('links.facebook', 'فيسبوك'),
      GROUP('أوقات العمل', 'تُستخدم لعرض «مفتوح الآن / مغلق الآن» تلقائياً بتوقيت بغداد.'),
      ROW(TIME('hours.open', 'يفتح الساعة'), TIME('hours.close', 'يغلق الساعة', { hint: 'إذا كان الإغلاق بعد منتصف الليل اكتبه كما هو (مثلاً 01:00).' })),
      DAYS('hours.closedDays', 'أيام العطلة', { hint: 'اترك الكل بدون تحديد إذا كنتم تفتحون يومياً.' }),
      T('hours.label', 'نص أوقات العمل الكامل (في قسم زورونا)'),
      T('hours.short', 'نص مختصر (في الواجهة)'),
      GROUP('أيقونات التواصل في التذييل'),
      LIST('social', '', [ICON('icon', 'الأيقونة'), T('label', 'الوصف (لقارئات الشاشة)'), HREF('href', 'الرابط')], {
        itemTitle: function (it) { return it.label || 'أيقونة'; }, iconOf: 'icon', newItem: { icon: 'whatsapp', label: '', href: '@whatsapp' }, addLabel: 'إضافة أيقونة'
      })
    ] },

    { id: 'nav', group: 'المحتوى', title: 'القائمة العلوية', sub: 'روابط الشريط العلوي وزر «موقعنا»', icon: 'nav', kind: 'form', preview: true, anchor: '#top', fields: [
      GROUP('روابط القائمة', 'الروابط التي تشير إلى قسم مخفي تختفي تلقائياً.'),
      LIST('nav.items', '', [T('label', 'النص'), HREF('href', 'يذهب إلى')], {
        itemTitle: function (it) { return it.label || 'رابط'; }, newItem: { label: '', href: '#menu' }, addLabel: 'إضافة رابط', openUpTo: 0
      }),
      GROUP('الزر البارز في القائمة'),
      TOG('nav.cta.show', 'إظهار الزر'),
      ROW(T('nav.cta.label', 'نص الزر'), ICON('nav.cta.icon', 'الأيقونة')),
      HREF('nav.cta.href', 'يذهب إلى')
    ] },

    { id: 'hero', group: 'المحتوى', title: 'الواجهة الرئيسية', sub: 'أول ما يراه الزائر', icon: 'home', kind: 'form', preview: true, root: 'hero', anchor: '#hero', fields: [
      GROUP('النصوص'),
      T('eyebrow', 'السطر الصغير فوق الشعار'),
      ROW(T('tagline', 'العبارة الرئيسية'), T('taglineAccent', 'الجزء الملوّن منها')),
      TA('lead', 'الوصف', { hint: RICH }),
      GROUP('الأزرار'),
      T('primaryCta.label', 'نص الزر الرئيسي'), HREF('primaryCta.href', 'الزر الرئيسي يذهب إلى'),
      ROW(T('secondaryCta.label', 'نص الزر الثاني'), ICON('secondaryCta.icon', 'أيقونة الزر الثاني')), HREF('secondaryCta.href', 'الزر الثاني يذهب إلى'),
      GROUP('الصور والزخارف'),
      ROW(IMG('mainImage', 'الصورة الكبيرة (القوس)'), IMG('secondaryImage', 'الصورة الدائرية')),
      ROW(TOG('showMoon', 'إظهار الهلال'), TOG('showStamp', 'إظهار الختم الدوّار')),
      T('stampText', 'نص الختم الدوّار', { showIf: function (o) { return o.showStamp !== false; } }),
      GROUP('معلومات سريعة أسفل الأزرار'),
      LIST('meta', '', [
        SEL('kind', 'النوع', [['text', 'نص'], ['hours', 'حالة الدوام (مفتوح/مغلق) تلقائياً']]),
        T('title', 'السطر الأول', { showIf: function (o) { return o.kind !== 'hours'; } }),
        T('text', 'السطر الثاني', { showIf: function (o) { return o.kind !== 'hours'; } })
      ], { itemTitle: function (it) { return it.kind === 'hours' ? 'حالة الدوام (تلقائي)' : (it.title || 'معلومة'); }, newItem: { kind: 'text', title: '', text: '' }, addLabel: 'إضافة معلومة', max: 3 })
    ] },

    { id: 'marquee', group: 'المحتوى', title: 'الشريط المتحرك', sub: 'الكلمات التي تتحرك تحت الواجهة', icon: 'marquee', kind: 'form', preview: true, root: 'marquee', anchor: '.marquee', fields: [
      STRS('items', 'الكلمات', { addLabel: 'إضافة كلمة' })
    ] },

    { id: 'story', group: 'المحتوى', title: 'حكايتنا', sub: 'قصة الاسم والقيم', icon: 'moon', kind: 'form', preview: true, root: 'story', anchor: '#story', fields: [
      GROUP('العنوان')].concat(HEAD({ end: true }), [
      GROUP('النص'),
      STRS('paragraphs', 'الفقرات', { textarea: true, hint: RICH, addLabel: 'إضافة فقرة' }),
      GROUP('الصورة والشارة'),
      IMG('image', 'الصورة'), T('imageAlt', 'وصف الصورة (لمحركات البحث وقارئات الشاشة)'),
      ROW(T('badgeNumber', 'رقم الشارة'), T('badgeText', 'نص الشارة')),
      GROUP('القيم'),
      LIST('pillars', '', [ICON('icon', 'الأيقونة'), T('title', 'العنوان'), TA('text', 'الوصف')], {
        itemTitle: function (it) { return it.title || 'قيمة'; }, iconOf: 'icon', newItem: { icon: 'star', title: '', text: '' }, addLabel: 'إضافة قيمة'
      })
    ]) },

    { id: 'signatures', group: 'المحتوى', title: 'الأطباق المميزة', sub: 'بطاقات بصور', icon: 'star', kind: 'form', preview: true, root: 'signatures', anchor: '#signatures', fields: [
      GROUP('العنوان')].concat(HEAD({ end: true }), [
      TA('subtitle', 'الوصف تحت العنوان'),
      GROUP('البطاقات', 'الأفضل 3 بطاقات (يمكن من 1 إلى 4).'),
      LIST('items', '', [
        IMG('image', 'الصورة'), T('alt', 'وصف الصورة'),
        SEL('imagePosition', 'تركيز الصورة', [['center', 'الوسط'], ['top', 'الأعلى'], ['bottom', 'الأسفل'], ['50% 62%', 'أسفل الوسط قليلاً']]),
        ROW(T('tag', 'الشارة الصغيرة'), SEL('tagStyle', 'لون الشارة', [['default', 'كحلي'], ['accent', 'كراميل']])),
        T('title', 'العنوان'), TA('text', 'الوصف', { hint: RICH })
      ], { itemTitle: function (it) { return it.title || 'بطاقة'; }, thumbOf: 'image', newItem: { image: '', alt: '', imagePosition: 'center', tag: '', tagStyle: 'default', title: '', text: '' }, addLabel: 'إضافة بطاقة', max: 4 })
    ]) },

    { id: 'menu', group: 'المحتوى', title: 'المنيو', sub: 'الأقسام والأصناف والأسعار', icon: 'menu', kind: 'form', preview: true, root: 'menu', anchor: '#menu', fields: [
      GROUP('العنوان')].concat(HEAD({ end: true }), [
      TA('subtitle', 'الوصف تحت العنوان'),
      GROUP('الأقسام والأصناف', 'كل قسم يظهر كتبويب. اترك السعر فارغاً لإخفائه.'),
      T('currency', 'العملة (تُضاف بعد الأسعار الرقمية)', { placeholder: 'د.ع' }),
      LIST('categories', '', [
        T('name', 'اسم القسم'),
        LIST('items', 'الأصناف', [
          ROW(T('name', 'اسم الصنف'), T('price', 'السعر', { placeholder: 'مثلاً 4000' })),
          TA('desc', 'الوصف'),
          ROW(T('badge', 'شارة (اختياري)', { placeholder: 'الأكثر طلباً' }), TOG('featured', 'صنف مميز')),
          IMG('image', 'صورة الصنف (اختياري)', { idKey: 'imageId', hint: 'تظهر بجانب اسم الصنف. اتركها فارغة ليبقى التصميم الحالي دون مساحة إضافية.' })
        ], { itemTitle: function (it) { return it.name || 'صنف'; }, subOf: function (it) { return it.price ? it.price + ' ' + (state.draft.menu.currency || '') : ''; }, newItem: { name: '', desc: '', price: '', badge: '', featured: false, image: '', imageId: '' }, addLabel: 'إضافة صنف', openUpTo: 0 })
      ], { itemTitle: function (it) { return it.name || 'قسم'; }, subOf: function (it) { return NF.format((it.items || []).length) + ' صنف'; }, newItem: { name: '', items: [] }, addLabel: 'إضافة قسم', openUpTo: 0 }),
      GROUP('ملاحظة أسفل المنيو'),
      T('note', 'النص'),
      ROW(T('noteLink.label', 'نص الرابط')), HREF('noteLink.href', 'الرابط يذهب إلى')
    ]) },

    { id: 'craft', group: 'المحتوى', title: 'الصنعة', sub: 'مراحل التحضير', icon: 'bean', kind: 'form', preview: true, root: 'craft', anchor: '#craft', fields: [
      GROUP('العنوان')].concat(HEAD({ end: true }), [
      TA('intro', 'المقدمة', { hint: RICH }),
      GROUP('المراحل', 'تُرقّم تلقائياً.'),
      LIST('steps', '', [T('title', 'العنوان'), TA('text', 'الوصف')], { itemTitle: function (it) { return it.title || 'مرحلة'; }, numbered: true, newItem: { title: '', text: '' }, addLabel: 'إضافة مرحلة' }),
      GROUP('الصور'),
      ROW(IMG('mainImage', 'الصورة الكبيرة'), IMG('sideImage', 'الصورة المقوّسة الصغيرة')),
      ROW(T('mainAlt', 'وصف الصورة الكبيرة'), T('sideAlt', 'وصف الصورة الصغيرة'))
    ]) },

    { id: 'voices', group: 'المحتوى', title: 'آراء الزوار', sub: 'تعليقات تتبدّل تلقائياً', icon: 'chat', kind: 'form', preview: true, root: 'voices', anchor: '#voices', fields: [
      STRS('quotes', 'التعليقات', { textarea: true, addLabel: 'إضافة تعليق' }),
      T('source', 'مصدر التعليقات'),
      IMG('bgImage', 'صورة الخلفية')
    ] },

    { id: 'gallery', group: 'المحتوى', title: 'معرض الصور', sub: 'شبكة صور تُفتح بحجم كبير', icon: 'camera', kind: 'form', preview: true, root: 'gallery', anchor: '#gallery', fields: [
      GROUP('العنوان')].concat(HEAD(), [
      GROUP('الزر بجانب العنوان'),
      TOG('button.show', 'إظهار الزر'),
      ROW(T('button.label', 'نص الزر'), ICON('button.icon', 'الأيقونة')),
      HREF('button.href', 'الزر يذهب إلى'),
      GROUP('الصور', 'الشكل الأجمل: 8 صور، منها صورتان «طويلة» وصورتان «عريضة».'),
      LIST('items', '', [IMG('image', 'الصورة'), T('alt', 'وصف الصورة'), SEL('size', 'الحجم في الشبكة', [['normal', 'عادي'], ['tall', 'طويل (صفّان)'], ['wide', 'عريض (عمودان)']])], {
        itemTitle: function (it) { return it.alt || 'صورة'; }, thumbOf: 'image', newItem: { image: '', alt: '', size: 'normal' }, addLabel: 'إضافة صورة', gallery: true, openUpTo: 0
      })
    ]) },

    { id: 'visit', group: 'المحتوى', title: 'زورونا والخريطة', sub: 'العنوان والأزرار والخريطة', icon: 'pin', kind: 'form', preview: true, root: 'visit', anchor: '#visit', fields: [
      GROUP('العنوان')].concat(HEAD(), [
      GROUP('صفوف المعلومات'),
      LIST('rows', '', [
        SEL('kind', 'النوع', [['text', 'نص / رابط'], ['hours', 'أوقات العمل (تلقائي من صفحة التواصل)']]),
        ROW(ICON('icon', 'الأيقونة'), T('title', 'العنوان')),
        TA('text', 'النص', { showIf: function (o) { return o.kind !== 'hours'; } }),
        HREF('href', 'رابط (اختياري)', { showIf: function (o) { return o.kind !== 'hours'; } })
      ], { itemTitle: function (it) { return it.title || 'صف'; }, iconOf: 'icon', newItem: { kind: 'text', icon: 'phone', title: '', text: '', href: '' }, addLabel: 'إضافة صف' }),
      GROUP('الأزرار'),
      LIST('buttons', '', [T('label', 'النص'), HREF('href', 'يذهب إلى'), SEL('style', 'الشكل', [['primary', 'ممتلئ (كراميل)'], ['ghost', 'مفرّغ']])], {
        itemTitle: function (it) { return it.label || 'زر'; }, newItem: { label: '', href: '@whatsapp', style: 'ghost' }, addLabel: 'إضافة زر'
      }),
      GROUP('الخريطة', 'افتح موقعكم في خرائط Google، اضغط على الدبوس، وانسخ الإحداثيات التي تظهر (مثل 30.4958, 47.8298).'),
      TOG('map.show', 'إظهار الخريطة'),
      COORDS({ showIf: function (o) { return o.map.show !== false; } })
    ]) },

    { id: 'footer', group: 'المحتوى', title: 'التذييل', sub: 'أسفل الصفحة', icon: 'footer', kind: 'form', preview: true, root: 'footer', anchor: '.site-footer', fields: [
      TA('text', 'النص تحت الشعار'),
      TA('address', 'العنوان'),
      TOG('showNav', 'إظهار روابط القائمة'),
      T('copyright', 'سطر الحقوق', { hint: 'اكتب {year} ليظهر العام الحالي تلقائياً.' }),
      T('toTopLabel', 'نص زر «للأعلى»'),
      NOTE('أيقونات التواصل في التذييل تُدار من صفحة «التواصل وأوقات العمل».')
    ] },

    { id: 'seo', group: 'المحتوى', title: 'محركات البحث والمشاركة', sub: 'العنوان والوصف وصورة المشاركة', icon: 'seo', kind: 'form', preview: true, anchor: '#top', fields: [
      GROUP('Google ومحركات البحث'),
      T('meta.title', 'عنوان الصفحة', { counter: 60 }),
      TA('meta.description', 'وصف الصفحة', { counter: 160 }),
      URLF('meta.siteUrl', 'عنوان الموقع بعد النشر (اختياري)', { placeholder: 'https://samar-cafe.com', hint: 'يُستخدم لروابط المشاركة الكاملة.' }),
      GROUP('الأيقونات وصورة المشاركة'),
      IMG('meta.ogImage', 'صورة المشاركة (واتساب، فيسبوك…)', { hint: 'المقاس المثالي 1200×630.' }),
      ROW(IMG('meta.favicon', 'أيقونة المتصفح', { contain: true }), IMG('meta.appleIcon', 'أيقونة الجوال', { contain: true }))
    ] },

    { id: 'layout', group: 'الإدارة', title: 'ترتيب الأقسام', sub: 'أظهر أو أخفِ أو رتّب أقسام الصفحة', icon: 'layers', kind: 'layout', preview: true },
    { id: 'media', group: 'الإدارة', title: 'مكتبة الصور', sub: 'ارفع الصور واستخدمها في أي مكان', icon: 'media', kind: 'media' },
    { id: 'status', group: 'الإدارة', title: 'حالة الموقع', sub: 'إيقاف الموقع مؤقتاً للصيانة أو إعادته للعمل', icon: 'alert', kind: 'status' },
    { id: 'backups', group: 'الإدارة', title: DB_MODE ? 'سجل الاستعادة' : 'النسخ الاحتياطية', sub: DB_MODE ? 'النسخة المنشورة والنسخ التاريخية للموقع' : 'كل حفظ يصنع نسخة تلقائياً', icon: 'backup', kind: 'backups' },
    { id: 'settings', group: 'الإدارة', title: 'الإعدادات والدخول', sub: 'الرابط السري والإحصاءات والتصدير', icon: 'settings', kind: 'settings' }
  ];
  var PAGE = {};
  PAGES.forEach(function (p) { PAGE[p.id] = p; });
  var SECTION_PAGE = { hero: 'hero', marquee: 'marquee', story: 'story', signatures: 'signatures', menu: 'menu', craft: 'craft', voices: 'voices', gallery: 'gallery', visit: 'visit' };

  /* ======================================================================
     Links (same rules as the server)
     ====================================================================== */
  var TOKENS = [
    ['@maps', 'خرائط Google'], ['@instagram', 'إنستغرام'], ['@whatsapp', 'واتساب'], ['@phone', 'اتصال هاتفي'],
    ['@email', 'البريد'], ['@tiktok', 'تيك توك'], ['@snapchat', 'سناب شات'], ['@facebook', 'فيسبوك']
  ];
  var ANCHORS = [['#top', 'أعلى الصفحة'], ['#story', 'حكايتنا'], ['#signatures', 'الأطباق المميزة'], ['#menu', 'المنيو'], ['#craft', 'الصنعة'], ['#voices', 'آراء الزوار'], ['#gallery', 'المعرض'], ['#visit', 'زورونا']];
  function resolveToken(href) {
    var L = state.draft.links || {};
    var digits = function (v) { return String(v || '').replace(/\D/g, ''); };
    switch (href) {
      case '@maps': return L.maps || '';
      case '@instagram': return L.instagram || '';
      case '@whatsapp': return digits(L.whatsapp) ? 'https://wa.me/' + digits(L.whatsapp) : '';
      case '@phone': return L.phone ? 'tel:' + String(L.phone).replace(/[^\d+]/g, '') : '';
      case '@email': return L.email ? 'mailto:' + L.email : '';
      case '@tiktok': return L.tiktok || '';
      case '@snapchat': return L.snapchat || '';
      case '@facebook': return L.facebook || '';
    }
    return '';
  }

  /* ======================================================================
     Draft autosave, publish, preview
     ====================================================================== */
  var visTracked = [];
  var draftTimer = null;
  var draftFlight = null;
  var pendingDraft = null;
  var editorAction = null;
  var pendingAction = null;

  function canWrite() {
    if (!DB_MODE) return true;
    return !!(state.user && (state.user.role === 'owner' || state.user.role === 'editor'));
  }
  function change() {
    if (!canWrite()) return;
    state.dirty = true;
    state.editSeq++;
    state.draftError = false;
    updateDirty();
    updateVisibility();
    schedulePreview();
    if (DB_MODE) scheduleDraftSave();
  }
  function updateDirty() {
    var publishButton = $('btn-save'), discardButton = $('btn-discard');
    $('dirty-badge').hidden = DB_MODE || !state.dirty;
    if (!DB_MODE) {
      publishButton.disabled = !state.dirty;
      discardButton.disabled = !state.dirty;
      return;
    }
    var writable = canWrite();
    var blocked = !writable || !!editorAction || !!state.conflict;
    var hasChanges = state.dirty || state.hasDraft;
    var retry = pendingAction && pendingAction.kind;
    var draftButton = $('btn-save-draft');
    draftButton.hidden = publishButton.hidden = discardButton.hidden = !writable;
    draftButton.disabled = blocked || !!retry || !state.dirty || !!draftFlight;
    publishButton.disabled = blocked || (retry ? retry !== 'publish' : !hasChanges);
    discardButton.disabled = blocked || (retry ? retry !== 'discard' : !hasChanges);
    publishButton.textContent = editorAction === 'publish' ? 'جارٍ النشر…' : retry === 'publish' ? 'إعادة محاولة النشر' : 'نشر التغييرات';
    discardButton.textContent = editorAction === 'discard' ? 'جارٍ تجاهل المسودة…' : retry === 'discard' ? 'إعادة محاولة التجاهل' : 'تجاهل المسودة';
    updateDraftStatus();
  }
  function updateDraftStatus() {
    var el = $('draft-status');
    var text = '';
    if (draftFlight) text = 'جارٍ حفظ المسودة…';
    else if (state.conflict) text = 'تعارض في المحتوى';
    else if (state.draftError) text = 'تعذّر حفظ المسودة';
    else if (state.dirty) text = 'تغييرات غير محفوظة';
    else if (state.hasDraft) text = 'حُفظت المسودة — لم تُنشر';
    if (el.textContent !== text) el.textContent = text;
    el.hidden = !text;
    el.classList.toggle('is-error', !!state.conflict || state.draftError);
    el.classList.toggle('is-saving', !!draftFlight);
  }
  function updateVisibility() {
    visTracked.forEach(function (v) {
      try { v.node.hidden = !v.f.showIf(v.obj, state.draft); } catch (e) { /* ignore */ }
    });
  }
  function conflictBanner() {
    var old = $('conflict-bar');
    if (old) old.remove();
    var body = state.conflict;
    if (!body) return;
    var published = body.code === 'content_conflict';
    var title = published ? 'تغيّر المحتوى المنشور على الخادم.' : 'تغيّرت المسودة المشتركة على الخادم.';
    var bar = h('div', { class: 'callout conflict-bar', id: 'conflict-bar' },
      h('strong', { text: title }),
      h('span', { text: 'المحتوى الذي أمامك باقٍ في المحرر. اختر كيف تتابع:' }),
      h('div', { class: 'conflict-actions' },
        h('button', { class: 'btn btn-ghost btn-sm', type: 'button', text: 'تحميل نسخة الخادم', onclick: loadServerDraft }),
        h('button', { class: 'btn btn-danger btn-sm', type: 'button', text: 'الاحتفاظ بنسختي', onclick: keepLocalDraft })));
    editor.insertBefore(bar, editor.firstChild);
  }
  function applyEditorSnapshot(snapshot) {
    state.saved = clone(snapshot.content);
    state.draft = clone(snapshot.draft || snapshot.content);
    state.hasDraft = !!snapshot.draft;
    state.revision = Number(snapshot.publishedRevision);
    state.draftRevision = Number(snapshot.draftRevision);
    previewUrls = Object.assign({}, snapshot.previewUrls || {});
    state.dirty = false;
    state.draftError = false;
    state.conflict = null;
    updateDirty();
  }
  async function loadServerDraft() {
    if (!await confirmDialog('تحميل نسخة الخادم', 'سيُستبدل المحتوى الظاهر في هذا المحرر بأحدث محتوى من الخادم. هل تريد المتابعة؟', 'تحميل')) return;
    return runEditorAction('reload', async function () {
      applyEditorSnapshot(await api('GET', 'draft?includePublished=1'));
      renderPage();
      toast('حُمّلت نسخة الخادم');
    });
  }
  async function keepLocalDraft() {
    var conflict = state.conflict;
    var published = conflict.code === 'content_conflict';
    var text = published
      ? 'ستبقى تعديلاتك في المحرر. يمكنك نشرها لاحقاً فوق النسخة المنشورة الأحدث.'
      : 'ستُستبدل المسودة المشتركة بالمحتوى الظاهر في محرّرك إذا لم تتغيّر مجدداً.';
    if (!await confirmDialog('الاحتفاظ بنسختي', text, 'متابعة', true) || conflict !== state.conflict) return;
    state.conflict = null;
    if (published) state.revision = conflict.currentRevision;
    else {
      state.draftRevision = conflict.currentDraftRevision;
      change();
    }
    conflictBanner();
    updateDirty();
    if (state.dirty) saveDraft();
  }

  function scheduleDraftSave() {
    clearTimeout(draftTimer);
    if (!state.conflict && !state.draftError && !editorAction && !pendingAction) {
      draftTimer = setTimeout(saveDraft, 900);
    }
  }

  function sendContentOperation(method, path, payload, signal) {
    return api(method, path, payload, false, signal).then(function (res) {
      if (!res.ok || res.operationId !== payload.operationId) throw new Error('لم يصل تأكيد العملية من الخادم');
      return res;
    });
  }
  function definitiveError(e) { return e.status >= 400 && e.status < 500; }
  function contentConflict(e) {
    if (e.code === 'draft_conflict' || e.code === 'content_conflict') {
      state.conflict = e.body;
      conflictBanner();
    }
  }
  /* Retry the exact in-flight snapshot before sending newer input. The reply
     confirms its sequence and token; it never replaces or cleans newer input. */
  function saveDraft(forAction) {
    if (draftFlight) return draftFlight;
    if (!DB_MODE || !canWrite() || state.conflict || pendingAction ||
        (editorAction && forAction !== true) || !state.dirty) return Promise.resolve(false);
    clearTimeout(draftTimer);
    if (!pendingDraft) {
      pendingDraft = {
        seq: state.editSeq,
        payload: { content: clone(state.draft), expectedDraftRevision: state.draftRevision, operationId: newOperationId() }
      };
    }
    var request = pendingDraft;
    draftFlight = sendContentOperation('PUT', 'draft', request.payload)
      .then(function (r) {
        pendingDraft = null;
        state.draftRevision = r.draftRevision;
        state.hasDraft = true;
        state.dirty = state.editSeq !== request.seq;
        state.draftError = false;
        if (state.page === 'media' && !editorAction) renderPage(true);
        return true;
      })
      .catch(function (e) {
        if (definitiveError(e)) pendingDraft = null;
        state.draftError = true;
        contentConflict(e);
        toast('تعذّر حفظ المسودة: ' + e.message + ' — تعديلاتك باقية في المحرر.', 'error');
        return false;
      })
      .finally(function () {
        draftFlight = null;
        updateDirty();
        if (state.dirty) scheduleDraftSave();
      });
    updateDirty();
    return draftFlight;
  }

  async function runEditorAction(kind, run) {
    if (editorAction || (pendingAction && pendingAction.kind !== kind)) return;
    editorAction = kind;
    editor.inert = kind !== 'publish';
    clearTimeout(draftTimer);
    updateDirty();
    try {
      await run();
    } catch (e) {
      if (definitiveError(e)) pendingAction = null;
      contentConflict(e);
      toast(e.message + ' — المحتوى الظاهر باقٍ في المحرر.', 'error');
    } finally {
      editorAction = null;
      editor.inert = false;
      updateDirty();
      if (state.dirty) scheduleDraftSave();
    }
  }

  async function publish() {
    if (!DB_MODE) return saveFileMode();
    if (!canWrite() || state.conflict || (!state.dirty && !state.hasDraft && !pendingAction)) return;
    var seq = state.editSeq;
    var content = clone(state.draft);
    return runEditorAction('publish', async function () {
      if (!pendingAction) {
        if ((pendingDraft || draftFlight) && !await saveDraft(true)) return;
        pendingAction = {
          kind: 'publish', seq: seq,
          payload: { content: content, expectedRevision: state.revision, draftRevision: state.draftRevision, operationId: newOperationId() }
        };
      }
      var r = await sendContentOperation('PUT', 'content', pendingAction.payload);
      var changed = state.editSeq !== pendingAction.seq;
      pendingAction = null;
      state.saved = clone(r.content);
      state.revision = r.revision;
      state.draftRevision = r.draftRevision;
      state.hasDraft = r.hasDraft;
      state.dirty = changed;
      state.draftError = false;
      if (!changed) state.draft = syncInto(state.draft, r.content);
      if (r.hasDraft) {
        state.conflict = { code: 'draft_conflict', currentDraftRevision: r.draftRevision };
        conflictBanner();
      }
      toast(r.hasDraft ? 'تم النشر ✓ — بقيت المسودة الأحدث محفوظة.' : 'تم النشر ✓ — التغييرات ظاهرة الآن للزوار');
    });
  }

  /* File mode keeps the original immediate-save behavior. */
  function saveFileMode() {
    if (!state.dirty) return;
    var btn = $('btn-save');
    btn.disabled = true;
    btn.textContent = 'جارٍ الحفظ…';
    api('PUT', 'content', { content: state.draft }).then(function (r) {
      var next = r.content || state.draft;
      if (state.draft && typeof state.draft === 'object') syncInto(state.draft, next);
      else state.draft = clone(next);
      state.saved = clone(next);
      state.dirty = false;
      updateDirty();
      toast('تم الحفظ ✓ — التغييرات ظاهرة الآن على الموقع');
    }).catch(function (e) {
      toast('تعذّر الحفظ: ' + e.message, 'error');
      btn.disabled = false;
    }).then(function () { btn.textContent = 'حفظ ونشر'; });
  }

  async function discard() {
    if (!DB_MODE) {
      if (!await confirmDialog('التراجع عن التغييرات', 'سيتم التراجع عن كل التغييرات غير المحفوظة والعودة لآخر نسخة منشورة.', 'تراجع', true)) return;
      state.draft = clone(state.saved);
      state.dirty = false;
      updateDirty();
      renderPage();
      return;
    }
    if (!canWrite() || state.conflict) return;
    if (!pendingAction && !await confirmDialog('تجاهل المسودة', 'ستُحذف المسودة المشتركة وتعود إلى آخر محتوى منشور. سيبقى المحتوى المنشور كما هو.', 'تجاهل المسودة', true)) return;
    return runEditorAction('discard', async function () {
      if (state.conflict) return;
      if (!pendingAction) {
        if (pendingDraft || draftFlight) await saveDraft(true);
        if (pendingDraft || state.conflict) return;
        pendingAction = {
          kind: 'discard', seq: state.editSeq,
          payload: { expectedDraftRevision: state.draftRevision, operationId: newOperationId() }
        };
      }
      var r = await sendContentOperation('DELETE', 'draft', pendingAction.payload);
      var changed = state.editSeq !== pendingAction.seq;
      pendingAction = null;
      if (changed) {
        state.saved = clone(r.content);
        state.revision = r.publishedRevision;
        state.draftRevision = r.draftRevision;
        state.hasDraft = false;
      } else {
        applyEditorSnapshot(r);
        renderPage();
      }
      toast('تم تجاهل المسودة. المحتوى المنشور لم يتغيّر.');
    });
  }

  var pv = { timer: null, seq: 0, scroll: 0, anchor: null };
  function pvState(t) { $('pv-state').textContent = t || ''; }
  function schedulePreview(delay) {
    clearTimeout(pv.timer);
    pv.seq++;
    var p = PAGE[state.page];
    if (!p || !p.preview) return;
    pvState('يتحدّث…');
    pv.timer = setTimeout(refreshPreview, delay == null ? 450 : delay);
  }
  function refreshPreview() {
    var seq = ++pv.seq;
    try { if (frame.contentWindow && frame.contentWindow.scrollY) pv.scroll = frame.contentWindow.scrollY; } catch (e) { /* ignore */ }
    api('POST', 'preview', { content: state.draft }, true).then(function (html) {
      if (seq !== pv.seq) return;
      frame.onload = function () {
        try {
          var w = frame.contentWindow, d = frame.contentDocument;
          d.documentElement.style.scrollBehavior = 'auto';
          if (pv.anchor) {
            var t = d.querySelector(pv.anchor);
            w.scrollTo(0, t ? Math.max(0, t.getBoundingClientRect().top + w.scrollY - (pv.anchor === '#hero' || pv.anchor === '#top' ? 0 : 70)) : 0);
            pv.anchor = null;
          } else {
            w.scrollTo(0, pv.scroll);
          }
        } catch (e) { /* ignore */ }
        pvState('');
      };
      frame.srcdoc = html;
    }).catch(function () { pvState('تعذّر التحديث'); });
  }
  function layoutPreview() {
    var sw = stage.clientWidth, sh = stage.clientHeight;
    if (!sw || !sh) return;
    if (state.device === 'mobile') {
      var W = 390, H = 844, s = Math.min(1, (sh - 32) / H, (sw - 24) / W);
      stage.classList.add('mobile');
      frame.style.width = W + 'px';
      frame.style.height = H + 'px';
      frame.style.transform = 'translateX(50%) scale(' + s + ')';
    } else {
      var DW = 1280, ds = sw / DW;
      stage.classList.remove('mobile');
      frame.style.width = DW + 'px';
      frame.style.height = Math.ceil(sh / ds) + 'px';
      frame.style.transform = 'scale(' + ds + ')';
    }
  }

  /* ======================================================================
     UI primitives: toast, modal, confirm
     ====================================================================== */
  function toast(msg, type) {
    var t = h('div', { class: 'toast' + (type === 'error' ? ' error' : ''), role: type === 'error' ? 'alert' : 'status', text: msg });
    $('toasts').appendChild(t);
    setTimeout(function () { t.remove(); }, type === 'error' ? 6000 : 3500);
  }
  function modal(title, body, foot, opts) {
    opts = opts || {};
    var prevFocus = document.activeElement;
    var close = function () { back.remove(); document.removeEventListener('keydown', onKey); if (prevFocus && prevFocus.focus) prevFocus.focus(); if (opts.onClose) opts.onClose(); };
    var onKey = function (e) { if (e.key === 'Escape') close(); };
    var box = h('div', { class: 'modal' + (opts.small ? ' sm' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'modal-head' }, h('h2', { text: title }), h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'إغلاق', html: svg('x'), onclick: close })),
      h('div', { class: 'modal-body' }, body),
      foot ? h('div', { class: 'modal-foot' }, foot) : null);
    var back = h('div', { class: 'modal-backdrop', onclick: function (e) { if (e.target === back) close(); } }, box);
    $('modal-root').appendChild(back);
    document.addEventListener('keydown', onKey);
    setTimeout(function () { var f = box.querySelector('input, button.btn-primary, .modal-body button'); if (f) f.focus(); }, 30);
    return { close: close, box: box };
  }
  function confirmDialog(title, message, okLabel, danger) {
    return new Promise(function (resolve) {
      var done = false;
      var m;
      var cancel = h('button', { class: 'btn', type: 'button', text: 'إلغاء', onclick: function () { m.close(); } });
      var ok = h('button', { class: 'btn ' + (danger ? 'btn-danger' : 'btn-primary'), type: 'button', text: okLabel || 'تأكيد', onclick: function () { done = true; m.close(); } });
      m = modal(title, h('p', { text: message, style: 'margin:0' }), [cancel, ok], { small: true, onClose: function () { resolve(done); } });
      setTimeout(function () { ok.focus(); }, 40);
    });
  }

  /* ======================================================================
     Pickers: media + icons
     ====================================================================== */
  /* ------------------------------------------------------------------
     Direct upload (intent → raw PUT → complete)

     The browser never sees the storage secret. It asks the server for a
     one-object capability, sends the bytes as-is, then asks the server to
     validate/adopt them. Intents are kept in localStorage so a dropped
     connection can be retried (the capability is idempotent until it
     expires), and any intent left over from a previous visit is completed on
     the next page load.
     ------------------------------------------------------------------ */
  var PENDING_KEY = 'samar:pending-uploads';
  var MAX_BYTES = 8 * 1024 * 1024;

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function pendingMap() {
    try { return JSON.parse(localStorage.getItem(PENDING_KEY) || '{}') || {}; } catch (e) { return {}; }
  }
  function pendingPut(digest, value) {
    var all = pendingMap();
    all[digest] = value;
    try { localStorage.setItem(PENDING_KEY, JSON.stringify(all)); } catch (e) { /* quota */ }
  }
  function pendingDrop(digest) {
    var all = pendingMap();
    if (!(digest in all)) return;
    delete all[digest];
    try { localStorage.setItem(PENDING_KEY, JSON.stringify(all)); } catch (e) { /* quota */ }
  }
  function pendingPrune() {
    var all = pendingMap(), now = Date.now(), changed = false;
    Object.keys(all).forEach(function (k) {
      if (!all[k] || !all[k].expiresAt || new Date(all[k].expiresAt).getTime() < now) { delete all[k]; changed = true; }
    });
    if (changed) { try { localStorage.setItem(PENDING_KEY, JSON.stringify(all)); } catch (e) { /* quota */ } }
  }

  function sha256Hex(blob) {
    if (!window.crypto || !window.crypto.subtle) return Promise.resolve('');
    return blob.arrayBuffer().then(function (buf) { return window.crypto.subtle.digest('SHA-256', buf); })
      .then(function (hash) {
        return Array.prototype.map.call(new Uint8Array(hash), function (b) { return ('00' + b.toString(16)).slice(-2); }).join('');
      })
      .catch(function () { return ''; });
  }

  /* Shrinks very large photos so the browser does not spend bandwidth on
     pixels the site never shows. GIFs and already-small files pass through
     untouched. */
  function shrinkImage(file) {
    return new Promise(function (resolve) {
      var read = function (blob) { resolve(blob); };
      if (/^image\/gif$/i.test(file.type) || file.size <= 1500000) return read(file);
      var reader = new FileReader();
      reader.onerror = function () { read(file); };
      reader.onload = function () {
        var img = new Image();
        img.onerror = function () { read(file); };
        img.onload = function () {
          var max = 1800, w = img.naturalWidth, h = img.naturalHeight;
          if (w <= max && h <= max) return read(file);
          var s = Math.min(1, max / Math.max(w, h));
          var cv = document.createElement('canvas');
          cv.width = Math.round(w * s); cv.height = Math.round(h * s);
          cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
          var type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
          cv.toBlob(function (blob) { read(blob && blob.size < file.size ? blob : file); }, type, 0.86);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function putBytes(url, blob, onProgress) {
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      xhr.open('PUT', url, true);
      xhr.setRequestHeader('Content-Type', blob.type || 'application/octet-stream');
      xhr.timeout = 120000;
      if (xhr.upload && onProgress) {
        xhr.upload.onprogress = function (e) { if (e.lengthComputable) onProgress(e.loaded, e.total); };
      }
      xhr.onload = function () {
        var body = {};
        try { body = JSON.parse(xhr.responseText || '{}'); } catch (e) { /* text */ }
        if (xhr.status >= 200 && xhr.status < 300) return resolve(body);
        var err = new Error(body.error || ('تعذّر رفع الصورة (HTTP ' + xhr.status + ')'));
        err.status = xhr.status;
        err.code = body.code;
        err.retry = xhr.status === 0 || xhr.status === 408 || xhr.status === 429 || xhr.status >= 500;
        reject(err);
      };
      xhr.onerror = function () {
        var err = new Error('انقطع الاتصال أثناء رفع الصورة');
        err.code = 'network'; err.retry = true;
        reject(err);
      };
      xhr.ontimeout = xhr.onerror;
      xhr.send(blob);
    });
  }

  function withRetry(fn, attempts, onWait) {
    var tries = attempts || 3;
    var run = function (n) {
      return fn().catch(function (e) {
        if (!e.retry || n >= tries) throw e;
        if (onWait) onWait(n);
        return sleep(500 * Math.pow(2, n - 1)).then(function () { return run(n + 1); });
      });
    };
    return run(1);
  }

  function completeIntent(uploadId) {
    return withRetry(function () {
      return api('POST', 'media/upload-complete', { uploadId: uploadId }).catch(function (err) {
        err.retry = !err.status || err.status === 429 || err.status >= 500;
        throw err;
      });
    }, 4);
  }

  function uploadOne(file, onProgress) {
    if (!/^image\/(jpeg|png|webp|gif)$/i.test(file.type)) {
      return Promise.reject(new Error('«' + file.name + '»: يُسمح فقط بصور JPG أو PNG أو WebP أو GIF'));
    }
    return shrinkImage(file).then(function (blob) {
      if (!DB_MODE) {
        return new Promise(function (resolve, reject) {
          var reader = new FileReader();
          reader.onerror = function () { reject(new Error('تعذّر قراءة الملف')); };
          reader.onload = function () {
            api('POST', 'media', { name: file.name, data: reader.result }).then(resolve, reject);
          };
          reader.readAsDataURL(blob);
        });
      }
      var mime = blob.type || file.type;
      if (blob.size > MAX_BYTES) throw new Error('«' + file.name + '» أكبر من 8 ميغابايت حتى بعد التصغير');
      return sha256Hex(blob).then(function (digest) {
        var resume = digest ? pendingMap()[digest] : null;
        if (resume && new Date(resume.expiresAt).getTime() > Date.now()) {
          return { blob: blob, digest: digest, intent: resume };
        }
        return api('POST', 'media/upload-intent', { name: file.name, mime: mime, size: blob.size, sha256: digest || undefined })
          .then(function (intent) {
            if (intent && intent.dedup) return { dedup: true, item: intent.item };
            var record = { uploadId: intent.uploadId, uploadUrl: intent.uploadUrl, expiresAt: intent.expiresAt, name: file.name, mime: mime, size: blob.size };
            if (digest) pendingPut(digest, record);
            return { blob: blob, digest: digest, intent: record };
          });
      }).then(function (step) {
        if (step.dedup) return step.item;
        var record = step.intent;
        return withRetry(function () { return putBytes(record.uploadUrl, step.blob, onProgress); }, 3)
          .then(function () { return completeIntent(record.uploadId); }, function (putError) {
            // A successful PUT can lose its reply. Completion verifies the stored digest.
            return completeIntent(record.uploadId).catch(function () { throw putError; });
          })
          .then(function (done) {
            if (step.digest) pendingDrop(step.digest);
            return done.item;
          })
          .catch(function (e) {
            /* Keep the intent so retrying the same file resumes it. */
            if (step.digest && (e.status === 410 || e.code === 'upload_expired' || e.code === 'upload_missing')) pendingDrop(step.digest);
            throw e;
          });
      });
    });
  }

  function finishPendingUploads() {
    pendingPrune();
    var all = pendingMap();
    Object.keys(all).forEach(function (digest) {
      var rec = all[digest];
      if (!rec || !rec.uploadId) return;
      api('POST', 'media/upload-complete', { uploadId: rec.uploadId })
        .then(function () { pendingDrop(digest); })
        .catch(function (e) {
          if (e.status === 410 || e.code === 'upload_not_found') pendingDrop(digest);
        });
    });
  }

  function uploadFiles(files) {
    var list = Array.prototype.slice.call(files || []);
    var results = [];
    return list.reduce(function (p, file) {
      return p.then(function () {
        return uploadOne(file, function (loaded, total) {
          if (total && loaded === total) toast('اكتمل نقل «' + file.name + '»، جارٍ التحقق…');
        }).then(function (item) {
          results.push({ url: item.url, id: item.id || '', name: item.name || file.name, item: item });
        }).catch(function (e) {
          toast('«' + file.name + '»: ' + e.message + (e.retry ? ' — أعد المحاولة بنفس الملف لاستكمال الرفع.' : ''), 'error');
        });
      });
    }, Promise.resolve()).then(function () {
      if (results.length) toast(results.length === 1 ? 'تم رفع الصورة ✓' : 'تم رفع ' + NF.format(results.length) + ' صور ✓');
      return results;
    });
  }
  function dropzone(onFiles) {
    var input = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp,image/gif', multiple: true, hidden: true, onchange: function () { onFiles(input.files); input.value = ''; } });
    var dz = h('div', { class: 'dropzone' },
      h('div', { html: svg('upload'), style: 'display:inline-grid;width:28px;height:28px;color:var(--accent)' }),
      h('p', { text: 'اسحب الصور وأفلتها هنا، أو' }),
      h('button', { class: 'btn btn-primary btn-sm', type: 'button', text: 'اختر صوراً من جهازك', onclick: function () { input.click(); } }),
      h('p', { class: 'hint', style: 'font-size:.8rem;color:var(--muted);margin:10px 0 0', text: 'JPG أو PNG أو WebP أو GIF — الصور الكبيرة تُصغَّر تلقائياً.' }),
      input);
    ['dragenter', 'dragover'].forEach(function (ev) { dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('over'); }); });
    ['dragleave', 'drop'].forEach(function (ev) { dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.remove('over'); }); });
    dz.addEventListener('drop', function (e) { if (e.dataTransfer && e.dataTransfer.files.length) onFiles(e.dataTransfer.files); });
    return dz;
  }
  function mediaThumb(item, contain) {
    /* A draft-only image is served through a short-lived signed preview, not
       through its /uploads URL. The stored URL is still what gets saved into
       the document, so publication keeps using the same stable path. */
    var viewUrl = item.previewUrl || item.url;
    return h('div', { class: 'mi-img' + (contain || /\.svg$/i.test(item.url) || /icon|favicon/i.test(item.name) ? ' contain' : ''), style: 'background-image:url("' + viewUrl + '")' });
  }
  function openMediaPicker(currentUrl, currentId, onPick) {
    var grid = h('div', { class: 'media-grid' }, h('div', { class: 'loading' }, h('div', { class: 'spinner' })));
    var m;
    function load(selectUrl) {
      api('GET', 'media').then(function (r) {
        grid.innerHTML = '';
        r.items.forEach(function (it) {
          var selected = currentId ? (it.id && it.id === currentId) : (!it.id && it.url === currentUrl);
          var b = h('button', { type: 'button', class: 'media-item' + (selected ? ' selected' : ''), title: it.name, onclick: function () { onPick(it); m.close(); } },
            mediaThumb(it), h('span', { class: 'mi-cap', text: it.name }), it.builtin ? h('span', { class: 'mi-badge', text: 'أصلية' }) : null);
          grid.appendChild(b);
          if (selectUrl && it.url === selectUrl) { onPick(it); m.close(); }
        });
      }).catch(function (e) { grid.innerHTML = ''; grid.appendChild(h('p', { text: e.message })); });
    }
    var dz = dropzone(function (files) {
      uploadFiles(files).then(function (res) { load(res.length === 1 ? res[0].url : null); });
    });
    m = modal('اختيار صورة', [dz, grid]);
    load();
  }
  function openIconPicker(current, onPick) {
    var grid = h('div', { class: 'icon-grid' });
    var m;
    function draw(q) {
      grid.innerHTML = '';
      Object.keys(ICONS).forEach(function (k) {
        var ic = ICONS[k];
        if (q && ic.label.indexOf(q) === -1 && k.indexOf(q.toLowerCase()) === -1) return;
        grid.appendChild(h('button', { type: 'button', class: k === current ? 'selected' : '', title: ic.label, onclick: function () { onPick(k); m.close(); } },
          h('span', { html: '<svg viewBox="0 0 24 24" aria-hidden="true">' + ic.svg + '</svg>' }), h('span', { text: ic.label })));
      });
    }
    var search = h('input', { class: 'input', type: 'search', placeholder: 'ابحث عن أيقونة…', style: 'margin-bottom:14px', oninput: function () { draw(search.value.trim()); } });
    m = modal('اختيار أيقونة', [search, grid]);
    draw('');
  }

  /* ======================================================================
     Form builder
     ====================================================================== */
  function fieldWrap(f, control, id) {
    var wrap = h('div', { class: 'field' });
    if (f.label) wrap.appendChild(h(id ? 'label' : 'div', id ? { for: id, text: f.label } : { class: 'field-label', text: f.label }));
    append(wrap, control);
    if (f.hint) wrap.appendChild(h('p', { class: 'hint', text: f.hint }));
    return wrap;
  }

  function renderField(f, obj, ctx) {
    var id = nid(), node;
    var val = f.key ? getIn(obj, f.key) : undefined;
    switch (f.type) {
      case 'row': {
        node = h('div', { class: 'row2' });
        f.fields.forEach(function (sf) { var n = renderField(sf, obj, ctx); if (n) node.appendChild(n); });
        return node;
      }
      case 'colors': {
        node = h('div', { class: 'colors-grid' });
        f.fields.forEach(function (sf) { node.appendChild(renderField(sf, obj, ctx)); });
        return node;
      }
      case 'group':
        return h('div', null, h('h4', { class: 'group-title', style: 'font-size:.95rem;margin-top:6px', text: f.label }), f.hint ? h('p', { class: 'group-hint', text: f.hint }) : null);
      case 'note':
        return h('div', { class: 'callout' }, h('span', { html: svg('info') }), h('span', { text: f.text }));
      case 'action':
        return h('div', null, h('button', { class: 'btn btn-sm', type: 'button', text: f.label, onclick: function () { f.run(obj); change(); renderPage(true); } }));

      case 'text': {
        var inp = h('input', { class: 'input', id: id, type: 'text', value: val == null ? '' : val, placeholder: f.placeholder || '', dir: f.dir || null });
        var counter = f.counter ? h('div', { class: 'counter' }) : null;
        var upd = function () { if (counter) { counter.textContent = NF.format(inp.value.length) + ' / ' + NF.format(f.counter); counter.classList.toggle('over', inp.value.length > f.counter); } };
        inp.addEventListener('input', function () { setIn(obj, f.key, inp.value); upd(); change(); });
        upd();
        return fieldWrap(f, [inp, counter], id);
      }
      case 'textarea': {
        var ta = h('textarea', { class: 'textarea', id: id, rows: f.rows || 3, placeholder: f.placeholder || '' });
        ta.value = val == null ? '' : val;
        var cnt = f.counter ? h('div', { class: 'counter' }) : null;
        var upd2 = function () { if (cnt) { cnt.textContent = NF.format(ta.value.length) + ' / ' + NF.format(f.counter); cnt.classList.toggle('over', ta.value.length > f.counter); } };
        ta.addEventListener('input', function () { setIn(obj, f.key, ta.value); upd2(); change(); });
        upd2();
        return fieldWrap(f, [ta, cnt], id);
      }
      case 'number': {
        var ni = h('input', { class: 'input', id: id, type: 'number', step: 'any', value: val == null ? '' : val, dir: 'ltr' });
        ni.addEventListener('input', function () { setIn(obj, f.key, ni.value === '' ? '' : Number(ni.value)); change(); });
        return fieldWrap(f, ni, id);
      }
      case 'time': {
        var ti = h('input', { class: 'input', id: id, type: 'time', value: val || '', dir: 'ltr' });
        ti.addEventListener('input', function () { setIn(obj, f.key, ti.value); change(); });
        return fieldWrap(f, ti, id);
      }
      case 'toggle': {
        var cb = h('input', { type: 'checkbox', id: id, checked: val !== false });
        cb.addEventListener('change', function () { setIn(obj, f.key, cb.checked); change(); });
        return h('div', { class: 'field' }, h('label', { class: 'toggle', for: id }, cb, h('span', { class: 'sw' }), h('span', { text: f.label })), f.hint ? h('p', { class: 'hint', text: f.hint }) : null);
      }
      case 'select': {
        var sel = h('select', { class: 'select', id: id });
        f.options.forEach(function (o) { sel.appendChild(h('option', { value: o[0], text: o[1] })); });
        sel.value = val == null ? f.options[0][0] : val;
        sel.addEventListener('change', function () { setIn(obj, f.key, sel.value); change(); if (ctx && ctx.onSelect) ctx.onSelect(); });
        return fieldWrap(f, sel, id);
      }
      case 'color': {
        var cv = /^#[0-9a-f]{6}$/i.test(val || '') ? val : '#000000';
        var cp = h('input', { type: 'color', value: cv, 'aria-label': f.label });
        var ct = h('input', { class: 'input', id: id, type: 'text', value: val || '', dir: 'ltr', maxlength: 7 });
        cp.addEventListener('input', function () { ct.value = cp.value; setIn(obj, f.key, cp.value); change(); });
        ct.addEventListener('input', function () { if (/^#[0-9a-f]{6}$/i.test(ct.value)) { cp.value = ct.value; setIn(obj, f.key, ct.value); change(); } });
        return fieldWrap(f, h('div', { class: 'color-field' }, cp, ct), id);
      }
      case 'days': {
        var cur = Array.isArray(val) ? val.map(Number) : [];
        var order = [[6, 'السبت'], [0, 'الأحد'], [1, 'الاثنين'], [2, 'الثلاثاء'], [3, 'الأربعاء'], [4, 'الخميس'], [5, 'الجمعة']];
        var box = h('div', { class: 'days', role: 'group', 'aria-label': f.label });
        order.forEach(function (d) {
          var c = h('input', { type: 'checkbox', checked: cur.indexOf(d[0]) !== -1 });
          c.addEventListener('change', function () {
            var arr = (getIn(obj, f.key) || []).map(Number).filter(function (x) { return x !== d[0]; });
            if (c.checked) arr.push(d[0]);
            setIn(obj, f.key, arr.sort());
            change();
          });
          box.appendChild(h('label', null, c, d[1]));
        });
        return fieldWrap(f, box);
      }
      case 'image': {
        var thumb = h('div', { class: 'img-thumb' + (f.contain ? ' contain' : '') });
        var pathEl = h('div', { class: 'path' });
        var rm = h('button', { class: 'btn btn-sm btn-ghost', type: 'button', text: 'إزالة' });
        var idKey = f.idKey || null;
        var draw = function () {
          var v = getIn(obj, f.key) || '';
          var src = previewFor(v);
          thumb.style.backgroundImage = src ? 'url("' + src + '")' : '';
          thumb.textContent = v ? '' : 'بدون صورة';
          pathEl.textContent = v || '—';
          rm.hidden = !v;
        };
        var pick = h('button', { class: 'btn btn-sm', type: 'button', text: 'اختيار / رفع صورة', onclick: function () {
          openMediaPicker(getIn(obj, f.key), idKey ? getIn(obj, idKey) : '', function (item) {
            if (item.previewUrl) previewUrls[item.url] = item.previewUrl;
            setIn(obj, f.key, item.url);
            if (idKey) setIn(obj, idKey, item.id || '');
            draw(); change(); ctx && ctx.onItemChange && ctx.onItemChange();
          });
        } });
        rm.addEventListener('click', function () {
          setIn(obj, f.key, '');
          if (idKey) setIn(obj, idKey, '');
          draw(); change(); ctx && ctx.onItemChange && ctx.onItemChange();
        });
        draw();
        return fieldWrap(f, h('div', { class: 'img-field' }, thumb, h('div', { class: 'img-meta' }, pathEl, h('div', { class: 'btns' }, pick, rm))));
      }
      case 'icon': {
        var sw = h('span', { class: 'icon-swatch' });
        var nm = h('span', { style: 'font-size:.88rem;color:var(--ink-2)' });
        var drawI = function () {
          var k = getIn(obj, f.key);
          sw.innerHTML = ICONS[k] ? '<svg viewBox="0 0 24 24" aria-hidden="true">' + ICONS[k].svg + '</svg>' : '';
          nm.textContent = ICONS[k] ? ICONS[k].label : 'بدون أيقونة';
        };
        drawI();
        var btn = h('button', { class: 'btn btn-sm', type: 'button', text: 'تغيير', onclick: function () {
          openIconPicker(getIn(obj, f.key), function (k) { setIn(obj, f.key, k); drawI(); change(); ctx && ctx.onItemChange && ctx.onItemChange(); });
        } });
        return fieldWrap(f, h('div', { class: 'icon-field' }, sw, nm, btn));
      }
      case 'href': {
        var hi = h('input', { class: 'input', id: id, type: 'text', value: val || '', dir: 'ltr', placeholder: 'https://… أو #menu أو @maps' });
        var quick = h('select', { class: 'select', 'aria-label': 'اختيار سريع' });
        quick.appendChild(h('option', { value: '', text: 'اختيار سريع…' }));
        var g1 = h('optgroup', { label: 'روابط التواصل (من صفحة التواصل)' });
        TOKENS.forEach(function (t) { g1.appendChild(h('option', { value: t[0], text: t[1] })); });
        var g2 = h('optgroup', { label: 'أقسام الصفحة' });
        ANCHORS.forEach(function (t) { g2.appendChild(h('option', { value: t[0], text: t[1] })); });
        quick.appendChild(g1); quick.appendChild(g2);
        var res = h('div', { class: 'href-resolved' });
        var drawH = function () {
          var v = (hi.value || '').trim();
          res.classList.remove('warn');
          res.style.direction = v.charAt(0) === '@' && resolveToken(v) ? 'ltr' : 'rtl';
          if (!v) { res.textContent = ''; return; }
          if (v.charAt(0) === '@') {
            var tk = TOKENS.filter(function (t) { return t[0] === v; })[0];
            var r = resolveToken(v);
            if (!tk) { res.textContent = '⚠ رابط مرجعي غير معروف'; res.classList.add('warn'); }
            else if (!r) { res.textContent = '⚠ لم يُضف رابط «' + tk[1] + '» بعد في صفحة «التواصل وأوقات العمل» — الزر لن يعمل حتى تضيفه.'; res.classList.add('warn'); }
            else res.textContent = r + ' →';
          } else if (v.charAt(0) === '#') {
            var an = ANCHORS.filter(function (t) { return t[0] === v; })[0];
            var lay = (state.draft.layout || []).filter(function (s) { return '#' + s.id === v; })[0];
            res.classList.toggle('warn', !!(lay && lay.visible === false));
            res.textContent = an ? (lay && lay.visible === false ? '⚠ قسم «' + an[1] + '» مخفي حالياً' : '← قسم «' + an[1] + '»') : '';
          } else if (!/^(https?:|mailto:|tel:|\/)/i.test(v)) {
            res.textContent = '⚠ يُفضّل أن يبدأ الرابط بـ https://'; res.classList.add('warn');
          } else res.textContent = '';
        };
        hi.addEventListener('input', function () { setIn(obj, f.key, hi.value.trim()); drawH(); change(); });
        quick.addEventListener('change', function () { if (!quick.value) return; hi.value = quick.value; quick.value = ''; setIn(obj, f.key, hi.value); drawH(); change(); });
        drawH();
        return fieldWrap(f, [h('div', { class: 'href-field' }, hi, quick), res], id);
      }
      case 'coords': {
        var m = obj.map || (obj.map = {});
        var lat = h('input', { class: 'input', type: 'number', step: 'any', value: m.lat == null ? '' : m.lat, dir: 'ltr', 'aria-label': 'خط العرض' });
        var lng = h('input', { class: 'input', type: 'number', step: 'any', value: m.lng == null ? '' : m.lng, dir: 'ltr', 'aria-label': 'خط الطول' });
        var zoom = h('input', { class: 'input', type: 'number', min: 3, max: 20, value: m.zoom || 16, dir: 'ltr', 'aria-label': 'التقريب' });
        var paste = h('input', { class: 'input', type: 'text', dir: 'ltr', placeholder: 'الصق هنا: 30.4958, 47.8298' });
        var link = h('a', { href: '#', target: '_blank', rel: 'noopener', style: 'font-size:.85rem' }, 'تحقّق من الموقع على الخريطة ↗');
        var sync = function () { link.href = 'https://www.google.com/maps?q=' + (m.lat || 0) + ',' + (m.lng || 0); };
        lat.addEventListener('input', function () { m.lat = Number(lat.value); sync(); change(); });
        lng.addEventListener('input', function () { m.lng = Number(lng.value); sync(); change(); });
        zoom.addEventListener('input', function () { m.zoom = Number(zoom.value) || 16; change(); });
        paste.addEventListener('input', function () {
          var nums = (paste.value.match(/-?\d+(\.\d+)?/g) || []).map(Number);
          if (nums.length >= 2 && Math.abs(nums[0]) <= 90 && Math.abs(nums[1]) <= 180) {
            m.lat = nums[0]; m.lng = nums[1]; lat.value = nums[0]; lng.value = nums[1]; sync(); change();
            paste.value = ''; toast('تم تحديث الإحداثيات ✓');
          }
        });
        sync();
        return h('div', { class: 'fields' },
          fieldWrap({ label: 'لصق سريع للإحداثيات' }, paste),
          h('div', { class: 'row2' }, fieldWrap({ label: 'خط العرض (Latitude)' }, lat), fieldWrap({ label: 'خط الطول (Longitude)' }, lng)),
          h('div', { class: 'row2' }, fieldWrap({ label: 'درجة التقريب (3–20)' }, zoom), h('div', { class: 'field', style: 'align-content:end' }, link)));
      }
      case 'strings': return renderStrings(f, obj);
      case 'list': return renderList(f, obj);
    }
    return null;
  }

  function renderFields(fields, obj, ctx) {
    var wrap = h('div', { class: 'fields' });
    fields.forEach(function (f) {
      var node = renderField(f, obj, ctx);
      if (!node) return;
      if (f.showIf) { visTracked.push({ node: node, f: f, obj: obj }); node.hidden = !f.showIf(obj, state.draft); }
      wrap.appendChild(node);
    });
    return wrap;
  }

  function moveItem(arr, i, d) { var j = i + d; if (j < 0 || j >= arr.length) return; var t = arr[i]; arr[i] = arr[j]; arr[j] = t; }

  function renderStrings(f, obj) {
    var arr = getIn(obj, f.key);
    if (!Array.isArray(arr)) { arr = []; setIn(obj, f.key, arr); }
    var box = h('div', { class: 'list' });
    function draw(focusIndex) {
      box.innerHTML = '';
      arr.forEach(function (s, i) {
        var inp = f.textarea ? h('textarea', { class: 'textarea', rows: 3, 'aria-label': (f.label || '') + ' ' + (i + 1) }) : h('input', { class: 'input', type: 'text', 'aria-label': (f.label || '') + ' ' + (i + 1) });
        inp.value = s || '';
        inp.addEventListener('input', function () { arr[i] = inp.value; change(); });
        box.appendChild(h('div', { class: 'strlist-row' }, inp, h('div', { class: 'li-actions' },
          h('button', { class: 'icon-btn', type: 'button', title: 'لأعلى', 'aria-label': 'تحريك لأعلى', html: svg('up'), disabled: i === 0, onclick: function () { moveItem(arr, i, -1); draw(); change(); } }),
          h('button', { class: 'icon-btn', type: 'button', title: 'لأسفل', 'aria-label': 'تحريك لأسفل', html: svg('down'), disabled: i === arr.length - 1, onclick: function () { moveItem(arr, i, 1); draw(); change(); } }),
          h('button', { class: 'icon-btn danger', type: 'button', title: 'حذف', 'aria-label': 'حذف', html: svg('trash'), onclick: function () { arr.splice(i, 1); draw(); change(); } }))));
        if (focusIndex === i) setTimeout(function () { inp.focus(); }, 0);
      });
      box.appendChild(h('button', { class: 'btn btn-sm list-add', type: 'button', html: svg('plus') + ' ' + (f.addLabel || 'إضافة'), onclick: function () { arr.push(''); draw(arr.length - 1); change(); } }));
    }
    draw();
    return fieldWrap({ label: f.label, hint: f.hint }, box);
  }

  // Remove gallery placements only. The same asset can appear more than once.
  function galleryOriginals(items) {
    var entries = [];
    items.forEach(function (item, index) {
      if (item && /^\/assets\/img\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(item.image)) {
        entries.push({ item: item, index: index, image: item.image });
      }
    });
    return entries;
  }

  function removeGalleryPhotos(items, entries) {
    if (!canWrite() || !entries.length) return;
    var message = entries.length === 1
      ? 'حذف «' + (entries[0].item.alt || 'الصورة رقم ' + NF.format(entries[0].index + 1)) + '» من المعرض؟'
      : 'هل تريد حذف الصور المحددة من المعرض؟ عددها ' + NF.format(entries.length) + '.';
    message += ' ستبقى الملفات في المكتبة ولن تتأثر الأقسام الأخرى أو النسخ السابقة.';
    message += DB_MODE ? ' يظهر التغيير للزوار بعد النشر.' : ' يظهر التغيير للزوار بعد الحفظ.';
    return confirmDialog('حذف من معرض الصور', message, 'حذف من المعرض', true).then(function (ok) {
      if (!ok || !canWrite()) return;
      if (!state.draft || !state.draft.gallery || state.draft.gallery.items !== items ||
          entries.some(function (e) { return items[e.index] !== e.item || e.item.image !== e.image; })) {
        toast('تغيّر المعرض. راجع الصور وحدّدها من جديد.', 'error');
        return;
      }
      entries.slice().sort(function (a, b) { return b.index - a.index; }).forEach(function (e) {
        items.splice(e.index, 1);
      });
      change();
      renderPage(true);
      toast(entries.length === 1 ? 'حُذفت الصورة من المعرض' : 'حُذفت الصور المحددة من المعرض');
    });
  }

  function galleryRemovalButton() {
    return h('button', { type: 'button', class: 'btn btn-sm btn-danger gallery-remove',
      html: svg('trash') + ' حذف الصور الأصلية من المعرض', onclick: function () {
        if (!canWrite()) return;
        var items = state.draft && state.draft.gallery && state.draft.gallery.items;
        var entries = Array.isArray(items) ? galleryOriginals(items) : [];
        if (!entries.length) return toast('لا توجد صور أصلية في المعرض.');
        var grid = h('div', { class: 'gallery-picker' });
        var all = h('input', { type: 'checkbox', onchange: function () {
          boxes.forEach(function (box) { box.checked = all.checked; });
          refresh();
        } });
        var count = h('span', { role: 'status' });
        var boxes = entries.map(function (entry) {
          var box = h('input', { type: 'checkbox', onchange: refresh });
          grid.appendChild(h('label', { class: 'gallery-choice' },
            h('img', { src: previewFor(entry.image), alt: '', loading: 'lazy' }),
            h('span', {}, box, NF.format(entry.index + 1) + ' · ' + (entry.item.alt || 'صورة'))));
          return box;
        });
        function selected() { return entries.filter(function (_, i) { return boxes[i].checked; }); }
        function refresh() {
          var n = selected().length;
          all.checked = n === entries.length;
          all.indeterminate = n > 0 && !all.checked;
          count.textContent = 'المحدد ' + NF.format(n) + ' من ' + NF.format(entries.length);
          remove.disabled = n === 0;
        }
        var remove = h('button', { type: 'button', class: 'btn btn-danger', text: 'حذف المحدد', onclick: function () {
          var chosen = selected();
          if (!chosen.length) return;
          dialog.close();
          removeGalleryPhotos(items, chosen);
        } });
        var cancel = h('button', { type: 'button', class: 'btn', text: 'إلغاء', onclick: function () { dialog.close(); } });
        refresh();
        var dialog = modal('حذف الصور الأصلية من المعرض', [
          h('p', { class: 'group-hint', text: 'اختر صورة واحدة أو أكثر. تبقى الملفات في المكتبة، ولا يشمل التحديد الصور التي رفعتها.' }),
          h('div', { class: 'gallery-select' }, h('label', {}, all, 'تحديد الكل'), count),
          grid
        ], [cancel, remove]);
      } });
  }

  var EXPANDED = new WeakMap();
  function renderList(f, obj) {
    var arr = getIn(obj, f.key);
    if (!Array.isArray(arr)) { arr = []; setIn(obj, f.key, arr); }
    var box = h('div', { class: 'list' });
    function draw(openItem) {
      box.innerHTML = '';
      if (f.gallery && canWrite()) box.appendChild(galleryRemovalButton());
      arr.forEach(function (item, i) {
        if (item === openItem) EXPANDED.set(item, true);
        var expanded = EXPANDED.has(item) ? EXPANDED.get(item) : arr.length <= (f.openUpTo == null ? 2 : f.openUpTo);
        var titleEl = h('span', { class: 'li-title' });
        var subEl = h('span', { class: 'li-sub' });
        var thumb = f.thumbOf ? h('span', { class: 'li-thumb' }) : null;
        var iconEl = f.iconOf ? h('span', { class: 'icon-swatch', style: 'width:30px;height:30px;border-radius:8px' }) : null;
        var num = f.numbered ? h('span', { class: 'li-num', text: NF.format(i + 1) }) : null;
        var refresh = function () {
          titleEl.textContent = (f.itemTitle && f.itemTitle(item, i)) || ('عنصر ' + (i + 1));
          subEl.textContent = f.subOf ? f.subOf(item) : '';
      if (thumb) thumb.style.backgroundImage = item[f.thumbOf] ? 'url("' + previewFor(item[f.thumbOf]) + '")' : '';
          if (iconEl) iconEl.innerHTML = ICONS[item[f.iconOf]] ? '<svg viewBox="0 0 24 24" aria-hidden="true" style="width:17px;height:17px">' + ICONS[item[f.iconOf]].svg + '</svg>' : '';
        };
        refresh();
        var li = h('div', { class: 'list-item' + (expanded ? '' : ' collapsed') });
        var tog = h('button', { type: 'button', class: 'li-toggle', 'aria-expanded': String(expanded) },
          h('span', { html: '<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>' }), num, thumb, iconEl, titleEl, subEl);
        tog.addEventListener('click', function () {
          var e = li.classList.toggle('collapsed');
          EXPANDED.set(item, !e);
          tog.setAttribute('aria-expanded', String(!e));
        });
        var acts = h('div', { class: 'li-actions' },
          h('button', { class: 'icon-btn', type: 'button', title: 'لأعلى', 'aria-label': 'تحريك لأعلى', html: svg('up'), disabled: i === 0, onclick: function () { moveItem(arr, i, -1); draw(); change(); } }),
          h('button', { class: 'icon-btn', type: 'button', title: 'لأسفل', 'aria-label': 'تحريك لأسفل', html: svg('down'), disabled: i === arr.length - 1, onclick: function () { moveItem(arr, i, 1); draw(); change(); } }),
          h('button', { class: 'icon-btn', type: 'button', title: 'تكرار', 'aria-label': 'تكرار', html: svg('copy'), disabled: f.max && arr.length >= f.max, onclick: function () { var c = clone(item); arr.splice(i + 1, 0, c); draw(c); change(); } }),
          h('button', { class: 'icon-btn danger', type: 'button', title: f.gallery ? 'حذف الصورة من المعرض' : 'حذف', 'aria-label': f.gallery ? 'حذف الصورة رقم ' + NF.format(i + 1) + ' من المعرض' : 'حذف', html: svg('trash'), onclick: function () {
            if (f.gallery) return removeGalleryPhotos(arr, [{ item: item, index: i, image: item.image }]);
            confirmDialog('حذف العنصر', 'هل تريد حذف «' + titleEl.textContent + '»؟ يمكنك التراجع قبل الحفظ.', 'حذف', true).then(function (ok) { if (ok) { arr.splice(i, 1); draw(); change(); } });
          } }));
        var body = h('div', { class: 'li-body' });
        body.appendChild(renderFields(f.fields, item, { onItemChange: refresh, onSelect: refresh }));
        body.addEventListener('input', refresh);
        li.appendChild(h('div', { class: 'li-head' }, tog, acts));
        li.appendChild(body);
        box.appendChild(li);
      });
      var add = h('button', { class: 'btn btn-sm list-add', type: 'button', html: svg('plus') + ' ' + (f.addLabel || 'إضافة'), disabled: f.max && arr.length >= f.max, onclick: function () {
        var n = clone(f.newItem || {});
        arr.push(n); draw(n); change();
        setTimeout(function () { var inp = box.lastElementChild.previousElementSibling && box.lastElementChild.previousElementSibling.querySelector('input, textarea, select'); if (inp) inp.focus(); }, 0);
      } });
      box.appendChild(add);
      if (f.max && arr.length >= f.max) box.appendChild(h('p', { class: 'hint', style: 'font-size:.8rem;color:var(--muted);margin:0', text: 'الحد الأقصى ' + NF.format(f.max) + '.' }));
    }
    draw();
    return fieldWrap({ label: f.label, hint: f.hint }, box);
  }

  function renderForm(p) {
    var root = p.root ? state.draft[p.root] : state.draft;
    if (p.root && !root) { state.draft[p.root] = {}; root = state.draft[p.root]; }
    if (p.root && SECTION_PAGE[p.id]) {
      var lay = (state.draft.layout || []).filter(function (s) { return s.id === p.id; })[0];
      if (lay && lay.visible === false) {
        editor.appendChild(h('div', { class: 'callout warn' }, h('span', { html: svg('alert') }),
          h('span', null, 'هذا القسم مخفي حالياً من الموقع. ', h('a', { href: '#/layout', text: 'أظهره من «ترتيب الأقسام»' }))));
      }
    }
    var card = null, list = [];
    var flush = function () {
      if (!list.length && !card) return;
      var c = card || h('div', { class: 'card' });
      c.appendChild(renderFields(list, root));
      editor.appendChild(c);
      card = null; list = [];
    };
    p.fields.forEach(function (f) {
      if (f.type === 'group') {
        flush();
        card = h('div', { class: 'card' }, h('h3', { text: f.label }), f.hint ? h('p', { class: 'group-hint', text: f.hint }) : null);
      } else list.push(f);
    });
    flush();
  }

  /* ======================================================================
     Layout page
     ====================================================================== */
  var SECTION_DESC = {
    hero: 'الشعار والعبارة والأزرار', marquee: 'كلمات متحركة', story: 'قصة الاسم والقيم', signatures: 'بطاقات بالصور',
    menu: 'الأصناف والأسعار', craft: 'مراحل التحضير', voices: 'تعليقات الزوار', gallery: 'شبكة الصور', visit: 'العنوان والخريطة'
  };
  function renderLayout() {
    var arr = state.draft.layout;
    var listEl = h('div', { class: 'sections-list' });
    function draw() {
      listEl.innerHTML = '';
      arr.forEach(function (s, i) {
        var cb = h('input', { type: 'checkbox', checked: s.visible !== false, id: 'lay-' + s.id });
        cb.addEventListener('change', function () { s.visible = cb.checked; row.classList.toggle('off', !cb.checked); change(); });
        var row = h('div', { class: 'sec-row' + (s.visible === false ? ' off' : '') },
          h('label', { class: 'toggle', for: 'lay-' + s.id, title: 'إظهار/إخفاء' }, cb, h('span', { class: 'sw' })),
          h('div', { class: 'sec-name' }, state.sectionNames[s.id] || s.id, h('small', { text: SECTION_DESC[s.id] || '' })),
          h('a', { class: 'btn btn-sm btn-ghost', href: '#/' + (SECTION_PAGE[s.id] || s.id), text: 'تعديل' }),
          h('div', { class: 'li-actions' },
            h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'تحريك لأعلى', html: svg('up'), disabled: i === 0, onclick: function () { moveItem(arr, i, -1); draw(); change(); } }),
            h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'تحريك لأسفل', html: svg('down'), disabled: i === arr.length - 1, onclick: function () { moveItem(arr, i, 1); draw(); change(); } })));
        listEl.appendChild(row);
      });
    }
    draw();
    editor.appendChild(h('div', { class: 'card' }, h('h3', { text: 'أقسام الصفحة' }),
      h('p', { class: 'group-hint', text: 'أطفئ المفتاح لإخفاء القسم، واستخدم الأسهم لتغيير الترتيب. روابط القائمة التي تشير لقسم مخفي تختفي تلقائياً.' }), listEl));
  }

  /* ======================================================================
     Media page
     ====================================================================== */
  function renderMediaPage() {
    var me = state.user || {};
    var writable = me.role === 'owner' || me.role === 'editor';
    var owner = me.role === 'owner';
    var activeGrid = h('div', { class: 'media-grid' }, h('div', { class: 'loading' }, h('div', { class: 'spinner' })));
    var trashGrid = h('div', { class: 'media-grid' });
    var trashCard = h('div', { class: 'card', hidden: true }, h('h3', { text: 'سلة المهملات' }),
      h('p', { class: 'group-hint', text: 'الصور في السلة لا تظهر للزوار. يمكن استعادتها، والحذف النهائي متاح للمالك فقط بعد التأكيد.' }), trashGrid);

    function draftUses(url) {
      try { return !!url && JSON.stringify(state.draft || {}).indexOf(url) !== -1; } catch (e) { return false; }
    }
    function usageText(it) {
      if (it.builtin) return 'صورة أصلية في التصميم' + (it.draft ? ' · مستخدمة في المسودة' : '');
      if (!it.used) return 'غير مستخدمة';
      var parts = [];
      if (it.versionCount) parts.push('مستخدمة في ' + NF.format(it.versionCount) + ' إصدار' + (it.published ? ' (منها المنشور)' : ''));
      if (it.draft) parts.push('مستخدمة في المسودة');
      return parts.join(' · ') + ' · ' + NF.format(it.used) + ' موضع';
    }
    function usageDetails(it) {
      return (it.locations || []).slice(0, 6).map(function (l) {
        return (l.draft ? 'المسودة' : l.published ? 'المنشور' : 'v' + NF.format(l.versionNo || 0)) + ': ' + l.path;
      }).join('\n');
    }
    function mediaOpFor(kind, it) {
      return operationFor('media-' + kind, { id: it.id, url: it.url, kind: kind });
    }
    function run(kind, it, button) {
      if (button) button.disabled = true;
      var body = { operationId: mediaOpFor(kind, it) };
      api('POST', 'media/' + encodeURIComponent(it.id) + '/' + kind, body).then(function (r) {
        clearOperation();
        toast(kind === 'trash' ? 'نُقلت الصورة إلى سلة المهملات' : kind === 'restore' ? 'استُعيدت الصورة' : 'حُذفت الصورة نهائياً');
        if (r && r.warning) toast(r.warning, 'error');
        load();
      }).catch(function (e) {
        if (button) button.disabled = false;
        toast(e.message, 'error');
      });
    }
    function trashItem(it) {
      if (!writable) return;
      if (it.draft) {
        confirmDialog('لا يمكن حذف صورة مستخدمة في المسودة', usageText(it) + '\n\nأزل الصورة من المسودة واحفظها أو تجاهل المسودة. تُبقي الإصدارات التي تستخدم الصورة الحماية سارية.', 'حسناً');
        return;
      }
      if (state.dirty && draftUses(it.url)) {
        confirmDialog('الصورة قيد الاستخدام في تعديلاتك', 'هذه الصورة مرتبطة بتعديلات غير محفوظة في المحرر. أزلها من تعديلاتك قبل نقلها إلى السلة.', 'حسناً');
        return;
      }
      if (it.used > 0) {
        var usedMsg = 'لا يمكن نقل الصورة إلى سلة المهملات لأنها مستخدمة في ' + NF.format(it.versionCount) +
          ' إصدار' + (it.published ? ' (منها الإصدار المنشور)' : '') + '.\n' +
          'عدد المواضع: ' + NF.format(it.used) + '.\n' + usageDetails(it) +
          '\n\nأزل الصورة من المحتوى وانشر التعديل أولاً.';
        confirmDialog('لا يمكن حذف صورة مستخدمة', usedMsg, 'حسناً', false);
        return;
      }
      confirmDialog('نقل إلى سلة المهملات', 'ستُنقل «' + it.name + '» إلى سلة المهملات ويمكن استعادتها لاحقاً. هل تريد المتابعة؟', 'نقل إلى السلة', true).then(function (ok) {
        if (!ok) return;
        api('POST', 'media/' + encodeURIComponent(it.id) + '/trash', { operationId: mediaOpFor('trash', it) }).then(function () {
          clearOperation(); toast('نُقلت الصورة إلى سلة المهملات'); load();
        }).catch(function (e) {
          if (e.body && e.body.usage) {
            toast(e.body.error + ' — ' + NF.format(e.body.usage.used) + ' موضع في ' + NF.format(e.body.usage.versionCount) + ' إصدار', 'error');
            load();
          } else toast(e.message, 'error');
        });
      });
    }
    function restoreItem(it) {
      confirmDialog('استعادة الصورة', 'ستعود «' + it.name + '» إلى مكتبة الصور وتصبح متاحة للاستخدام. هل تريد الاستعادة؟', 'استعادة', false).then(function (ok) {
        if (!ok) return;
        run('restore', it);
      });
    }
    function purgeItem(it) {
      if (!owner) { toast('الحذف النهائي متاح للمالك فقط', 'error'); return; }
      confirmDialog('حذف نهائي', 'سيُحذف ملف «' + it.name + '» نهائياً إذا لم تستخدمه المسودة أو أي نسخة. هل تريد الحذف النهائي؟', 'حذف نهائي', true).then(function (ok) {
        if (!ok) return;
        run('purge', it);
      });
    }

    function load() {
      api('GET', 'media').then(function (r) {
        activeGrid.innerHTML = '';
        r.items.forEach(function (it) {
          var del = (!it.builtin && writable) ? h('button', {
            class: 'icon-btn danger mi-del', type: 'button', 'aria-label': 'نقل ' + it.name + ' إلى السلة', title: it.used ? 'مستخدمة — لا يمكن نقلها' : 'نقل إلى سلة المهملات',
            html: svg('trash'), onclick: function (e) { e.stopPropagation(); trashItem(it); }
          }) : null;
          activeGrid.appendChild(h('div', { class: 'media-item' + (it.used ? ' is-used' : ''), title: it.url + (it.sha256 ? '\nSHA-256: ' + it.sha256 : '') },
            mediaThumb(it),
            h('span', { class: 'mi-cap', text: it.name }),
            h('span', { class: 'mi-sub', text: fmtBytes(it.size) + (it.width ? ' · ' + NF.format(it.width) + '×' + NF.format(it.height) : '') }),
            h('span', { class: 'mi-badge' + (it.used ? ' used' : ''), text: usageText(it) }),
            del));
        });
        if (!r.items.length) activeGrid.appendChild(h('p', { class: 'group-hint', text: 'لا توجد صور بعد.' }));

        trashGrid.innerHTML = '';
        (r.trash || []).forEach(function (it) {
          var actions = h('div', { class: 'mi-actions' },
            writable ? h('button', { class: 'btn btn-sm', type: 'button', text: 'استعادة', onclick: function () { restoreItem(it); } }) : null,
            owner ? h('button', { class: 'btn btn-sm btn-danger', type: 'button', text: 'حذف نهائي', onclick: function () { purgeItem(it); } }) : null);
          trashGrid.appendChild(h('div', { class: 'media-item trashed', title: it.url },
            mediaThumb(it),
            h('span', { class: 'mi-cap', text: it.name }),
            h('span', { class: 'mi-sub', text: 'حُذفت ' + (it.trashedAt ? DT_BAGHDAD.format(new Date(it.trashedAt)) : '') }),
            h('span', { class: 'mi-badge', text: 'في السلة' }),
            actions));
        });
        if (!(r.trash || []).length) trashGrid.appendChild(h('p', { class: 'group-hint', text: 'سلة المهملات فارغة.' }));
        trashCard.hidden = false;
      }).catch(function (e) { activeGrid.innerHTML = ''; activeGrid.appendChild(h('p', { text: e.message })); });
    }

    if (writable) {
      editor.appendChild(h('div', { class: 'card' }, h('h3', { text: 'رفع صور جديدة' }), dropzone(function (files) { uploadFiles(files).then(load); })));
    } else {
      editor.appendChild(h('div', { class: 'callout' }, h('span', { html: svg('info') }), h('span', { text: 'دورك للقراءة والمعاينة فقط: يمكنك تصفح الصور لكن لا يمكنك الرفع أو الحذف أو الاستعادة.' })));
    }
    editor.appendChild(h('div', { class: 'card' }, h('h3', { text: 'كل الصور' }),
      h('p', { class: 'group-hint', text: 'لاستخدام صورة: افتح القسم الذي تريده واضغط «اختيار / رفع صورة». يمكنك إزالة الصور الأصلية من المعرض مع إبقاء ملفاتها في المكتبة. تبقى الصور المستخدمة في المسودة المحفوظة أو أي إصدار محميّة من الحذف.' }),
      writable ? galleryRemovalButton() : null, activeGrid));
    editor.appendChild(trashCard);
    load();
  }

  /* ======================================================================
     Backups page
     ====================================================================== */
  function afterServerContent(res, msg) {
    var content = res && res.content ? res.content : res;
    state.saved = clone(content);
    state.draft = clone(content);
    state.dirty = false;
    updateDirty();
    toast(msg);
    renderPage();
  }
  function warnDirty() {
    return state.dirty ? confirmDialog('تغييرات غير محفوظة', 'لديك تغييرات غير محفوظة ستضيع. هل تريد المتابعة؟', 'متابعة', true) : Promise.resolve(true);
  }
  function runVersionAction(kind, payload, message) {
    if (!canWrite() || state.conflict) return;
    return runEditorAction('version', async function () {
      if (draftFlight) await draftFlight;
      if (state.conflict) return;
      payload.expectedRevision = state.revision;
      var operationId = operationFor(kind, payload);
      var res = await sendContentOperation('POST', kind, Object.assign({ operationId: operationId }, payload));
      clearOperation();
      state.saved = clone(res.content);
      state.revision = res.revision;
      if (!state.dirty && !state.hasDraft) state.draft = clone(res.content);
      toast(message);
      renderPage();
    });
  }
  var VERSION_REASON = { initial: 'استيراد أولي', import: 'استيراد', publish: 'نشر', restore: 'استعادة', reset: 'إعادة ضبط' };
  var VERSION_DATE = new Intl.DateTimeFormat('ar-IQ-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Baghdad' });
  var pendingHistoryDeletion = null;

  function confirmHistoryClear(count) {
    return new Promise(function (resolve) {
      var phrase = 'مسح ' + count;
      var confirmed = null;
      var input = h('input', { class: 'input', type: 'text', autocomplete: 'off', spellcheck: 'false' });
      var approve = h('button', { class: 'btn btn-danger', type: 'button', text: 'مسح السجل نهائيًا', disabled: true });
      var cancel = h('button', { class: 'btn', type: 'button', text: 'إلغاء', onclick: function () { dialog.close(); } });
      var dialog = modal('مسح سجل الاستعادة', h('div', { class: 'stack' },
        h('p', { text: 'سيُحذف نهائيًا ' + NF.format(count) + ' من النسخ التاريخية. ستبقى النسخة المنشورة والمسودة وملفات الصور.' }),
        h('label', { class: 'field' }, h('span', { text: 'اكتب «' + phrase + '» للتأكيد' }), input)),
        [cancel, approve], { small: true, onClose: function () { resolve(confirmed); } });
      input.addEventListener('input', function () { approve.disabled = input.value.trim() !== phrase; });
      approve.addEventListener('click', function () {
        if (input.value.trim() !== phrase) return;
        confirmed = phrase;
        dialog.close();
      });
    });
  }

  function renderVersionHistory(owner) {
    var tbody = h('tbody');
    var summary = h('p', { class: 'group-hint', id: 'history-summary' });
    var result = h('p', { class: 'history-message', id: 'history-result', role: 'status', hidden: true });
    var loading = h('p', { class: 'history-message', id: 'history-load-status', role: 'status', hidden: true });
    var refresh = h('button', { class: 'btn btn-sm', type: 'button', text: 'تحديث السجل', onclick: function () { load(null); } });
    var clear = owner && h('button', { class: 'btn btn-sm btn-danger', type: 'button', text: 'مسح سجل الاستعادة', onclick: confirmClear });
    var retry = owner && h('button', { class: 'btn btn-sm', type: 'button', text: 'إعادة محاولة الحذف', onclick: function () { remove(pendingHistoryDeletion); } });
    var next = h('button', { class: 'btn btn-sm', type: 'button', text: 'نسخ أقدم', onclick: function () { load(page.nextBefore); } });
    var first = h('button', { class: 'btn btn-sm', type: 'button', text: 'العودة إلى الأحدث', onclick: function () { load(null); } });
    var panel = h('div', { class: 'card stack', id: 'version-history' },
      h('h3', { text: 'سجل الاستعادة' }), summary,
      h('p', { class: 'group-hint', text: 'الاستعادة تنشر نسخة جديدة. حذف نسخة تاريخية يزيلها من السجل مع بقاء المنشور والمسودة والملفات.' }),
      h('div', { class: 'btn-row' }, refresh, clear, retry),
      result, loading,
      h('div', { class: 'table-wrap' }, h('table', { class: 'tbl' },
        h('thead', null, h('tr', null,
          h('th', { text: 'الإصدار' }), h('th', { text: 'التاريخ' }), h('th', { text: 'النوع' }),
          h('th', { text: 'الحجم' }), h('th', { text: 'بواسطة' }), h('th', { text: 'الإجراءات' }))),
        tbody)),
      h('div', { class: 'btn-row' }, next, first));
    var page = null, cursor = null, busy = false, stale = true;
    editor.appendChild(panel);

    function message(el, text, error) {
      el.textContent = text;
      el.hidden = !text;
      el.classList.toggle('is-error', !!error);
    }
    function updateControls() {
      var blocked = busy || stale;
      refresh.disabled = busy;
      next.disabled = first.disabled = blocked;
      next.hidden = !page || page.nextBefore === null;
      first.hidden = cursor === null;
      if (owner) {
        clear.disabled = blocked || !page || page.historicalCount === 0 || !!pendingHistoryDeletion;
        retry.hidden = !pendingHistoryDeletion;
        retry.disabled = busy;
      }
      tbody.querySelectorAll('button').forEach(function (button) {
        button.disabled = blocked || (button.dataset.action === 'delete' && !!pendingHistoryDeletion);
      });
    }
    function draw() {
      var published = page.published;
      summary.textContent = (published ? 'النسخة المنشورة: v' + NF.format(published.versionNo) + ' — ' +
        VERSION_DATE.format(new Date(published.publishedAt)) + '. ' : '') +
        'عدد النسخ التاريخية: ' + NF.format(page.historicalCount) + '.';
      tbody.replaceChildren();
      if (!page.items.length) {
        tbody.appendChild(h('tr', null, h('td', { colspan: 6, class: 'empty-mini', text: 'سجل الاستعادة فارغ.' })));
        return;
      }
      page.items.forEach(function (v) {
        var label = 'v' + NF.format(v.versionNo);
        var date = VERSION_DATE.format(new Date(v.createdAt));
        var restore = canWrite() && h('button', { class: 'btn btn-sm', type: 'button', text: 'استعادة هذه النسخة', onclick: async function () {
          if (await confirmDialog('استعادة نسخة', 'سيُنشر محتوى ' + label + ' كنسخة جديدة، وتبقى المسودة.', 'استعادة')) {
            runVersionAction('restore', { versionId: v.id }, 'تمت الاستعادة ✓');
          }
        } });
        var deleteButton = owner && h('button', {
          class: 'btn btn-sm btn-danger', type: 'button', 'data-action': 'delete', text: 'حذف نهائي',
          onclick: async function () {
            if (await confirmDialog('حذف نسخة تاريخية', 'سيُحذف الإصدار ' + label + ' نهائيًا. تاريخ النسخة: ' + date +
              '. ستبقى النسخة المنشورة والمسودة وملفات الصور.', 'حذف نهائي', true)) {
              startDeletion('versions/' + encodeURIComponent(v.id), {});
            }
          }
        });
        tbody.appendChild(h('tr', { 'data-version-id': v.id },
          h('td', { class: 'num', text: label }), h('td', { class: 'num', text: date }),
          h('td', null, h('span', { class: 'chip', text: VERSION_REASON[v.reason] || v.reason })),
          h('td', { class: 'num', text: fmtBytes(v.sizeBytes) }), h('td', { text: v.createdBy || '—' }),
          h('td', null, h('div', { class: 'btn-row' }, restore, deleteButton))));
      });
    }
    async function fetchPage(before) {
      message(loading, 'جارٍ تحديث سجل الاستعادة…');
      try {
        var response = await api('GET', 'versions?scope=history&limit=50' + (before === null ? '' : '&before=' + before));
        if (!Array.isArray(response.items)) throw new Error('استجابة غير مكتملة');
        page = response;
        cursor = before;
        draw();
        stale = false;
        message(loading, '');
      } catch (err) {
        stale = true;
        message(loading, 'تعذّر تحديث قائمة السجل. استخدم «تحديث السجل» للمحاولة مجددًا.', true);
      }
    }
    async function load(before) {
      if (busy) return;
      busy = true;
      updateControls();
      await fetchPage(before);
      busy = false;
      updateControls();
    }
    async function confirmClear() {
      var observed = page;
      var confirmation = await confirmHistoryClear(observed.historicalCount);
      if (confirmation) startDeletion('versions', {
        expectedRevision: observed.publishedRevision, expectedCount: observed.historicalCount, confirmation: confirmation
      });
    }
    function startDeletion(path, payload) {
      if (!panel.isConnected || busy || stale || pendingHistoryDeletion) return;
      payload.operationId = newOperationId();
      pendingHistoryDeletion = { path: path, payload: payload, flight: null };
      remove(pendingHistoryDeletion);
    }
    async function remove(request) {
      if (!request || busy) return;
      busy = true;
      updateControls();
      message(result, 'جارٍ تنفيذ الحذف…');
      if (!request.flight) {
        var controller = new AbortController();
        var timer = setTimeout(function () { controller.abort(); }, 15000);
        request.flight = sendContentOperation('DELETE', request.path, request.payload, controller.signal).then(function (receipt) {
          pendingHistoryDeletion = null;
          return receipt;
        }).catch(function (err) {
          if (definitiveError(err)) pendingHistoryDeletion = null;
          throw err;
        }).finally(function () {
          clearTimeout(timer);
          request.flight = null;
        });
      }
      try {
        var receipt = await request.flight;
        message(result, receipt.versionNo
          ? 'حُذف الإصدار v' + NF.format(receipt.versionNo) + ' نهائيًا.'
          : 'مُسح سجل الاستعادة. عدد النسخ المحذوفة: ' + NF.format(receipt.deletedCount) + '.');
        if (panel.isConnected) await fetchPage(null);
      } catch (err) {
        if (definitiveError(err)) {
          message(result, 'لم يتم الحذف: ' + err.message, true);
          if (panel.isConnected && (err.status === 404 || err.status === 409)) await fetchPage(null);
        } else {
          message(result, 'لم يصل تأكيد الحذف. استخدم «إعادة محاولة الحذف» للتحقق من نتيجة الطلب نفسه.', true);
        }
      } finally {
        busy = false;
        updateControls();
      }
    }

    if (pendingHistoryDeletion && pendingHistoryDeletion.flight) {
      remove(pendingHistoryDeletion);
    } else {
      if (pendingHistoryDeletion) message(result, 'نتيجة الحذف غير مؤكدة. يمكنك إعادة محاولة الطلب نفسه.', true);
      load(null);
    }
  }

  function renderVersions() {
    var owner = state.user.role === 'owner';
    var fileInput = h('input', { type: 'file', accept: 'application/json,.json', hidden: true, onchange: function () {
      var file = fileInput.files[0]; fileInput.value = '';
      if (!file) return;
      file.text().then(function (txt) {
        var data;
        try { data = JSON.parse(txt); } catch (e) { return toast('الملف ليس JSON صالحاً', 'error'); }
        var content = data.content || data;
        runVersionAction('import', { content: content }, 'تم استيراد المحتوى ونشره ✓');
      });
    } });

    editor.appendChild(h('div', { class: 'callout' }, h('span', { html: svg('info') }),
      h('span', { text: 'ينشئ النشر أو الاستعادة نسخة جديدة غير قابلة للتعديل. الزائر يرى النسخة المنشورة، وحفظ المسودة لا ينشئ إصداراً.' })));
    editor.appendChild(h('div', { class: 'card' }, h('h3', { text: 'نسخ يدوية' }),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn', type: 'button', html: svg('download') + ' تنزيل المحتوى الحالي (JSON)', onclick: function () {
          var b = new Blob([JSON.stringify(state.saved, null, 2)], { type: 'application/json' });
          var a = h('a', { href: URL.createObjectURL(b), download: 'samar-content.json' }); document.body.appendChild(a); a.click(); a.remove();
        } }),
        h('button', { class: 'btn', type: 'button', disabled: !owner, html: svg('upload') + ' استيراد ملف محتوى', onclick: function () { fileInput.click(); } }),
        h('button', { class: 'btn btn-danger', type: 'button', disabled: !owner, text: 'استعادة المحتوى الافتراضي', onclick: function () {
          confirmDialog('استعادة المحتوى الافتراضي', 'سيعود كل نص وصورة ورابط إلى الإعداد الأصلي للموقع، وتُنشأ نسخة جديدة منشورة.', 'استعادة', true).then(function (ok) {
            if (ok) runVersionAction('reset', {}, 'تمت استعادة المحتوى الافتراضي ✓');
          });
        } }), fileInput)));

    renderVersionHistory(owner);
  }
  function renderBackups() {
    if (DB_MODE) return renderVersions();
    var tbody = h('tbody');
    var fileInput = h('input', { type: 'file', accept: 'application/json,.json', hidden: true, onchange: function () {
      var file = fileInput.files[0]; fileInput.value = '';
      if (!file) return;
      file.text().then(function (txt) {
        var data;
        try { data = JSON.parse(txt); } catch (e) { return toast('الملف ليس JSON صالحاً', 'error'); }
        warnDirty().then(function (ok) {
          if (!ok) return;
          api('POST', 'import', { content: data.content || data }).then(function (r) { afterServerContent(r.content, 'تم استيراد المحتوى ونشره ✓'); }).catch(function (e) { toast(e.message, 'error'); });
        });
      });
    } });
    editor.appendChild(h('div', { class: 'callout' }, h('span', { html: svg('info') }),
      h('span', { text: 'كل مرة تضغط «حفظ ونشر» تُحفظ نسخة من المحتوى السابق تلقائياً (آخر 40 نسخة). يمكنك الرجوع لأي نسخة بضغطة.' })));
    editor.appendChild(h('div', { class: 'card' }, h('h3', { text: 'نسخ يدوية' }),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn', type: 'button', html: svg('download') + ' تنزيل المحتوى الحالي (JSON)', onclick: function () {
          var b = new Blob([JSON.stringify(state.saved, null, 2)], { type: 'application/json' });
          var a = h('a', { href: URL.createObjectURL(b), download: 'samar-content.json' }); document.body.appendChild(a); a.click(); a.remove();
        } }),
        h('button', { class: 'btn', type: 'button', html: svg('upload') + ' استيراد ملف محتوى', onclick: function () { fileInput.click(); } }),
        h('button', { class: 'btn btn-danger', type: 'button', text: 'استعادة المحتوى الافتراضي', onclick: function () {
          confirmDialog('استعادة المحتوى الافتراضي', 'سيعود كل نص وصورة ورابط إلى الإعداد الأصلي للموقع. تُحفظ نسخة من المحتوى الحالي قبل ذلك.', 'استعادة', true).then(function (ok) {
            if (ok) api('POST', 'reset').then(function (r) { afterServerContent(r.content, 'تمت استعادة المحتوى الافتراضي ✓'); }).catch(function (e) { toast(e.message, 'error'); });
          });
        } }), fileInput)));
    var REASON = { save: 'قبل حفظ', restore: 'قبل استعادة', reset: 'قبل إعادة الضبط', import: 'قبل استيراد' };
    editor.appendChild(h('div', { class: 'card' }, h('h3', { text: 'النسخ التلقائية' }),
      h('div', { class: 'table-wrap' }, h('table', { class: 'tbl' }, h('thead', null, h('tr', null, h('th', { text: 'التاريخ' }), h('th', { text: 'النوع' }), h('th', { text: 'الحجم' }), h('th'))), tbody))));
    api('GET', 'backups').then(function (r) {
      if (!r.items.length) { tbody.appendChild(h('tr', null, h('td', { colspan: 4, class: 'empty-mini', text: 'لا توجد نسخ بعد — ستظهر هنا بعد أول حفظ.' }))); return; }
      r.items.forEach(function (b) {
        tbody.appendChild(h('tr', null,
          h('td', { class: 'num', text: DT_BAGHDAD.format(b.mtime) }),
          h('td', null, h('span', { class: 'chip', text: REASON[b.reason] || b.reason })),
          h('td', { class: 'num', text: fmtBytes(b.size) }),
          h('td', { style: 'text-align:end' }, h('button', { class: 'btn btn-sm', type: 'button', text: 'استعادة هذه النسخة', onclick: function () {
            warnDirty().then(function (ok) {
              if (!ok) return;
              confirmDialog('استعادة نسخة', 'سيُنشر محتوى هذه النسخة على الموقع فوراً، وتُحفظ نسخة من المحتوى الحالي أولاً.', 'استعادة').then(function (ok2) {
                if (ok2) api('POST', 'backups/' + encodeURIComponent(b.name) + '/restore').then(function (res) { afterServerContent(res.content, 'تمت الاستعادة ✓'); }).catch(function (e) { toast(e.message, 'error'); });
              });
            });
          } }))));
      });
    }).catch(function (e) { toast(e.message, 'error'); });
  }

  /* ======================================================================
     Settings page
     ====================================================================== */
  var ROLE_LABEL = { owner: 'مالك', editor: 'محرر', viewer: 'مشاهد' };
  function renderSettings() {
    if (DB_MODE) {
      var u = state.user || {};
      editor.appendChild(h('div', { class: 'card' }, h('h3', { text: 'حساب المالك المحلي' }),
        h('p', { class: 'group-hint', text: 'الدخول في وضع قاعدة البيانات يتم بحساب مصرّح به، وليس بالرابط السري القديم. الجلسة تنتهي عند إغلاق المتصفح أو بعد مدة الصلاحية.' }),
        h('div', { class: 'stack' },
          h('div', { class: 'field' }, h('span', { text: 'الاسم' }), h('div', { text: u.displayName || '—' })),
          h('div', { class: 'field' }, h('span', { text: 'البريد' }), h('div', { dir: 'ltr', style: 'text-align:end', text: u.email || '—' })),
          h('div', { class: 'field' }, h('span', { text: 'الصلاحية' }), h('div', { text: ROLE_LABEL[u.role] || u.role || '—' })),
          h('div', { class: 'field' }, h('span', { text: 'المراجعة المنشورة' }), h('div', { class: 'num', text: NF.format(state.revision) })),
          h('div', { class: 'btn-row' }, h('button', { class: 'btn btn-sm btn-danger', type: 'button', text: 'تسجيل الخروج', onclick: logout })))));
    } else {
      var linkInput = h('input', { class: 'input', readonly: true, value: '…' });
      var openCb = h('input', { type: 'checkbox', id: 'set-open' });
      var envNote = h('p', { class: 'hint', hidden: true, text: 'مفعّل من متغير البيئة OPEN_ADMIN=1 على الخادم.' });
      api('GET', 'settings').then(function (s) {
        linkInput.value = location.origin + '/admin/' + s.adminKey;
        openCb.checked = s.openAdmin;
        openCb.disabled = s.envOpen;
        envNote.hidden = !s.envOpen;
      });
      openCb.addEventListener('change', function () {
        var want = openCb.checked;
        openCb.checked = !want;
        var go = want
          ? confirmDialog('فتح لوحة التحكم بدون رابط سري؟', 'أي شخص يكتب عنوان موقعك متبوعاً بـ /admin سيتمكن من تعديل المحتوى. استخدم هذا فقط إذا كان الموقع يعمل على جهازك أو على شبكة خاصة.', 'نعم، افتحها', true)
          : Promise.resolve(true);
        go.then(function (ok) {
          if (!ok) return;
          api('PUT', 'settings', { openAdmin: want }).then(function (r) { openCb.checked = r.openAdmin; toast(r.openAdmin ? 'لوحة التحكم مفتوحة الآن على /admin' : 'عادت لوحة التحكم للرابط السري'); });
        });
      });
      editor.appendChild(h('div', { class: 'card' }, h('h3', { text: 'الدخول إلى لوحة التحكم' }),
        h('p', { class: 'group-hint', text: 'لوحة التحكم لا تطلب كلمة مرور. بدلاً من ذلك تُفتح عبر رابط سري خاص بك — احفظه في المفضلة ولا تشاركه. على نفس الجهاز الذي يعمل عليه الخادم يكفي فتح /admin.' }),
        h('div', { class: 'stack' },
          h('div', { class: 'secret-link' }, linkInput,
            h('button', { class: 'btn btn-sm', type: 'button', html: svg('copy') + ' نسخ', onclick: function () {
              (navigator.clipboard ? navigator.clipboard.writeText(linkInput.value) : Promise.reject()).then(function () { toast('تم نسخ الرابط ✓'); }, function () { linkInput.select(); document.execCommand('copy'); toast('تم نسخ الرابط ✓'); });
            } })),
          h('div', { class: 'btn-row' }, h('button', { class: 'btn btn-sm', type: 'button', html: svg('refresh') + ' إنشاء رابط سري جديد', onclick: function () {
            confirmDialog('إنشاء رابط جديد', 'الرابط الحالي سيتوقف عن العمل فوراً، وستنتقل إلى الرابط الجديد. استخدم هذا إذا شاركت الرابط بالخطأ.', 'إنشاء').then(function (ok) {
              if (ok) api('POST', 'settings/rotate').then(function (r) { location.replace('/admin/' + r.adminKey + location.hash); });
            });
          } })),
          h('label', { class: 'toggle', for: 'set-open' }, openCb, h('span', { class: 'sw' }), h('span', { text: 'فتح لوحة التحكم على /admin لأي شخص (بدون رابط سري)' })),
          envNote)));
    }

    var trackCb = h('input', { type: 'checkbox', id: 'set-track', checked: (state.draft.tracking || {}).enabled !== false, disabled: !canWrite() });
    trackCb.addEventListener('change', function () { state.draft.tracking = state.draft.tracking || {}; state.draft.tracking.enabled = trackCb.checked; change(); });
    var mine = false;
    try { mine = localStorage.getItem('samar_admin') === '1'; } catch (e) { /* ignore */ }
    var mineCb = h('input', { type: 'checkbox', id: 'set-mine', checked: mine });
    mineCb.addEventListener('change', function () {
      try {
        if (mineCb.checked) { localStorage.setItem('samar_admin', '1'); localStorage.removeItem('samar_admin_include'); }
        else { localStorage.removeItem('samar_admin'); localStorage.setItem('samar_admin_include', '1'); }
        toast(mineCb.checked ? 'نشاط الموقع من هذا المتصفح لن يُحتسب' : 'نشاط الموقع من هذا المتصفح سيُحتسب');
      } catch (e) { /* ignore */ }
    });
    editor.appendChild(h('div', { class: 'card' }, h('h3', { text: 'إحصاءات الموقع' }),
      h('p', { class: 'group-hint', text: 'تُسجّل المشاهدات والنقرات كأحداث منفصلة بلا معرّف للزائر أو سجل جلساته.' }),
      h('div', { class: 'stack' },
        h('label', { class: 'toggle', for: 'set-track' }, trackCb, h('span', { class: 'sw' }), h('span', { text: 'تسجيل نشاط الموقع العام (يُطبّق عند النشر)' })),
        h('label', { class: 'toggle', for: 'set-mine' }, mineCb, h('span', { class: 'sw' }), h('span', { text: 'استبعاد نشاطي على الموقع من هذا المتصفح' })),
        h('div', { class: 'btn-row' }, h('a', { class: 'btn btn-sm', href: '#/analytics', text: 'عرض نشاط الزوار' })))));

    editor.appendChild(h('div', { class: 'card' }, h('h3', { text: 'تصدير الموقع' }),
      h('p', { class: 'group-hint', text: 'نسخة HTML ثابتة من الصفحة الحالية — مفيدة للأرشفة. النسخة الثابتة لا تحتوي على لوحة التحكم ولا الإحصاءات.' }),
      h('button', { class: 'btn btn-sm', type: 'button', html: svg('download') + ' تنزيل index.html', onclick: function () { download('export-html', 'index.html'); } })));
  }

  /* ======================================================================
     Site status page
     ====================================================================== */
  var statusState = {
    data: null,
    seq: 0,
    loadSeq: 0,
    busy: false,
    pending: null,
    error: '',
    notice: ''
  };

  function fmtStatusDate(value) {
    if (!value) return '—';
    try { return DT_BAGHDAD.format(new Date(value)); } catch (e) { return '—'; }
  }

  function statusMessage(action, message) {
    return action === 'stop' ? 'تم إيقاف الموقع. الزوار يرون صفحة الصيانة الآن.' : 'أُعيد تشغيل الموقع. الزوار يرون المحتوى المنشور الآن.';
  }

  function renderSiteStatusPage() {
    var mySeq = ++statusState.seq;
    statusState.error = '';
    statusState.notice = '';
    statusState.busy = false;
    statusState.pending = null;

    var owner = DB_MODE ? !!(state.user && state.user.role === 'owner') : true;
    var card = h('div', { class: 'card site-status-card' });
    editor.appendChild(card);

    function canManage() {
      if (!DB_MODE) return true;
      return !!(statusState.data && statusState.data.canManage);
    }

    function applyBody(body) {
      if (!body || body.status !== 'running' && body.status !== 'stopped') return;
      statusState.data = {
        status: body.status,
        message: body.message || '',
        effectiveMessage: body.message || body.effectiveMessage || body.defaultMessage || '',
        defaultMessage: body.defaultMessage || '',
        revision: Number(body.revision),
        updatedAt: body.updatedAt || null,
        updatedBy: body.updatedBy || '',
        maxMessage: Number(body.maxMessage) || 300,
        canManage: statusState.data ? statusState.data.canManage : canManage()
      };
    }

    function load(keepError) {
      var seq = ++statusState.loadSeq;
      draw();
      api('GET', 'status').then(function (r) {
        if (mySeq !== statusState.seq || seq !== statusState.loadSeq) return;
        statusState.data = r;
        if (!keepError) statusState.error = '';
        // If a response was lost, the refreshed status can prove the change landed.
        if (statusState.pending) {
          var wanted = statusState.pending.action === 'stop' ? 'stopped' : 'running';
          if (r.status === wanted && Number(r.revision) > Number(statusState.pending.expectedRevision)) {
            var done = statusState.pending;
            statusState.pending = null;
            statusState.notice = statusMessage(done.action);
          }
        }
        draw();
      }).catch(function (e) {
        if (mySeq !== statusState.seq || seq !== statusState.loadSeq) return;
        // A previous success banner must not stand in for an unconfirmed status.
        statusState.notice = '';
        statusState.error = e.status === 503
          ? 'تعذّر تأكيد حالة الموقع من الخادم. قد تكون قاعدة البيانات غير متاحة مؤقتاً؛ لم تتغيّر إعدادات المحرر. أعد المحاولة بعد عودة الاتصال.'
          : 'تعذّر قراءة حالة الموقع: ' + e.message;
        draw();
      });
    }

    function retryPending() {
      var pending = statusState.pending;
      if (!pending) return;
      perform(pending.action, pending.message, true);
    }

    function perform(action, message, reuse) {
      if (statusState.busy) return;
      var data = statusState.data;
      if (!data) return;
      var pending = reuse && statusState.pending
        ? statusState.pending
        : { action: action, message: action === 'start' ? '' : String(message == null ? '' : message), expectedRevision: Number(data.revision), operationId: newOperationId() };
      statusState.pending = pending;
      statusState.busy = true;
      statusState.error = '';
      statusState.notice = '';
      draw();
      api('POST', 'status', {
        action: pending.action,
        message: pending.message,
        expectedRevision: pending.expectedRevision,
        operationId: pending.operationId
      }).then(function (r) {
        if (!r || !r.ok || r.operationId !== pending.operationId) throw new Error('لم يصل تأكيد العملية من الخادم');
        statusState.busy = false;
        statusState.pending = null;
        applyBody(r);
        statusState.notice = statusMessage(pending.action);
        draw();
        // Re-read to show the authoritative revision/status, including a replay
        // whose stored receipt is older than another session's later change.
        load();
      }).catch(function (e) {
        statusState.busy = false;
        if (e.code === 'status_conflict') {
          statusState.pending = null;
          statusState.error = 'تغيّرت حالة الموقع من جلسة مالك أخرى. حُدّثت الحالة المعروضة؛ راجعها قبل المحاولة مجدداً.';
          draw();
          load(true);
          return;
        }
        var keep = !e.status || e.status >= 500;
        if (!keep) statusState.pending = null;
        statusState.error = e.status === 503
          ? 'تعذّر تأكيد حالة الموقع من الخادم. لم نعتبر العملية ناجحة. تحقّق من قاعدة البيانات ثم أعد المحاولة أو حدّث الحالة.'
          : 'تعذّر تغيير حالة الموقع: ' + e.message;
        draw();
      });
    }

    function openStopDialog() {
      var max = Number((statusState.data && statusState.data.maxMessage) || 300);
      var ta = h('textarea', { class: 'textarea', rows: 4, maxlength: max, placeholder: 'اختياري: اكتب رسالة قصيرة تظهر للزوار أثناء الصيانة.' });
      var count = h('div', { class: 'counter', text: '0 / ' + NF.format(max) });
      ta.addEventListener('input', function () {
        count.textContent = NF.format(ta.value.length) + ' / ' + NF.format(max);
        count.classList.toggle('over', ta.value.length > max);
      });
      var cancel = h('button', { class: 'btn', type: 'button', text: 'إلغاء', onclick: function () { m.close(); } });
      var confirm = h('button', { class: 'btn btn-danger', type: 'button', text: 'تأكيد الإيقاف', onclick: function () {
        if (confirm.disabled) return;
        confirm.disabled = true;
        var value = ta.value;
        m.close();
        perform('stop', value);
      } });
      var m = modal('إيقاف الموقع مؤقتاً', [
        h('p', { text: 'سيرى الزوار صفحة صيانة عربية برمز 503 بدلاً من المنيو. تبقى لوحة التحكم وتسجيل الدخول متاحين، ويستطيع المالك إعادة التشغيل من هنا.', style: 'margin-top:0' }),
        h('div', { class: 'field' }, h('label', { for: 'maintenance-message', text: 'رسالة للزوار (اختياري)' }), ta, count,
          h('p', { class: 'hint', text: 'إذا تركتها فارغة تظهر رسالة الصيانة الافتراضية. تُعرض كنص آمن فقط.' })),
        h('p', { class: 'hint', text: 'هذا الإجراء لا ينشر أي تغيير في المحتوى ولا ينشئ نسخة جديدة.' })
      ], [cancel, confirm], { small: true });
      ta.id = 'maintenance-message';
      setTimeout(function () { ta.focus(); }, 40);
    }

    function restart() {
      confirmDialog('إعادة تشغيل الموقع', 'سيعود الزوار لرؤية المحتوى المنشور، وستُمسح رسالة الصيانة السابقة. لن يُنشر أي تعديل من المسودة.', 'إعادة التشغيل').then(function (ok) {
        if (ok) perform('start', '');
      });
    }

    function draw() {
      if (mySeq !== statusState.seq) return;
      card.innerHTML = '';
      var data = statusState.data;
      var busy = statusState.busy;
      var pending = statusState.pending;

      card.appendChild(h('h3', { text: 'حالة الموقع' }));
      card.appendChild(h('p', { class: 'group-hint', text: 'تحكم هذه الصفحة في ما يراه زائر الموقع العام. أثناء الإيقاف تُعرض صفحة صيانة برمز 503، وتبقى لوحة التحكم وتسجيل الدخول متاحين.' }));

      if (!data) {
        if (!statusState.error) {
          card.appendChild(h('div', { class: 'loading' }, h('div', { class: 'spinner' }), h('span', { text: 'جارٍ قراءة الحالة…' })));
        } else {
          card.appendChild(h('div', { class: 'callout conflict-bar', role: 'alert' },
            h('span', { html: svg('alert') }),
            h('span', { text: statusState.error })));
          card.appendChild(h('div', { class: 'btn-row' },
            h('button', { class: 'btn btn-sm', type: 'button', html: svg('refresh') + ' تحديث الحالة', onclick: function () { load(); } })));
        }
        return;
      }

      var stopped = data.status === 'stopped';
      card.appendChild(h('div', { class: 'status-line' },
        h('span', { class: 'status-label', text: 'الحالة الحالية' }),
        h('span', { class: 'status-pill' + (stopped ? ' is-stopped' : ''), text: stopped ? 'متوقف للصيانة' : 'يعمل' })));

      if (stopped) {
        card.appendChild(h('div', { class: 'status-message' },
          h('span', { class: 'field-label', text: data.message ? 'رسالة المالك للزوار' : 'الرسالة الافتراضية للزوار' }),
          h('p', { class: 'message-preview', text: data.effectiveMessage })));
      }

      card.appendChild(h('div', { class: 'status-meta' },
        h('div', null, h('span', { text: 'مراجعة الحالة' }), h('strong', { class: 'num', text: NF.format(data.revision) })),
        h('div', null, h('span', { text: 'آخر تغيير' }), h('strong', { text: fmtStatusDate(data.updatedAt) })),
        h('div', null, h('span', { text: 'بواسطة' }), h('strong', { text: data.updatedBy || '—' }))));

      if (statusState.error) {
        card.appendChild(h('div', { class: 'callout conflict-bar', role: 'alert' },
          h('span', { html: svg('alert') }),
          h('span', { text: statusState.error })));
      }
      if (statusState.notice) {
        card.appendChild(h('div', { class: 'callout', role: 'status' },
          h('span', { html: svg('check') }),
          h('span', { text: statusState.notice })));
      }
      if (pending) {
        card.appendChild(h('div', { class: 'callout warn', role: 'alert' },
          h('span', { html: svg('alert') }),
          h('span', null, 'لم يصل تأكيد العملية السابقة. قد تكون نُفّذت على الخادم؛ أعد المحاولة بنفس المعرّف أو حدّث الحالة أولاً.')));
      }

      var actions = h('div', { class: 'btn-row' },
        h('button', { class: 'btn btn-sm', type: 'button', html: svg('refresh') + ' تحديث الحالة', disabled: busy, onclick: function () { load(); } }));
      if (pending && !busy) {
        actions.appendChild(h('button', { class: 'btn btn-sm btn-primary', type: 'button', text: 'إعادة المحاولة', onclick: retryPending }));
      }
      if (canManage()) {
        if (!stopped) {
          actions.appendChild(h('button', { class: 'btn btn-danger', type: 'button', text: busy ? 'جارٍ الإيقاف…' : 'إيقاف الموقع', disabled: busy, onclick: openStopDialog }));
        } else {
          actions.appendChild(h('button', { class: 'btn btn-primary', type: 'button', text: busy ? 'جارٍ التشغيل…' : 'إعادة تشغيل الموقع', disabled: busy, onclick: restart }));
        }
      }
      card.appendChild(actions);

      if (!canManage()) {
        card.appendChild(h('p', { class: 'group-hint', text: 'يمكنك عرض الحالة فقط. إيقاف الموقع وإعادة تشغيله متاحان للمالك.' }));
      }
      if (!DB_MODE) {
        card.appendChild(h('p', { class: 'group-hint', text: 'وضع الملفات: الحالة محفوظة في data/site-status.json. أي شخص يملك دخول لوحة التحكم يمكنه الإيقاف، ولا يوجد سجل عمليات مقاوم لفقدان الرد كما في وضع قاعدة البيانات.' }));
      }
    }

    load();
  }

  /* ======================================================================
     Analytics page
     ====================================================================== */
  var an = { range: '7d', metric: 'pageviews', data: null, timer: null, request: 0 };
  var DEVICE_COLOR = { mobile: '#2a78d6', desktop: '#eb6834', tablet: '#1baf7a' };
  var WEEK = [[6, 'السبت'], [0, 'الأحد'], [1, 'الاثنين'], [2, 'الثلاثاء'], [3, 'الأربعاء'], [4, 'الخميس'], [5, 'الجمعة']];
  var RANGE_LABEL = { today: 'اليوم', '7d': 'آخر 7 أيام', '30d': 'آخر 30 يوماً', '90d': 'آخر 90 يوماً' };
  var METRIC_LABEL = { pageviews: 'مشاهدات الصفحة', sections: 'الوصول إلى الأقسام', clicks: 'النقرات' };

  async function clearAnalytics(button) {
    var yes = await confirmDialog('مسح الإحصاءات',
      'سيُحذف سجل نشاط الموقع من مصدر البيانات الحالي لكل الفترات.', 'مسح نهائي', true);
    if (!yes || button.disabled) return;
    button.disabled = true;
    try {
      await api('DELETE', 'analytics', { confirmation: 'مسح الإحصاءات' });
      toast('تم مسح الإحصاءات');
      if (state.page === 'analytics') loadAnalytics();
    } catch (err) {
      toast('تعذّر تأكيد مسح الإحصاءات: ' + err.message, 'error');
    } finally {
      button.disabled = false;
    }
  }

  function renderAnalytics() {
    var seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'الفترة' });
    [['today', 'اليوم'], ['7d', '7 أيام'], ['30d', '30 يوماً'], ['90d', '90 يوماً']].forEach(function (r) {
      seg.appendChild(h('button', { type: 'button', 'aria-pressed': String(an.range === r[0]), text: r[1], onclick: function () {
        an.range = r[0];
        seg.querySelectorAll('button').forEach(function (b) { b.setAttribute('aria-pressed', String(b === this)); }, this);
        loadAnalytics();
      } }));
    });
    var owner = DB_MODE ? state.user.role === 'owner' : !BOOT.open;
    var clear = owner && h('button', { class: 'btn btn-sm btn-danger', type: 'button', text: 'مسح الإحصاءات',
      onclick: function () { clearAnalytics(this); } });
    editor.appendChild(h('div', { class: 'an-toolbar' }, seg, h('span', { class: 'spacer' }),
      h('button', { class: 'btn btn-sm', type: 'button', html: svg('refresh') + ' تحديث', onclick: function () { loadAnalytics(); } }),
      h('button', { class: 'btn btn-sm', type: 'button', html: svg('download') + ' CSV', onclick: function () { download('analytics/export?range=' + an.range, 'samar-activity.csv'); } }),
      clear));
    editor.appendChild(h('p', { id: 'an-period', class: 'group-hint', hidden: true }));
    editor.appendChild(h('p', { id: 'an-status', class: 'an-status', role: 'status', hidden: true }));
    editor.appendChild(h('div', { id: 'an-body' }));
    loadAnalytics();
    clearInterval(an.timer);
    an.timer = setInterval(function () { if (state.page === 'analytics' && document.visibilityState === 'visible') loadAnalytics(true); }, 30000);
  }
  async function loadAnalytics(silent) {
    var body = $('an-body'), status = $('an-status'), period = $('an-period');
    if (!body) return;
    var request = ++an.request;
    var range = an.range;
    if (!silent) {
      an.data = null;
      body.replaceChildren();
      period.hidden = true;
      status.textContent = 'جارٍ تحميل الإحصاءات…';
      status.classList.remove('is-error');
      status.hidden = false;
    }
    var controller = new AbortController();
    var timeout = setTimeout(function () { controller.abort(); }, 8000);
    try {
      var d = await api('GET', 'analytics?range=' + range, null, false, controller.signal);
      if (!body.isConnected || request !== an.request) return;
      if (!d.kpis || !d.period) throw new Error('استجابة غير مكتملة');
      an.data = d;
      status.hidden = true;
      drawAnalytics();
    } catch (_) {
      if (!body.isConnected || request !== an.request) return;
      an.data = null;
      body.replaceChildren();
      period.hidden = true;
      status.textContent = 'تعذّر تحميل الإحصاءات. اضغط «تحديث» للمحاولة مرة أخرى.';
      status.classList.add('is-error');
      status.hidden = false;
    } finally {
      clearTimeout(timeout);
    }
  }
  function delta(cur, prev) {
    if (!prev && !cur) return h('div', { class: 't-delta', text: '— لا بيانات للمقارنة' });
    if (!prev) return h('div', { class: 't-delta up', text: '▲ جديد مقارنة بالفترة السابقة' });
    var p = Math.round((cur - prev) / prev * 100);
    if (p === 0) return h('div', { class: 't-delta', text: '= نفس الفترة السابقة' });
    return h('div', { class: 't-delta ' + (p > 0 ? 'up' : 'down'), text: (p > 0 ? '▲ ' : '▼ ') + NF.format(Math.abs(p)) + '% عن الفترة السابقة' });
  }
  function tile(label, cur, prev, help, id) {
    return h('div', { class: 'tile' + (id ? ' hero' : '') },
      h('div', { class: 't-label', text: label }), h('div', { class: 't-value', id: id, text: NF.format(cur) }),
      delta(cur, prev), help ? h('div', { class: 't-help', text: help }) : null);
  }
  function card(title, sub) {
    var body = h('div');
    var c = h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', { text: title }), sub ? h('p', { text: sub }) : null), body);
    return { el: c, body: body };
  }
  function drawAnalytics() {
    var d = an.data, k = d.kpis, p = d.prev;
    var body = $('an-body');
    if (!body) return;
    body.replaceChildren();
    CH.hideTip();
    var period = $('an-period');
    period.textContent = 'الفترة المعروضة: ' + VERSION_DATE.format(d.period.start) + ' — ' + VERSION_DATE.format(d.period.end) +
      ' (بغداد). المقارنة مع العدد نفسه من الأيام السابقة الكاملة.';
    period.hidden = false;
    body.appendChild(h('div', { class: 'tiles' },
      tile('مشاهدات الصفحة', k.pageviews, p.pageviews, 'تحميلات الصفحة العامة، وتشمل إعادة التحميل', 'analytics-pageviews'),
      tile('الوصول إلى الأقسام', k.sections, p.sections, 'مرة للقسم في تحميل الصفحة الواحد'),
      tile('النقرات', k.clicks, p.clicks, 'نقرات الروابط والأزرار المصنّفة'),
      tile('نقرات الاتجاهات', k.maps, p.maps, 'روابط الاتجاهات والخرائط'),
      tile('نقرات التواصل', k.contact, p.contact, 'إنستغرام وواتساب والهاتف والبريد وأيقونات التواصل')));

    if (!k.pageviews && !k.clicks && !k.sections) {
      body.appendChild(h('div', { class: 'card empty-state', id: 'analytics-empty' },
        h('h3', { text: 'لا يوجد نشاط مسجّل في «' + RANGE_LABEL[d.range] + '»' }),
        h('p', { text: 'تظهر هنا أحداث الموقع العام عند تفعيل التسجيل. لوحة الإدارة ومعاينتها خارج هذا العدد.' })));
      return;
    }

    var ts = card(d.range === 'today' ? 'النشاط حسب الساعة' : 'النشاط حسب اليوم', 'بتوقيت بغداد، للفترة المعروضة');
    var mseg = h('div', { class: 'seg' });
    var chartEl = h('div', { class: 'chart' });
    function drawTs() {
      var name = METRIC_LABEL[an.metric];
      CH.lineChart(chartEl, d.series.map(function (s) {
        var lbl, tip;
        if (d.range === 'today') { lbl = s.key; tip = 'من ' + s.key + ' إلى ' + s.key.replace(':00', ':59'); }
        else { var t = Date.parse(s.key); lbl = Number(s.key.slice(8, 10)) + '/' + Number(s.key.slice(5, 7)); tip = DATE_LONG.format(t); }
        return { label: lbl, tipLabel: tip, value: s[an.metric] };
      }), { seriesName: name, label: name + ' — ' + RANGE_LABEL[d.range], height: 250 });
    }
    Object.keys(METRIC_LABEL).forEach(function (metric) {
      mseg.appendChild(h('button', { type: 'button', 'aria-pressed': String(an.metric === metric), text: METRIC_LABEL[metric], onclick: function () {
        an.metric = metric;
        mseg.querySelectorAll('button').forEach(function (b) { b.setAttribute('aria-pressed', String(b.textContent === METRIC_LABEL[metric])); });
        drawTs();
      } }));
    });
    ts.el.querySelector('.card-head').insertBefore(mseg, ts.el.querySelector('.card-head p'));
    ts.body.appendChild(chartEl);
    body.appendChild(h('div', { class: 'an-section' }, ts.el));
    drawTs();

    var src = card('مصادر مشاهدات الصفحة', 'مصادر مجمّعة في الفترة؛ يمكن تمييز رمز QR بإضافة ‎?utm_source=qr‎.');
    CH.barList(src.body, d.sources, { total: k.pageviews });
    var dev = card('الأجهزة', 'مشاهدات الصفحة حسب فئة الجهاز');
    CH.segmentedBar(dev.body, d.devices.map(function (row) {
      return { label: row.label, value: row.value, color: DEVICE_COLOR[row.id] };
    }));
    body.appendChild(h('div', { class: 'grid2 an-section' }, src.el, dev.el));

    var sec = card('الوصول إلى الأقسام', 'عدد مرات الظهور الأول لكل قسم في تحميل الصفحة');
    CH.barList(sec.body, d.sections.map(function (s) { return { label: state.sectionNames[s.id] || s.id, value: s.value }; }), { hidePct: true });
    var act = card('النقرات حسب النوع', 'عدد النقرات على الروابط والأزرار في الفترة');
    CH.barList(act.body, d.actions, { hidePct: true, empty: 'لا توجد نقرات مسجّلة في الفترة' });
    body.appendChild(h('div', { class: 'grid2 an-section' }, sec.el, act.el));

    var hrs = card('أوقات الذروة', 'مشاهدات الصفحة حسب الساعة بتوقيت بغداد');
    var hrsEl = h('div', { class: 'chart' });
    hrs.body.appendChild(hrsEl);
    var wk = card('أيام الأسبوع', 'مشاهدات الصفحة حسب يوم الأسبوع');
    var wkEl = h('div', { class: 'chart' });
    wk.body.appendChild(wkEl);
    body.appendChild(h('div', { class: 'grid2 an-section' }, hrs.el, wk.el));
    CH.columnChart(hrsEl, d.hours.map(function (x, i) {
      return { label: String(i), tipLabel: 'الساعة ' + String(i).padStart(2, '0') + ':00 – ' + String(i).padStart(2, '0') + ':59', value: x };
    }), { seriesName: 'مشاهدات', labelEvery: 3, label: 'المشاهدات حسب الساعة', height: 200 });
    CH.columnChart(wkEl, WEEK.map(function (w) {
      return { label: w[1], tipLabel: w[1], value: d.weekdays[w[0]] };
    }), { seriesName: 'مشاهدات', label: 'المشاهدات حسب يوم الأسبوع', height: 200 });
    body.appendChild(h('p', { class: 'privacy-note', text: 'آخر تحديث: ' + TIME_BAGHDAD.format(d.generatedAt) + ' بتوقيت بغداد · تحديث تلقائي كل 30 ثانية' }));
  }

  /* ======================================================================
     Shell: nav, routing
     ====================================================================== */
  function renderNav() {
    var nav = $('sb-nav');
    nav.innerHTML = '';
    var groups = {};
    PAGES.forEach(function (p) {
      if (!groups[p.group]) { groups[p.group] = h('div', { class: 'sb-group' }, h('h2', { text: p.group })); nav.appendChild(groups[p.group]); }
      groups[p.group].appendChild(h('a', { class: 'sb-link', href: '#/' + p.id, 'data-page': p.id, html: svg(p.icon) + '<span>' + p.title + '</span>' }));
    });
  }
  function renderPage(keepScroll) {
    if (!state.draft) return;
    var p = PAGE[state.page] || PAGE.analytics;
    var scroll = editor.scrollTop;
    editor.innerHTML = '';
    visTracked = [];
    CH.hideTip();
    if (p.id !== 'analytics') clearInterval(an.timer);
    $('page-title').textContent = p.title;
    $('page-sub').textContent = p.sub || '';
    document.title = p.title + ' — لوحة تحكم سَمر';
    document.querySelectorAll('.sb-link').forEach(function (a) { if (a.getAttribute('data-page') === p.id) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    workspace.classList.toggle('no-preview', !p.preview);
    workspace.classList.remove('show-preview');
    $('btn-preview-toggle').hidden = !p.preview;
    switch (p.kind) {
      case 'form': renderForm(p); break;
      case 'layout': renderLayout(); break;
      case 'media': renderMediaPage(); break;
      case 'status': renderSiteStatusPage(); break;
      case 'backups': renderBackups(); break;
      case 'settings': renderSettings(); break;
      default: renderAnalytics();
    }
    if (!canWrite() && (p.kind === 'form' || p.kind === 'layout')) {
      editor.querySelectorAll('input, textarea, select, button:not(.li-toggle)').forEach(function (el) { el.disabled = true; });
    }
    conflictBanner();
    if (p.preview) {
      if (!keepScroll) pv.anchor = p.anchor || null;
      layoutPreview();
      schedulePreview(keepScroll ? 300 : 0);
    }
    editor.scrollTop = keepScroll ? scroll : 0;
    document.body.classList.remove('sb-open');
  }
  function route() {
    var id = (location.hash.match(/^#\/([\w-]+)/) || [])[1] || 'analytics';
    if (!PAGE[id]) id = 'analytics';
    state.page = id;
    renderPage();
  }

  /* ======================================================================
     Boot / login
     ====================================================================== */
  var appStarted = false;
  function showLogin(message) {
    $('login-screen').hidden = false;
    $('app').hidden = true;
    var err = $('login-error');
    if (message) { err.textContent = message; err.hidden = false; }
    else { err.textContent = ''; err.hidden = true; }
    setTimeout(function () { try { $('login-email').focus(); } catch (e) { /* ignore */ } }, 0);
  }
  function showApp() {
    $('login-screen').hidden = true;
    $('app').hidden = false;
  }
  function authExpired() {
    if (!DB_MODE) return;
    TOKEN = '';
    try { sessionStorage.removeItem(TOKEN_KEY); } catch (e) { /* ignore */ }
    showLogin('انتهت الجلسة، سجّل الدخول من جديد');
  }
  function showUser() {
    if (!DB_MODE || !state.user) return;
    var u = state.user;
    $('tb-user').textContent = (u.displayName || u.email) + ' · ' + (ROLE_LABEL[u.role] || u.role);
    $('tb-user').hidden = false;
    $('btn-logout').hidden = false;
  }
  function logout() {
    var headers = TOKEN ? { Authorization: 'Bearer ' + TOKEN } : {};
    fetch('/api/auth/logout', { method: 'POST', headers: headers }).catch(function () { /* ignore */ }).then(function () {
      TOKEN = '';
      try { sessionStorage.removeItem(TOKEN_KEY); } catch (e) { /* ignore */ }
      location.reload();
    });
  }
  function onLogin(e) {
    e.preventDefault();
    var btn = $('login-submit'), err = $('login-error');
    btn.disabled = true;
    btn.textContent = 'جارٍ الدخول…';
    err.hidden = true;
    fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: $('login-email').value, password: $('login-password').value })
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error(j.error || 'تعذّر تسجيل الدخول');
        return j;
      });
    }).then(function (j) {
      TOKEN = j.token;
      try { sessionStorage.setItem(TOKEN_KEY, TOKEN); } catch (e) { /* ignore */ }
      location.reload();
    }).catch(function (ex) {
      err.textContent = ex.message;
      err.hidden = false;
      btn.disabled = false;
      btn.textContent = 'دخول';
    });
  }

  function bootApp() {
    if (appStarted) return;
    appStarted = true;
    renderNav();
    $('btn-save').addEventListener('click', publish);
    $('btn-save-draft').addEventListener('click', function () { saveDraft(); });
    $('btn-discard').addEventListener('click', discard);
    $('sb-toggle').addEventListener('click', function () { document.body.classList.toggle('sb-open'); });
    $('sb-backdrop').addEventListener('click', function () { document.body.classList.remove('sb-open'); });
    $('btn-preview-toggle').addEventListener('click', function () { workspace.classList.toggle('show-preview'); setTimeout(layoutPreview, 0); });
    document.querySelectorAll('.pv-bar [data-device]').forEach(function (b) {
      b.addEventListener('click', function () {
        state.device = b.getAttribute('data-device');
        document.querySelectorAll('.pv-bar [data-device]').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
        layoutPreview();
      });
    });
    window.addEventListener('resize', function () { layoutPreview(); if (state.page === 'analytics' && an.data) drawAnalytics(); });
    window.addEventListener('hashchange', route);
    window.addEventListener('beforeunload', function (e) {
      if (state.dirty || pendingAction || editorAction) { e.preventDefault(); e.returnValue = ''; }
    });
    if (DB_MODE) window.addEventListener('online', function () { if (pendingDraft) saveDraft(); });
    if (DB_MODE) setTimeout(finishPendingUploads, 1500);
    document.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) {
        e.preventDefault();
        if (DB_MODE) saveDraft(); else saveFileMode();
      }
    });

    var path = DB_MODE ? 'draft?includePublished=1' : 'content';
    Promise.all([api('GET', path), api('GET', 'defaults')]).then(function (r) {
      if (DB_MODE) {
        applyEditorSnapshot(r[0]);
        if (r[0].draft) toast('استُعيدت المسودة المحفوظة من الخادم.');
      } else {
        state.saved = clone(r[0].content);
        state.draft = clone(r[0].content);
      }
      state.sectionNames = r[0].sectionNames || {};
      state.defaults = r[1].content;
      updateDirty();
      route();
    }).catch(function (e) {
      editor.innerHTML = '';
      editor.appendChild(h('div', { class: 'card empty-state' }, h('h3', { text: 'تعذّر فتح لوحة التحكم' }), h('p', { text: e.message + ' — تأكد أن الخادم يعمل وأن الرابط صحيح.' })));
    });
  }

  $('login-form').addEventListener('submit', onLogin);
  $('btn-logout').addEventListener('click', logout);
  if (DB_MODE) {
    if (!TOKEN) {
      showLogin();
    } else {
      fetch('/api/admin/me', { headers: authHeaders() }).then(function (r) {
        if (!r.ok) throw new Error('auth');
        return r.json();
      }).then(function (me) {
        state.user = me.user;
        showUser();
        showApp();
        bootApp();
      }).catch(function () { showLogin('انتهت الجلسة، سجّل الدخول من جديد'); });
    }
  } else {
    showApp();
    bootApp();
  }
})();
