// マッチアップノートの保存（このPCのブラウザの localStorage）
// ノート1つ ＝「相手チャンピオン」×「自分のチャンピオン（または共通）」
// 手で書いた大事なデータなので、ファイルへの書き出し・読み込み（バックアップ）もできるようにする。

const KEY = 'lolnote.notes';

export const EMPTY_NOTE = {
  difficulty: 0, // 1〜5（0は未設定）
  next: '', // 次に意識すること
  plan: '', // 序盤の方針
  watch: '', // 気をつけること
  skills: [], // 注意するスキル（'P','Q','W','E','R'）
  runes: '', // ルーンのメモ
  items: '', // アイテムのメモ
  runePage: null, // アイコンで組んだルーン（build.js の形）
  itemBlocks: null, // アイコンで組んだアイテム（[{ title, items: [ID] }]）
  memo: '',
  updatedAt: 0,
  patch: '',
};

function keyOf(opp, mine) {
  return `${opp}|${mine || '*'}`;
}

function readAll() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

function writeAll(all) {
  localStorage.setItem(KEY, JSON.stringify(all));
}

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

export function deleteNote(opp, mine) {
  const all = readAll();
  delete all[keyOf(opp, mine)];
  writeAll(all);
}

// 何か書いてあるノートかどうか
export function hasContent(n) {
  if (!n) return false;
  if (n.runePage?.keystone || n.runePage?.primary) return true;
  if (Array.isArray(n.itemBlocks) && n.itemBlocks.some((b) => b.items?.length)) return true;
  return !!(n.difficulty || n.skills?.length || ['next', 'plan', 'watch', 'runes', 'items', 'memo'].some((k) => (n[k] || '').trim()));
}

export function allNotes() {
  return Object.values(readAll()).filter(hasContent);
}

// ---------- バックアップ ----------
export function exportNotes() {
  return JSON.stringify({ app: 'lolnote', kind: 'notes', version: 1, exportedAt: new Date().toISOString(), notes: readAll() }, null, 2);
}

// 読み込み：同じ相手・自分のノートは、新しく更新されたほうを残す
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
  const all = readAll();
  let added = 0;
  let updated = 0;
  for (const n of Object.values(data.notes)) {
    if (!n || typeof n !== 'object' || typeof n.opp !== 'string') continue;
    const clean = { ...EMPTY_NOTE };
    for (const f of Object.keys(EMPTY_NOTE)) if (n[f] != null) clean[f] = n[f];
    clean.opp = n.opp;
    clean.mine = typeof n.mine === 'string' ? n.mine : '';
    clean.skills = Array.isArray(n.skills) ? n.skills.filter((s) => ['P', 'Q', 'W', 'E', 'R'].includes(s)) : [];
    clean.difficulty = Math.max(0, Math.min(5, Number(n.difficulty) || 0));
    clean.runePage = cleanRunePage(n.runePage);
    clean.itemBlocks = cleanItemBlocks(n.itemBlocks);
    for (const f of ['next', 'plan', 'watch', 'runes', 'items', 'memo', 'patch']) clean[f] = typeof clean[f] === 'string' ? clean[f] : '';
    const key = keyOf(clean.opp, clean.mine);
    if (!all[key]) {
      all[key] = clean;
      added++;
    } else if ((clean.updatedAt || 0) > (all[key].updatedAt || 0)) {
      all[key] = clean;
      updated++;
    }
  }
  writeAll(all);
  return { added, updated };
}

// 読み込んだファイルの中身が、決まった形になっているか確かめる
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
  return b.slice(0, 12).map((x) => ({
    title: typeof x?.title === 'string' ? x.title.slice(0, 40) : '枠',
    items: (Array.isArray(x?.items) ? x.items : []).map(String).filter((id) => /^\d{1,7}$/.test(id)).slice(0, 30),
  }));
}
