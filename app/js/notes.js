// ノートの保存（このPCのブラウザの localStorage）
// - マッチアップノート：「相手チャンピオン」×「自分のチャンピオン（または共通）」ごと
// - マイチャンプ：自分のチャンピオンごと（コンボ・強み・弱み・ルーンセット・アイテムセット）
// 手で書いた大事なデータなので、ファイルへの書き出し・読み込み（バックアップ）もできるようにする。

const KEY = 'lolnote.notes';
const CHAMP_KEY = 'lolnote.mychamps';

export const EMPTY_NOTE = {
  difficulty: 0, // 1〜5（0は未設定）
  next: '', // 次に意識すること
  plan: '', // 序盤の方針
  watch: '', // 気をつけること
  skills: [], // 注意するスキル（'P','Q','W','E','R'）
  runes: '', // ルーンのメモ
  items: '', // アイテムのメモ
  runeSetId: '', // マイチャンプのどのルーンセットを使うか（'' は基本＝1つ目、'custom' はこの対面専用）
  itemSetId: '',
  runePage: null, // この対面専用のルーン（build.js の形）
  itemBlocks: null, // この対面専用のアイテム（[{ title, items: [ID] }]）
  memo: '',
  updatedAt: 0,
  patch: '',
};

export const EMPTY_CHAMP = {
  combos: '', // コンボ
  strengths: '', // 強み
  weaknesses: '', // 弱み
  spikes: '', // 強くなるタイミング
  memo: '',
  runeSets: [], // [{ id, name, page }]（1つ目が「基本」）
  itemSets: [], // [{ id, name, blocks }]
  updatedAt: 0,
  patch: '',
};

function keyOf(opp, mine) {
  return `${opp}|${mine || '*'}`;
}

function read(key) {
  try {
    const v = JSON.parse(localStorage.getItem(key) || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}
const readAll = () => read(KEY);
const writeAll = (all) => localStorage.setItem(KEY, JSON.stringify(all));
const readChamps = () => read(CHAMP_KEY);
const writeChamps = (all) => localStorage.setItem(CHAMP_KEY, JSON.stringify(all));

export function newId() {
  return `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

// ---------- マッチアップノート ----------
export function getNote(opp, mine) {
  const n = readAll()[keyOf(opp, mine)];
  return n ? { ...EMPTY_NOTE, ...n } : null;
}

export function saveNote(opp, mine, note, patch) {
  const all = readAll();
  all[keyOf(opp, mine)] = { ...EMPTY_NOTE, ...note, opp, mine: mine || '', updatedAt: Date.now(), patch };
  writeAll(all);
  return all[keyOf(opp, mine)];
}

// 何か書いてあるノートかどうか
export function hasContent(n) {
  if (!n) return false;
  if (n.runePage?.keystone || n.runePage?.primary) return true;
  if (Array.isArray(n.itemBlocks) && n.itemBlocks.some((b) => b.items?.length)) return true;
  if (n.runeSetId || n.itemSetId) return true;
  return !!(n.difficulty || n.skills?.length || ['next', 'plan', 'watch', 'runes', 'items', 'memo'].some((k) => (n[k] || '').trim()));
}

export function allNotes() {
  return Object.values(readAll()).filter(hasContent);
}

// ---------- マイチャンプ ----------
export function getChampNote(champ) {
  const n = readChamps()[champ];
  return n ? { ...EMPTY_CHAMP, ...n, champ } : null;
}

export function saveChampNote(champ, data, patch) {
  const all = readChamps();
  all[champ] = { ...EMPTY_CHAMP, ...data, champ, updatedAt: Date.now(), patch };
  writeChamps(all);
  return all[champ];
}

export function hasChampContent(n) {
  if (!n) return false;
  return !!(n.runeSets?.length || n.itemSets?.length || ['combos', 'strengths', 'weaknesses', 'spikes', 'memo'].some((k) => (n[k] || '').trim()));
}

export function allChampNotes() {
  return Object.entries(readChamps())
    .map(([champ, n]) => ({ ...EMPTY_CHAMP, ...n, champ }))
    .filter(hasChampContent);
}

// ---------- バックアップ ----------
export function exportNotes() {
  return JSON.stringify(
    { app: 'lolnote', kind: 'notes', version: 2, exportedAt: new Date().toISOString(), notes: readAll(), mychamps: readChamps() },
    null,
    2,
  );
}

// 読み込み：同じノートは、新しく更新されたほうを残す
export function importNotes(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('ファイルの形が正しくありません（LoL上達ノートで書き出したファイルを選んでください）');
  }
  if (data?.app !== 'lolnote' || data?.kind !== 'notes' || typeof data.notes !== 'object') {
    throw new Error('LoL上達ノートのノートのファイルではありません');
  }
  let added = 0;
  let updated = 0;
  const merge = (all, key, clean) => {
    if (!all[key]) {
      all[key] = clean;
      added++;
    } else if ((clean.updatedAt || 0) > (all[key].updatedAt || 0)) {
      all[key] = clean;
      updated++;
    }
  };

  const all = readAll();
  for (const n of Object.values(data.notes || {})) {
    if (!n || typeof n !== 'object' || typeof n.opp !== 'string') continue;
    const clean = { ...EMPTY_NOTE, opp: n.opp, mine: typeof n.mine === 'string' ? n.mine : '' };
    for (const f of ['next', 'plan', 'watch', 'runes', 'items', 'memo', 'patch', 'runeSetId', 'itemSetId']) clean[f] = str(n[f]);
    clean.skills = Array.isArray(n.skills) ? n.skills.filter((s) => ['P', 'Q', 'W', 'E', 'R'].includes(s)) : [];
    clean.difficulty = Math.max(0, Math.min(5, Number(n.difficulty) || 0));
    clean.runePage = cleanRunePage(n.runePage);
    clean.itemBlocks = cleanItemBlocks(n.itemBlocks);
    clean.updatedAt = Number(n.updatedAt) || 0;
    merge(all, keyOf(clean.opp, clean.mine), clean);
  }
  writeAll(all);

  const champs = readChamps();
  for (const [champ, n] of Object.entries(data.mychamps || {})) {
    if (!n || typeof n !== 'object' || !/^[A-Za-z0-9]{1,30}$/.test(champ)) continue;
    const clean = { ...EMPTY_CHAMP };
    for (const f of ['combos', 'strengths', 'weaknesses', 'spikes', 'memo', 'patch']) clean[f] = str(n[f]);
    clean.runeSets = (Array.isArray(n.runeSets) ? n.runeSets : []).slice(0, 20).map((s) => ({
      id: str(s?.id) || newId(),
      name: str(s?.name).slice(0, 40) || 'ルーン',
      page: cleanRunePage(s?.page),
    }));
    clean.itemSets = (Array.isArray(n.itemSets) ? n.itemSets : []).slice(0, 20).map((s) => ({
      id: str(s?.id) || newId(),
      name: str(s?.name).slice(0, 40) || 'アイテム',
      blocks: cleanItemBlocks(s?.blocks) || [],
    }));
    clean.updatedAt = Number(n.updatedAt) || 0;
    merge(champs, champ, clean);
  }
  writeChamps(champs);
  return { added, updated };
}

// 読み込んだファイルの中身が、決まった形になっているか確かめる
const str = (v) => (typeof v === 'string' ? v : '');
const toId = (v) => (Number.isInteger(Number(v)) && v !== null && v !== '' ? Number(v) : null);
function cleanRunePage(p) {
  if (!p || typeof p !== 'object') return null;
  const arr = (a, len) => {
    const out = (Array.isArray(a) ? a : []).slice(0, len).map(toId);
    while (out.length < len) out.push(null);
    return out;
  };
  return {
    primary: toId(p.primary),
    keystone: toId(p.keystone),
    primaryRunes: arr(p.primaryRunes, 3),
    secondary: toId(p.secondary),
    secondaryRunes: (Array.isArray(p.secondaryRunes) ? p.secondaryRunes : []).map(toId).filter((x) => x != null).slice(0, 2),
    shards: arr(p.shards, 3),
  };
}
function cleanItemBlocks(b) {
  if (!Array.isArray(b)) return null;
  return b.slice(0, 16).map((x) => ({
    title: typeof x?.title === 'string' ? x.title.slice(0, 40) : '枠',
    items: (Array.isArray(x?.items) ? x.items : []).map(String).filter((id) => /^\d{1,7}$/.test(id)).slice(0, 30),
    ...(x?.kind === 'core' ? { kind: 'core' } : {}), // 1コア・2コア…の枠
  }));
}
