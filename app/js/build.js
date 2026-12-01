// ルーンとアイテムを、ゲーム内のようにアイコンで組み立てる画面（ダイアログ）と、組んだものの表示
//
// ルーンの形：{ primary, keystone, primaryRunes: [1段目, 2段目, 3段目], secondary, secondaryRunes: [2つ], shards: [攻撃, フレックス, 防御] }
// アイテムの形：[{ title: 'スタート', items: ['1054', '2003'] }, { title: '1コア', kind: 'core', items: [候補…] }, ...]

import { loadRunes, loadItems, SHARD_ROWS, shardInfo, ITEM_CATEGORIES, normalizeText } from './ddragon.js';
import { showTip, hideTip } from './charts.js';

const $ = (id) => document.getElementById(id);

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v);
  }
  for (const c of children) if (c) el.append(c);
  return el;
}

// マウスを乗せる・キーボードで選んだときに説明を出す
function withTip(el, title, rows) {
  const show = (e) => {
    const r = el.getBoundingClientRect();
    showTip(e.clientX != null ? e : { clientX: r.right, clientY: r.top }, title, rows);
  };
  el.addEventListener('pointermove', show);
  el.addEventListener('focus', show);
  el.addEventListener('pointerleave', hideTip);
  el.addEventListener('blur', hideTip);
  return el;
}

function iconImg(src, size, cls = '') {
  // ダイアログの中では「後で読み込む」がうまく働かないことがあるので、すぐ読み込む
  return h('img', { src, alt: '', width: size, height: size, class: cls, draggable: 'false' });
}

export const EMPTY_RUNES = { primary: null, keystone: null, primaryRunes: [null, null, null], secondary: null, secondaryRunes: [], shards: [null, null, null] };
export const DEFAULT_BLOCKS = () => [
  { title: 'スタート', items: [] },
  { title: '1コア', kind: 'core', items: [] },
  { title: '2コア', kind: 'core', items: [] },
  { title: '3コア', kind: 'core', items: [] },
  { title: '状況に応じて', items: [] },
];

export function hasRunes(p) {
  return !!(p && (p.keystone || p.primary));
}
export function hasItems(b) {
  return Array.isArray(b) && b.some((x) => x.items?.length);
}

// =====================================================================
// ルーンを組む
// =====================================================================
let runeState = null;
let runeOnSave = null;
let runePrev = null;

function ensureRuneDialog() {
  if ($('rune-dialog')) return;
  const dlg = h('dialog', { id: 'rune-dialog', class: 'editor' },
    h('div', { class: 'editor-head' }, h('h3', { text: 'ルーンを組む' }), h('span', { id: 'rd-for', class: 'muted' })),
    h('p', { id: 'rd-msg', class: 'note' }),
    h('div', { class: 'rune-grid' },
      h('div', { class: 'rune-col' },
        h('div', { class: 'label', text: 'メイン' }),
        h('div', { id: 'rd-primary-trees', class: 'tree-row' }),
        h('div', { id: 'rd-primary-rows' })),
      h('div', { class: 'rune-col' },
        h('div', { class: 'label', text: 'サブ（2つ選ぶ）' }),
        h('div', { id: 'rd-secondary-trees', class: 'tree-row' }),
        h('div', { id: 'rd-secondary-rows' }),
        h('div', { class: 'label shard-label', text: 'ステータス' }),
        h('div', { id: 'rd-shards' }))),
    h('div', { class: 'editor-foot' },
      h('button', { id: 'rd-prev', type: 'button', text: '前に組んだルーンを読み込む' }),
      h('button', { id: 'rd-clear', type: 'button', text: '全部外す' }),
      h('span', { class: 'grow' }),
      h('button', { id: 'rd-cancel', type: 'button', text: 'キャンセル' }),
      h('button', { id: 'rd-save', type: 'button', class: 'primary', text: '保存' })));
  document.body.appendChild(dlg);
  $('rd-cancel').addEventListener('click', () => dlg.close());
  $('rd-save').addEventListener('click', () => {
    runeOnSave?.(structuredClone(runeState));
    dlg.close();
  });
  $('rd-clear').addEventListener('click', () => {
    runeState = structuredClone(EMPTY_RUNES);
    drawRunes();
  });
  $('rd-prev').addEventListener('click', () => {
    if (!runePrev) return;
    runeState = { ...structuredClone(EMPTY_RUNES), ...structuredClone(runePrev) };
    drawRunes();
  });
  dlg.addEventListener('close', hideTip);
}

export async function openRuneEditor({ page, forText, previous, onSave }) {
  ensureRuneDialog();
  runeState = { ...structuredClone(EMPTY_RUNES), ...structuredClone(page || {}) };
  runeOnSave = onSave;
  runePrev = previous || null;
  $('rd-for').textContent = forText || '';
  $('rd-prev').disabled = !runePrev;
  $('rd-msg').textContent = '読み込んでいます…';
  $('rune-dialog').showModal();
  try {
    await loadRunes();
    $('rd-msg').textContent = 'アイコンを押して選びます。もう一度押すと外れます。';
    drawRunes();
  } catch (e) {
    $('rd-msg').textContent = e.message;
  }
}

async function drawRunes() {
  const R = await loadRunes();
  const s = runeState;

  // 系統のボタン
  const treeButtons = (boxId, exclude, selected, onPick) => {
    const box = $(boxId);
    box.replaceChildren();
    for (const t of R.trees) {
      if (t.id === exclude) continue;
      const b = h('button', { type: 'button', class: 'tree-btn' + (t.id === selected ? ' on' : selected ? ' dim' : ''), 'aria-pressed': String(t.id === selected), 'aria-label': t.name },
        iconImg(t.icon, 28), h('span', { text: t.name }));
      b.addEventListener('click', () => onPick(t.id));
      box.appendChild(b);
    }
  };

  treeButtons('rd-primary-trees', null, s.primary, (id) => {
    if (s.primary === id) return;
    s.primary = id;
    s.keystone = null;
    s.primaryRunes = [null, null, null];
    if (s.secondary === id) {
      s.secondary = null;
      s.secondaryRunes = [];
    }
    drawRunes();
  });

  // メイン系統の4段（1段目がキーストーン）
  const pBox = $('rd-primary-rows');
  pBox.replaceChildren();
  const pTree = R.tree(s.primary);
  if (!pTree) pBox.appendChild(h('p', { class: 'note', text: '上でメインの系統を選んでください' }));
  else {
    pTree.rows.forEach((row, ri) => {
      const chosen = ri === 0 ? s.keystone : s.primaryRunes[ri - 1];
      const line = h('div', { class: 'rune-row' + (ri === 0 ? ' keystones' : '') });
      for (const r of row) {
        const btn = runeButton(r, ri === 0 ? 48 : 34, chosen, () => {
          if (ri === 0) s.keystone = s.keystone === r.id ? null : r.id;
          else s.primaryRunes[ri - 1] = s.primaryRunes[ri - 1] === r.id ? null : r.id;
          drawRunes();
        });
        line.appendChild(btn);
      }
      pBox.appendChild(line);
    });
  }

  // サブ系統（メインと同じ系統は選べない）
  treeButtons('rd-secondary-trees', s.primary, s.secondary, (id) => {
    if (s.secondary === id) return;
    s.secondary = id;
    s.secondaryRunes = [];
    drawRunes();
  });
  const sBox = $('rd-secondary-rows');
  sBox.replaceChildren();
  const sTree = R.tree(s.secondary);
  if (!sTree) sBox.appendChild(h('p', { class: 'note', text: '上でサブの系統を選んでください' }));
  else {
    sTree.rows.slice(1).forEach((row) => {
      const chosen = row.find((r) => s.secondaryRunes.includes(r.id))?.id || null;
      const line = h('div', { class: 'rune-row' });
      for (const r of row) {
        line.appendChild(runeButton(r, 30, chosen, () => {
          if (s.secondaryRunes.includes(r.id)) {
            s.secondaryRunes = s.secondaryRunes.filter((x) => x !== r.id);
          } else {
            // 同じ段のルーンは1つだけ。3つ目を選んだら、先に選んだほうを外す
            const rowIds = row.map((x) => x.id);
            s.secondaryRunes = s.secondaryRunes.filter((x) => !rowIds.includes(x));
            if (s.secondaryRunes.length >= 2) s.secondaryRunes.shift();
            s.secondaryRunes.push(r.id);
          }
          drawRunes();
        }));
      }
      sBox.appendChild(line);
    });
  }

  // シャード
  const shBox = $('rd-shards');
  shBox.replaceChildren();
  SHARD_ROWS.forEach((row, ri) => {
    const line = h('div', { class: 'rune-row shards' }, h('span', { class: 'shard-row-label', text: row.label }));
    for (const id of row.ids) {
      const info = shardInfo(id);
      const on = s.shards[ri] === id;
      const b = h('button', { type: 'button', class: 'rune-btn shard' + (on ? ' on' : s.shards[ri] ? ' dim' : ''), 'aria-pressed': String(on), 'aria-label': info.name },
        iconImg(info.icon, 24));
      withTip(b, info.name, []);
      b.addEventListener('click', () => {
        s.shards[ri] = on ? null : id;
        drawRunes();
      });
      line.appendChild(b);
    }
    shBox.appendChild(line);
  });
}

function runeButton(r, size, chosen, onClick) {
  const on = chosen === r.id;
  const b = h('button', { type: 'button', class: 'rune-btn' + (on ? ' on' : chosen ? ' dim' : ''), 'aria-pressed': String(on), 'aria-label': r.name },
    iconImg(r.icon, size));
  withTip(b, r.name, [{ label: r.desc, wrap: true }]);
  b.addEventListener('click', onClick);
  return b;
}

// 組んだルーンの表示（小さく1行で）
export async function renderRuneSummary(box, page, { compact = false } = {}) {
  box.replaceChildren();
  if (!hasRunes(page)) {
    box.appendChild(h('span', { class: 'muted small', text: 'まだ組んでいません' }));
    return;
  }
  let R;
  try {
    R = await loadRunes();
  } catch {
    box.appendChild(h('span', { class: 'muted small', text: 'ルーンのデータを読み込めませんでした' }));
    return;
  }
  box.replaceChildren();
  const wrap = h('div', { class: 'rune-sum' + (compact ? ' compact' : '') });
  const add = (r, size, cls = '') => {
    if (!r) return;
    const el = h('span', { class: `rs-icon ${cls}`, tabindex: '0' }, iconImg(r.icon, size));
    withTip(el, r.name, r.desc ? [{ label: r.desc, wrap: true }] : []);
    wrap.appendChild(el);
  };
  const ks = R.rune(page.keystone);
  add(ks, compact ? 34 : 40, 'keystone');
  if (!compact) for (const id of page.primaryRunes || []) add(R.rune(id), 26);
  const sec = R.tree(page.secondary);
  if (sec) {
    wrap.appendChild(h('span', { class: 'rs-sep' }));
    add({ name: `サブ：${sec.name}`, icon: sec.icon }, compact ? 20 : 22, 'tree');
    if (!compact) for (const id of page.secondaryRunes || []) add(R.rune(id), 26);
  }
  if (!compact && (page.shards || []).some(Boolean)) {
    wrap.appendChild(h('span', { class: 'rs-sep' }));
    for (const id of page.shards) {
      const info = shardInfo(id);
      if (info) add({ name: info.name, icon: info.icon }, 18, 'shard');
    }
  }
  box.appendChild(wrap);
  if (compact) {
    const names = [ks?.name, sec ? `サブ ${sec.name}` : ''].filter(Boolean).join(' ／ ');
    box.appendChild(h('div', { class: 'small', text: names }));
  }
}

// =====================================================================
// アイテムを組む
// - ふつうの枠（スタート・状況に応じて など）：名前を自由に変えられる
// - コアの枠（1コア・2コア・3コア…）：順番つき。1つの枠に「候補」を複数入れられる（左ほど優先）
// =====================================================================
let itemState = null;
let itemOnSave = null;
let itemPrev = null;
let activeBlock = 0;
let itemCat = 'all';
let dragData = null;

const isCore = (b) => b?.kind === 'core';

// コアの番号を振り直す（1コア、2コア…）
function renumberCores(blocks) {
  let n = 0;
  for (const b of blocks) if (isCore(b)) b.title = `${++n}コア`;
  return blocks;
}

// 前の版の形（「コア」という1つの枠に順番に並べていた）を、1コア・2コア…に分けて引き継ぐ
export function normalizeBlocks(blocks) {
  if (!Array.isArray(blocks) || !blocks.length) return DEFAULT_BLOCKS();
  const out = structuredClone(blocks).map((b) => ({ title: b.title || '枠', items: [...(b.items || [])], ...(isCore(b) ? { kind: 'core' } : {}) }));
  if (!out.some(isCore)) {
    const i = out.findIndex((b) => b.title.trim() === 'コア');
    if (i >= 0) {
      const old = out[i].items;
      const cores = (old.length ? old : [null, null, null]).map((id) => ({ title: '', kind: 'core', items: id ? [id] : [] }));
      out.splice(i, 1, ...cores);
    }
  }
  return renumberCores(out);
}

function ensureItemDialog() {
  if ($('item-dialog')) return;
  const dlg = h('dialog', { id: 'item-dialog', class: 'editor wide' },
    h('div', { class: 'editor-head' }, h('h3', { text: 'アイテムを組む' }), h('span', { id: 'id-for', class: 'muted' })),
    h('p', { class: 'note', text: '枠を選んでから、下の一覧のアイテムを押すと追加されます。枠の中のアイテムは、押すと外れ、ドラッグで並べ替え・別の枠へ移動できます。コアの枠には候補を複数入れられます（左ほど優先）。' }),
    h('div', { id: 'id-blocks', class: 'blocks' }),
    h('div', { class: 'add-row' },
      h('button', { id: 'id-add-core', type: 'button', class: 'small-btn', text: '＋ コアを追加' }),
      h('button', { id: 'id-add-block', type: 'button', class: 'small-btn', text: '＋ 枠を追加' })),
    h('div', { class: 'catalog' },
      h('div', { class: 'catalog-head' },
        h('input', { id: 'id-q', type: 'search', placeholder: '検索（ひらがな・あだ名OK）', autocomplete: 'off', 'aria-label': 'アイテムを検索' }),
        h('div', { id: 'id-cats', class: 'segs small', role: 'group', 'aria-label': 'アイテムの種類' })),
      h('div', { id: 'id-list', class: 'item-grid' })),
    h('div', { class: 'editor-foot' },
      h('button', { id: 'id-prev', type: 'button', text: '前に組んだアイテムを読み込む' }),
      h('button', { id: 'id-clear', type: 'button', text: '全部外す' }),
      h('span', { class: 'grow' }),
      h('button', { id: 'id-cancel', type: 'button', text: 'キャンセル' }),
      h('button', { id: 'id-save', type: 'button', class: 'primary', text: '保存' })));
  document.body.appendChild(dlg);
  $('id-cancel').addEventListener('click', () => dlg.close());
  $('id-save').addEventListener('click', () => {
    // 名前が空のふつうの枠は「枠」にしておく
    const out = renumberCores(itemState.map((b) => ({ title: b.title.trim() || '枠', items: [...b.items], ...(isCore(b) ? { kind: 'core' } : {}) })));
    itemOnSave?.(out);
    dlg.close();
  });
  $('id-clear').addEventListener('click', () => {
    itemState.forEach((b) => (b.items = []));
    drawBlocks();
  });
  $('id-prev').addEventListener('click', () => {
    if (!itemPrev) return;
    itemState = normalizeBlocks(itemPrev);
    activeBlock = 0;
    drawBlocks();
  });
  $('id-add-core').addEventListener('click', () => {
    // 最後のコアのすぐ後ろに足す（コアがなければ最初のふつうの枠の後ろ）
    let at = itemState.map(isCore).lastIndexOf(true) + 1;
    if (at === 0) at = Math.min(1, itemState.length);
    itemState.splice(at, 0, { title: '', kind: 'core', items: [] });
    renumberCores(itemState);
    activeBlock = at;
    drawBlocks();
  });
  $('id-add-block').addEventListener('click', () => {
    itemState.push({ title: `枠${itemState.filter((b) => !isCore(b)).length + 1}`, items: [] });
    activeBlock = itemState.length - 1;
    drawBlocks();
  });
  $('id-q').addEventListener('input', drawCatalog);
  dlg.addEventListener('close', hideTip);

  const cats = $('id-cats');
  for (const c of ITEM_CATEGORIES) {
    const b = h('button', { type: 'button', class: 'seg', 'data-cat': c.key, text: c.name });
    b.addEventListener('click', () => {
      itemCat = c.key;
      drawCatalog();
    });
    cats.appendChild(b);
  }
}

export async function openItemEditor({ blocks, forText, previous, onSave }) {
  ensureItemDialog();
  itemState = normalizeBlocks(blocks);
  itemOnSave = onSave;
  itemPrev = previous || null;
  activeBlock = 0;
  $('id-for').textContent = forText || '';
  $('id-prev').disabled = !itemPrev;
  $('id-q').value = '';
  $('id-list').replaceChildren(h('p', { class: 'note', text: '読み込んでいます…' }));
  $('item-dialog').showModal();
  try {
    await loadItems();
    drawBlocks();
    drawCatalog();
  } catch (e) {
    $('id-list').replaceChildren(h('p', { class: 'note', text: e.message }));
  }
}

function itemTipRows(it) {
  return [{ value: `${it.gold.toLocaleString()}G`, label: it.plaintext }, { label: it.desc, wrap: true }];
}

async function drawBlocks() {
  const I = await loadItems();
  const box = $('id-blocks');
  box.replaceChildren();
  let coreRow = null; // 続いているコアの枠は、横に並べる
  itemState.forEach((block, bi) => {
    const card = drawBlock(I, block, bi);
    if (isCore(block)) {
      if (!coreRow) {
        coreRow = h('div', { class: 'core-row' }, h('div', { class: 'core-row-label', text: 'コア（順番）' }));
        box.appendChild(coreRow);
      } else {
        coreRow.appendChild(h('span', { class: 'core-arrow', text: '→' }));
      }
      coreRow.appendChild(card);
    } else {
      coreRow = null;
      box.appendChild(card);
    }
  });
}

function drawBlock(I, block, bi) {
  const core = isCore(block);
  const head = h('div', { class: 'block-head' });
  if (core) {
    head.appendChild(h('span', { class: 'core-title', text: block.title }));
  } else {
    const title = h('input', { class: 'block-title', type: 'text', value: block.title, 'aria-label': '枠の名前' });
    title.addEventListener('input', () => (block.title = title.value));
    title.addEventListener('focus', () => setActive(bi));
    head.appendChild(title);
  }
  const del = h('button', { type: 'button', class: 'block-del', title: 'この枠を消す', 'aria-label': `${block.title}の枠を消す`, text: '✕' });
  del.addEventListener('click', (e) => {
    e.stopPropagation();
    if (block.items.length && !confirm(`「${block.title}」の枠を消しますか？（中のアイテムも外れます）`)) return;
    itemState.splice(bi, 1);
    if (!itemState.length) itemState.push({ title: '枠1', items: [] });
    renumberCores(itemState);
    activeBlock = Math.min(activeBlock, itemState.length - 1);
    drawBlocks();
  });
  head.appendChild(del);

  const zone = h('div', { class: 'block-items' });
  block.items.forEach((id, ii) => {
    const it = I.item(id);
    const el = h('button', { type: 'button', class: 'bi', draggable: 'true', 'aria-label': `${it?.name || id}（押すと外れます）` },
      it ? iconImg(it.icon, 40) : h('span', { class: 'bi-missing', text: '?' }));
    const extra = core && block.items.length > 1 ? [{ label: `候補 ${ii + 1}番目（左ほど優先）`, wrap: true }] : [];
    withTip(el, it ? it.name : '今のパッチにないアイテム', it ? [...itemTipRows(it), ...extra, { label: '押すと外れます', wrap: true }] : []);
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      block.items.splice(ii, 1);
      hideTip();
      drawBlocks();
    });
    el.addEventListener('dragstart', (e) => {
      dragData = { from: 'block', bi, ii };
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', id);
      hideTip();
    });
    zone.appendChild(el);
  });
  if (!block.items.length) {
    const hint = bi === activeBlock ? (core ? '一覧から候補を追加' : '下の一覧からアイテムを押して追加') : '空の枠';
    zone.appendChild(h('span', { class: 'block-hint', text: hint }));
  }
  zone.addEventListener('dragover', (e) => {
    e.preventDefault();
    zone.classList.add('drop');
  });
  zone.addEventListener('dragleave', () => zone.classList.remove('drop'));
  zone.addEventListener('drop', (e) => {
    e.preventDefault();
    zone.classList.remove('drop');
    if (!dragData) return;
    // 落とした位置（どのアイコンの左か右か）に入れる
    const icons = [...zone.querySelectorAll('.bi')];
    let at = icons.length;
    for (let i = 0; i < icons.length; i++) {
      const r = icons[i].getBoundingClientRect();
      if (e.clientY < r.bottom && e.clientX < r.left + r.width / 2) {
        at = i;
        break;
      }
    }
    let id;
    if (dragData.from === 'block') {
      const src = itemState[dragData.bi];
      id = src.items[dragData.ii];
      src.items.splice(dragData.ii, 1);
      if (dragData.bi === bi && dragData.ii < at) at--;
    } else {
      id = dragData.id;
    }
    block.items.splice(at, 0, id);
    dragData = null;
    activeBlock = bi;
    drawBlocks();
  });
  const card = h('div', { class: 'block' + (core ? ' core' : '') + (bi === activeBlock ? ' active' : ''), 'data-bi': String(bi) }, head, zone);
  card.addEventListener('click', () => setActive(bi));
  return card;
}

function setActive(bi) {
  if (activeBlock === bi) return;
  activeBlock = bi;
  document.querySelectorAll('#id-blocks .block').forEach((b) => {
    const i = Number(b.dataset.bi);
    b.classList.toggle('active', i === bi);
    const hint = b.querySelector('.block-hint');
    if (hint) hint.textContent = i === bi ? (b.classList.contains('core') ? '一覧から候補を追加' : '下の一覧からアイテムを押して追加') : '空の枠';
  });
}

async function drawCatalog() {
  const I = await loadItems();
  document.querySelectorAll('#id-cats .seg').forEach((b) => b.classList.toggle('active', b.dataset.cat === itemCat));
  const q = normalizeText($('id-q').value);
  const list = I.list.filter((it) => (itemCat === 'all' || it.cats.includes(itemCat)) && (!q || it.search.includes(q)));
  const box = $('id-list');
  box.replaceChildren();
  if (!list.length) {
    box.appendChild(h('p', { class: 'note', text: '見つかりません' }));
    return;
  }
  for (const it of list) {
    const b = h('button', { type: 'button', class: 'cat-item', draggable: 'true', 'aria-label': it.name },
      iconImg(it.icon, 36), h('span', { class: 'cat-gold', text: it.gold ? `${it.gold}` : '0' }));
    withTip(b, it.name, itemTipRows(it));
    b.addEventListener('click', () => {
      const block = itemState[activeBlock] || itemState[0];
      block.items.push(it.id);
      drawBlocks();
    });
    b.addEventListener('dragstart', (e) => {
      dragData = { from: 'catalog', id: it.id };
      e.dataTransfer.effectAllowed = 'copy';
      e.dataTransfer.setData('text/plain', it.id);
      hideTip();
    });
    box.appendChild(b);
  }
}

// 組んだアイテムの表示
// compact: クイック確認用（最初のふつうの枠＝スタートと、コアだけ）
export async function renderItemSummary(box, blocks, { compact = false } = {}) {
  box.replaceChildren();
  if (!hasItems(blocks)) {
    box.appendChild(h('span', { class: 'muted small', text: 'まだ組んでいません' }));
    return;
  }
  let I;
  try {
    I = await loadItems();
  } catch {
    box.appendChild(h('span', { class: 'muted small', text: 'アイテムのデータを読み込めませんでした' }));
    return;
  }
  box.replaceChildren();
  const list = normalizeBlocks(blocks);
  const size = compact ? 26 : 30;
  const icon = (id, cands) => {
    const it = I.item(id);
    const el = h('span', { class: 'rs-icon', tabindex: '0' }, it ? iconImg(it.icon, size) : h('span', { class: 'bi-missing small', text: '?' }));
    withTip(el, it ? it.name : '今のパッチにないアイテム', it ? [...itemTipRows(it), ...(cands > 1 ? [{ label: '候補のうち、左ほど優先', wrap: true }] : [])] : []);
    return el;
  };
  let firstNormalShown = false;
  let coreFlow = null;
  for (const b of list) {
    if (isCore(b)) {
      if (!b.items.length) continue;
      if (!coreFlow) {
        coreFlow = h('div', { class: 'core-flow' });
        box.appendChild(h('div', { class: 'item-sum-row' }, h('span', { class: 'item-sum-title', text: 'コア' }), coreFlow));
      } else {
        coreFlow.appendChild(h('span', { class: 'core-arrow', text: '→' }));
      }
      const cands = h('div', { class: 'core-cands' });
      for (const id of b.items) cands.appendChild(icon(id, b.items.length));
      coreFlow.appendChild(h('div', { class: 'core-slot' }, h('div', { class: 'core-label', text: b.title }), cands));
      continue;
    }
    coreFlow = null;
    if (!b.items.length) continue;
    if (compact && firstNormalShown) continue;
    firstNormalShown = true;
    const icons = h('div', { class: 'item-sum-icons' });
    for (const id of b.items) icons.appendChild(icon(id, 1));
    box.appendChild(h('div', { class: 'item-sum-row' }, h('span', { class: 'item-sum-title', text: b.title }), icons));
  }
}
