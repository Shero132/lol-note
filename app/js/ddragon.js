// Data Dragon（Riot が配っているチャンピオンの名前・画像などのデータ）を使う。
// 登録なしで使える。最新バージョンの番号と、日本語のチャンピオン一覧をブラウザに覚えておく。

const BASE = 'https://ddragon.leagueoflegends.com';
const CACHE_KEY = 'lolnote.ddragon';
const CACHE_HOURS = 12;

let state = { version: '15.1.1', champs: {} }; // champs: 英語ID → { id, name(日本語), key }
let byLower = {};

export async function initDDragon() {
  const cached = readCache();
  if (cached && Date.now() - cached.savedAt < CACHE_HOURS * 3600 * 1000) {
    setState(cached);
    return state;
  }
  try {
    const versions = await (await fetch(`${BASE}/api/versions.json`)).json();
    const version = versions[0];
    const data = await (await fetch(`${BASE}/cdn/${version}/data/ja_JP/champion.json`)).json();
    const champs = {};
    for (const c of Object.values(data.data)) champs[c.id] = { id: c.id, name: c.name, key: c.key };
    const next = { version, champs, savedAt: Date.now() };
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(next));
    } catch {
      // 保存できなくても使える
    }
    setState(next);
  } catch {
    // ネットにつながらないときは、前に覚えたデータで動かす
    if (cached) setState(cached);
  }
  return state;
}

function readCache() {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
  } catch {
    return null;
  }
}

function setState(s) {
  state = { version: s.version, champs: s.champs || {} };
  byLower = {};
  for (const c of Object.values(state.champs)) byLower[c.id.toLowerCase()] = c;
}

// 試合データのチャンピオン名（英語）から、Data Dragon のデータを探す
function find(champ) {
  return state.champs[champ] || byLower[String(champ).toLowerCase()] || null;
}

export function champName(champ) {
  return find(champ)?.name || champ || '？';
}

export function champIcon(champ) {
  const id = find(champ)?.id || champ;
  return `${BASE}/cdn/${state.version}/img/champion/${id}.png`;
}

// サモナーズリフトの全体マップの画像
export function mapImage() {
  return `${BASE}/cdn/${state.version}/img/map/map11.png`;
}

export function ddragonVersion() {
  return state.version;
}
