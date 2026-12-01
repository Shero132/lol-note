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

// 「16.23.1」→「16.23」（パッチの番号）
export function currentPatch() {
  return state.version.split('.').slice(0, 2).join('.');
}

// 検索用のチャンピオン一覧（英語ID と日本語名）
export function championList() {
  return Object.values(state.champs).sort((a, b) => a.name.localeCompare(b.name, 'ja'));
}

export function champId(champ) {
  return find(champ)?.id || champ;
}

// チャンピオンのくわしいデータ（スキル・CD・説明・相手として戦うときのヒント）
const detailCache = new Map();
export async function loadChampion(champ) {
  const id = champId(champ);
  if (detailCache.has(id)) return detailCache.get(id);
  const p = fetch(`${BASE}/cdn/${state.version}/data/ja_JP/champion/${id}.json`)
    .then((r) => {
      if (!r.ok) throw new Error('チャンピオンのデータを取れませんでした');
      return r.json();
    })
    .then((json) => {
      const c = json.data[id] || Object.values(json.data)[0];
      const keys = ['Q', 'W', 'E', 'R'];
      return {
        id: c.id,
        name: c.name,
        title: c.title,
        enemytips: c.enemytips || [],
        skills: [
          {
            key: 'P',
            label: 'パッシブ',
            name: c.passive.name,
            description: cleanText(c.passive.description),
            cooldown: '',
            icon: `${BASE}/cdn/${state.version}/img/passive/${c.passive.image.full}`,
          },
          ...c.spells.map((s, i) => ({
            key: keys[i],
            label: keys[i],
            name: s.name,
            description: cleanText(s.description),
            cooldown: s.cooldownBurn && s.cooldownBurn !== '0' ? s.cooldownBurn : '',
            cost: s.costBurn && s.costBurn !== '0' ? `${s.costBurn}` : '',
            range: s.rangeBurn && !['0', '25000', 'self'].includes(s.rangeBurn) ? s.rangeBurn : '',
            icon: `${BASE}/cdn/${state.version}/img/spell/${s.image.full}`,
          })),
        ],
      };
    });
  detailCache.set(id, p);
  p.catch(() => detailCache.delete(id));
  return p;
}

// 説明文に入っている <br> や色付けのタグを取り除いて、ただの文章にする
function cleanText(html) {
  const withBreaks = String(html || '').replace(/<br\s*\/?>/gi, '\n');
  const doc = new DOMParser().parseFromString(withBreaks, 'text/html');
  return (doc.body.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
}
