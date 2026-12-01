// 「Claudeに相談」：分析画面で絞り込んでいる試合のデータを、Claude に渡しやすい文章にする。
// - グラフは画像にせず、数字の表にする（Claude は画像より表の数字のほうを正確に読める）
// - デスした場所は座標から「川」「敵ジャングル」などの名前に直す
// - 何をどう答えてほしいか（コーチとして・数字を根拠に・具体的な行動で）も文章に入れる
// お金をかけないため、アプリから Claude を直接呼ばず、コピーして自分で貼り付けて送る。

import {
  getConsultContext, meOf, oppOf, diffAt, deathCause, CAUSES, groupStats, DURATION_BUCKETS, TIME_BUCKETS,
} from './analysis.js';
import { champName, champId } from './ddragon.js';
import { getChampNote, getNote } from './notes.js';
import { queueGroupOf, QUEUE_GROUPS } from './settings.js';

const $ = (id) => document.getElementById(id);
const PREF_KEY = 'lolnote.consult';
const EARLY_MIN = 14;

// ---------- 相談の目的 ----------
const PURPOSES = [
  {
    key: 'overall',
    name: '全体の弱点と改善点',
    ask: 'このデータから、私の勝率を上げるために一番効果が大きい改善点を見つけてください。',
    sections: ['summary', 'lead', 'duration', 'timing', 'deaths', 'opponents', 'champs', 'recent', 'notes'],
  },
  {
    key: 'lane',
    name: 'レーン戦（〜14分）',
    ask: `レーン戦（試合開始〜${EARLY_MIN}分）に絞って、CS差・ゴールド差・序盤のデスの場所と理由から、私のレーン戦の課題と改善方法を教えてください。`,
    sections: ['summary', 'lead', 'timing', 'deaths', 'opponents', 'recent', 'notes'],
  },
  {
    key: 'matchup',
    name: '苦手な対面の対策',
    ask: '勝率が低い、または差をつけられている対面について、相手ごとに「負けている原因の仮説」と「具体的な対策（レベル1〜6の動き方・ルーン・アイテムの考え方）」を教えてください。',
    sections: ['summary', 'lead', 'deaths', 'opponents', 'recent', 'notes'],
  },
  {
    key: 'late',
    name: '中盤以降・集団戦',
    ask: `${EARLY_MIN}分以降の動き（デスの時間帯・場所・理由、試合時間ごとの勝率）から、中盤以降の立ち回りの課題と改善方法を教えてください。`,
    sections: ['summary', 'duration', 'timing', 'deaths', 'lead', 'recent'],
  },
  {
    key: 'free',
    name: '自由に質問',
    ask: '',
    sections: ['summary', 'lead', 'timing', 'deaths', 'opponents', 'recent'],
  },
];

const SECTIONS = [
  { key: 'summary', name: 'まとめの数字' },
  { key: 'lead', name: '対面との差（10分・15分など）' },
  { key: 'duration', name: '試合時間ごとの勝率' },
  { key: 'timing', name: '時間帯ごとのキル・デス' },
  { key: 'deaths', name: 'デスの理由と場所' },
  { key: 'opponents', name: '対面ごとの成績' },
  { key: 'champs', name: '自分のチャンピオンごとの成績' },
  { key: 'recent', name: '最近の試合（最大20）' },
  { key: 'notes', name: '自分のメモ（マイチャンプ・対面ノート）' },
];

let prefs = loadPrefs();

function loadPrefs() {
  const base = { purpose: 'overall', rank: '', question: '', sections: PURPOSES[0].sections };
  try {
    return { ...base, ...JSON.parse(localStorage.getItem(PREF_KEY) || '{}') };
  } catch {
    return base;
  }
}
function savePrefs() {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
  } catch {}
}

// ---------- 小さな計算 ----------
const avg = (arr) => {
  const v = arr.filter((x) => x != null);
  return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
};
const sg = (v, d = 0) => (v == null ? '-' : `${v > 0 ? '+' : ''}${v.toFixed(d)}`);
const pct = (n, d) => (d ? `${Math.round((n / d) * 100)}%` : '-');
const fmtDate = (ts) => {
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
};
const cut = (s, n = 300) => {
  const t = String(s || '').trim().replace(/\s*\n\s*/g, ' / ');
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

function table(head, rows) {
  if (!rows.length) return '（データなし）\n';
  const line = (cells) => `| ${cells.map((c) => String(c).replace(/\|/g, '／')).join(' | ')} |`;
  return [line(head), line(head.map(() => '---')), ...rows.map(line)].join('\n') + '\n';
}

// サモナーズリフトの座標から、だいたいの場所の名前にする（左下が青チーム＝100の本陣）
function zoneOf(x, y, myTeam) {
  if (x == null || y == null) return '不明';
  const mineIsBlue = myTeam === 100;
  if (x < 4200 && y < 4200) return mineIsBlue ? '自軍の本陣付近' : '敵の本陣付近';
  if (x > 10600 && y > 10600) return mineIsBlue ? '敵の本陣付近' : '自軍の本陣付近';
  if ((x < 2600 && y > 4200) || (y > 12200 && x < 10600)) return 'トップレーン';
  if ((y < 2600 && x > 4200) || (x > 12200 && y < 10600)) return 'ボットレーン';
  if (Math.abs(x - y) < 1400) return 'ミッドレーン';
  if (Math.abs(x + y - 14900) < 1600) return '川';
  const blueSide = x + y < 14900;
  return blueSide === mineIsBlue ? '自軍ジャングル' : '敵ジャングル';
}

// ---------- 文章を作る ----------
export function buildConsultText() {
  const ctx = getConsultContext();
  const games = ctx.games;
  const purpose = PURPOSES.find((p) => p.key === prefs.purpose) || PURPOSES[0];
  const on = new Set(prefs.sections);
  const out = [];
  const add = (s = '') => out.push(s);

  // 自分について
  const champCount = new Map();
  for (const m of games) champCount.set(meOf(m).champ, (champCount.get(meOf(m).champ) || 0) + 1);
  const topChamps = [...champCount.entries()].sort((a, b) => b[1] - a[1]);
  const starts = games.map((m) => m.start);
  const range = games.length ? `${fmtDate(Math.min(...starts))}〜${fmtDate(Math.max(...starts))}` : '';

  add('# League of Legends の戦績分析の相談');
  add();
  add('あなたは League of Legends のコーチです。以下は私の戦績データです（自作のアプリで Riot API から集計したもの）。このデータをもとに、私が勝つための分析と助言をお願いします。');
  add();
  add('## 私について');
  add('- サーバー：日本');
  add(`- ランク帯：${prefs.rank.trim() || '（未入力）'}`);
  add(`- 対象：${ctx.queueName}・${ctx.laneName}${ctx.champ ? `・${champName(ctx.champ)}のみ` : ''}、${games.length}試合（${range}）${ctx.last !== 'all' ? `※最新${ctx.last}試合に絞っています` : ''}`);
  add(`- 使ったチャンピオン：${topChamps.slice(0, 6).map(([c, n]) => `${champName(c)}（${n}試合）`).join('、') || '-'}`);
  add();
  add('## 聞きたいこと');
  if (purpose.ask) add(purpose.ask);
  if (prefs.question.trim()) add(prefs.question.trim());
  add();
  add('## 答え方のお願い');
  add('1. 全体の評価（2〜3行）');
  add('2. 強み（根拠になる数字つき）');
  add('3. 弱点トップ3（それぞれ「根拠になる数字 → 考えられる原因 → 次の試合からできる具体的な行動」の順で）');
  add('4. 次の5試合で意識すること（3つまで。ゲーム中に思い出せる短い言葉で）');
  add('5. 判断するのにデータが足りない点と、追加で記録するとよいこと');
  add('- 一般論ではなく、このデータに基づいた具体的な助言をお願いします。');
  add('- 試合数が少ない項目（目安：5試合未満）は、確実ではないと分かるように書いてください。');
  add('- 日本語で答えてください。');
  add();
  add('## データの見方');
  add('- 「対面」＝相手チームで自分と同じ役割の人（ジャングルなら相手ジャングラー）');
  add('- 「CS差」「ゴールド差」「経験値差」＝自分 − 対面。プラスなら自分が上');
  add('- 5分未満で終わった試合（リメイク）は除いています');
  add(`- 「序盤」＝試合開始〜${EARLY_MIN}分`);
  add();
  add('## データ');

  if (!games.length) {
    add('（この条件の試合がありません）');
    return out.join('\n');
  }

  const wins = games.filter((m) => m.win).length;
  const mes = games.map(meOf);
  const sum = (f) => mes.reduce((s, p) => s + (f(p) || 0), 0);
  const mins = games.reduce((s, m) => s + m.duration / 60, 0);

  if (on.has('summary')) {
    const d = sum((p) => p.d);
    add('### まとめ');
    add(table(['項目', '値'], [
      ['試合数', `${games.length}（${wins}勝${games.length - wins}敗）`],
      ['勝率', pct(wins, games.length)],
      ['平均KDA', `${(sum((p) => p.k) / games.length).toFixed(1)} / ${(d / games.length).toFixed(1)} / ${(sum((p) => p.a) / games.length).toFixed(1)}（KDA ${d ? ((sum((p) => p.k) + sum((p) => p.a)) / d).toFixed(2) : '-'}）`],
      ['CS/分', (sum((p) => p.cs) / mins).toFixed(1)],
      ['ゴールド/分', Math.round(sum((p) => p.gold) / mins)],
      ['キル関与率', avg(mes.map((p) => p.kp)) == null ? '-' : `${Math.round(avg(mes.map((p) => p.kp)) * 100)}%`],
      ['平均試合時間', `${Math.round(mins / games.length)}分`],
    ]));
  }

  if (on.has('lead')) {
    add('### 対面との差の平均（勝ち試合と負け試合）');
    const rows = [];
    for (const t of [5, 10, 15, 20, 25]) {
      const w = games.filter((m) => m.win);
      const l = games.filter((m) => !m.win);
      const n = games.filter((m) => diffAt(m, 'gold', t) != null).length;
      if (!n) continue;
      rows.push([
        `${t}分`,
        sg(avg(games.map((m) => diffAt(m, 'cs', t))), 1),
        sg(avg(games.map((m) => diffAt(m, 'gold', t)))),
        sg(avg(w.map((m) => diffAt(m, 'gold', t)))),
        sg(avg(l.map((m) => diffAt(m, 'gold', t)))),
        sg(avg(games.map((m) => diffAt(m, 'xp', t)))),
        n,
      ]);
    }
    add(table(['時間', 'CS差', 'ゴールド差', 'ゴールド差（勝ち試合）', 'ゴールド差（負け試合）', '経験値差', '試合数'], rows));
    const g = [
      ['リード（+300G以上）', (d) => d >= 300],
      ['互角（±300G未満）', (d) => d > -300 && d < 300],
      ['ビハインド（-300G以下）', (d) => d <= -300],
    ].map(([label, test]) => {
      const list = games.filter((m) => {
        const d = diffAt(m, 'gold', 10);
        return d != null && test(d);
      });
      return [label, list.length, pct(list.filter((m) => m.win).length, list.length)];
    });
    add('10分時点のゴールド差ごとの最終的な勝率：');
    add(table(['10分時点', '試合数', '勝率'], g));
  }

  if (on.has('duration')) {
    add('### 試合時間ごとの勝率');
    const rows = DURATION_BUCKETS.map((b, i) => {
      const lo = i ? DURATION_BUCKETS[i - 1].max : 0;
      const list = games.filter((m) => m.duration / 60 >= lo && m.duration / 60 < b.max);
      return [b.label, list.length, pct(list.filter((m) => m.win).length, list.length)];
    });
    add(table(['試合時間', '試合数', '勝率'], rows));
  }

  if (on.has('timing')) {
    add('### 時間帯ごとのキルとデス（その時間まで続いた試合1試合あたり）');
    const rows = TIME_BUCKETS.map((label, i) => {
      const reach = games.filter((m) => m.duration / 60 > i * 5).length;
      let k = 0;
      let d = 0;
      for (const m of games) {
        for (const e of m.kills) {
          const b = Math.min(TIME_BUCKETS.length - 1, Math.floor(e.t / 60000 / 5));
          if (b !== i) continue;
          if (e.killer === m.me) k++;
          if (e.victim === m.me) d++;
        }
      }
      return [label, reach ? (k / reach).toFixed(2) : '-', reach ? (d / reach).toFixed(2) : '-', reach];
    });
    add(table(['時間帯', 'キル/試合', 'デス/試合', '試合数'], rows));
  }

  if (on.has('deaths')) {
    add('### デスの理由と場所');
    add('（理由＝自分を倒すのに関わった敵の人数などから自動で判定。場所＝座標からの大まかな判定）');
    for (const [label, test] of [
      [`序盤（〜${EARLY_MIN}分）`, (t) => t / 60000 < EARLY_MIN],
      [`${EARLY_MIN}分以降`, (t) => t / 60000 >= EARLY_MIN],
    ]) {
      const causes = new Map();
      const zones = new Map();
      let total = 0;
      for (const m of games) {
        const me = meOf(m);
        for (const e of m.kills) {
          if (e.victim !== m.me || !test(e.t)) continue;
          total++;
          const c = CAUSES.find((x) => x.key === deathCause(m, e))?.label || '不明';
          causes.set(c, (causes.get(c) || 0) + 1);
          const z = zoneOf(e.x, e.y, me.team);
          zones.set(z, (zones.get(z) || 0) + 1);
        }
      }
      add(`${label}のデス：合計${total}回（${(total / games.length).toFixed(1)}回/試合）`);
      const sortRows = (map) => [...map.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, v, pct(v, total)]);
      add(table(['理由', '回数', '割合'], sortRows(causes)));
      add(table(['場所', '回数', '割合'], sortRows(zones)));
    }
  }

  if (on.has('opponents')) {
    add('### 対面ごとの成績（試合数が多い順、最大15）');
    const stats = groupStats(games, (m) => oppOf(m)?.champ).sort((a, b) => b.n - a.n).slice(0, 15);
    add(table(
      ['相手', '試合', '勝率', '10分CS差', '15分ゴールド差', '対面を倒した/試合', '対面に倒された/試合'],
      stats.map((s) => [champName(s.key), s.n, `${Math.round(s.rate * 100)}%`, sg(s.cs10, 1), sg(s.g15), s.killedOpp.toFixed(1), s.killedByOpp.toFixed(1)]),
    ));
  }

  if (on.has('champs')) {
    add('### 自分のチャンピオンごとの成績');
    const stats = groupStats(games, (m) => meOf(m).champ).sort((a, b) => b.n - a.n).slice(0, 10);
    add(table(
      ['チャンピオン', '試合', '勝率', 'KDA', 'CS/分', '10分CS差', '15分ゴールド差'],
      stats.map((s) => [champName(s.key), s.n, `${Math.round(s.rate * 100)}%`, s.kda.toFixed(2), s.csm.toFixed(1), sg(s.cs10, 1), sg(s.g15)]),
    ));
  }

  if (on.has('recent')) {
    add('### 最近の試合（新しい順、最大20）');
    add(table(
      ['日付', '種類', '結果', '自分', '対面', 'KDA', '10分CS差', '15分ゴールド差', `序盤のデス`, '試合時間'],
      games.slice(0, 20).map((m) => {
        const me = meOf(m);
        const o = oppOf(m);
        const early = m.kills.filter((e) => e.victim === m.me && e.t / 60000 < EARLY_MIN).length;
        return [
          fmtDate(m.start),
          QUEUE_GROUPS[queueGroupOf(m.queue)]?.name || '-',
          m.win ? '勝ち' : '負け',
          champName(me.champ),
          o ? champName(o.champ) : '-',
          `${me.k}/${me.d}/${me.a}`,
          sg(diffAt(m, 'cs', 10)),
          sg(diffAt(m, 'gold', 15)),
          early,
          `${Math.floor(m.duration / 60)}分`,
        ];
      }),
    ));
  }

  if (on.has('notes')) {
    const lines = [];
    for (const [c] of topChamps.slice(0, 3)) {
      const n = getChampNote(champId(c));
      if (!n) continue;
      const parts = [['コンボ', n.combos], ['強み', n.strengths], ['弱み', n.weaknesses], ['強くなるタイミング', n.spikes], ['メモ', n.memo]]
        .filter(([, v]) => (v || '').trim())
        .map(([k, v]) => `  - ${k}：${cut(v)}`);
      if (parts.length) lines.push(`- ${champName(c)}（自分のチャンピオンのメモ）`, ...parts);
    }
    const opps = groupStats(games, (m) => oppOf(m)?.champ).sort((a, b) => b.n - a.n).slice(0, 10);
    for (const s of opps) {
      const notes = [...topChamps.slice(0, 3).map(([c]) => [c, getNote(champId(s.key), champId(c))]), ['', getNote(champId(s.key), '')]]
        .filter(([, n]) => n);
      for (const [mine, n] of notes) {
        const parts = [['難易度', n.difficulty ? `${n.difficulty}/5` : ''], ['次に意識すること', n.next], ['序盤の方針', n.plan], ['気をつけること', n.watch]]
          .filter(([, v]) => (v || '').trim())
          .map(([k, v]) => `  - ${k}：${cut(v, 200)}`);
        if (parts.length) lines.push(`- 対 ${champName(s.key)}（${mine ? `${champName(mine)}で` : '共通'}のノート）`, ...parts);
      }
    }
    add('### 自分で書いたメモ');
    add(lines.length ? lines.join('\n') : '（メモはまだありません）');
    add();
  }

  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

// ---------- 画面 ----------
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else el.setAttribute(k, v);
  }
  for (const c of children) if (c) el.append(c);
  return el;
}

function ensureDialog() {
  if ($('consult-dialog')) return;
  const purposeBox = h('div', { id: 'cs-purpose', class: 'segs small', role: 'group', 'aria-label': '相談の目的' });
  const sectionBox = h('div', { id: 'cs-sections', class: 'cs-sections' });
  const dlg = h('dialog', { id: 'consult-dialog', class: 'editor wide' },
    h('div', { class: 'editor-head' }, h('h3', { text: 'Claudeに相談' }), h('span', { id: 'cs-scope', class: 'muted' })),
    h('p', { class: 'note', text: '分析画面で絞り込んでいる試合のデータを、Claude に渡しやすい文章にします。「コピーしてClaudeを開く」を押して、開いた画面に貼り付けて送ってください。文章は自分で貼り付けるまで、どこにも送られません。' }),
    h('div', { class: 'cs-grid' },
      h('div', { class: 'cs-left' },
        h('div', { class: 'label', text: '相談の目的' }), purposeBox,
        h('label', {}, 'ランク帯（任意）', h('input', { id: 'cs-rank', type: 'text', placeholder: '例：ゴールド2' })),
        h('label', {}, '聞きたいこと（任意）', h('textarea', { id: 'cs-question', rows: '3', placeholder: '例：ダリウスでフィオラに勝てません。レベル1〜6の動き方を知りたい' })),
        h('div', { class: 'label', text: '入れるデータ' }), sectionBox),
      h('div', { class: 'cs-right' },
        h('div', { class: 'cs-preview-head' }, h('span', { class: 'label', text: 'Claude に送る文章（直接書きかえてもOK）' }), h('span', { id: 'cs-count', class: 'muted small' })),
        h('textarea', { id: 'cs-text', class: 'cs-text', spellcheck: 'false' }))),
    h('div', { class: 'editor-foot' },
      h('span', { id: 'cs-msg', class: 'msg ok' }),
      h('span', { class: 'grow' }),
      h('button', { id: 'cs-close', type: 'button', text: '閉じる' }),
      h('button', { id: 'cs-copy', type: 'button', text: 'コピー' }),
      h('button', { id: 'cs-open', type: 'button', class: 'primary', text: 'コピーしてClaudeを開く' })));
  document.body.appendChild(dlg);

  for (const p of PURPOSES) {
    const b = h('button', { type: 'button', class: 'seg', 'data-purpose': p.key, text: p.name });
    b.addEventListener('click', () => {
      prefs.purpose = p.key;
      prefs.sections = [...p.sections];
      savePrefs();
      drawOptions();
      regenerate();
    });
    purposeBox.appendChild(b);
  }
  for (const s of SECTIONS) {
    const cb = h('input', { type: 'checkbox', 'data-section': s.key });
    cb.addEventListener('change', () => {
      prefs.sections = SECTIONS.map((x) => x.key).filter((k) => sectionBox.querySelector(`[data-section="${k}"]`).checked);
      savePrefs();
      regenerate();
    });
    sectionBox.appendChild(h('label', { class: 'cs-check' }, cb, s.name));
  }
  $('cs-rank').addEventListener('input', () => {
    prefs.rank = $('cs-rank').value;
    savePrefs();
    regenerate();
  });
  $('cs-question').addEventListener('input', () => {
    prefs.question = $('cs-question').value;
    savePrefs();
    regenerate();
  });
  $('cs-text').addEventListener('input', updateCount);
  $('cs-close').addEventListener('click', () => dlg.close());
  $('cs-copy').addEventListener('click', () => copy(false));
  $('cs-open').addEventListener('click', () => copy(true));
}

function drawOptions() {
  document.querySelectorAll('#cs-purpose .seg').forEach((b) => b.classList.toggle('active', b.dataset.purpose === prefs.purpose));
  document.querySelectorAll('#cs-sections input').forEach((cb) => (cb.checked = prefs.sections.includes(cb.dataset.section)));
  $('cs-rank').value = prefs.rank;
  $('cs-question').value = prefs.question;
}

function regenerate() {
  $('cs-text').value = buildConsultText();
  $('cs-msg').textContent = '';
  updateCount();
}

function updateCount() {
  const n = $('cs-text').value.length;
  $('cs-count').textContent = `${n.toLocaleString()}文字${n > 20000 ? '（長めです。入れるデータを減らすと答えが的確になりやすい）' : ''}`;
}

async function copy(open) {
  const text = $('cs-text').value;
  let ok = false;
  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch {
    // 古いやり方でコピー
    const ta = $('cs-text');
    ta.focus();
    ta.select();
    ok = document.execCommand('copy');
  }
  $('cs-msg').className = ok ? 'msg ok' : 'msg err';
  $('cs-msg').textContent = ok
    ? open
      ? 'コピーしました。開いた Claude の画面に貼り付け（Ctrl + V）して送ってください'
      : 'コピーしました'
    : 'コピーできませんでした。右の文章を選んで Ctrl + C でコピーしてください';
  if (ok && open) window.open('https://claude.ai/new', '_blank', 'noopener');
}

export function openConsult() {
  ensureDialog();
  const ctx = getConsultContext();
  $('cs-scope').textContent = `${ctx.queueName}・${ctx.laneName}${ctx.champ ? `・${champName(ctx.champ)}` : ''}　${ctx.games.length}試合`;
  drawOptions();
  regenerate();
  $('consult-dialog').showModal();
}
