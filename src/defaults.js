/* المحتوى الافتراضي للموقع — يُنسخ إلى data/content.json عند أول تشغيل.
   لوحة التحكم تعدّل data/content.json، وهذا الملف يبقى مرجعاً لزر «استعادة الافتراضي». */
'use strict';

module.exports = {
  version: 1,

  meta: {
    title: 'سَمر | Samar — قهوة مختصة وأكثر · البصرة',
    description: 'سَمر — كافيه قهوة مختصة في البصرة، الخليلية. نكهات تجمع بين الأصالة والابتكار، حلويات تُحضّر يومياً، ومكان يليق بلمّة الأحبة وسوالف الليل.',
    siteUrl: '',
    ogImage: '/assets/img/og-image.jpg',
    favicon: '/assets/img/favicon.svg',
    appleIcon: '/assets/img/apple-touch-icon.png'
  },

  brand: {
    nameAr: 'سَمر',
    nameLatin: 'SAMAR',
    showLatin: true,
    logoType: 'mark',
    logoImage: ''
  },

  theme: {
    primary: '#14284d',
    primaryDark: '#0f2040',
    primaryDeep: '#0a162d',
    accent: '#b4642d',
    accentDark: '#9a5323',
    accentLight: '#e8b98d',
    cream: '#f4ede1',
    paper: '#faf6ef',
    sand: '#e7dac5',
    text: '#18213a'
  },

  links: {
    maps: 'https://maps.app.goo.gl/aemAUqR3VLTPwx5D6',
    instagram: 'https://www.instagram.com/samarcafe.iraq/',
    instagramHandle: '@samarcafe.iraq',
    whatsapp: '',
    phone: '',
    email: '',
    tiktok: '',
    snapchat: '',
    facebook: ''
  },

  hours: {
    open: '08:00',
    close: '00:00',
    label: 'يومياً من ٨ صباحاً حتى ١٢ منتصف الليل',
    short: 'يومياً حتى منتصف الليل',
    closedDays: [],
    timeZone: 'Asia/Baghdad'
  },

  social: [
    { icon: 'instagram', label: 'سَمر على إنستغرام', href: '@instagram' }
  ],

  nav: {
    items: [
      { label: 'حكايتنا', href: '#story' },
      { label: 'المنيو', href: '#menu' },
      { label: 'الصنعة', href: '#craft' },
      { label: 'تفاصيل', href: '#gallery' },
      { label: 'زورونا', href: '#visit' }
    ],
    cta: { show: true, label: 'موقعنا', href: '@maps', icon: 'pin' }
  },

  layout: [
    { id: 'hero', visible: true },
    { id: 'marquee', visible: true },
    { id: 'story', visible: true },
    { id: 'signatures', visible: true },
    { id: 'menu', visible: true },
    { id: 'craft', visible: true },
    { id: 'voices', visible: true },
    { id: 'gallery', visible: true },
    { id: 'visit', visible: true }
  ],

  hero: {
    eyebrow: 'قهوة مختصة · البصرة',
    tagline: 'قهوة مختصة…',
    taglineAccent: 'وأكثر',
    lead: 'مكان يقدّم نكهات تجمع بين الأصالة والابتكار؛ فنجان يُحضَّر على مهل، وحلويات من خير أرضنا، وليالٍ تحلو بلمّتكم وسوالفكم.',
    primaryCta: { label: 'استكشف المنيو', href: '#menu' },
    secondaryCta: { label: 'كيف توصلنا', href: '#visit', icon: 'pin' },
    mainImage: '/assets/img/espresso.jpg',
    secondaryImage: '/assets/img/latte.jpg',
    showMoon: true,
    showStamp: true,
    stampText: 'أصالة · ابتكار · لمّة',
    meta: [
      { kind: 'text', title: 'الخليلية', text: 'مقابل مدارس نور البيان' },
      { kind: 'hours', title: '', text: '' }
    ]
  },

  marquee: {
    items: ['إسبريسو', 'سبانش لاتيه بالهيل', 'V60', 'ماتشا', 'ترامسيو', 'كيكة التمر', 'سولتد كلاود', 'منتجات الخريف']
  },

  story: {
    kicker: 'حكاية الاسم',
    title: 'السَّمَر…',
    titleAccent: 'حديث الليل',
    paragraphs: [
      'في لغتنا، **السَّمَر** هو سهر الأحبّة وحديثهم تحت ضوء القمر. ومن هذا المعنى وُلد **سَمر**: مكان تتأنّى فيه القهوة، وتطول فيه السوالف، ويصير لكل ليلة طعم وذكرى غير.',
      'نختار حبوبنا المختصة بعناية، ونحضّرها بدقّة الباريستا، ونمزجها بلمسات من روح البصرة: هيلٌ في السبانش لاتيه، وتمرٌ في الكيكة، وتفاصيل دافية في كل فنجان.'
    ],
    image: '/assets/img/interior.jpg',
    imageAlt: 'ركن الجلسات في سَمر: كنبات زرقاء وكراسٍ خشبية تحت إضاءة دافئة',
    badgeNumber: '٢٠٢٦',
    badgeText: '«وجودكم ولمّتكم هي اللي تعطي للمكان روحه»',
    pillars: [
      { icon: 'leaf', title: 'أصالة', text: 'نكهات من خير أرضنا ونخلنا، بروح عراقية.' },
      { icon: 'sparkle', title: 'ابتكار', text: 'قوائم موسمية وتقنيات تحضير مختصة.' },
      { icon: 'moon', title: 'لمّة', text: 'مكان هادئ يليق بالسوالف والليالي الحلوة.' }
    ]
  },

  signatures: {
    kicker: 'من بار سَمر',
    title: 'أطباق صارت',
    titleAccent: 'حكاية',
    subtitle: 'قطع اتفق الكل على حبّها، ونكهات موسمية تتبدّل مع الأيام.',
    items: [
      { image: '/assets/img/tiramisu.jpg', alt: 'ترامسيو سَمر يُقدَّم في كأس معدني مع الكاكاو', imagePosition: 'center', tag: 'من أول الأيام', tagStyle: 'default', title: 'ترامسيو', text: 'من أساسيات سَمر منذ اليوم الأول؛ طبقات كريمية ناعمة ورشّة كاكاو فوق قهوة الإسبريسو.' },
      { image: '/assets/img/autumn.jpg', alt: 'ثلاثة أكواب من مشروبات الخريف الموسمية على طاولة خشبية', imagePosition: 'center', tag: 'موسمي', tagStyle: 'accent', title: 'للخريف نكهة ثانية', text: 'تفاصيل دافية ونكهات موسمية: ماتشا، لاتيه، وسولتد كلاود… ومزاج يليق بهالأيام الحلوة.' },
      { image: '/assets/img/datecake.jpg', alt: 'قطع كيكة التمر مقدمة على أطباق بيضاء', imagePosition: '50% 62%', tag: 'من خير نخلنا', tagStyle: 'default', title: 'كيكة التمر', text: 'كيكة طرية بتمر البصرة، تحية لنخلنا الشامخ وذكرى حلوة تبقى ويانا.' }
    ]
  },

  menu: {
    kicker: 'المنيو',
    title: 'اختر',
    titleAccent: 'مزاج',
    titleEnd: 'الليلة',
    subtitle: 'قهوة مختصة، مشروبات باردة، نكهات الموسم، وحلويات تُحضَّر يومياً.',
    currency: 'د.ع',
    note: 'المنيو الكامل والأسعار متوفرة في الكافيه وعلى',
    noteLink: { label: 'إنستغرام سَمر', href: '@instagram' },
    categories: [
      { name: 'القهوة المختصة', items: [
        { name: 'سبانش لاتيه بالهيل', desc: 'إسبريسو مع حليب مُحلّى ولمسة هيل… «أطيب سبانش لاتيه» بشهادة زوارنا.', price: '', badge: 'توقيع سَمر', featured: true },
        { name: 'إسبريسو', desc: 'شوت مركّز من حبوب مختصة، بقوام كثيف وكريما ذهبية.', price: '', badge: '', featured: false },
        { name: 'V60 — قهوة مقطّرة', desc: 'تحضير يدوي يُظهر نكهات الحبّة بوضوح؛ اسأل الباريستا عن محصول اليوم.', price: '', badge: '', featured: false },
        { name: 'كورتادو', desc: 'إسبريسو مع حليب مُبخّر بنسبة متوازنة.', price: '', badge: '', featured: false },
        { name: 'فلات وايت', desc: 'دبل إسبريسو وحليب حريري ناعم.', price: '', badge: '', featured: false },
        { name: 'كابتشينو', desc: 'توازن كلاسيكي بين الإسبريسو والرغوة.', price: '', badge: '', featured: false }
      ] },
      { name: 'المشروبات الباردة', items: [
        { name: 'آيس سبانش لاتيه', desc: 'نسختنا المثلّجة من السبانش لاتيه، بإسبريسو يُسكب أمامك.', price: '', badge: 'الأكثر طلباً', featured: true },
        { name: 'آيس لاتيه', desc: 'إسبريسو وحليب بارد وثلج.', price: '', badge: '', featured: false },
        { name: 'آيس أمريكانو', desc: 'إسبريسو منعش مع ماء بارد وثلج.', price: '', badge: '', featured: false },
        { name: 'آيس ماتشا لاتيه', desc: 'ماتشا مخفوقة مع حليب بارد.', price: '', badge: '', featured: false }
      ] },
      { name: 'خريف سَمر', items: [
        { name: 'سولتد كلاود', desc: 'غيمة كريمية مملّحة فوق القهوة… «يفوز» على رأي زوارنا.', price: '', badge: 'موسمي', featured: true },
        { name: 'ماتشا الخريف', desc: 'ماتشا بنكهة موسمية دافئة.', price: '', badge: '', featured: false },
        { name: 'لاتيه الخريف', desc: 'لاتيه بتوابل دافية وقرفة، يليق بأيام الخريف.', price: '', badge: '', featured: false }
      ] },
      { name: 'الحلويات', items: [
        { name: 'ترامسيو', desc: 'القطعة التي اتفق الكل على حبّها، حاضرة من أول الأيام.', price: '', badge: 'توقيع سَمر', featured: true },
        { name: 'كيكة التمر', desc: 'من خير نخلنا، طرية ودافئة.', price: '', badge: '', featured: false },
        { name: 'معجنات طازجة', desc: 'تشكيلة يومية تُخبز طازجة لترافق فنجانك.', price: '', badge: '', featured: false }
      ] }
    ]
  },

  craft: {
    kicker: 'الصنعة',
    title: 'هنا نغرس',
    titleAccent: 'البداية',
    intro: 'كل فنجان في سَمر يبدأ بحبّة مختارة وينتهي بلحظة تستاهل. هذه رحلته عندنا:',
    steps: [
      { title: 'الحبّة', text: 'حبوب قهوة مختصة نختارها بعناية لتعطي كل مشروب شخصيته.' },
      { title: 'الطحن', text: 'نطحن لكل طلب على حدة، حتى تبقى النكهة والرائحة في أوجها.' },
      { title: 'الاستخلاص', text: 'إسبريسو أو V60 بوصفة دقيقة، وتفاصيل يتقنها الباريستا بيده.' }
    ],
    mainImage: '/assets/img/v60.jpg',
    mainAlt: 'الباريستا يسكب الماء الساخن في قمع V60 فوق إبريق زجاجي',
    sideImage: '/assets/img/beans.jpg',
    sideAlt: 'حبوب قهوة محمّصة داخل خزان المطحنة'
  },

  voices: {
    bgImage: '/assets/img/latte.jpg',
    source: '— من تعليقات زوارنا على إنستغرام',
    quotes: [
      '«هاي أطيب سبانش لاتيه شاربته لحد هسة… والهيل أحسن إضافة»',
      '«المكان ولا غلطة… والمعجنات تقييمها مليار»',
      '«مكان راقي جداً… وهدوء بالمكان»',
      '«سولتد كلاود يفوز»'
    ]
  },

  gallery: {
    kicker: 'تفاصيل من سَمر',
    title: 'لحظات من',
    titleAccent: 'بارنا',
    button: { show: true, label: '@samarcafe.iraq', href: '@instagram', icon: 'instagram' },
    items: [
      { image: '/assets/img/espresso.jpg', alt: 'سكب الإسبريسو فوق كوب مثلّج يحمل شعار سَمر', size: 'tall' },
      { image: '/assets/img/latte.jpg', alt: 'الباريستا يسكب القهوة في كوب آيس لاتيه', size: 'wide' },
      { image: '/assets/img/tiramisu.jpg', alt: 'ترامسيو في كأس معدني', size: 'normal' },
      { image: '/assets/img/interior.jpg', alt: 'أجواء سَمر الداخلية', size: 'tall' },
      { image: '/assets/img/autumn.jpg', alt: 'مشروبات الخريف', size: 'normal' },
      { image: '/assets/img/v60.jpg', alt: 'تحضير قهوة V60', size: 'wide' },
      { image: '/assets/img/datecake.jpg', alt: 'كيكة التمر', size: 'normal' },
      { image: '/assets/img/beans.jpg', alt: 'حبوب القهوة في المطحنة', size: 'normal' }
    ]
  },

  visit: {
    kicker: 'حياكم الله',
    title: 'زورونا في',
    titleAccent: 'سَمر',
    rows: [
      { kind: 'text', icon: 'pin', title: 'العنوان', text: 'البصرة — الخليلية، شارع الوفود\nمقابل مدارس نور البيان الأهلية', href: '' },
      { kind: 'hours', icon: 'clock', title: 'أوقات العمل', text: '', href: '' },
      { kind: 'text', icon: 'instagram', title: 'تابعونا', text: '@samarcafe.iraq', href: '@instagram' }
    ],
    buttons: [
      { label: 'افتح في خرائط Google', href: '@maps', style: 'primary' },
      { label: 'راسلنا على إنستغرام', href: '@instagram', style: 'ghost' }
    ],
    map: { show: true, lat: 30.4958638, lng: 47.829822, zoom: 16 }
  },

  footer: {
    text: 'قهوة مختصة وأكثر — نكهات تجمع بين الأصالة والابتكار.',
    address: 'البصرة — الخليلية\nمقابل مدارس نور البيان الأهلية',
    showNav: true,
    copyright: '© {year} سَمر | Samar. جميع الحقوق محفوظة.',
    toTopLabel: 'للأعلى ↑'
  },

  tracking: {
    enabled: true
  }
};
