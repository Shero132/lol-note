// グラフを描く部品（ライブラリを使わず SVG で描く）
// - 棒グラフ（縦）、折れ線グラフ、横棒グラフ、マップ上の点
// - どのグラフも、マウスを乗せると数字が出る（ツールチップ）

const SVG_NS = 'http://www.w3.org/2000/svg';

export const COLORS = {
  good: 'var(--c-good)', // 青：勝ち・キル
  bad: 'var(--c-bad)', // 赤：負け・デス
};

function el(tag, attrs = {}, parent) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (parent) parent.appendChild(node);
  return node;
}

// ---------- ツールチップ（1つを使い回す） ----------
let tip;
function tooltip() {
  if (!tip) {
    tip = document.createElement('div');
    tip.className = 'chart-tip';
    tip.hidden = true;
    document.body.appendChild(tip);
  }
  return tip;
}

// rows: [{ value, label, color }] … 値を太字で先に、名前をあとに
export function showTip(evt, title, rows) {
  const t = tooltip();
  // ダイアログ（ルーン・アイテムを組む画面）が開いているときは、その中に置かないと後ろに隠れる
  const parent = document.querySelector('dialog[open]') || document.body;
  if (t.parentNode !== parent) parent.appendChild(t);
  t.replaceChildren();
  if (title) {
    const h = document.createElement('div');
    h.className = 'tip-title';
    h.textContent = title;
    t.appendChild(h);
  }
  for (const r of rows) {
    const row = document.createElement('div');
    row.className = r.wrap ? 'tip-row wrap' : 'tip-row';
    if (r.color) {
      const key = document.createElement('span');
      key.className = 'tip-key';
      key.style.background = r.color;
      row.appendChild(key);
    }
    if (r.value) {
      const v = document.createElement('strong');
      v.textContent = r.value;
      row.appendChild(v);
    }
    if (r.label) {
      const l = document.createElement('span');
      l.className = 'tip-label';
      l.textContent = r.label;
      row.appendChild(l);
    }
    t.appendChild(row);
  }
  t.hidden = false;
  const pad = 14;
  const { innerWidth: w, innerHeight: h } = window;
  const rect = t.getBoundingClientRect();
  let x = evt.clientX + pad;
  let y = evt.clientY + pad;
  if (x + rect.width > w - 8) x = evt.clientX - rect.width - pad;
  if (y + rect.height > h - 8) y = evt.clientY - rect.height - pad;
  t.style.left = `${x}px`;
  t.style.top = `${y}px`;
}

export function hideTip() {
  if (tip) tip.hidden = true;
}

// 目盛りをきれいな数字にする
function niceStep(range, count) {
  const raw = range / Math.max(1, count);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const n = raw / mag;
  return (n >= 5 ? 10 : n >= 2 ? 5 : n >= 1 ? 2 : 1) * mag;
}

function niceDomain(min, max, ticks = 4) {
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const step = niceStep(max - min, ticks);
  return { lo: Math.floor(min / step) * step, hi: Math.ceil(max / step) * step, step };
}

function fmt(n, digits = 0) {
  if (Math.abs(n) >= 10000) return `${Math.round(n / 1000)}K`;
  return n.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

// 目盛りの間隔が 0.5 なら小数1桁、というように桁数を決める
function stepDigits(step) {
  return step >= 1 ? 0 : Math.min(3, Math.ceil(-Math.log10(step) - 1e-9));
}

// 上が丸く、下（基準線側）が四角い棒
function barPath(x, y0, w, y1, r = 4) {
  const up = y1 < y0;
  const h = Math.abs(y0 - y1);
  const rr = Math.min(r, w / 2, h);
  if (h < 0.5) return '';
  if (up) {
    return `M${x},${y0} V${y1 + rr} Q${x},${y1} ${x + rr},${y1} H${x + w - rr} Q${x + w},${y1} ${x + w},${y1 + rr} V${y0} Z`;
  }
  return `M${x},${y0} V${y1 - rr} Q${x},${y1} ${x + rr},${y1} H${x + w - rr} Q${x + w},${y1} ${x + w},${y1 - rr} V${y0} Z`;
}

// ---------- 縦棒グラフ（1系列または複数系列を横に並べる） ----------
// categories: ['〜20分', ...]
// series: [{ name, color, values: [数値|null], tip: (i) => rows }]
// opts: { yMin, yMax, unit, refLine, subLabels: ['3試合', ...], valueLabels: true, height, onTip }
export function columnChart(container, categories, series, opts = {}) {
  container.replaceChildren();
  const width = container.clientWidth || 520;
  const height = opts.height || 220;
  const m = { top: 20, right: 12, bottom: opts.subLabels ? 40 : 26, left: 44 };
  const iw = width - m.left - m.right;
  const ih = height - m.top - m.bottom;

  const vals = series.flatMap((s) => s.values).filter((v) => v != null);
  let lo = Math.min(0, ...vals, opts.yMin ?? 0);
  let hi = Math.max(0, ...vals, opts.yMax ?? 0);
  if (opts.yMin != null) lo = opts.yMin;
  if (opts.yMax != null) hi = Math.max(opts.yMax, hi);
  const d = niceDomain(lo, hi);
  if (opts.yMin != null) d.lo = opts.yMin;
  if (opts.yMax != null && hi <= opts.yMax) d.hi = opts.yMax;
  const y = (v) => m.top + ih - ((v - d.lo) / (d.hi - d.lo)) * ih;

  const svg = el('svg', { width, height, viewBox: `0 0 ${width} ${height}`, role: 'img' }, container);
  if (opts.label) svg.setAttribute('aria-label', opts.label);

  // 目盛り線
  const digits = stepDigits(d.step);
  for (let i = 0, v = d.lo; v <= d.hi + 1e-9; i++, v = d.lo + i * d.step) {
    el('line', { x1: m.left, x2: width - m.right, y1: y(v), y2: y(v), class: Math.abs(v) < 1e-9 ? 'axis' : 'grid' }, svg);
    el('text', { x: m.left - 8, y: y(v) + 4, class: 'tick', 'text-anchor': 'end' }, svg).textContent =
      fmt(v, digits) + (opts.unit || '');
  }
  if (opts.refLine != null) {
    el('line', { x1: m.left, x2: width - m.right, y1: y(opts.refLine), y2: y(opts.refLine), class: 'ref' }, svg);
  }

  const band = iw / categories.length;
  const gap = 2;
  const barW = Math.min(24, (band * 0.7 - gap * (series.length - 1)) / series.length);
  const groupW = barW * series.length + gap * (series.length - 1);

  categories.forEach((cat, i) => {
    const gx = m.left + band * i + (band - groupW) / 2;
    series.forEach((s, si) => {
      const v = s.values[i];
      if (v == null) return;
      const x = gx + si * (barW + gap);
      const p = barPath(x, y(Math.max(d.lo, Math.min(0, d.hi))), barW, y(v));
      if (p) el('path', { d: p, fill: s.color, class: 'mark' + (s.faded?.[i] ? ' faded' : '') }, svg);
      if (opts.valueLabels && series.length === 1) {
        const ty = v >= 0 ? y(v) - 6 : y(v) + 14;
        el('text', { x: x + barW / 2, y: ty, class: 'val', 'text-anchor': 'middle' }, svg).textContent =
          opts.formatValue ? opts.formatValue(v) : fmt(v);
      }
    });
    // カテゴリ名（スマホなどで幅がせまいときは「10〜15分」→「10-15」のように短くする）
    const label = band < 60 ? cat.replace(/分/g, '').replace(/(\d)〜(\d)/, '$1-$2') : cat;
    el('text', { x: m.left + band * i + band / 2, y: height - m.bottom + 16, class: 'tick', 'text-anchor': 'middle' }, svg)
      .textContent = label;
    if (opts.subLabels) {
      el('text', { x: m.left + band * i + band / 2, y: height - m.bottom + 31, class: 'tick sub', 'text-anchor': 'middle' }, svg)
        .textContent = opts.subLabels[i];
    }
    // マウスを乗せる範囲（棒より広く）
    const hit = el('rect', { x: m.left + band * i, y: m.top, width: band, height: ih, class: 'hit', tabindex: 0 }, svg);
    const show = (e) => {
      svg.querySelectorAll('.hover-band').forEach((n) => n.remove());
      const hb = el('rect', { x: m.left + band * i, y: m.top, width: band, height: ih, class: 'hover-band' });
      svg.insertBefore(hb, svg.firstChild);
      const rows = series.flatMap((s) => (s.tip ? s.tip(i) : [{ value: s.values[i] == null ? '-' : fmt(s.values[i]), label: s.name, color: s.color }]));
      showTip(e.clientX != null ? e : centerEvent(hit), cat, rows);
    };
    hit.addEventListener('pointermove', show);
    hit.addEventListener('focus', show);
    hit.addEventListener('pointerleave', () => {
      hideTip();
      svg.querySelectorAll('.hover-band').forEach((n) => n.remove());
    });
    hit.addEventListener('blur', hideTip);
  });
  return svg;
}

function centerEvent(node) {
  const r = node.getBoundingClientRect();
  return { clientX: r.left + r.width / 2, clientY: r.top };
}

// ---------- 折れ線グラフ（横軸＝分） ----------
// series: [{ name, color, points: [{ x, y, n }] }]
export function lineChart(container, series, opts = {}) {
  container.replaceChildren();
  const width = container.clientWidth || 520;
  const height = opts.height || 240;
  const m = { top: 16, right: 64, bottom: 28, left: 52 };
  const iw = width - m.left - m.right;
  const ih = height - m.top - m.bottom;

  const all = series.flatMap((s) => s.points);
  if (!all.length) {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = 'データが足りません';
    container.appendChild(p);
    return;
  }
  const xMax = Math.max(...all.map((p) => p.x));
  const ys = all.map((p) => p.y);
  const d = niceDomain(Math.min(0, ...ys), Math.max(0, ...ys));
  const x = (v) => m.left + (v / xMax) * iw;
  const y = (v) => m.top + ih - ((v - d.lo) / (d.hi - d.lo)) * ih;

  const svg = el('svg', { width, height, viewBox: `0 0 ${width} ${height}`, role: 'img' }, container);
  if (opts.label) svg.setAttribute('aria-label', opts.label);

  for (let v = d.lo; v <= d.hi + 1e-9; v += d.step) {
    el('line', { x1: m.left, x2: m.left + iw, y1: y(v), y2: y(v), class: v === 0 ? 'axis' : 'grid' }, svg);
    el('text', { x: m.left - 8, y: y(v) + 4, class: 'tick', 'text-anchor': 'end' }, svg).textContent =
      (v > 0 ? '+' : '') + fmt(v);
  }
  for (let t = 0; t <= xMax; t += 5) {
    el('text', { x: x(t), y: height - 8, class: 'tick', 'text-anchor': 'middle' }, svg).textContent = `${t}分`;
  }

  for (const s of series) {
    if (!s.points.length) continue;
    const dStr = s.points.map((p, i) => `${i ? 'L' : 'M'}${x(p.x).toFixed(1)},${y(p.y).toFixed(1)}`).join(' ');
    el('path', { d: dStr, fill: 'none', stroke: s.color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, svg);
    const last = s.points[s.points.length - 1];
    el('circle', { cx: x(last.x), cy: y(last.y), r: 4, fill: s.color, class: 'dot' }, svg);
    s._labelY = y(last.y);
    s._last = last;
  }
  // 線の終わりに名前と値（近すぎるときは凡例とツールチップにまかせる）
  const labeled = series.filter((s) => s._last);
  const tooClose = labeled.length > 1 && Math.abs(labeled[0]._labelY - labeled[1]._labelY) < 16;
  if (!tooClose) {
    for (const s of labeled) {
      el('text', { x: x(s._last.x) + 8, y: s._labelY + 4, class: 'end-label' }, svg).textContent =
        `${s.name} ${s._last.y > 0 ? '+' : ''}${fmt(s._last.y)}`;
    }
  }

  // 十字線とツールチップ
  const cross = el('line', { y1: m.top, y2: m.top + ih, class: 'cross', visibility: 'hidden' }, svg);
  const hit = el('rect', { x: m.left, y: m.top, width: iw, height: ih, class: 'hit' }, svg);
  hit.addEventListener('pointermove', (e) => {
    const r = svg.getBoundingClientRect();
    const t = Math.round(((e.clientX - r.left - m.left) / iw) * xMax);
    const tt = Math.max(0, Math.min(xMax, t));
    cross.setAttribute('x1', x(tt));
    cross.setAttribute('x2', x(tt));
    cross.setAttribute('visibility', 'visible');
    const rows = series.map((s) => {
      const p = s.points.find((q) => q.x === tt);
      return {
        value: p ? `${p.y > 0 ? '+' : ''}${fmt(p.y)}${opts.unit || ''}` : '-',
        label: p ? `${s.name}（${p.n}試合）` : s.name,
        color: s.color,
      };
    });
    showTip(e, `${tt}分`, rows);
  });
  hit.addEventListener('pointerleave', () => {
    cross.setAttribute('visibility', 'hidden');
    hideTip();
  });
  return svg;
}

// ---------- 横棒グラフ（割合） ----------
// items: [{ label, value(0〜1), sub: '12回', color }]
export function barList(container, items, opts = {}) {
  container.replaceChildren();
  const list = document.createElement('div');
  list.className = 'barlist';
  const max = opts.max ?? Math.max(...items.map((i) => i.value), 0.0001);
  for (const it of items) {
    const row = document.createElement('div');
    row.className = 'barlist-row';
    row.tabIndex = 0;
    const name = document.createElement('div');
    name.className = 'barlist-name';
    name.textContent = it.label;
    const track = document.createElement('div');
    track.className = 'barlist-track';
    const fill = document.createElement('div');
    fill.className = 'barlist-fill';
    fill.style.width = `${(it.value / max) * 100}%`;
    fill.style.background = it.color || COLORS.bad;
    track.appendChild(fill);
    const val = document.createElement('div');
    val.className = 'barlist-val';
    val.textContent = `${Math.round(it.value * 100)}%`;
    const sub = document.createElement('span');
    sub.className = 'muted';
    sub.textContent = ` ${it.sub || ''}`;
    val.appendChild(sub);
    row.append(name, track, val);
    if (it.tip) {
      const show = (e) => showTip(e.clientX != null ? e : centerEvent(row), it.label, it.tip);
      row.addEventListener('pointermove', show);
      row.addEventListener('focus', show);
      row.addEventListener('pointerleave', hideTip);
      row.addEventListener('blur', hideTip);
    }
    list.appendChild(row);
  }
  container.appendChild(list);
}

// ---------- マップ上の点（キル・デスの場所） ----------
// サモナーズリフトの座標はおよそ 0〜14870（横）× 0〜14980（縦）。縦は下が0。
const MAP_W = 14870;
const MAP_H = 14980;

// points: [{ x, y, kind: 'kill'|'death', tip: rows, title }]
export function mapChart(container, imageUrl, points, opts = {}) {
  container.replaceChildren();
  const size = Math.min(container.clientWidth || 360, opts.maxSize || 420);
  const svg = el('svg', { width: size, height: size, viewBox: `0 0 ${size} ${size}`, class: 'map', role: 'img' }, container);
  if (opts.label) svg.setAttribute('aria-label', opts.label);
  el('image', { href: imageUrl, x: 0, y: 0, width: size, height: size, opacity: 0.55 }, svg);
  for (const p of points) {
    if (p.x == null || p.y == null) continue;
    const cx = (p.x / MAP_W) * size;
    const cy = size - (p.y / MAP_H) * size;
    const g = el('g', { tabindex: 0, class: 'map-pt' }, svg);
    el('circle', { cx, cy, r: 12, class: 'hit' }, g);
    el('circle', { cx, cy, r: 4.5, fill: p.kind === 'kill' ? COLORS.good : COLORS.bad, class: 'dot' }, g);
    const show = (e) => showTip(e.clientX != null ? e : centerEvent(g), p.title, p.tip);
    g.addEventListener('pointermove', show);
    g.addEventListener('focus', show);
    g.addEventListener('pointerleave', hideTip);
    g.addEventListener('blur', hideTip);
  }
  return svg;
}
