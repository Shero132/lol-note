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

// 検索用に文字のゆれをそろえる（全角/半角、ひらがな→カタカナ、記号や空白を無視）
export function normalizeText(s) {
  return String(s || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))
    .replace(/[\s・＝=＆&'’.ー-]/g, '');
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

// ---------- ルーン ----------
// シャード（ステータスのかけら）は runesReforged.json に入っていないので、ここで決めておく
const SHARD_ICON = (f) => `${BASE}/cdn/img/perk-images/StatMods/${f}.png`;
const SHARD = {
  5008: { name: 'アダプティブフォース', icon: SHARD_ICON('StatModsAdaptiveForceIcon') },
  5005: { name: '攻撃速度', icon: SHARD_ICON('StatModsAttackSpeedIcon') },
  5007: { name: 'スキルヘイスト', icon: SHARD_ICON('StatModsCDRScalingIcon') },
  5010: { name: '移動速度', icon: SHARD_ICON('StatModsMovementSpeedIcon') },
  5001: { name: '体力（レベルで増える）', icon: SHARD_ICON('StatModsHealthScalingIcon') },
  5011: { name: '体力', icon: SHARD_ICON('StatModsHealthPlusIcon') },
  5013: { name: '行動妨害耐性・スロウ耐性', icon: SHARD_ICON('StatModsTenacityIcon') },
};
export const SHARD_ROWS = [
  { label: '攻撃', ids: [5008, 5005, 5007] },
  { label: 'フレックス', ids: [5008, 5010, 5001] },
  { label: '防御', ids: [5011, 5013, 5001] },
];
export function shardInfo(id) {
  return SHARD[id] || null;
}

let runesPromise = null;
export function loadRunes() {
  if (!runesPromise) {
    runesPromise = fetch(`${BASE}/cdn/${state.version}/data/ja_JP/runesReforged.json`)
      .then((r) => {
        if (!r.ok) throw new Error('ルーンのデータを取れませんでした');
        return r.json();
      })
      .then((trees) => {
        const byId = new Map();
        const list = trees.map((t) => ({
          id: t.id,
          name: t.name,
          icon: `${BASE}/cdn/img/${t.icon}`,
          rows: t.slots.map((s) =>
            s.runes.map((r) => {
              const rune = { id: r.id, name: r.name, icon: `${BASE}/cdn/img/${r.icon}`, desc: cleanText(r.shortDesc), tree: t.id };
              byId.set(r.id, rune);
              return rune;
            }),
          ),
        }));
        const treeById = new Map(list.map((t) => [t.id, t]));
        return { trees: list, rune: (id) => byId.get(id) || null, tree: (id) => treeById.get(id) || null };
      });
    runesPromise.catch(() => (runesPromise = null));
  }
  return runesPromise;
}

// ---------- アイテム ----------
export const ITEM_CATEGORIES = [
  { key: 'all', name: 'すべて' },
  { key: 'starter', name: 'スタート' },
  { key: 'boots', name: 'ブーツ' },
  { key: 'fighter', name: 'ファイター' },
  { key: 'tank', name: 'タンク' },
  { key: 'assassin', name: 'アサシン' },
  { key: 'mage', name: 'メイジ' },
  { key: 'marksman', name: 'マークスマン' },
  { key: 'support', name: 'サポート' },
  { key: 'component', name: '素材' },
  { key: 'consumable', name: '消耗品・ワード' },
];

// 完成アイテムの役割（ゲーム内のショップと同じ考え方。1つのアイテムが複数の役割に入ることもある）
// Riot のデータには役割の情報がないので、パッチ 16.23 時点のアイテムを手で割り当てている。
// ここにない新しいアイテムは guessRoles() で性能から推測する。
const F = 'fighter', T = 'tank', A = 'assassin', M = 'mage', K = 'marksman', S = 'support';
const ITEM_ROLES = {
  2065: [S], 2501: [F], 2502: [T], 2503: [M], 2504: [T, F], 2510: [F, M], 2512: [K], 2517: [F], 2520: [A], 2522: [M],
  2523: [K], 2524: [S, T], 2525: [T, F], 3003: [M], 3004: [K, F], 3026: [F, K], 3031: [K], 3032: [K], 3033: [K], 3036: [K],
  3041: [M], 3046: [K], 3050: [S, T], 3053: [F], 3065: [T, F], 3068: [T], 3071: [F], 3072: [K], 3073: [F], 3074: [F],
  3075: [T], 3078: [F], 3083: [T], 3084: [T], 3085: [K], 3087: [K], 3089: [M], 3091: [F, K], 3094: [K], 3095: [K],
  3100: [M, A], 3102: [M], 3107: [S], 3109: [S, T], 3110: [T], 3115: [M], 3116: [M], 3118: [M], 3119: [T, F], 3124: [K, F],
  3135: [M], 3137: [M], 3139: [K], 3142: [A], 3143: [T], 3146: [M, A], 3152: [M, A], 3153: [K, F], 3156: [F, A], 3157: [M],
  3161: [F], 3165: [M], 3179: [A], 3181: [F], 3190: [S, T], 3222: [S], 3302: [K, F], 3504: [S], 3508: [K], 3742: [T, F],
  3748: [F, T], 3814: [A], 4005: [S], 4401: [T], 4628: [M], 4629: [M], 4633: [M, F], 4645: [M], 4646: [M], 6333: [F],
  6609: [F], 6610: [F], 6616: [S], 6617: [S], 6620: [S], 6621: [S], 6631: [F], 6653: [M], 6655: [M], 6657: [M],
  6662: [T, F], 6664: [T], 6665: [T], 6672: [K], 6673: [K], 6675: [K], 6676: [K], 6692: [F, A], 6694: [F, A], 6695: [A],
  6696: [A, F], 6697: [A], 6698: [A, F], 6699: [A], 8010: [M], 8020: [T],
};

function guessRoles(x) {
  const t = new Set(x.tags || []);
  if (t.has('GoldPer') || (t.has('ManaRegen') && !t.has('Damage') && !t.has('CriticalStrike'))) return [S];
  if (t.has('CriticalStrike')) return [K];
  if (t.has('SpellDamage')) return [M];
  if (t.has('ArmorPenetration') && !t.has('Health')) return [A];
  if (t.has('Damage') || t.has('AttackSpeed')) return [F];
  return [T];
}

let itemsPromise = null;
export function loadItems() {
  if (!itemsPromise) {
    itemsPromise = fetch(`${BASE}/cdn/${state.version}/data/ja_JP/item.json`)
      .then((r) => {
        if (!r.ok) throw new Error('アイテムのデータを取れませんでした');
        return r.json();
      })
      .then((json) => {
        const byId = new Map();
        const byName = new Map();
        // サモナーズリフトで買えるもの。同じ名前が別IDで重なっているもの（別モード用）は小さいIDを残す
        const entries = Object.entries(json.data).sort((a, b) => Number(a[0]) - Number(b[0]));
        for (const [id, x] of entries) {
          const item = {
            id,
            name: x.name,
            gold: x.gold?.total ?? 0,
            icon: `${BASE}/cdn/${state.version}/img/item/${x.image?.full || `${id}.png`}`,
            plaintext: x.plaintext || '',
            desc: cleanText(x.description).slice(0, 400),
            cats: itemCategories(id, x, json.data),
            // 検索用：名前と、Riot が用意している読みがな・あだ名（例：ぶらくり、あかぽ）
            search: normalizeText(`${x.name};${x.colloq || ''}`),
          };
          byId.set(id, item); // 一覧に出さないアイテムも、名前や画像を出すために覚えておく
          const usable =
            x.maps?.['11'] && x.gold?.purchasable && !x.hideFromAll && x.inStore !== false && !x.requiredChampion && !x.requiredAlly &&
            id.length <= 4 && // 6桁のIDは別モード用の複製
            !ARAM_ONLY.has(id);
          if (usable && !byName.has(x.name)) byName.set(x.name, item);
        }
        const list = [...byName.values()].sort((a, b) => a.gold - b.gold || a.name.localeCompare(b.name, 'ja'));
        return { list, item: (id) => byId.get(String(id)) || null };
      });
    itemsPromise.catch(() => (itemsPromise = null));
  }
  return itemsPromise;
}

// データ上はサモナーズリフトでも使えることになっているが、実際は ARAM 用のスタートアイテム
const ARAM_ONLY = new Set(['2051', '3112', '3177', '3184']);

// アイテムの分類（複数に入ることがある）。all は item.json の全アイテム（素材がブーツかを調べるのに使う）
function itemCategories(id, x, all) {
  const tags = x.tags || [];
  const from = x.from || [];
  const into = x.into || [];
  if (tags.includes('Consumable') || tags.includes('Trinket')) return ['consumable'];
  // ブーツ：ブーツの印があるもの、またはブーツから進化するもの（ガンメタルブーツなど、印が付いていないものがある）
  if (tags.includes('Boots') || from.some((f) => (all[f]?.tags || []).includes('Boots'))) return ['boots'];
  // サポートアイテム（ワールドアトラスと、その進化先）
  if (tags.includes('GoldPer') && tags.includes('Vision')) return from.length ? ['support'] : ['starter', 'support'];
  // スタート：レーン・ジャングル用で、素材から作らず、ほとんど上位アイテムにならないもの（ドラン系・ダークシール・ジャングルの幼体など）
  if ((tags.includes('Lane') || tags.includes('Jungle')) && !from.length && into.length <= 1) return ['starter'];
  // 完成アイテム：それ以上進化しないもの（メジャイのように安いものも含む）
  if (!into.length && (from.length || (x.gold?.total ?? 0) >= 2000)) return [...(ITEM_ROLES[id] || guessRoles(x))];
  return ['component'];
}

// 説明文に入っている <br> や色付けのタグを取り除いて、ただの文章にする
function cleanText(html) {
  const withBreaks = String(html || '').replace(/<br\s*\/?>/gi, '\n');
  const doc = new DOMParser().parseFromString(withBreaks, 'text/html');
  return (doc.body.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
}
