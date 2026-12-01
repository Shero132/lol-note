// マイチャンプ：自分が使うチャンピオンのメモ
// - コンボ・強み・弱み・強くなるタイミング・自由メモ（自動保存）
// - ルーンセット・アイテムセットを名前つきで何個でも（1つ目が「基本」。マッチアップノートから選んで使う）
// - 自分のスキル（CD・説明）と、そのチャンピオンでの成績

import { championList, champName, champIcon, champId, loadChampion, currentPatch, normalizeText } from './ddragon.js';
import { getChampNote, saveChampNote, allChampNotes, EMPTY_CHAMP, newId } from './notes.js';
import { openRuneEditor, openItemEditor, renderRuneSummary, renderItemSummary, DEFAULT_BLOCKS } from './build.js';

const $ = (id) => document.getElementById(id);
const LAST_KEY = 'lolnote.mychamp';
const FIELDS = ['combos', 'strengths', 'weaknesses', 'spikes', 'memo'];

let games = [];
let currentChamp = '';
let saveTimer = null;

const meOf = (m) => m.players.find((p) => p.pid === m.me);

function noteNow() {
  return getChampNote(currentChamp) || { ...EMPTY_CHAMP, champ: currentChamp };
}

function persist(n) {
  const saved = saveChampNote(currentChamp, n, currentPatch());
  renderSaved(saved);
  renderChampList();
  document.dispatchEvent(new CustomEvent('mychamp-changed', { detail: { champ: currentChamp } }));
  return saved;
}

// ---------- 自分のチャンピオンを選ぶ ----------
function myChamps() {
  const count = new Map();
  for (const m of games) if (!m.remake) count.set(champId(meOf(m).champ), (count.get(champId(meOf(m).champ)) || 0) + 1);
  const list = [...count.keys()].sort((a, b) => count.get(b) - count.get(a)).slice(0, 10);
  for (const n of allChampNotes()) if (!list.includes(n.champ)) list.push(n.champ);
  return { list, count };
}

function champButton(champ, sub, active, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'champ-btn' + (active ? ' active' : '');
  const img = document.createElement('img');
  img.src = champIcon(champ);
  img.alt = '';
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

function renderChampList() {
  const { list, count } = myChamps();
  const box = $('mc-list');
  box.replaceChildren();
  for (const c of list) box.appendChild(champButton(c, count.get(c) ? `${count.get(c)}戦` : 'メモあり', c === currentChamp, () => openMyChamp(c)));
  $('mc-list-empty').hidden = list.length > 0;
}

function renderResults() {
  const q = normalizeText($('mc-q').value);
  const box = $('mc-results');
  box.replaceChildren();
  if (!q) return;
  const res = championList().filter((c) => normalizeText(c.name).includes(q) || normalizeText(c.id).includes(q)).slice(0, 12);
  for (const c of res) box.appendChild(champButton(c.id, '', false, () => openMyChamp(c.id)));
}

// ---------- 開く ----------
export async function openMyChamp(champ) {
  flushSave();
  currentChamp = champId(champ);
  try {
    localStorage.setItem(LAST_KEY, currentChamp);
  } catch {}
  $('mc-q').value = '';
  renderResults();
  renderChampList();
  $('mc-detail').hidden = false;
  $('mc-icon').src = champIcon(currentChamp);
  $('mc-name').textContent = champName(currentChamp);
  $('mc-title').textContent = '';
  const n = noteNow();
  for (const f of FIELDS) $(`mc-${f}`).value = n[f] || '';
  renderSaved(n);
  renderStats();
  renderSets();
  $('mc-skills').replaceChildren();
  $('mc-skills-msg').textContent = 'スキルを読み込んでいます…';
  try {
    const d = await loadChampion(currentChamp);
    if (d.id !== currentChamp) return;
    $('mc-title').textContent = d.title;
    $('mc-skills-msg').textContent = '';
    renderSkills(d);
  } catch (e) {
    $('mc-skills-msg').textContent = e.message;
  }
}

function renderSaved(n) {
  if (!n.updatedAt) {
    $('mc-saved').textContent = '書くと自動で保存されます';
    return;
  }
  const d = new Date(n.updatedAt);
  $('mc-saved').textContent = `保存済み（${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}・パッチ ${n.patch}）`;
}

function renderStats() {
  const list = games.filter((m) => !m.remake && champId(meOf(m).champ) === currentChamp);
  const box = $('mc-stats');
  box.replaceChildren();
  if (!list.length) {
    box.textContent = '取り込んだ試合の中に、このチャンピオンの試合はありません';
    box.className = 'muted small';
    return;
  }
  box.className = 'mc-stats';
  const wins = list.filter((m) => m.win).length;
  const mes = list.map(meOf);
  const k = mes.reduce((s, p) => s + p.k, 0);
  const d = mes.reduce((s, p) => s + p.d, 0);
  const a = mes.reduce((s, p) => s + p.a, 0);
  const mins = list.reduce((s, m) => s + m.duration / 60, 0);
  const stats = [
    ['試合', `${list.length}`],
    ['勝率', `${Math.round((wins / list.length) * 100)}%`],
    ['KDA', d ? ((k + a) / d).toFixed(2) : '-'],
    ['CS/分', (mes.reduce((s, p) => s + p.cs, 0) / mins).toFixed(1)],
  ];
  for (const [l, v] of stats) {
    const el = document.createElement('div');
    const lab = document.createElement('div');
    lab.className = 'label';
    lab.textContent = l;
    const val = document.createElement('div');
    val.className = 'value';
    val.textContent = v;
    el.append(lab, val);
    box.appendChild(el);
  }
}

// ---------- ルーンセット・アイテムセット ----------
function renderSets() {
  const n = noteNow();
  drawSetList('rune', n.runeSets, $('mc-runesets'));
  drawSetList('item', n.itemSets, $('mc-itemsets'));
}

function drawSetList(kind, sets, box) {
  box.replaceChildren();
  if (!sets.length) {
    const p = document.createElement('p');
    p.className = 'note';
    p.textContent = kind === 'rune' ? 'まだルーンセットがありません。「＋ ルーンセットを追加」から組めます。' : 'まだアイテムセットがありません。「＋ アイテムセットを追加」から組めます。';
    box.appendChild(p);
    return;
  }
  sets.forEach((set, i) => {
    const card = document.createElement('div');
    card.className = 'set-card';
    const head = document.createElement('div');
    head.className = 'set-head';
    if (i === 0) {
      const badge = document.createElement('span');
      badge.className = 'set-badge';
      badge.textContent = '基本';
      head.appendChild(badge);
    }
    const name = document.createElement('input');
    name.type = 'text';
    name.className = 'set-name';
    name.value = set.name;
    name.setAttribute('aria-label', 'セットの名前');
    // 名前は打つたびにすぐ保存する（ほかの画面に移っても消えないように）
    name.addEventListener('input', () => {
      clearTimeout(saveTimer);
      saveTimer = null;
      const n = { ...noteNow(), ...collect() };
      const s = (kind === 'rune' ? n.runeSets : n.itemSets).find((x) => x.id === set.id);
      if (s) s.name = name.value;
      persist(n);
    });
    head.appendChild(name);
    const actions = document.createElement('div');
    actions.className = 'set-actions';
    const btn = (label, fn, title) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'small-btn';
      b.textContent = label;
      if (title) b.title = title;
      b.addEventListener('click', fn);
      actions.appendChild(b);
    };
    btn(kind === 'rune' ? 'ルーンを組む' : 'アイテムを組む', () => editSet(kind, set.id));
    if (i > 0) btn('基本にする', () => updateSets(kind, (list) => list.unshift(...list.splice(i, 1))), 'このセットを1つ目（基本）にします');
    btn('複製', () => updateSets(kind, (list) => list.splice(i + 1, 0, { ...structuredClone(set), id: newId(), name: `${set.name}のコピー` })));
    btn('削除', () => {
      if (!confirm(`「${set.name}」を消しますか？（このセットを選んでいる対面ノートは「基本」を使うようになります）`)) return;
      updateSets(kind, (list) => list.splice(i, 1));
    });
    head.appendChild(actions);
    const view = document.createElement('div');
    view.className = 'set-view';
    card.append(head, view);
    box.appendChild(card);
    if (kind === 'rune') renderRuneSummary(view, set.page);
    else renderItemSummary(view, set.blocks);
  });
}

function updateSets(kind, fn) {
  flushSave();
  const n = { ...noteNow(), ...collect() };
  fn(kind === 'rune' ? n.runeSets : n.itemSets);
  persist(n);
  renderSets();
}

function editSet(kind, id) {
  flushSave();
  const n = noteNow();
  const list = kind === 'rune' ? n.runeSets : n.itemSets;
  const set = list.find((x) => x.id === id);
  if (!set) return;
  const forText = `${champName(currentChamp)}・${set.name}`;
  const onSave = (value) => {
    const latest = { ...noteNow(), ...collect() };
    const s = (kind === 'rune' ? latest.runeSets : latest.itemSets).find((x) => x.id === id);
    if (!s) return;
    if (kind === 'rune') s.page = value;
    else s.blocks = value;
    persist(latest);
    renderSets();
  };
  if (kind === 'rune') openRuneEditor({ page: set.page, forText, previous: null, onSave });
  else openItemEditor({ blocks: set.blocks, forText, previous: null, onSave });
}

function addSet(kind) {
  flushSave();
  const n = noteNow();
  const list = kind === 'rune' ? n.runeSets : n.itemSets;
  const name = list.length ? `${kind === 'rune' ? 'ルーン' : 'アイテム'}${list.length + 1}` : '基本';
  const forText = `${champName(currentChamp)}・${name}（新しいセット）`;
  // 新しく組んで「保存」したときだけ追加する。2つ目からは基本を下書きにする
  const onSave = (value) => {
    const latest = { ...noteNow(), ...collect() };
    const target = kind === 'rune' ? latest.runeSets : latest.itemSets;
    target.push(kind === 'rune' ? { id: newId(), name, page: value } : { id: newId(), name, blocks: value });
    persist(latest);
    renderSets();
  };
  if (kind === 'rune') openRuneEditor({ page: list[0]?.page || null, forText, previous: null, onSave });
  else openItemEditor({ blocks: list[0] ? list[0].blocks : DEFAULT_BLOCKS(), forText, previous: null, onSave });
}

// ---------- メモ ----------
function collect() {
  const out = {};
  for (const f of FIELDS) out[f] = $(`mc-${f}`).value;
  return out;
}

function scheduleSave() {
  $('mc-saved').textContent = '保存しています…';
  clearTimeout(saveTimer);
  const champ = currentChamp;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    if (champ !== currentChamp) return;
    persist({ ...noteNow(), ...collect() });
  }, 500);
}

function flushSave() {
  if (saveTimer && currentChamp) {
    clearTimeout(saveTimer);
    saveTimer = null;
    persist({ ...noteNow(), ...collect() });
  }
}

// ---------- スキル ----------
function renderSkills(d) {
  const box = $('mc-skills');
  box.replaceChildren();
  for (const s of d.skills) {
    const card = document.createElement('div');
    card.className = 'skill';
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
    const desc = document.createElement('p');
    desc.className = 'skill-desc';
    desc.textContent = s.description;
    desc.title = 'クリックで全文を表示';
    desc.addEventListener('click', () => desc.classList.toggle('open'));
    body.append(head, desc);
    card.append(icon, body);
    box.appendChild(card);
  }
}

// ---------- 全体 ----------
export function setMyChampData(list) {
  games = list;
  if (!$('page-mychamp').classList.contains('active')) return;
  renderChampList();
  if (currentChamp) renderStats();
}

export function showMyChampPage() {
  renderChampList();
  if (currentChamp) {
    renderStats();
    renderSets();
    return;
  }
  // 前回開いたチャンピオン → いちばん使っているチャンピオン
  let last = '';
  try {
    last = localStorage.getItem(LAST_KEY) || '';
  } catch {}
  const first = last || myChamps().list[0];
  if (first) openMyChamp(first);
}

export function initMyChamp() {
  $('mc-q').addEventListener('input', renderResults);
  $('mc-q').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const btn = $('mc-results').querySelector('.champ-btn');
    if (btn) btn.click();
  });
  for (const f of FIELDS) $(`mc-${f}`).addEventListener('input', scheduleSave);
  $('mc-add-rune').addEventListener('click', () => addSet('rune'));
  $('mc-add-item').addEventListener('click', () => addSet('item'));
  window.addEventListener('beforeunload', flushSave);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushSave();
  });
}

export { flushSave as flushMyChampSave };
