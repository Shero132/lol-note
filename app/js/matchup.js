// マッチアップノート＋試合前クイック確認
// - 相手チャンピオンを検索（ひらがな・カタカナ・英語OK、Enter で一番上を開く）
// - 上に「次に意識すること」「注意するスキル」「この相手との成績」を大きく出す（チャンプ選択中にさっと見る用）
// - 下にノート（難易度・序盤の方針・気をつけること・ルーン・アイテム・メモ）。書いたら自動で保存
// - 右に相手のスキル（アイコン・CD・説明）と、公式の「相手として戦うときのヒント」

import { championList, champName, champIcon, champId, loadChampion, currentPatch, normalizeText } from './ddragon.js';
import { getNote, saveNote, allNotes, hasContent, EMPTY_NOTE, getChampNote } from './notes.js';
import { openRuneEditor, openItemEditor, renderRuneSummary, renderItemSummary, hasRunes, hasItems } from './build.js';

const $ = (id) => document.getElementById(id);
const LAST_KEY = 'lolnote.matchup';

let games = [];
let current = { opp: '', mine: '' };
let detail = null; // 相手チャンピオンのスキルなど
let saveTimer = null;

// ---------- 文字のゆれをそろえて検索 ----------
const normalize = normalizeText;

function search(q) {
  const nq = normalize(q);
  if (!nq) return [];
  const list = championList();
  const starts = [];
  const contains = [];
  for (const c of list) {
    const n = normalize(c.name);
    const e = normalize(c.id);
    if (n.startsWith(nq) || e.startsWith(nq)) starts.push(c);
    else if (n.includes(nq) || e.includes(nq)) contains.push(c);
  }
  return [...starts, ...contains].slice(0, 14);
}

// ---------- 試合データから ----------
const meOf = (m) => m.players.find((p) => p.pid === m.me);
const oppOf = (m) => m.players.find((p) => p.pid === m.opp) || null;

function gamesVs(opp, mine) {
  const id = champId(opp);
  return games.filter((m) => {
    if (m.remake) return false;
    const o = oppOf(m);
    if (!o || champId(o.champ) !== id) return false;
    return !mine || champId(meOf(m).champ) === champId(mine);
  });
}

function frequentOpponents(limit = 14) {
  const count = new Map();
  for (const m of games) {
    if (m.remake) continue;
    const o = oppOf(m);
    if (o) count.set(champId(o.champ), (count.get(champId(o.champ)) || 0) + 1);
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([c, n]) => ({ champ: c, n }));
}

function myChampsVs(opp) {
  // この相手と戦ったときに使った自分のチャンピオン → よく使う自分のチャンピオン、の順
  const vs = new Map();
  for (const m of gamesVs(opp, '')) vs.set(champId(meOf(m).champ), (vs.get(champId(meOf(m).champ)) || 0) + 1);
  const overall = new Map();
  for (const m of games) if (!m.remake) overall.set(champId(meOf(m).champ), (overall.get(champId(meOf(m).champ)) || 0) + 1);
  const list = [...vs.keys()].sort((a, b) => vs.get(b) - vs.get(a));
  for (const c of [...overall.keys()].sort((a, b) => overall.get(b) - overall.get(a)).slice(0, 4)) if (!list.includes(c)) list.push(c);
  // このノートがすでにある自分のチャンピオン
  for (const n of allNotes()) if (champId(n.opp) === champId(opp) && n.mine && !list.includes(n.mine)) list.push(n.mine);
  return { list, vs };
}

// ---------- 画面：探す ----------
function champButton(champ, sub, onClick) {
  const b = document.createElement('button');
  b.className = 'champ-btn';
  b.type = 'button';
  b.title = champName(champ);
  const img = document.createElement('img');
  img.src = champIcon(champ);
  img.alt = '';
  img.loading = 'lazy';
  const name = document.createElement('span');
  name.className = 'champ-btn-name';
  name.textContent = champName(champ);
  b.append(img, name);
  if (sub) {
    const s = document.createElement('span');
    s.className = 'champ-btn-sub';
    s.textContent = sub;
    b.appendChild(s);
  }
  b.addEventListener('click', onClick);
  return b;
}

function renderResults() {
  const box = $('mu-results');
  box.replaceChildren();
  const res = search($('mu-q').value);
  for (const c of res) box.appendChild(champButton(c.id, '', () => openMatchup(c.id)));
  box.hidden = !res.length;
  $('mu-q-hint').hidden = !$('mu-q').value || res.length > 0;
}

function renderShortcuts() {
  const freq = $('mu-frequent');
  freq.replaceChildren();
  for (const { champ, n } of frequentOpponents()) freq.appendChild(champButton(champ, `${n}戦`, () => openMatchup(champ)));
  $('mu-frequent-empty').hidden = freq.children.length > 0;

  const noted = $('mu-noted');
  noted.replaceChildren();
  // 相手ごとにまとめる（新しく書いた順。★はその相手のノートの中で一番高い難易度）
  const byOpp = new Map();
  for (const n of allNotes().sort((a, b) => b.updatedAt - a.updatedAt)) {
    const id = champId(n.opp);
    byOpp.set(id, Math.max(byOpp.get(id) || 0, n.difficulty || 0));
  }
  for (const [id, diff] of byOpp) noted.appendChild(champButton(id, diff ? '★'.repeat(diff) : '', () => openMatchup(id)));
  $('mu-noted-empty').hidden = noted.children.length > 0;
}

// ---------- 画面：相手を開く ----------
export async function openMatchup(opp, mine) {
  flushSave();
  const id = champId(opp);
  const { list, vs } = myChampsVs(id);
  let chosen = mine;
  if (chosen === undefined) {
    let last = '';
    try {
      last = localStorage.getItem(LAST_KEY) || '';
    } catch {}
    // 前回選んだ自分のチャンピオン → この相手によく使ったもの → 共通
    chosen = list.includes(last) ? last : [...vs.keys()].sort((a, b) => vs.get(b) - vs.get(a))[0] || '';
  }
  current = { opp: id, mine: chosen ? champId(chosen) : '' };
  $('mu-q').value = '';
  renderResults();
  $('mu-detail').hidden = false;
  $('mu-icon').src = champIcon(id);
  $('mu-name').textContent = champName(id);
  $('mu-title').textContent = '';
  renderMine(list);
  renderNote();
  renderRecord();
  $('mu-skills').replaceChildren();
  $('mu-tips').replaceChildren();
  $('mu-skills-msg').textContent = 'スキルを読み込んでいます…';
  try {
    detail = await loadChampion(id);
    if (current.opp !== id) return; // 読み込み中に別の相手を開いた
    $('mu-title').textContent = detail.title;
    $('mu-skills-msg').textContent = '';
    renderSkills();
    renderTips();
    renderQuickSkills();
  } catch (e) {
    if (current.opp === id) $('mu-skills-msg').textContent = e.message;
  }
  $('mu-detail').scrollIntoView({ block: 'start', behavior: 'smooth' });
}

let mineList = [];
function renderMine(list) {
  mineList = list;
  const box = $('mu-mine');
  box.replaceChildren();
  const add = (champ, label) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'seg' + (current.mine === champ ? ' active' : '');
    if (champ) {
      const img = document.createElement('img');
      img.src = champIcon(champ);
      img.alt = '';
      b.appendChild(img);
    }
    b.appendChild(document.createTextNode(label));
    if (hasContent(getNote(current.opp, champ))) {
      const dot = document.createElement('span');
      dot.className = 'has-note';
      dot.title = 'ノートあり';
      b.appendChild(dot);
    }
    b.addEventListener('click', () => {
      flushSave();
      current.mine = champ;
      try {
        localStorage.setItem(LAST_KEY, champ);
      } catch {}
      renderMine(list);
      renderNote();
      renderRecord();
      renderQuickSkills();
    });
    box.appendChild(b);
  };
  add('', '共通');
  for (const c of list) add(c, champName(c));
  if (current.mine && !list.includes(current.mine)) add(current.mine, champName(current.mine));

  // ほかの自分のチャンピオンを選ぶ
  const sel = $('mu-mine-other');
  sel.replaceChildren(new Option('＋ ほかのチャンピオン', ''));
  for (const c of championList()) if (!list.includes(c.id)) sel.appendChild(new Option(c.name, c.id));
  sel.value = '';
  sel.onchange = () => {
    if (!sel.value) return;
    flushSave();
    current.mine = sel.value;
    try {
      localStorage.setItem(LAST_KEY, sel.value);
    } catch {}
    renderMine([...list, sel.value]);
    renderNote();
    renderRecord();
    renderQuickSkills();
  };
}

// ---------- ノート ----------
const FIELDS = ['next', 'plan', 'watch', 'runes', 'items', 'memo'];

function noteNow() {
  return getNote(current.opp, current.mine) || { ...EMPTY_NOTE };
}

function renderNote() {
  const n = noteNow();
  for (const f of FIELDS) $(`mu-${f}`).value = n[f] || '';
  renderStars(n.difficulty);
  const whose = current.mine ? `${champName(current.mine)}で戦うとき` : 'どのチャンピオンで戦うときも共通';
  $('mu-whose').textContent = whose;
  // 自分のチャンピオン別のノートを見ているときは、共通ノートの「次に意識すること」も出す
  const common = current.mine ? getNote(current.opp, '') : null;
  $('mu-common-next').hidden = !(common && common.next.trim());
  $('mu-common-next-text').textContent = common?.next || '';
  renderSaved(n);
  renderBuild(n);
}

// ---------- ルーン・アイテム ----------
// ルーン・アイテムは「自分のチャンピオン」ごと。マイチャンプのセットから選ぶか、この対面専用に組む。
// 何も選んでいなければ、マイチャンプの1つ目のセット（基本）を使う。
const KINDS = {
  rune: { setsField: 'runeSets', idField: 'runeSetId', customField: 'runePage', valueField: 'page', has: hasRunes, label: 'ルーン' },
  item: { setsField: 'itemSets', idField: 'itemSetId', customField: 'itemBlocks', valueField: 'blocks', has: hasItems, label: 'アイテム' },
};

function champSets(kind) {
  if (!current.mine) return [];
  return getChampNote(current.mine)?.[KINDS[kind].setsField] || [];
}

// いまの対面ノートで使うセットを決める → { mode: 'set'|'custom', id, name, value } または null
function resolve(kind, n) {
  const k = KINDS[kind];
  const sets = champSets(kind);
  const id = n[k.idField];
  const custom = { mode: 'custom', id: 'custom', name: 'この対面専用', value: n[k.customField] };
  const base = sets.length ? { mode: 'set', id: sets[0].id, name: sets[0].name, value: sets[0][k.valueField], isDefault: true } : null;
  if (id === 'custom') return custom;
  if (id) {
    const s = sets.find((x) => x.id === id);
    if (s) return { mode: 'set', id: s.id, name: s.name, value: s[k.valueField] };
    // 選んでいたセットがマイチャンプで消されたときは「基本」に戻す
    return base || (k.has(n[k.customField]) ? custom : null);
  }
  // まだ何も選んでいない：前の版で組んだ専用セットがあればそれ、なければ基本
  if (k.has(n[k.customField])) return custom;
  return base;
}

function renderBuild(n) {
  const enabled = !!current.mine;
  $('mu-build-hint').hidden = enabled;
  $('mu-rune-box').hidden = !enabled;
  $('mu-item-box').hidden = !enabled;
  if (!enabled) {
    $('mu-quick-build').hidden = true;
    return;
  }
  for (const kind of ['rune', 'item']) {
    const r = resolve(kind, n);
    drawChoice(kind, n, r);
    const view = $(`mu-${kind}-view`);
    if (kind === 'rune') renderRuneSummary(view, r?.value);
    else renderItemSummary(view, r?.value);
    $(`mu-${kind}-edit`).hidden = r?.mode !== 'custom';
  }
  // クイック確認
  const rr = resolve('rune', n);
  const ri = resolve('item', n);
  $('mu-quick-build').hidden = !hasRunes(rr?.value) && !hasItems(ri?.value);
  $('mu-quick-runes-label').textContent = rr ? `ルーン（${rr.name}）` : 'ルーン';
  $('mu-quick-items-label').textContent = ri ? `アイテム（${ri.name}）` : 'アイテム';
  renderRuneSummary($('mu-quick-runes'), rr?.value, { compact: true });
  renderItemSummary($('mu-quick-items'), ri?.value, { compact: true });
}

// 「どのセットを使うか」のボタン
function drawChoice(kind, n, r) {
  const k = KINDS[kind];
  const box = $(`mu-${kind}-choice`);
  box.replaceChildren();
  const sets = champSets(kind);
  const add = (id, label, title) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'seg' + (r?.id === id ? ' active' : '');
    b.textContent = label;
    if (title) b.title = title;
    b.addEventListener('click', () => {
      const note = collect();
      note[k.idField] = id;
      persist(note);
      renderBuild(note);
      // 専用を選んで、まだ何も組んでいなければ、そのまま組む画面を開く
      if (id === 'custom' && !k.has(note[k.customField])) (kind === 'rune' ? editRunes : editItems)();
    });
    box.appendChild(b);
  };
  sets.forEach((s, i) => add(s.id, i === 0 && s.name.trim() !== '基本' ? `${s.name}（基本）` : s.name));
  add('custom', 'この対面専用', 'この対面のためだけに組む');
  $(`mu-${kind}-sets-empty`).hidden = sets.length > 0;
}

function whoText() {
  return `${champName(current.opp)}戦・${champName(current.mine)}`;
}

// この対面専用のセットを組む（下書きは、いまの専用セット → マイチャンプの基本）
function editRunes() {
  flushSave();
  const n = noteNow();
  openRuneEditor({
    page: hasRunes(n.runePage) ? n.runePage : champSets('rune')[0]?.page || null,
    forText: `${whoText()}・この対面専用`,
    previous: null,
    onSave: (page) => {
      const note = collect();
      note.runePage = page;
      note.runeSetId = 'custom';
      persist(note);
      renderBuild(note);
    },
  });
}

function editItems() {
  flushSave();
  const n = noteNow();
  openItemEditor({
    blocks: hasItems(n.itemBlocks) ? n.itemBlocks : champSets('item')[0]?.blocks || null,
    forText: `${whoText()}・この対面専用`,
    previous: null,
    onSave: (blocks) => {
      const note = collect();
      note.itemBlocks = blocks;
      note.itemSetId = 'custom';
      persist(note);
      renderBuild(note);
    },
  });
}

function renderSaved(n) {
  if (!n.updatedAt) {
    $('mu-saved').textContent = '書くと自動で保存されます';
    $('mu-patch').textContent = '';
    return;
  }
  const d = new Date(n.updatedAt);
  $('mu-saved').textContent = `保存済み（${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}）`;
  $('mu-patch').textContent = n.patch ? `パッチ ${n.patch} のときに書いたノート${patchAge(n.patch)}` : '';
}

// 何パッチ前のノートか（だいたい）
function patchAge(p) {
  const [a1, b1] = String(p).split('.').map(Number);
  const [a2, b2] = currentPatch().split('.').map(Number);
  if (!a1 || !a2) return '';
  if (a1 !== a2) return '（前のシーズン。内容が古くなっているかもしれません）';
  const diff = b2 - b1;
  if (diff <= 0) return '（いまのパッチ）';
  return diff >= 3 ? `（${diff}パッチ前。内容が古くなっているかもしれません）` : `（${diff}パッチ前）`;
}

function renderStars(v) {
  const box = $('mu-diff');
  box.replaceChildren();
  const labels = ['', 'とても楽', '楽', 'ふつう', 'きつい', 'とてもきつい'];
  for (let i = 1; i <= 5; i++) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'star' + (i <= v ? ' on' : '');
    b.textContent = i <= v ? '★' : '☆';
    b.title = `${i}：${labels[i]}`;
    b.setAttribute('aria-label', `難易度 ${i}（${labels[i]}）`);
    b.addEventListener('click', () => {
      const n = noteNow();
      n.difficulty = n.difficulty === i ? 0 : i; // 同じ星をもう一度押すと消える
      persist(n);
      renderStars(n.difficulty);
    });
    box.appendChild(b);
  }
  $('mu-diff-label').textContent = v ? labels[v] : '未設定';
}

function collect() {
  const n = noteNow();
  for (const f of FIELDS) n[f] = $(`mu-${f}`).value;
  return n;
}

function persist(n) {
  const saved = saveNote(current.opp, current.mine, n, currentPatch());
  renderSaved(saved);
  // 「ノートがある相手」と、自分のチャンピオンのボタンの「ノートあり」の印を更新
  renderShortcuts();
  renderMine(mineList);
}

function scheduleSave() {
  $('mu-saved').textContent = '保存しています…';
  clearTimeout(saveTimer);
  const target = { ...current };
  saveTimer = setTimeout(() => {
    saveTimer = null;
    if (target.opp !== current.opp || target.mine !== current.mine) return;
    persist(collect());
  }, 500);
}

// 画面を切り替える前に、書きかけを保存する
function flushSave() {
  if (saveTimer && current.opp) {
    clearTimeout(saveTimer);
    saveTimer = null;
    persist(collect());
  }
}

// ---------- 成績 ----------
function renderRecord() {
  const list = gamesVs(current.opp, current.mine);
  const box = $('mu-record');
  box.replaceChildren();
  const who = current.mine ? `${champName(current.mine)}で` : '';
  if (!list.length) {
    box.textContent = `取り込んだ試合の中に、${who}${champName(current.opp)}と対面した試合はありません。`;
    box.className = 'muted';
    return;
  }
  box.className = '';
  const wins = list.filter((m) => m.win).length;
  const diff = (m, metric, t) => {
    const f = m.frames?.[metric];
    const a = f?.[m.me]?.[t];
    const b = f?.[m.opp]?.[t];
    return a == null || b == null ? null : a - b;
  };
  const avg = (arr) => {
    const v = arr.filter((x) => x != null);
    return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
  };
  const cs10 = avg(list.map((m) => diff(m, 'cs', 10)));
  const g15 = avg(list.map((m) => diff(m, 'gold', 15)));
  let killedBy = 0;
  let killed = 0;
  for (const m of list) {
    for (const k of m.kills) {
      if (k.victim === m.me && k.killer === m.opp) killedBy++;
      if (k.killer === m.me && k.victim === m.opp) killed++;
    }
  }
  const signed = (v, d = 0) => (v == null ? '-' : `${v > 0 ? '+' : ''}${v.toFixed(d)}`);
  const stats = [
    ['対戦', `${list.length}試合`, `${wins}勝 ${list.length - wins}敗`],
    ['勝率', `${Math.round((wins / list.length) * 100)}%`, ''],
    ['10分CS差', signed(cs10, 1), '平均'],
    ['15分ゴールド差', signed(g15), '平均'],
    ['対面を倒した', (killed / list.length).toFixed(1), '回/試合'],
    ['対面に倒された', (killedBy / list.length).toFixed(1), '回/試合'],
  ];
  const grid = document.createElement('div');
  grid.className = 'record-grid';
  for (const [label, value, sub] of stats) {
    const t = document.createElement('div');
    t.className = 'record';
    const l = document.createElement('div');
    l.className = 'label';
    l.textContent = label;
    const v = document.createElement('div');
    v.className = 'value';
    v.textContent = value;
    const s = document.createElement('div');
    s.className = 'sub';
    s.textContent = sub;
    t.append(l, v, s);
    grid.appendChild(t);
  }
  box.appendChild(grid);

  // 最近の対戦（新しい順に5試合）
  const recent = document.createElement('div');
  recent.className = 'recent';
  const title = document.createElement('span');
  title.className = 'muted';
  title.textContent = '最近の対戦：';
  recent.appendChild(title);
  for (const m of list.slice(0, 5)) {
    const me = meOf(m);
    const chip = document.createElement('span');
    chip.className = `chip ${m.win ? 'win' : 'lose'}`;
    const d = new Date(m.start);
    chip.textContent = `${m.win ? '勝' : '負'} ${d.getMonth() + 1}/${d.getDate()} ${champName(me.champ)} ${me.k}/${me.d}/${me.a}`;
    recent.appendChild(chip);
  }
  box.appendChild(recent);
}

// ---------- スキル ----------
function renderSkills() {
  const n = noteNow();
  const box = $('mu-skills');
  box.replaceChildren();
  for (const s of detail.skills) {
    const card = document.createElement('div');
    card.className = 'skill' + (n.skills.includes(s.key) ? ' flagged' : '');
    const icon = document.createElement('img');
    icon.src = s.icon;
    icon.alt = '';
    icon.className = 'skill-icon';
    const body = document.createElement('div');
    body.className = 'skill-body';
    const head = document.createElement('div');
    head.className = 'skill-head';
    const key = document.createElement('span');
    key.className = 'skill-key';
    key.textContent = s.label;
    const name = document.createElement('strong');
    name.textContent = s.name;
    head.append(key, name);
    if (s.cooldown) {
      const cd = document.createElement('span');
      cd.className = 'skill-cd';
      cd.textContent = `CD ${s.cooldown.replace(/\//g, ' / ')}秒`;
      head.appendChild(cd);
    }
    const flag = document.createElement('button');
    flag.type = 'button';
    flag.className = 'flag';
    const on = n.skills.includes(s.key);
    flag.textContent = on ? '★ 注意' : '☆ 注意';
    flag.setAttribute('aria-pressed', String(on));
    flag.title = '注意するスキルに印をつける';
    flag.addEventListener('click', () => {
      flushSave();
      const note = noteNow();
      note.skills = note.skills.includes(s.key) ? note.skills.filter((k) => k !== s.key) : [...note.skills, s.key];
      persist(note);
      renderSkills();
      renderQuickSkills();
    });
    head.appendChild(flag);
    const desc = document.createElement('p');
    desc.className = 'skill-desc';
    desc.textContent = s.description;
    desc.title = 'クリックで全文を表示';
    desc.addEventListener('click', () => desc.classList.toggle('open'));
    const extra = [s.cost && `コスト ${s.cost}`, s.range && `射程 ${s.range}`].filter(Boolean).join('　');
    body.append(head, desc);
    if (extra) {
      const ex = document.createElement('div');
      ex.className = 'skill-extra';
      ex.textContent = extra;
      body.appendChild(ex);
    }
    card.append(icon, body);
    box.appendChild(card);
  }
}

// クイック確認の「注意するスキル」
function renderQuickSkills() {
  const box = $('mu-quick-skills');
  box.replaceChildren();
  if (!detail || detail.id !== current.opp) return;
  const n = noteNow();
  const flagged = detail.skills.filter((s) => n.skills.includes(s.key));
  if (!flagged.length) {
    box.textContent = '右のスキル一覧で「☆ 注意」を押すと、ここに出ます';
    box.className = 'quick-skills muted';
    return;
  }
  box.className = 'quick-skills';
  for (const s of flagged) {
    const item = document.createElement('div');
    item.className = 'qs';
    const img = document.createElement('img');
    img.src = s.icon;
    img.alt = '';
    const t = document.createElement('div');
    const name = document.createElement('div');
    name.textContent = `${s.label}　${s.name}`;
    const cd = document.createElement('div');
    cd.className = 'muted';
    cd.textContent = s.cooldown ? `CD ${s.cooldown.replace(/\//g, ' / ')}秒` : 'CDなし';
    t.append(name, cd);
    item.append(img, t);
    box.appendChild(item);
  }
}

function renderTips() {
  const box = $('mu-tips');
  box.replaceChildren();
  if (!detail.enemytips.length) return;
  const h = document.createElement('h4');
  h.textContent = '相手として戦うときのヒント（公式）';
  const ul = document.createElement('ul');
  for (const t of detail.enemytips) {
    const li = document.createElement('li');
    li.textContent = t;
    ul.appendChild(li);
  }
  box.append(h, ul);
}

// ---------- 全体 ----------
export function setMatchupData(list) {
  games = list;
  if (!$('page-matchup').classList.contains('active')) return;
  renderShortcuts();
  if (current.opp) renderRecord();
}

export function showMatchupPage() {
  renderShortcuts();
  if (current.opp) renderRecord();
  // チャンプ選択中にすぐ打てるように、検索欄にカーソルを置く
  setTimeout(() => $('mu-q').focus(), 0);
}

export function initMatchup() {
  $('mu-q').addEventListener('input', renderResults);
  $('mu-q').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const first = search($('mu-q').value)[0];
      if (first) openMatchup(first.id);
    } else if (e.key === 'Escape') {
      $('mu-q').value = '';
      renderResults();
    }
  });
  for (const f of FIELDS) $(`mu-${f}`).addEventListener('input', scheduleSave);
  $('mu-rune-edit').addEventListener('click', editRunes);
  $('mu-item-edit').addEventListener('click', editItems);
  // 「マイチャンプでセットを作る・直す」
  document.querySelectorAll('[data-open-mychamp]').forEach((b) =>
    b.addEventListener('click', () => {
      flushSave();
      document.dispatchEvent(new CustomEvent('open-mychamp', { detail: { champ: current.mine } }));
    }),
  );
  // マイチャンプでセットが変わったら、この画面の表示も直す
  document.addEventListener('mychamp-changed', (e) => {
    if (current.opp && current.mine && e.detail.champ === current.mine) renderBuild(noteNow());
  });
  window.addEventListener('beforeunload', flushSave);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushSave();
  });
}

export { flushSave as flushMatchupSave };
