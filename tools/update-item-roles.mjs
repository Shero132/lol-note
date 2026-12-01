// 完成アイテムの役割（ファイター・タンクなど）を、ゲーム内ショップと同じにするための表を作る。
//
// Riot 公式の Data Dragon には役割の情報がないので、ゲームのファイルを公開している
// CommunityDragon（有志のプロジェクト）のアイテムデータから `mItemAttributes` を読む。
//   1 = ファイター、2 = マークスマン、4 = アサシン、8 = タンク、16 = メイジ、32 = サポート
//
// 使い方（パッチが変わって新しいアイテムが出たら）：
//   node tools/update-item-roles.mjs
// → app/js/item-roles.js を作り直す

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'app', 'js', 'item-roles.js');
const ROLE_BITS = [
  [1, 'fighter'],
  [2, 'marksman'],
  [4, 'assassin'],
  [8, 'tank'],
  [16, 'mage'],
  [32, 'support'],
];

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} を取れませんでした（${res.status}）`);
  return res.json();
}

const versions = await getJson('https://ddragon.leagueoflegends.com/api/versions.json');
const ddVersion = versions[0];
const dd = (await getJson(`https://ddragon.leagueoflegends.com/cdn/${ddVersion}/data/en_US/item.json`)).data;
const meta = await getJson('https://raw.communitydragon.org/latest/content-metadata.json').catch(() => ({}));
console.log(`Data Dragon: ${ddVersion} / CommunityDragon: ${meta.version || '不明'}`);
const bin = await getJson('https://raw.communitydragon.org/latest/game/items.cdtb.bin.json');

const roles = {};
let missing = 0;
for (const [id, x] of Object.entries(dd)) {
  // サモナーズリフトで買えて、それ以上進化しないアイテム（完成アイテム・ブーツ・スタートなど）
  if (!x.maps?.['11'] || !x.gold?.purchasable || x.hideFromAll || (x.into || []).length || id.length > 4) continue;
  const entry = bin[`Items/${id}`];
  if (!entry) {
    missing++;
    continue;
  }
  const set = new Set();
  for (const v of [].concat(entry.mItemAttributes || [])) {
    for (const [bit, role] of ROLE_BITS) if (Number(v) & bit) set.add(role);
  }
  if (set.size) roles[id] = ROLE_BITS.map(([, r]) => r).filter((r) => set.has(r));
}

const patch = ddVersion.split('.').slice(0, 2).join('.');
const body = Object.entries(roles)
  .sort((a, b) => Number(a[0]) - Number(b[0]))
  .map(([id, r]) => `  ${id}: [${r.map((x) => `'${x}'`).join(', ')}],`)
  .join('\n');
fs.writeFileSync(
  OUT,
  `// 自動で作ったファイル（tools/update-item-roles.mjs）。手で直さない。
// アイテムの役割（ゲーム内ショップと同じ）。出典：CommunityDragon のゲームデータ（mItemAttributes）
export const ITEM_ROLES_PATCH = '${patch}';
export const ITEM_ROLES = {
${body}
};
`,
);
console.log(`${Object.keys(roles).length}個のアイテムの役割を書き出しました → ${path.relative(process.cwd(), OUT)}（ゲームデータに無かったもの：${missing}個）`);
