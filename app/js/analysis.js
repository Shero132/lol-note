// 分析画面：取り込んだ試合から数字を計算して、グラフと表にする。
// 上の「レーン・チャンピオン・期間」の絞り込みが、下のすべてのグラフと表にかかる。

import { columnChart, lineChart, barList, mapChart, COLORS } from './charts.js';
import { champName, champIcon, mapImage } from './ddragon.js';
import { QUEUE_GROUPS, queueGroupOf } from './settings.js';

const $ = (id) => document.getElementById(id);
const FILTER_KEY = 'lolnote.analysis';

export const LANES = [
  { key: 'TOP', name: 'トップ' },
  { key: 'JUNGLE', name: 'ジャングル' },
  { key: 'MIDDLE', name: 'ミッド' },
  { key: 'BOTTOM', name: 'ボット' },
  { key: 'UTILITY', name: 'サポート' },
];
const LANE_NAME = Object.fromEntries(LANES.map((l) => [l.key, l.name]));

let allGames = [];
let filter = loadFilter();
let deathPhase = 'all';
let diffMetric = 'gold';
let oppSort = 'games';

function loadFilter() {
  try {
    return { lane: 'TOP', champ: '', last: 'all', queue: 'all', ...JSON.parse(localStorage.getItem(FILTER_KEY) || '{}') };
  } catch {
    return { lane: 'TOP', champ: '', last: 'all', queue: 'all' };
  }
}
function saveFilter() {
  try {
    localStorage.setItem(FILTER_KEY, JSON.stringify(filter));
  } catch {}
}

// ---------- 1試合ぶんの小さな計算 ----------
const meOf = (m) => m.players.find((p) => p.pid === m.me);
const oppOf = (m) => m.players.find((p) => p.pid === m.opp) || null;

function diffAt(m, metric, minute) {
  const f = m.frames?.[metric];
  if (!f || !m.opp) return null;
  const a = f[m.me]?.[minute];
  const b = f[m.opp]?.[minute];
  return a == null || b == null ? null : a - b;
}

const avg = (arr) => (arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : null);
const pct = (v) => (v == null ? '-' : `${Math.round(v * 100)}%`);
const signed = (v, digits = 0) => (v == null ? '-' : `${v > 0 ? '+' : ''}${v.toFixed(digits)}`);
const minutes = (ms) => ms / 60000;

// デスの理由を分ける
function deathCause(m, k) {
  const me = meOf(m);
  const enemies = new Set([k.killer, ...k.assists].filter((pid) => {
    const p = m.players.find((q) => q.pid === pid);
    return p && p.team !== me.team;
  }));
  if (enemies.size === 0) return 'tower';
  if (enemies.size >= 4) return 'teamfight';
  if (enemies.size === 1) return [...enemies][0] === m.opp ? 'solo-opp' : 'solo-other';
  const enemyJg = m.players.find((p) => p.team !== me.team && p.pos === 'JUNGLE');
  if (m.position !== 'JUNGLE' && enemyJg && enemies.has(enemyJg.pid)) return 'gank';
  return 'skirmish';
}
const CAUSES = [
  { key: 'solo-opp', label: '対面との1対1' },
  { key: 'solo-other', label: '対面以外との1対1' },
  { key: 'gank', label: 'ガンク（相手ジャングラーが関わった）' },
  { key: 'skirmish', label: '2〜3人に倒された' },
  { key: 'teamfight', label: '集団戦（4人以上）' },
  { key: 'tower', label: 'タワー・ミニオンなど' },
];

// ---------- 絞り込み ----------
function laneOf(m) {
  return m.position || 'UNKNOWN';
}

// 試合の種類（ソロ・フレックス・ノーマル）で絞った、リメイク以外の試合
function baseGames() {
  return allGames.filter((m) => {
    if (m.remake) return false;
    const g = queueGroupOf(m.queue);
    if (filter.queue === 'all') return true;
    if (filter.queue === 'ranked') return g === 'solo' || g === 'flex';
    return g === filter.queue;
  });
}

function filtered() {
  let list = baseGames();
  if (filter.lane !== 'ALL') list = list.filter((m) => laneOf(m) === filter.lane);
  if (filter.champ) list = list.filter((m) => meOf(m).champ === filter.champ);
  if (filter.last !== 'all') list = list.slice(0, Number(filter.last));
  return list;
}

function renderFilters() {
  $('f-queue').value = filter.queue;
  const valid = baseGames();
  const counts = {};
  for (const m of valid) counts[laneOf(m)] = (counts[laneOf(m)] || 0) + 1;

  // レーンのボタン
  const lanes = [{ key: 'ALL', name: '全部', n: valid.length }, ...LANES.map((l) => ({ ...l, n: counts[l.key] || 0 }))];
  if (filter.lane !== 'ALL' && !counts[filter.lane] && valid.length) {
    // 選んでいたレーンの試合がないときは、一番多いレーンにする
    const most = LANES.map((l) => l.key).sort((a, b) => (counts[b] || 0) - (counts[a] || 0))[0];
    filter.lane = counts[most] ? most : 'ALL';
  }
  const laneBox = $('f-lane');
  laneBox.replaceChildren();
  for (const l of lanes) {
    if (l.key !== 'ALL' && !l.n && l.key !== filter.lane) continue;
    const b = document.createElement('button');
    b.className = 'seg' + (filter.lane === l.key ? ' active' : '');
    b.textContent = `${l.name} `;
    const n = document.createElement('span');
    n.className = 'muted';
    n.textContent = l.n;
    b.appendChild(n);
    b.addEventListener('click', () => {
      filter.lane = l.key;
      filter.champ = '';
      saveFilter();
      renderAnalysis();
    });
    laneBox.appendChild(b);
  }

  // チャンピオンの選択肢（選んだレーンで使ったもの、多い順）
  const inLane = valid.filter((m) => filter.lane === 'ALL' || laneOf(m) === filter.lane);
  const champCount = {};
  for (const m of inLane) champCount[meOf(m).champ] = (champCount[meOf(m).champ] || 0) + 1;
  const champs = Object.keys(champCount).sort((a, b) => champCount[b] - champCount[a]);
  if (filter.champ && !champCount[filter.champ]) filter.champ = '';
  const sel = $('f-champ');
  sel.replaceChildren(new Option('すべてのチャンピオン', ''));
  for (const c of champs) sel.appendChild(new Option(`${champName(c)}（${champCount[c]}）`, c));
  sel.value = filter.champ;
  $('f-last').value = filter.last;
}

// ---------- まとめの数字 ----------
function renderTiles(list) {
  const mes = list.map(meOf);
  const wins = list.filter((m) => m.win).length;
  const k = mes.reduce((s, p) => s + p.k, 0);
  const d = mes.reduce((s, p) => s + p.d, 0);
  const a = mes.reduce((s, p) => s + p.a, 0);
  const totalMin = list.reduce((s, m) => s + m.duration / 60, 0);
  const cs10 = avg(list.map((m) => diffAt(m, 'cs', 10)).filter((v) => v != null));
  const g15 = avg(list.map((m) => diffAt(m, 'gold', 15)).filter((v) => v != null));
  const kp = avg(mes.map((p) => p.kp).filter((v) => v != null));
  const tiles = [
    ['試合数', `${list.length}`, `${wins}勝 ${list.length - wins}敗`],
    ['勝率', pct(list.length ? wins / list.length : null), ''],
    ['KDA', d ? ((k + a) / d).toFixed(2) : '-', list.length ? `${(k / list.length).toFixed(1)} / ${(d / list.length).toFixed(1)} / ${(a / list.length).toFixed(1)}` : ''],
    ['CS / 分', totalMin ? (mes.reduce((s, p) => s + p.cs, 0) / totalMin).toFixed(1) : '-', ''],
    ['ゴールド / 分', totalMin ? Math.round(mes.reduce((s, p) => s + p.gold, 0) / totalMin).toLocaleString() : '-', ''],
    ['10分CS差', signed(cs10, 1), '対面との差の平均'],
    ['15分ゴールド差', signed(g15), '対面との差の平均'],
    ['キル関与率', pct(kp), ''],
  ];
  const box = $('a-tiles');
  box.replaceChildren();
  for (const [label, value, sub] of tiles) {
    const t = document.createElement('div');
    t.className = 'stat';
    t.innerHTML = '<div class="label"></div><div class="value"></div><div class="sub"></div>';
    t.querySelector('.label').textContent = label;
    t.querySelector('.value').textContent = value;
    t.querySelector('.sub').textContent = sub;
    box.appendChild(t);
  }
}

// ---------- 試合時間ごとの勝率 ----------
const DURATION_BUCKETS = [
  { label: '〜20分', max: 20 },
  { label: '20〜25分', max: 25 },
  { label: '25〜30分', max: 30 },
  { label: '30〜35分', max: 35 },
  { label: '35分〜', max: Infinity },
];
function renderDuration(list) {
  const groups = DURATION_BUCKETS.map(() => ({ n: 0, w: 0 }));
  for (const m of list) {
    const i = DURATION_BUCKETS.findIndex((b) => m.duration / 60 < b.max);
    groups[i].n++;
    if (m.win) groups[i].w++;
  }
  const rates = groups.map((g) => (g.n ? (g.w / g.n) * 100 : null));
  columnChart(
    $('c-duration'),
    DURATION_BUCKETS.map((b) => b.label),
    [{
      name: '勝率',
      color: COLORS.good,
      values: rates,
      faded: groups.map((g) => g.n < 3),
      tip: (i) => [
        { value: rates[i] == null ? '-' : `${Math.round(rates[i])}%`, label: '勝率', color: COLORS.good },
        { value: `${groups[i].w}勝 ${groups[i].n - groups[i].w}敗`, label: '' },
      ],
    }],
    {
      yMin: 0, yMax: 100, unit: '%', refLine: 50, valueLabels: true,
      formatValue: (v) => `${Math.round(v)}%`,
      subLabels: groups.map((g) => `${g.n}試合`),
      label: '試合時間ごとの勝率',
    },
  );
  fillTable('t-duration', ['試合時間', '試合', '勝ち', '勝率'],
    DURATION_BUCKETS.map((b, i) => [b.label, groups[i].n, groups[i].w, rates[i] == null ? '-' : `${Math.round(rates[i])}%`]));
}

// ---------- 対面との差の推移 ----------
const METRICS = {
  gold: { name: 'ゴールド差', unit: 'G' },
  cs: { name: 'CS差', unit: '' },
  xp: { name: '経験値差', unit: '' },
};
function renderDiff(list) {
  const MAX_MIN = 30;
  const build = (games) => {
    const pts = [];
    for (let t = 0; t <= MAX_MIN; t++) {
      const vals = games.map((m) => diffAt(m, diffMetric, t)).filter((v) => v != null);
      // 長い試合は数が少なく平均がぶれるので、その時間まで続いた試合が3割（最低3試合）を切ったら線を止める
      const need = Math.min(games.length, Math.max(3, Math.ceil(games.length * 0.3)));
      if (vals.length && vals.length >= need) pts.push({ x: t, y: avg(vals), n: vals.length });
    }
    return pts;
  };
  const withOpp = list.filter((m) => m.opp && m.frames);
  const series = [
    { name: '勝ち試合', color: COLORS.good, points: build(withOpp.filter((m) => m.win)) },
    { name: '負け試合', color: COLORS.bad, points: build(withOpp.filter((m) => !m.win)) },
  ];
  lineChart($('c-diff'), series, { label: `対面との${METRICS[diffMetric].name}の推移`, unit: METRICS[diffMetric].unit });
  const rows = [];
  for (let t = 5; t <= MAX_MIN; t += 5) {
    const w = series[0].points.find((p) => p.x === t);
    const l = series[1].points.find((p) => p.x === t);
    const all = avg(withOpp.map((m) => diffAt(m, diffMetric, t)).filter((v) => v != null));
    rows.push([`${t}分`, w ? signed(w.y) : '-', l ? signed(l.y) : '-', signed(all)]);
  }
  fillTable('t-diff', ['時間', '勝ち試合', '負け試合', '全体'], rows);
}

// ---------- キル・デスの時間帯 ----------
const TIME_BUCKETS = ['0〜5分', '5〜10分', '10〜15分', '15〜20分', '20〜25分', '25〜30分', '30分〜'];
function renderTiming(list) {
  const kills = TIME_BUCKETS.map(() => 0);
  const deaths = TIME_BUCKETS.map(() => 0);
  const assists = TIME_BUCKETS.map(() => 0);
  const reach = TIME_BUCKETS.map((_, i) => list.filter((m) => m.duration / 60 > i * 5).length);
  for (const m of list) {
    for (const k of m.kills) {
      const i = Math.min(TIME_BUCKETS.length - 1, Math.floor(minutes(k.t) / 5));
      if (k.killer === m.me) kills[i]++;
      if (k.victim === m.me) deaths[i]++;
      if (k.assists.includes(m.me)) assists[i]++;
    }
  }
  const per = (arr) => arr.map((v, i) => (reach[i] ? v / reach[i] : null));
  const kp = per(kills);
  const dp = per(deaths);
  columnChart(
    $('c-timing'),
    TIME_BUCKETS,
    [
      { name: 'キル', color: COLORS.good, values: kp, tip: (i) => [{ value: kp[i] == null ? '-' : kp[i].toFixed(2), label: `キル / 試合（合計${kills[i]}）`, color: COLORS.good }] },
      { name: 'デス', color: COLORS.bad, values: dp, tip: (i) => [
        { value: dp[i] == null ? '-' : dp[i].toFixed(2), label: `デス / 試合（合計${deaths[i]}）`, color: COLORS.bad },
        { value: `${reach[i]}試合`, label: 'この時間まで続いた試合' },
      ] },
    ],
    { yMin: 0, label: '時間帯ごとのキルとデス（1試合あたり）', formatValue: (v) => v.toFixed(1) },
  );
  // いちばん多い時間帯をひとことで
  const top = (arr) => {
    let best = -1;
    arr.forEach((v, i) => { if (v != null && (best < 0 || v > arr[best])) best = i; });
    return best;
  };
  const kt = top(kp);
  const dt = top(dp);
  $('n-timing').textContent = list.length
    ? `いちばんキルを取っている時間帯：${kt >= 0 ? TIME_BUCKETS[kt] : '-'}　／　いちばんデスしている時間帯：${dt >= 0 ? TIME_BUCKETS[dt] : '-'}`
    : '';
  fillTable('t-timing', ['時間帯', 'キル', 'デス', 'アシスト', 'キル/試合', 'デス/試合'],
    TIME_BUCKETS.map((b, i) => [b, kills[i], deaths[i], assists[i], kp[i] == null ? '-' : kp[i].toFixed(2), dp[i] == null ? '-' : dp[i].toFixed(2)]));
}

// ---------- デスの場所と理由 ----------
const PHASES = {
  all: { name: '全部', test: () => true },
  early: { name: '序盤（〜14分）', test: (t) => minutes(t) < 14 },
  late: { name: '14分以降', test: (t) => minutes(t) >= 14 },
};
function renderDeaths(list) {
  document.querySelectorAll('#f-phase button').forEach((b) => b.classList.toggle('active', b.dataset.phase === deathPhase));
  const phase = PHASES[deathPhase];
  const points = [];
  const causeCount = Object.fromEntries(CAUSES.map((c) => [c.key, 0]));
  let deathTotal = 0;
  for (const m of list) {
    for (const k of m.kills) {
      if (!phase.test(k.t)) continue;
      const time = `${Math.floor(minutes(k.t))}分${String(Math.floor((k.t / 1000) % 60)).padStart(2, '0')}秒`;
      if (k.victim === m.me) {
        deathTotal++;
        const cause = deathCause(m, k);
        causeCount[cause]++;
        const killer = m.players.find((p) => p.pid === k.killer);
        points.push({
          x: k.x, y: k.y, kind: 'death', title: `デス ${time}`,
          tip: [
            { value: killer ? champName(killer.champ) : 'タワー・ミニオン', label: 'に倒された', color: COLORS.bad },
            { value: CAUSES.find((c) => c.key === cause).label, label: '' },
            { value: m.win ? '勝ち試合' : '負け試合', label: `${champName(meOf(m).champ)} vs ${oppOf(m) ? champName(oppOf(m).champ) : '?'}` },
          ],
        });
      } else if (k.killer === m.me) {
        const victim = m.players.find((p) => p.pid === k.victim);
        points.push({
          x: k.x, y: k.y, kind: 'kill', title: `キル ${time}`,
          tip: [{ value: victim ? champName(victim.champ) : '?', label: 'を倒した', color: COLORS.good }],
        });
      }
    }
  }
  mapChart($('c-map'), mapImage(), points, { label: 'キルとデスの場所' });
  // ジャングルの試合では「ガンクされた」は起きないので出さない
  const causes = filter.lane === 'JUNGLE' ? CAUSES.filter((c) => c.key !== 'gank') : CAUSES;
  barList(
    $('c-causes'),
    causes.map((c) => ({
      label: c.label,
      value: deathTotal ? causeCount[c.key] / deathTotal : 0,
      sub: `${causeCount[c.key]}回`,
      color: COLORS.bad,
    })),
    { max: 1 },
  );
  $('n-causes').textContent = `デス合計：${deathTotal}回（${list.length ? (deathTotal / list.length).toFixed(1) : '-'}回 / 試合）`;
}

// ---------- 10分時点の状況と勝率 ----------
function renderLead(list) {
  const groups = [
    { label: 'リード', sub: '+300G以上', test: (d) => d >= 300 },
    { label: '互角', sub: '±300G未満', test: (d) => d > -300 && d < 300 },
    { label: 'ビハインド', sub: '-300G以下', test: (d) => d <= -300 },
  ].map((g) => ({ ...g, n: 0, w: 0 }));
  for (const m of list) {
    const d = diffAt(m, 'gold', 10);
    if (d == null) continue;
    const g = groups.find((x) => x.test(d));
    g.n++;
    if (m.win) g.w++;
  }
  const rates = groups.map((g) => (g.n ? (g.w / g.n) * 100 : null));
  columnChart(
    $('c-lead'),
    groups.map((g) => g.label),
    [{
      name: '勝率', color: COLORS.good, values: rates, faded: groups.map((g) => g.n < 3),
      tip: (i) => [
        { value: rates[i] == null ? '-' : `${Math.round(rates[i])}%`, label: '最終的な勝率', color: COLORS.good },
        { value: `${groups[i].w}勝 ${groups[i].n - groups[i].w}敗`, label: `10分で${groups[i].sub}` },
      ],
    }],
    {
      yMin: 0, yMax: 100, unit: '%', refLine: 50, valueLabels: true, formatValue: (v) => `${Math.round(v)}%`,
      subLabels: groups.map((g) => `${g.n}試合`), height: 220, label: '10分時点のゴールド差ごとの勝率',
    },
  );
  fillTable('t-lead', ['10分時点', '試合', '勝ち', '勝率'], groups.map((g, i) => [`${g.label}（${g.sub}）`, g.n, g.w, rates[i] == null ? '-' : `${Math.round(rates[i])}%`]));
}

// ---------- 対面ごと・チャンピオンごとの成績 ----------
function groupStats(list, keyFn) {
  const map = new Map();
  for (const m of list) {
    const key = keyFn(m);
    if (!key) continue;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(m);
  }
  return [...map.entries()].map(([key, games]) => {
    const wins = games.filter((m) => m.win).length;
    const mes = games.map(meOf);
    const k = mes.reduce((s, p) => s + p.k, 0);
    const d = mes.reduce((s, p) => s + p.d, 0);
    const a = mes.reduce((s, p) => s + p.a, 0);
    const mins = games.reduce((s, m) => s + m.duration / 60, 0);
    let killedByOpp = 0;
    let killedOpp = 0;
    for (const m of games) {
      for (const e of m.kills) {
        if (e.victim === m.me && e.killer === m.opp) killedByOpp++;
        if (e.killer === m.me && e.victim === m.opp) killedOpp++;
      }
    }
    return {
      key,
      n: games.length,
      wins,
      rate: wins / games.length,
      kda: d ? (k + a) / d : k + a,
      csm: mins ? mes.reduce((s, p) => s + p.cs, 0) / mins : 0,
      cs10: avg(games.map((m) => diffAt(m, 'cs', 10)).filter((v) => v != null)),
      g15: avg(games.map((m) => diffAt(m, 'gold', 15)).filter((v) => v != null)),
      killedByOpp: killedByOpp / games.length,
      killedOpp: killedOpp / games.length,
    };
  });
}

function champCell(champ) {
  const wrap = document.createElement('div');
  wrap.className = 'vs';
  const img = document.createElement('img');
  img.src = champIcon(champ);
  img.alt = '';
  img.loading = 'lazy';
  const name = document.createElement('span');
  name.textContent = champName(champ);
  wrap.append(img, name);
  return wrap;
}

function signedSpan(v, digits = 0) {
  const s = document.createElement('span');
  s.textContent = signed(v, digits);
  if (v != null && v !== 0) s.className = v > 0 ? 'plus' : 'minus';
  return s;
}

function renderOpponents(list) {
  const stats = groupStats(list, (m) => oppOf(m)?.champ);
  const sorters = {
    games: (a, b) => b.n - a.n || a.rate - b.rate,
    worst: (a, b) => a.rate - b.rate || b.n - a.n,
    gold: (a, b) => (a.g15 ?? 0) - (b.g15 ?? 0),
  };
  stats.sort(sorters[oppSort]);
  document.querySelectorAll('#f-oppsort button').forEach((b) => b.classList.toggle('active', b.dataset.sort === oppSort));
  const body = $('t-opps');
  body.replaceChildren();
  for (const s of stats) {
    const tr = document.createElement('tr');
    const cells = [
      champCell(s.key),
      `${s.n}`,
      `${Math.round(s.rate * 100)}%`,
      signedSpan(s.cs10, 1),
      signedSpan(s.g15),
      s.killedOpp.toFixed(1),
      s.killedByOpp.toFixed(1),
    ];
    for (const c of cells) {
      const td = document.createElement('td');
      if (typeof c === 'string') td.textContent = c;
      else td.appendChild(c);
      tr.appendChild(td);
    }
    // 3試合以上で勝率が低い・高い相手に印をつける
    const badge = document.createElement('td');
    if (s.n >= 3 && s.rate < 0.45) badge.innerHTML = '<span class="badge bad">苦手</span>';
    else if (s.n >= 3 && s.rate >= 0.6) badge.innerHTML = '<span class="badge good">得意</span>';
    tr.appendChild(badge);
    // 行をクリックすると、その相手のマッチアップノートを開く
    tr.className = 'clickable';
    tr.tabIndex = 0;
    tr.title = `${champName(s.key)}のノートを開く`;
    const open = () =>
      document.dispatchEvent(new CustomEvent('open-matchup', { detail: { opp: s.key, mine: filter.champ || undefined } }));
    tr.addEventListener('click', open);
    tr.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') open();
    });
    body.appendChild(tr);
  }
  $('n-opps').textContent = stats.length ? '' : 'データがありません';
}

function renderChamps(list) {
  const stats = groupStats(list, (m) => meOf(m).champ).sort((a, b) => b.n - a.n);
  const body = $('t-champs');
  body.replaceChildren();
  for (const s of stats) {
    const tr = document.createElement('tr');
    const cells = [champCell(s.key), `${s.n}`, `${Math.round(s.rate * 100)}%`, s.kda.toFixed(2), s.csm.toFixed(1), signedSpan(s.cs10, 1), signedSpan(s.g15)];
    for (const c of cells) {
      const td = document.createElement('td');
      if (typeof c === 'string') td.textContent = c;
      else td.appendChild(c);
      tr.appendChild(td);
    }
    body.appendChild(tr);
  }
}

// 「数字で見る」の表
function fillTable(id, head, rows) {
  const table = $(id);
  table.replaceChildren();
  const thead = document.createElement('thead');
  const hr = document.createElement('tr');
  for (const h of head) {
    const th = document.createElement('th');
    th.textContent = h;
    hr.appendChild(th);
  }
  thead.appendChild(hr);
  const tbody = document.createElement('tbody');
  for (const r of rows) {
    const tr = document.createElement('tr');
    for (const c of r) {
      const td = document.createElement('td');
      td.textContent = c;
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
  table.append(thead, tbody);
}

// ---------- 全体 ----------
export function setAnalysisData(games) {
  allGames = games;
}

export function renderAnalysis() {
  const hasData = allGames.some((m) => !m.remake);
  $('analysis-empty').hidden = hasData;
  $('analysis-body').hidden = !hasData;
  if (!hasData) return;
  renderFilters();
  const list = filtered();
  const laneLabel = filter.lane === 'ALL' ? '全レーン' : LANE_NAME[filter.lane];
  const queueLabel = { all: '', ranked: 'ランク・' }[filter.queue] ?? `${QUEUE_GROUPS[filter.queue]?.name}・`;
  $('a-scope').textContent = `${queueLabel}${laneLabel}${filter.champ ? `・${champName(filter.champ)}` : ''}　${list.length}試合`;
  $('analysis-none').hidden = list.length > 0;
  $('analysis-content').hidden = list.length === 0;
  if (!list.length) return;
  renderTiles(list);
  renderDuration(list);
  renderDiff(list);
  renderTiming(list);
  renderDeaths(list);
  renderLead(list);
  renderOpponents(list);
  renderChamps(list);
}

export function initAnalysis() {
  $('f-queue').addEventListener('change', (e) => {
    filter.queue = e.target.value;
    saveFilter();
    renderAnalysis();
  });
  $('f-champ').addEventListener('change', (e) => {
    filter.champ = e.target.value;
    saveFilter();
    renderAnalysis();
  });
  $('f-last').addEventListener('change', (e) => {
    filter.last = e.target.value;
    saveFilter();
    renderAnalysis();
  });
  $('f-phase').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-phase]');
    if (!b) return;
    deathPhase = b.dataset.phase;
    renderDeaths(filtered());
  });
  $('f-metric').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-metric]');
    if (!b) return;
    diffMetric = b.dataset.metric;
    document.querySelectorAll('#f-metric button').forEach((x) => x.classList.toggle('active', x === b));
    $('h-diff').textContent = `対面との${METRICS[diffMetric].name}の推移`;
    renderDiff(filtered());
  });
  $('f-oppsort').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-sort]');
    if (!b) return;
    oppSort = b.dataset.sort;
    renderOpponents(filtered());
  });
  // 画面の幅が変わったら描き直す
  let timer;
  window.addEventListener('resize', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!$('page-analysis').classList.contains('active')) return;
      renderAnalysis();
    }, 200);
  });
}

// ---------- 「Claudeに相談」用 ----------
// いま分析画面で絞り込んでいる試合と、その説明（相談の文章を作るのに使う）
export function getConsultContext() {
  const queueName = { all: 'すべての試合', ranked: 'ランク（ソロ＋フレックス）' }[filter.queue] ?? QUEUE_GROUPS[filter.queue]?.name;
  return {
    games: filtered(),
    lane: filter.lane,
    laneName: filter.lane === 'ALL' ? '全レーン' : LANE_NAME[filter.lane],
    champ: filter.champ,
    queueName,
    last: filter.last,
  };
}
export { meOf, oppOf, diffAt, deathCause, CAUSES, groupStats, DURATION_BUCKETS, TIME_BUCKETS, LANE_NAME };
