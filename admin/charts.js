/* رسوم بيانية خفيفة (SVG/HTML) لصفحة الإحصاءات — بدون مكتبات خارجية.
   مواصفات: خط 2px، تعبئة 10%، أعمدة ≤ 24px بزوايا 4px عند طرف القيمة، خطوط شبكة رفيعة، تلميح عند المرور. */
(function () {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg';
  var NF = new Intl.NumberFormat('ar-u-nu-latn');

  function el(tag, attrs, parent) {
    var n = document.createElementNS(NS, tag);
    for (var k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }
  function niceMax(v) {
    if (v <= 4) return 4;
    var p = Math.pow(10, Math.floor(Math.log10(v)));
    var steps = [1, 2, 2.5, 5, 10];
    for (var i = 0; i < steps.length; i++) if (steps[i] * p >= v) return steps[i] * p;
    return 10 * p;
  }
  function compact(v) {
    if (v >= 10000) return NF.format(Math.round(v / 1000)) + 'K';
    return NF.format(v);
  }

  /* ---------- tooltip ---------- */
  var tip;
  function getTip() {
    if (!tip) {
      tip = document.createElement('div');
      tip.className = 'chart-tip';
      tip.setAttribute('role', 'status');
      tip.hidden = true;
      document.body.appendChild(tip);
    }
    return tip;
  }
  function showTip(html, x, y) {
    var t = getTip();
    t.innerHTML = html;
    t.hidden = false;
    var r = t.getBoundingClientRect();
    var left = Math.min(window.innerWidth - r.width - 8, Math.max(8, x - r.width / 2));
    var top = y - r.height - 12;
    if (top < 8) top = y + 16;
    t.style.left = left + 'px';
    t.style.top = top + 'px';
  }
  function hideTip() { if (tip) tip.hidden = true; }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  /* ---------- line / area chart (single series) ---------- */
  function lineChart(container, points, opts) {
    opts = opts || {};
    container.innerHTML = '';
    var W = container.clientWidth || 600, H = opts.height || 240;
    var pad = { t: 16, r: 16, b: 30, l: 44 };
    var iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
    var max = niceMax(Math.max.apply(null, points.map(function (p) { return p.value; }).concat([1])));
    var svg = el('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': opts.label || '' }, container);
    svg.style.direction = 'ltr';
    var n = points.length;
    var x = function (i) { return pad.l + (n <= 1 ? iw / 2 : i * iw / (n - 1)); };
    var y = function (v) { return pad.t + ih - (v / max) * ih; };

    // grid + y ticks
    for (var g = 0; g <= 4; g++) {
      var gv = max * g / 4, gy = y(gv);
      el('line', { x1: pad.l, x2: W - pad.r, y1: gy, y2: gy, class: g === 0 ? 'c-base' : 'c-grid' }, svg);
      el('text', { x: pad.l - 8, y: gy + 4, 'text-anchor': 'end', class: 'c-tick' }, svg).textContent = compact(gv);
    }
    // x labels (thin out)
    var every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 70))));
    points.forEach(function (p, i) {
      if (i % every !== 0 && i !== n - 1) return;
      if (i !== n - 1 && n - 1 - i < every * 0.6) return;
      el('text', { x: x(i), y: H - 8, 'text-anchor': i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle', class: 'c-tick' }, svg).textContent = p.label;
    });

    if (n) {
      var d = points.map(function (p, i) { return (i ? 'L' : 'M') + x(i).toFixed(1) + ',' + y(p.value).toFixed(1); }).join('');
      el('path', { d: d + 'L' + x(n - 1).toFixed(1) + ',' + y(0) + 'L' + x(0).toFixed(1) + ',' + y(0) + 'Z', class: 'c-area' }, svg);
      el('path', { d: d, class: 'c-line' }, svg);
      el('circle', { cx: x(n - 1), cy: y(points[n - 1].value), r: 4.5, class: 'c-dot' }, svg);
    }

    // crosshair + hover
    var cross = el('line', { y1: pad.t, y2: pad.t + ih, class: 'c-cross', visibility: 'hidden' }, svg);
    var hot = el('circle', { r: 5, class: 'c-dot', visibility: 'hidden' }, svg);
    var hit = el('rect', { x: pad.l - 10, y: 0, width: iw + 20, height: H, fill: 'transparent' }, svg);
    function move(evt) {
      if (!n) return;
      var r = svg.getBoundingClientRect();
      var px = (evt.touches ? evt.touches[0].clientX : evt.clientX) - r.left;
      var i = n <= 1 ? 0 : Math.round((px - pad.l) / (iw / (n - 1)));
      i = Math.max(0, Math.min(n - 1, i));
      var p = points[i];
      cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('visibility', 'visible');
      hot.setAttribute('cx', x(i)); hot.setAttribute('cy', y(p.value)); hot.setAttribute('visibility', 'visible');
      showTip('<b>' + esc(p.tipLabel || p.label) + '</b><span>' + esc(opts.seriesName || '') + ': ' + NF.format(p.value) + '</span>', r.left + x(i), r.top + y(p.value));
    }
    function leave() { cross.setAttribute('visibility', 'hidden'); hot.setAttribute('visibility', 'hidden'); hideTip(); }
    hit.addEventListener('mousemove', move);
    hit.addEventListener('touchstart', move, { passive: true });
    hit.addEventListener('touchmove', move, { passive: true });
    hit.addEventListener('mouseleave', leave);
    hit.addEventListener('touchend', leave);
  }

  /* ---------- column chart (single series) ---------- */
  function columnChart(container, points, opts) {
    opts = opts || {};
    container.innerHTML = '';
    var W = container.clientWidth || 500, H = opts.height || 200;
    var pad = { t: 12, r: 8, b: 28, l: 36 };
    var iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
    var max = niceMax(Math.max.apply(null, points.map(function (p) { return p.value; }).concat([1])));
    var svg = el('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': opts.label || '' }, container);
    svg.style.direction = 'ltr';
    var y = function (v) { return pad.t + ih - (v / max) * ih; };
    for (var g = 0; g <= 2; g++) {
      var gv = max * g / 2, gy = y(gv);
      el('line', { x1: pad.l, x2: W - pad.r, y1: gy, y2: gy, class: g === 0 ? 'c-base' : 'c-grid' }, svg);
      el('text', { x: pad.l - 6, y: gy + 4, 'text-anchor': 'end', class: 'c-tick' }, svg).textContent = compact(gv);
    }
    var n = points.length, band = iw / n;
    var bw = Math.min(24, Math.max(4, band - 4));
    var peak = Math.max.apply(null, points.map(function (p) { return p.value; }));
    points.forEach(function (p, i) {
      var cx = pad.l + band * i + band / 2;
      var h = Math.max(0, ih - (y(p.value) - pad.t));
      if (h > 0) {
        var x0 = cx - bw / 2, y0 = pad.t + ih - h, r = Math.min(4, h, bw / 2);
        var d = 'M' + x0 + ',' + (pad.t + ih) + 'V' + (y0 + r) + 'Q' + x0 + ',' + y0 + ' ' + (x0 + r) + ',' + y0 + 'H' + (x0 + bw - r) + 'Q' + (x0 + bw) + ',' + y0 + ' ' + (x0 + bw) + ',' + (y0 + r) + 'V' + (pad.t + ih) + 'Z';
        el('path', { d: d, class: 'c-col' + (p.value === peak && peak > 0 ? ' is-peak' : '') }, svg);
      }
      if (!opts.labelEvery || i % opts.labelEvery === 0) {
        el('text', { x: cx, y: H - 8, 'text-anchor': 'middle', class: 'c-tick' }, svg).textContent = p.label;
      }
      var hit = el('rect', { x: pad.l + band * i, y: pad.t, width: band, height: ih, fill: 'transparent' }, svg);
      hit.addEventListener('mouseenter', function () {
        var r = svg.getBoundingClientRect();
        showTip('<b>' + esc(p.tipLabel || p.label) + '</b><span>' + esc(opts.seriesName || '') + ': ' + NF.format(p.value) + '</span>', r.left + cx, r.top + y(p.value));
      });
      hit.addEventListener('mouseleave', hideTip);
    });
  }

  /* ---------- horizontal bar list (HTML, doubles as a table) ---------- */
  function barList(container, rows, opts) {
    opts = opts || {};
    container.innerHTML = '';
    if (!rows.length) { container.innerHTML = '<p class="empty-mini">' + esc(opts.empty || 'لا توجد بيانات بعد') + '</p>'; return; }
    var max = Math.max.apply(null, rows.map(function (r) { return r.value; }).concat([1]));
    var total = opts.total || rows.reduce(function (a, r) { return a + r.value; }, 0) || 1;
    var ul = document.createElement('ul');
    ul.className = 'barlist';
    rows.forEach(function (r) {
      var li = document.createElement('li');
      var pct = r.pct != null ? r.pct : Math.round(r.value / total * 100);
      var w = opts.byPct ? pct : (r.value / max * 100);
      li.innerHTML = '<span class="bl-label" title="' + esc(r.label) + '">' + esc(r.label) + '</span>' +
        '<span class="bl-track"><span class="bl-fill" style="width:' + Math.max(r.value ? 1.5 : 0, w).toFixed(1) + '%"></span></span>' +
        '<span class="bl-value">' + NF.format(r.value) + '</span>' +
        (opts.hidePct ? '' : '<span class="bl-pct">' + pct + '%</span>');
      ul.appendChild(li);
    });
    container.appendChild(ul);
  }

  /* ---------- tall segmented bar (parts of one whole) ---------- */
  function segmentedBar(container, parts) {
    container.innerHTML = '';
    var total = parts.reduce(function (a, p) { return a + p.value; }, 0);
    if (!total) { container.innerHTML = '<p class="empty-mini">لا توجد بيانات بعد</p>'; return; }
    var bar = document.createElement('div');
    bar.className = 'segbar';
    bar.setAttribute('role', 'img');
    bar.setAttribute('aria-label', parts.map(function (p) { return p.label + ' ' + Math.round(p.value / total * 100) + '%'; }).join('، '));
    parts.forEach(function (p) {
      if (!p.value) return;
      var pct = p.value / total * 100;
      var seg = document.createElement('span');
      seg.className = 'seg-part';
      seg.style.flexGrow = p.value;
      seg.style.background = p.color;
      seg.tabIndex = 0;
      if (pct >= 12) seg.textContent = Math.round(pct) + '%';
      var tipHtml = '<b>' + esc(p.label) + '</b><span>' + NF.format(p.value) + ' زيارة · ' + Math.round(pct) + '%</span>';
      seg.addEventListener('mouseenter', function () { var r = seg.getBoundingClientRect(); showTip(tipHtml, r.left + r.width / 2, r.top); });
      seg.addEventListener('focus', function () { var r = seg.getBoundingClientRect(); showTip(tipHtml, r.left + r.width / 2, r.top); });
      seg.addEventListener('mouseleave', hideTip);
      seg.addEventListener('blur', hideTip);
      bar.appendChild(seg);
    });
    var legend = document.createElement('ul');
    legend.className = 'legend';
    parts.forEach(function (p) {
      var li = document.createElement('li');
      li.innerHTML = '<i style="background:' + p.color + '"></i>' + esc(p.label) + ' <b>' + NF.format(p.value) + '</b>';
      legend.appendChild(li);
    });
    container.appendChild(bar);
    container.appendChild(legend);
  }

  window.SamarCharts = { lineChart: lineChart, columnChart: columnChart, barList: barList, segmentedBar: segmentedBar, hideTip: hideTip, NF: NF };
})();
