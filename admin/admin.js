/* لوحة تحكم سَمر — إدارة المحتوى والصور والأيقونات والروابط + إحصاءات الزوار */
(function () {
  'use strict';

  var BOOT = window.ADMIN_BOOT || {};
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
  function fmtDur(s) {
    s = Math.round(s || 0);
    if (s < 60) return NF.format(s) + ' ث';
    var m = Math.floor(s / 60), r = s % 60;
    if (m < 60) return NF.format(m) + ' د' + (r ? ' ' + NF.format(r) + ' ث' : '');
    return NF.format(Math.floor(m / 60)) + ' س ' + NF.format(m % 60) + ' د';
  }
  var DATE_LONG = new Intl.DateTimeFormat('ar-IQ-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  var DT_BAGHDAD = new Intl.DateTimeFormat('ar-IQ-u-nu-latn', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Baghdad' });
  var TIME_BAGHDAD = new Intl.DateTimeFormat('ar-IQ-u-nu-latn', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Baghdad' });
  function relTime(ts) {
    var d = (Date.now() - ts) / 1000;
    if (d < 60) return 'الآن';
    if (d < 3600) return 'قبل ' + NF.format(Math.floor(d / 60)) + ' د';
    if (d < 86400) return 'اليوم ' + TIME_BAGHDAD.format(ts);
    return DT_BAGHDAD.format(ts);
  }

  /* ======================================================================
     API
     ====================================================================== */
  function api(method, path, body, asText) {
    return fetch('/api/admin/' + path, {
      method: method,
      headers: { 'X-Admin-Key': BOOT.key || '', 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined
    }).then(function (r) {
      if (asText) return r.ok ? r.text() : Promise.reject(new Error('خطأ ' + r.status));
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error(j.error || ('خطأ ' + r.status));
        return j;
      });
    });
  }
  function download(path, filename) {
    return fetch('/api/admin/' + path, { headers: { 'X-Admin-Key': BOOT.key || '' } })
      .then(function (r) { if (!r.ok) throw new Error('تعذّر التنزيل'); return r.blob(); })
      .then(function (b) {
        var a = h('a', { href: URL.createObjectURL(b), download: filename });
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
      }).catch(function (e) { toast(e.message, 'error'); });
  }

  /* ======================================================================
     State
     ====================================================================== */
  var state = { saved: null, draft: null, defaults: null, sectionNames: {}, dirty: false, page: 'analytics', device: 'desktop' };
  var $ = function (id) { return document.getElementById(id); };
  var editor = $('editor'), workspace = $('workspace'), frame = $('pv-frame'), stage = $('pv-stage');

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
    { id: 'analytics', group: 'الإحصاءات', title: 'نشاط الزوار', sub: 'من يزور الموقع، ومن أين، وماذا يفعل', icon: 'chart', kind: 'analytics' },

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
          ROW(T('badge', 'شارة (اختياري)', { placeholder: 'الأكثر طلباً' }), TOG('featured', 'صنف مميز'))
        ], { itemTitle: function (it) { return it.name || 'صنف'; }, subOf: function (it) { return it.price ? it.price + ' ' + (state.draft.menu.currency || '') : ''; }, newItem: { name: '', desc: '', price: '', badge: '', featured: false }, addLabel: 'إضافة صنف', openUpTo: 0 })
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
        itemTitle: function (it) { return it.alt || 'صورة'; }, thumbOf: 'image', newItem: { image: '', alt: '', size: 'normal' }, addLabel: 'إضافة صورة', openUpTo: 0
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
    { id: 'backups', group: 'الإدارة', title: 'النسخ الاحتياطية', sub: 'كل حفظ يصنع نسخة تلقائياً', icon: 'backup', kind: 'backups' },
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
     Dirty state, save, preview
     ====================================================================== */
  var visTracked = [];
  function change() {
    state.dirty = true;
    updateDirty();
    updateVisibility();
    schedulePreview();
  }
  function updateDirty() {
    $('dirty-badge').hidden = !state.dirty;
    $('btn-save').disabled = !state.dirty;
    $('btn-discard').disabled = !state.dirty;
  }
  function updateVisibility() {
    visTracked.forEach(function (v) {
      try { v.node.hidden = !v.f.showIf(v.obj, state.draft); } catch (e) { /* ignore */ }
    });
  }
  function save() {
    if (!state.dirty) return;
    var btn = $('btn-save');
    btn.disabled = true;
    btn.textContent = 'جارٍ الحفظ…';
    api('PUT', 'content', { content: state.draft }).then(function () {
      state.saved = clone(state.draft);
      state.dirty = false;
      updateDirty();
      toast('تم الحفظ ✓ — التغييرات ظاهرة الآن على الموقع');
    }).catch(function (e) {
      toast('تعذّر الحفظ: ' + e.message, 'error');
      btn.disabled = false;
    }).then(function () { btn.textContent = 'حفظ ونشر'; });
  }
  function discard() {
    confirmDialog('التراجع عن التغييرات', 'سيتم التراجع عن كل التغييرات غير المحفوظة والعودة لآخر نسخة منشورة.', 'تراجع', true).then(function (ok) {
      if (!ok) return;
      state.draft = clone(state.saved);
      state.dirty = false;
      updateDirty();
      renderPage();
    });
  }

  var pv = { timer: null, seq: 0, scroll: 0, anchor: null };
  function pvState(t) { $('pv-state').textContent = t || ''; }
  function schedulePreview(delay) {
    var p = PAGE[state.page];
    if (!p || !p.preview) return;
    clearTimeout(pv.timer);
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
  function prepareImage(file) {
    return new Promise(function (resolve, reject) {
      if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) return reject(new Error('«' + file.name + '»: يُسمح فقط بصور JPG أو PNG أو WebP أو GIF'));
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error('تعذّر قراءة الملف')); };
      reader.onload = function () {
        var dataUrl = reader.result;
        if (file.type === 'image/gif') return resolve({ name: file.name, data: dataUrl });
        var img = new Image();
        img.onerror = function () { reject(new Error('تعذّر قراءة الصورة')); };
        img.onload = function () {
          var max = 1800, w = img.naturalWidth, hh = img.naturalHeight;
          if (w <= max && hh <= max && file.size <= 1500000) return resolve({ name: file.name, data: dataUrl });
          var s = Math.min(1, max / Math.max(w, hh)), cw = Math.round(w * s), ch = Math.round(hh * s);
          var cv = document.createElement('canvas');
          cv.width = cw; cv.height = ch;
          cv.getContext('2d').drawImage(img, 0, 0, cw, ch);
          var type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
          var out = cv.toDataURL(type, 0.86);
          if (out.length > 6000000) out = cv.toDataURL('image/jpeg', 0.82);
          resolve({ name: file.name, data: out });
        };
        img.src = dataUrl;
      };
      reader.readAsDataURL(file);
    });
  }
  function uploadFiles(files) {
    var list = Array.prototype.slice.call(files || []);
    var results = [];
    return list.reduce(function (p, file) {
      return p.then(function () {
        return prepareImage(file).then(function (payload) { return api('POST', 'media', payload); })
          .then(function (r) { results.push(r); })
          .catch(function (e) { toast(e.message, 'error'); });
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
    return h('div', { class: 'mi-img' + (contain || /\.svg$/i.test(item.url) || /icon|favicon/i.test(item.name) ? ' contain' : ''), style: 'background-image:url("' + item.url + '")' });
  }
  function openMediaPicker(current, onPick) {
    var grid = h('div', { class: 'media-grid' }, h('div', { class: 'loading' }, h('div', { class: 'spinner' })));
    var m;
    function load(selectUrl) {
      api('GET', 'media').then(function (r) {
        grid.innerHTML = '';
        r.items.forEach(function (it) {
          var b = h('button', { type: 'button', class: 'media-item' + (it.url === current ? ' selected' : ''), title: it.name, onclick: function () { onPick(it.url); m.close(); } },
            mediaThumb(it), h('span', { class: 'mi-cap', text: it.name }), it.builtin ? h('span', { class: 'mi-badge', text: 'أصلية' }) : null);
          grid.appendChild(b);
          if (selectUrl && it.url === selectUrl) { onPick(it.url); m.close(); }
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
        var draw = function () {
          var v = getIn(obj, f.key) || '';
          thumb.style.backgroundImage = v ? 'url("' + v + '")' : '';
          thumb.textContent = v ? '' : 'بدون صورة';
          pathEl.textContent = v || '—';
          rm.hidden = !v;
        };
        var pick = h('button', { class: 'btn btn-sm', type: 'button', text: 'اختيار / رفع صورة', onclick: function () {
          openMediaPicker(getIn(obj, f.key), function (url) { setIn(obj, f.key, url); draw(); change(); ctx && ctx.onItemChange && ctx.onItemChange(); });
        } });
        rm.addEventListener('click', function () { setIn(obj, f.key, ''); draw(); change(); ctx && ctx.onItemChange && ctx.onItemChange(); });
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

  var EXPANDED = new WeakMap();
  function renderList(f, obj) {
    var arr = getIn(obj, f.key);
    if (!Array.isArray(arr)) { arr = []; setIn(obj, f.key, arr); }
    var box = h('div', { class: 'list' });
    function draw(openItem) {
      box.innerHTML = '';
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
          if (thumb) thumb.style.backgroundImage = item[f.thumbOf] ? 'url("' + item[f.thumbOf] + '")' : '';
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
          h('button', { class: 'icon-btn danger', type: 'button', title: 'حذف', 'aria-label': 'حذف', html: svg('trash'), onclick: function () {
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
    var grid = h('div', { class: 'media-grid' }, h('div', { class: 'loading' }, h('div', { class: 'spinner' })));
    function load() {
      api('GET', 'media').then(function (r) {
        grid.innerHTML = '';
        r.items.forEach(function (it) {
          var del = it.builtin ? null : h('button', { class: 'icon-btn danger mi-del', type: 'button', 'aria-label': 'حذف ' + it.name, title: 'حذف', html: svg('trash'), onclick: function (e) {
            e.stopPropagation();
            var msg = it.used ? 'هذه الصورة مستخدمة في ' + NF.format(it.used) + ' مكان في المحتوى المنشور. إذا حذفتها ستختفي من تلك الأماكن. هل تريد المتابعة؟' : 'سيتم حذف «' + it.name + '» نهائياً.';
            confirmDialog('حذف الصورة', msg, 'حذف', true).then(function (ok) {
              if (!ok) return;
              api('DELETE', 'media?name=' + encodeURIComponent(it.name)).then(function () { toast('تم حذف الصورة'); load(); }).catch(function (er) { toast(er.message, 'error'); });
            });
          } });
          grid.appendChild(h('div', { class: 'media-item', title: it.url },
            mediaThumb(it),
            h('span', { class: 'mi-cap', text: it.name + ' · ' + fmtBytes(it.size) }),
            h('span', { class: 'mi-badge', text: it.builtin ? 'أصلية' : (it.used ? 'مستخدمة' : 'غير مستخدمة') }),
            del));
        });
      }).catch(function (e) { grid.innerHTML = ''; grid.appendChild(h('p', { text: e.message })); });
    }
    editor.appendChild(h('div', { class: 'card' }, h('h3', { text: 'رفع صور جديدة' }), dropzone(function (files) { uploadFiles(files).then(load); })));
    editor.appendChild(h('div', { class: 'card' }, h('h3', { text: 'كل الصور' }),
      h('p', { class: 'group-hint', text: 'لاستخدام صورة: افتح القسم الذي تريده واضغط «اختيار / رفع صورة». الصور «الأصلية» جزء من الموقع ولا يمكن حذفها.' }), grid));
    load();
  }

  /* ======================================================================
     Backups page
     ====================================================================== */
  function afterServerContent(content, msg) {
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
  function renderBackups() {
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
  function renderSettings() {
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

    var trackCb = h('input', { type: 'checkbox', id: 'set-track', checked: (state.draft.tracking || {}).enabled !== false });
    trackCb.addEventListener('change', function () { state.draft.tracking = state.draft.tracking || {}; state.draft.tracking.enabled = trackCb.checked; change(); });
    var mine = false;
    try { mine = localStorage.getItem('samar_admin') === '1'; } catch (e) { /* ignore */ }
    var mineCb = h('input', { type: 'checkbox', id: 'set-mine', checked: mine });
    mineCb.addEventListener('change', function () {
      try {
        if (mineCb.checked) { localStorage.setItem('samar_admin', '1'); localStorage.removeItem('samar_admin_include'); }
        else { localStorage.removeItem('samar_admin'); localStorage.setItem('samar_admin_include', '1'); }
        toast(mineCb.checked ? 'زياراتك من هذا المتصفح لن تُحتسب' : 'زياراتك من هذا المتصفح ستُحتسب');
      } catch (e) { /* ignore */ }
    });
    editor.appendChild(h('div', { class: 'card' }, h('h3', { text: 'إحصاءات الزوار' }),
      h('p', { class: 'group-hint', text: 'الإحصاءات مجهولة الهوية: لا كوكيز، لا عناوين IP، ولا أسماء. تُحفظ على خادمك فقط.' }),
      h('div', { class: 'stack' },
        h('label', { class: 'toggle', for: 'set-track' }, trackCb, h('span', { class: 'sw' }), h('span', { text: 'تفعيل تتبع الزوار (يحتاج «حفظ ونشر»)' })),
        h('label', { class: 'toggle', for: 'set-mine' }, mineCb, h('span', { class: 'sw' }), h('span', { text: 'استبعاد زياراتي من هذا المتصفح' })),
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn btn-sm', type: 'button', html: svg('download') + ' تنزيل كل الزيارات (CSV، آخر 90 يوماً)', onclick: function () { download('analytics/export?range=90d', 'samar-visits.csv'); } }),
          h('button', { class: 'btn btn-sm btn-danger', type: 'button', text: 'حذف كل بيانات الزوار', onclick: function () {
            confirmDialog('حذف بيانات الزوار', 'سيتم حذف كل الزيارات المسجلة نهائياً ولا يمكن التراجع.', 'حذف نهائي', true).then(function (ok) {
              if (ok) api('DELETE', 'analytics').then(function () { toast('تم حذف بيانات الزوار'); });
            });
          } })))));

    editor.appendChild(h('div', { class: 'card' }, h('h3', { text: 'تصدير الموقع' }),
      h('p', { class: 'group-hint', text: 'نسخة HTML ثابتة من الصفحة الحالية — مفيدة للأرشفة. النسخة الثابتة لا تحتوي على لوحة التحكم ولا الإحصاءات.' }),
      h('button', { class: 'btn btn-sm', type: 'button', html: svg('download') + ' تنزيل index.html', onclick: function () { download('export-html', 'index.html'); } })));
  }

  /* ======================================================================
     Analytics page
     ====================================================================== */
  var an = { range: '7d', metric: 'visitors', data: null, timer: null };
  var DEVICE = { mobile: ['جوال', 'var(--series-1)', '#2a78d6'], desktop: ['كمبيوتر', 'var(--series-2)', '#eb6834'], tablet: ['تابلت', 'var(--series-3)', '#1baf7a'] };
  var WEEK = [[6, 'السبت'], [0, 'الأحد'], [1, 'الاثنين'], [2, 'الثلاثاء'], [3, 'الأربعاء'], [4, 'الخميس'], [5, 'الجمعة']];
  var RANGE_LABEL = { today: 'اليوم', '7d': 'آخر 7 أيام', '30d': 'آخر 30 يوماً', '90d': 'آخر 90 يوماً' };

  function renderAnalytics() {
    var seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'الفترة' });
    [['today', 'اليوم'], ['7d', '7 أيام'], ['30d', '30 يوماً'], ['90d', '90 يوماً']].forEach(function (r) {
      seg.appendChild(h('button', { type: 'button', 'aria-pressed': String(an.range === r[0]), text: r[1], onclick: function () {
        an.range = r[0];
        seg.querySelectorAll('button').forEach(function (b) { b.setAttribute('aria-pressed', String(b === this)); }, this);
        loadAnalytics();
      } }));
    });
    var live = h('span', { class: 'live idle', id: 'an-live' }, h('span', { class: 'pulse' }), h('span', { id: 'an-live-text', text: 'الآن على الموقع: —' }));
    editor.appendChild(h('div', { class: 'an-toolbar' }, seg, live, h('span', { class: 'spacer' }),
      h('button', { class: 'btn btn-sm', type: 'button', html: svg('refresh') + ' تحديث', onclick: function () { loadAnalytics(); } }),
      h('button', { class: 'btn btn-sm', type: 'button', html: svg('download') + ' CSV', onclick: function () { download('analytics/export?range=' + (an.range === 'today' ? 'today' : an.range), 'samar-visits.csv'); } })));
    editor.appendChild(h('div', { id: 'an-body' }, h('div', { class: 'loading' }, h('div', { class: 'spinner' }))));
    loadAnalytics();
    clearInterval(an.timer);
    an.timer = setInterval(function () { if (state.page === 'analytics' && document.visibilityState === 'visible') loadAnalytics(true); }, 30000);
  }
  function loadAnalytics(silent) {
    api('GET', 'analytics?range=' + an.range).then(function (d) {
      if (state.page !== 'analytics') return;
      an.data = d;
      drawAnalytics();
    }).catch(function (e) { if (!silent) toast(e.message, 'error'); });
  }
  function delta(cur, prev) {
    if (!prev && !cur) return h('div', { class: 't-delta', text: '— لا بيانات للمقارنة' });
    if (!prev) return h('div', { class: 't-delta up', text: '▲ جديد مقارنة بالفترة السابقة' });
    var p = Math.round((cur - prev) / prev * 100);
    if (p === 0) return h('div', { class: 't-delta', text: '= نفس الفترة السابقة' });
    return h('div', { class: 't-delta ' + (p > 0 ? 'up' : 'down'), text: (p > 0 ? '▲ ' : '▼ ') + NF.format(Math.abs(p)) + '% عن الفترة السابقة' });
  }
  function tile(label, value, cur, prev, help, hero) {
    return h('div', { class: 'tile' + (hero ? ' hero' : '') },
      h('div', { class: 't-label', text: label }), h('div', { class: 't-value', text: value }),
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
    body.innerHTML = '';
    CH.hideTip();

    var liveEl = $('an-live');
    liveEl.classList.toggle('idle', !d.active.count);
    $('an-live-text').textContent = 'الآن على الموقع: ' + NF.format(d.active.count);
    liveEl.title = d.active.count ? d.active.visitors.map(function (v) { return (DEVICE[v.dv] || [v.dv])[0] + ' · ' + v.src + ' · ' + (state.sectionNames[v.last] || v.last); }).join('\n') : 'لا أحد خلال آخر 5 دقائق';

    body.appendChild(h('div', { class: 'tiles' },
      tile('الزوار', NF.format(k.visitors), k.visitors, p.visitors, NF.format(k.newVisitors) + ' جديد · ' + NF.format(k.returning) + ' عائد', true),
      tile('الزيارات', NF.format(k.sessions), k.sessions, p.sessions, NF.format(k.engagedRate) + '% تفاعلوا مع الصفحة'),
      tile('مشاهدات الصفحة', NF.format(k.pageviews), k.pageviews, p.pageviews),
      tile('متوسط مدة الزيارة', fmtDur(k.avgSeconds), k.avgSeconds, p.avgSeconds),
      tile('فتحوا الاتجاهات', NF.format(k.maps), k.maps, p.maps, 'زيارات ضغطت «موقعنا» أو الخريطة'),
      tile('تواصلوا معكم', NF.format(k.contact), k.contact, p.contact, 'إنستغرام وواتساب والهاتف')));

    if (!k.sessions) {
      body.appendChild(h('div', { class: 'card empty-state' },
        h('h3', { text: 'لا توجد زيارات في «' + RANGE_LABEL[d.range] + '» بعد' }),
        h('p', { text: 'تُسجّل الزيارات تلقائياً عندما يفتح أي شخص الموقع. زياراتك أنت من هذا المتصفح لا تُحتسب (يمكنك تغيير ذلك من «الإعدادات والدخول»). جرّب فتح الموقع من جوالك لترى أول زيارة هنا خلال ثوانٍ.' })));
    }

    /* time series */
    var ts = card(d.range === 'today' ? 'الزيارات اليوم حسب الساعة' : 'الزيارات عبر الأيام', 'بتوقيت بغداد');
    var mseg = h('div', { class: 'seg' });
    var METRICS = [['visitors', 'الزوار'], ['sessions', 'الزيارات'], ['pageviews', 'المشاهدات']];
    var chartEl = h('div', { class: 'chart' });
    function drawTs() {
      var name = METRICS.filter(function (m) { return m[0] === an.metric; })[0][1];
      CH.lineChart(chartEl, d.series.map(function (s) {
        var lbl, tip;
        if (d.range === 'today') { lbl = s.label; tip = 'من ' + s.label + ' إلى ' + s.label.replace(':00', ':59'); }
        else { var t = Date.parse(s.key); lbl = Number(s.key.slice(8, 10)) + '/' + Number(s.key.slice(5, 7)); tip = DATE_LONG.format(t); }
        return { label: lbl, tipLabel: tip, value: s[an.metric] };
      }), { seriesName: name, label: name + ' — ' + RANGE_LABEL[d.range], height: 250 });
    }
    METRICS.forEach(function (m) {
      mseg.appendChild(h('button', { type: 'button', 'aria-pressed': String(an.metric === m[0]), text: m[1], onclick: function () {
        an.metric = m[0];
        mseg.querySelectorAll('button').forEach(function (b) { b.setAttribute('aria-pressed', String(b.textContent === m[1])); });
        drawTs();
      } }));
    });
    ts.el.querySelector('.card-head').insertBefore(mseg, ts.el.querySelector('.card-head p'));
    ts.body.appendChild(chartEl);
    body.appendChild(h('div', { class: 'an-section' }, ts.el));
    drawTs();

    /* sources + devices */
    var src = card('من أين يأتي الزوار', 'من حساب إنستغرام، أو Google، أو رابط مباشر… (أضف ?utm_source=qr لرابط رمز QR على الطاولات لتمييزه)');
    CH.barList(src.body, d.sources.map(function (s) { return { label: s.label, value: s.value }; }), { total: k.sessions });
    var dev = card('الأجهزة');
    var devBox = h('div');
    dev.body.appendChild(devBox);
    var order = ['mobile', 'desktop', 'tablet'];
    CH.segmentedBar(devBox, order.map(function (id) {
      var row = d.devices.filter(function (x) { return x.label === id; })[0];
      return { label: DEVICE[id][0], value: row ? row.value : 0, color: DEVICE[id][2] };
    }));
    var brBox = h('div'), osBox = h('div');
    dev.body.appendChild(h('h4', { text: 'المتصفحات' })); dev.body.appendChild(brBox);
    dev.body.appendChild(h('h4', { text: 'أنظمة التشغيل' })); dev.body.appendChild(osBox);
    CH.barList(brBox, d.browsers, { total: k.sessions });
    CH.barList(osBox, d.os, { total: k.sessions });
    body.appendChild(h('div', { class: 'grid2 an-section' }, src.el, dev.el));

    /* sections + actions */
    var sec = card('إلى أين وصل الزوار في الصفحة', 'نسبة الزيارات التي شاهدت كل قسم');
    CH.barList(sec.body, d.sections.map(function (s) { return { label: state.sectionNames[s.id] || s.id, value: s.value, pct: s.pct }; }), { byPct: true });
    var act = card('ماذا فعل الزوار', 'عدد النقرات على كل نوع');
    CH.barList(act.body, d.actions, { hidePct: true, empty: 'لم يضغط أحد على أي زر بعد' });
    if (d.menuTabs.length) { var mt = h('div'); act.body.appendChild(h('h4', { text: 'أكثر أقسام المنيو تصفحاً' })); act.body.appendChild(mt); CH.barList(mt, d.menuTabs, { hidePct: true }); }
    if (d.galleryTop.length) { var gt = h('div'); act.body.appendChild(h('h4', { text: 'أكثر الصور فتحاً' })); act.body.appendChild(gt); CH.barList(gt, d.galleryTop, { hidePct: true }); }
    body.appendChild(h('div', { class: 'grid2 an-section' }, sec.el, act.el));

    /* hours + weekdays */
    var hrs = card('أوقات الذروة', 'بداية الزيارات حسب الساعة (بتوقيت بغداد)');
    var hrsEl = h('div', { class: 'chart' });
    hrs.body.appendChild(hrsEl);
    var wk = card('أيام الأسبوع', 'عدد الزيارات حسب اليوم');
    var wkEl = h('div', { class: 'chart' });
    wk.body.appendChild(wkEl);
    body.appendChild(h('div', { class: 'grid2 an-section' }, hrs.el, wk.el));
    CH.columnChart(hrsEl, d.hours.map(function (x, i) {
      return { label: String(i), tipLabel: 'الساعة ' + String(i).padStart(2, '0') + ':00 – ' + String(i).padStart(2, '0') + ':59', value: x.value };
    }), { seriesName: 'زيارات', labelEvery: 3, label: 'الزيارات حسب الساعة', height: 200 });
    CH.columnChart(wkEl, WEEK.map(function (w) {
      return { label: w[1], tipLabel: w[1], value: (d.weekdays[w[0]] || {}).value || 0 };
    }), { seriesName: 'زيارات', label: 'الزيارات حسب اليوم', height: 200 });

    /* recent visits */
    var rec = card('آخر الزيارات', 'أحدث ' + NF.format(d.recent.length) + ' زيارة في الفترة المحددة');
    var tbody = h('tbody');
    d.recent.forEach(function (s) {
      var acts = s.actions.slice(0, 4).map(function (a) { return h('span', { class: 'chip act', text: (a.a === 'maps' ? 'الاتجاهات' : a.a === 'menu-tab' ? 'منيو: ' + a.lb : a.a === 'gallery' ? 'صورة' : a.a === 'instagram' ? 'إنستغرام' : a.a === 'whatsapp' ? 'واتساب' : a.a === 'phone' ? 'اتصال' : a.lb || a.a) }); });
      if (s.actions.length > 4) acts.push(h('span', { class: 'chip', text: '+' + NF.format(s.actions.length - 4) }));
      tbody.appendChild(h('tr', null,
        h('td', { class: 'num', text: relTime(s.start) }),
        h('td', { text: s.src }),
        h('td', { text: (DEVICE[s.dv] || [s.dv])[0] + ' · ' + s.br }),
        h('td', { class: 'num', text: fmtDur(s.seconds) }),
        h('td', { class: 'num', text: NF.format(s.sections.length) + ' أقسام' }),
        h('td', null, acts.length ? acts : h('span', { class: 'empty-mini', text: '—' })),
        h('td', null, s.nv ? h('span', { class: 'chip new', text: 'جديد' }) : h('span', { class: 'chip', text: 'عائد' }))));
    });
    if (!d.recent.length) tbody.appendChild(h('tr', null, h('td', { colspan: 7, class: 'empty-mini', text: 'لا توجد زيارات بعد.' })));
    rec.body.appendChild(h('div', { class: 'table-wrap' }, h('table', { class: 'tbl' },
      h('thead', null, h('tr', null, ['الوقت', 'المصدر', 'الجهاز', 'المدة', 'وصل إلى', 'النقرات', 'الزائر'].map(function (t) { return h('th', { text: t }); }))), tbody)));
    body.appendChild(h('div', { class: 'an-section' }, rec.el));

    body.appendChild(h('p', { class: 'privacy-note', text: 'آخر تحديث: ' + TIME_BAGHDAD.format(d.generatedAt) + ' · تتحدّث الصفحة تلقائياً كل 30 ثانية · الإحصاءات مجهولة الهوية (بدون كوكيز أو عناوين IP).' }));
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
      case 'backups': renderBackups(); break;
      case 'settings': renderSettings(); break;
      default: renderAnalytics();
    }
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
     Boot
     ====================================================================== */
  function boot() {
    renderNav();
    $('btn-save').addEventListener('click', save);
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
    window.addEventListener('beforeunload', function (e) { if (state.dirty) { e.preventDefault(); e.returnValue = ''; } });
    document.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) { e.preventDefault(); save(); }
    });

    Promise.all([api('GET', 'content'), api('GET', 'defaults')]).then(function (r) {
      state.saved = clone(r[0].content);
      state.draft = clone(r[0].content);
      state.sectionNames = r[0].sectionNames || {};
      state.defaults = r[1].content;
      route();
    }).catch(function (e) {
      editor.innerHTML = '';
      editor.appendChild(h('div', { class: 'card empty-state' }, h('h3', { text: 'تعذّر فتح لوحة التحكم' }), h('p', { text: e.message + ' — تأكد أن الخادم يعمل وأن الرابط صحيح.' })));
    });
  }
  boot();
})();
