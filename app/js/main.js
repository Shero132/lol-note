// 画面の動き（タブの切り替え・設定・取り込み・試合一覧）

import { loadSettings, saveSettings, riotIdText, QUEUE_GROUPS, queueGroupOf } from './settings.js';
import { createApi } from './api.js';
import { allMatches, clearMatches } from './db.js';
import { importMatches, estimateSeconds } from './importer.js';
import { initDDragon, champName, champIcon } from './ddragon.js';
import { initAnalysis, setAnalysisData, renderAnalysis, LANES } from './analysis.js';
import { initMatchup, setMatchupData, showMatchupPage, openMatchup, flushMatchupSave } from './matchup.js';
import { exportNotes, importNotes } from './notes.js';
import { initMyChamp, setMyChampData, showMyChampPage, openMyChamp, flushMyChampSave } from './mychamp.js';
import { openConsult } from './consult.js';

const LANE_NAME = Object.fromEntries(LANES.map((l) => [l.key, l.name]));

const $ = (id) => document.getElementById(id);
let settings = loadSettings();
let cancelRequested = false;

// ---------- タブ ----------
const TAB_KEY = 'lolnote.tab';
function showTab(name) {
  flushMatchupSave();
  flushMyChampSave();
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.page').forEach((p) => p.classList.toggle('active', p.id === `page-${name}`));
  // グラフは表示されている幅に合わせて描くので、分析を開いたときに描く
  if (name === 'analysis') renderAnalysis();
  if (name === 'matchup') showMatchupPage();
  if (name === 'mychamp') showMyChampPage();
  try {
    localStorage.setItem(TAB_KEY, name);
  } catch {}
}
$('tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tab]');
  if (b) showTab(b.dataset.tab);
});

// ---------- 設定 ----------
function fillSettingsForm() {
  $('s-worker').value = settings.workerUrl;
  $('s-password').value = settings.password;
  $('s-name').value = settings.gameName;
  $('s-tag').value = settings.tagLine;
  for (const key of Object.keys(QUEUE_GROUPS)) $(`s-q-${key}`).checked = !!settings.queues?.[key];
  $('who').textContent = riotIdText(settings);
}

function readSettingsForm() {
  // 「名前#タグ」をまとめて貼り付けたときも分けて入れる
  let name = $('s-name').value.trim();
  let tag = $('s-tag').value.trim().replace(/^#/, '');
  if (name.includes('#') && !tag) [name, tag] = name.split('#').map((s) => s.trim());
  // URL の「https://」を付け忘れても使えるようにする（全角の文字や空白も取り除く）
  let workerUrl = $('s-worker').value.normalize('NFKC').replace(/\s+/g, '');
  if (workerUrl && !/^https?:\/\//i.test(workerUrl)) {
    // 自分のPCの中（テスト用）は http、それ以外は https
    const local = /^(localhost|127\.0\.0\.1)(:|\/|$)/.test(workerUrl);
    workerUrl = `${local ? 'http' : 'https'}://${workerUrl}`;
  }
  return {
    workerUrl,
    password: $('s-password').value,
    gameName: name,
    tagLine: tag,
    queues: Object.fromEntries(Object.keys(QUEUE_GROUPS).map((key) => [key, $(`s-q-${key}`).checked])),
  };
}

function setMsg(id, text, kind = '') {
  const el = $(id);
  el.textContent = text;
  el.className = `msg ${kind}`;
}

$('btn-save').addEventListener('click', () => {
  settings = saveSettings(readSettingsForm());
  fillSettingsForm();
  setMsg('settings-msg', '保存しました', 'ok');
});

$('btn-test').addEventListener('click', async () => {
  settings = saveSettings(readSettingsForm());
  fillSettingsForm();
  if (!settings.workerUrl || !settings.gameName || !settings.tagLine) {
    setMsg('settings-msg', '中継サーバーのURLと Riot ID を入れてください', 'err');
    return;
  }
  setMsg('settings-msg', '確認しています…');
  try {
    const acc = await createApi(settings).account(settings.gameName, settings.tagLine);
    settings = saveSettings({ puuid: acc.puuid, puuidFor: riotIdText(settings) });
    setMsg('settings-msg', `つながりました：${acc.gameName}#${acc.tagLine} を見つけました`, 'ok');
  } catch (e) {
    setMsg('settings-msg', e.message, 'err');
  }
});

// ---------- 取り込み ----------
$('btn-import').addEventListener('click', async () => {
  settings = saveSettings(readSettingsForm());
  if (!Object.values(settings.queues).some(Boolean)) {
    setMsg('import-msg', '「取り込む試合の種類」を1つ以上選んでください', 'err');
    return;
  }
  const want = Number($('i-want').value);
  cancelRequested = false;
  $('btn-import').disabled = true;
  $('btn-cancel').disabled = false;
  $('progress').hidden = false;
  $('progress-bar').style.width = '0%';
  setMsg('import-msg', '始めています…');

  try {
    const r = await importMatches(settings, {
      want,
      isCancelled: () => cancelRequested,
      onWait: (sec) => setMsg('import-msg', `問い合わせ回数の制限にかかったので、${sec}秒待っています…`),
      onProgress: (p) => {
        if (p.total) {
          $('progress-bar').style.width = `${Math.round((p.done / p.total) * 100)}%`;
          const left = estimateSeconds(p.total - p.done);
          setMsg('import-msg', `${p.message}\n残り 約${formatDuration(left)}`);
        } else {
          setMsg('import-msg', p.message);
        }
      },
    });
    $('progress-bar').style.width = '100%';
    const lines = [];
    lines.push(r.cancelled ? '途中で止めました。' : '取り込みが終わりました。');
    lines.push(`新しく取り込んだ試合：${r.done}件（取り込み済みでとばした試合：${r.skipped}件）`);
    if (r.failed?.length) lines.push(`取り込めなかった試合：${r.failed.length}件（${r.failed[0].message}）`);
    setMsg('import-msg', lines.join('\n'), r.failed?.length ? 'err' : 'ok');
  } catch (e) {
    setMsg('import-msg', e.message, 'err');
  } finally {
    $('btn-import').disabled = false;
    $('btn-cancel').disabled = true;
    await refreshMatches();
  }
});

$('btn-cancel').addEventListener('click', () => {
  cancelRequested = true;
  $('btn-cancel').disabled = true;
  setMsg('import-msg', '今の試合が終わったら止めます…');
});

$('btn-clear').addEventListener('click', async () => {
  if (!confirm('取り込んだ試合をすべて消します。よろしいですか？（Riot からもう一度取り込み直せます）')) return;
  await clearMatches();
  await refreshMatches();
});

// ---------- ノートのバックアップ ----------
$('btn-export').addEventListener('click', () => {
  const blob = new Blob([exportNotes()], { type: 'application/json' });
  const a = document.createElement('a');
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  a.href = URL.createObjectURL(blob);
  a.download = `lolnote-notes-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  setMsg('backup-msg', `書き出しました（${a.download}）。ダウンロードフォルダを確認してください`, 'ok');
});

$('btn-import-notes').addEventListener('click', () => $('file-notes').click());
$('file-notes').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const r = importNotes(await file.text());
    setMsg('backup-msg', `読み込みました：新しいノート ${r.added}件、更新したノート ${r.updated}件（同じノートは、新しく書いたほうを残しました）`, 'ok');
    const games = await allMatches();
    setMatchupData(games);
    setMyChampData(games);
  } catch (err) {
    setMsg('backup-msg', err.message, 'err');
  }
});

// 分析画面の「Claudeに相談」
$('btn-consult').addEventListener('click', openConsult);

// マッチアップノートから、自分のチャンピオンのマイチャンプを開く
document.addEventListener('open-mychamp', (e) => {
  showTab('mychamp');
  if (e.detail?.champ) openMyChamp(e.detail.champ);
});

// 分析の「対面ごとの成績」から、その相手のノートを開く
document.addEventListener('open-matchup', (e) => {
  showTab('matchup');
  openMatchup(e.detail.opp, e.detail.mine);
});

// ---------- 試合一覧 ----------
function frameDiff(m, metric, minute) {
  const f = m.frames?.[metric];
  if (!f || !m.opp) return null;
  const a = f[m.me]?.[minute];
  const b = f[m.opp]?.[minute];
  return a == null || b == null ? null : a - b;
}

function signed(n) {
  if (n == null) return '<span class="muted">-</span>';
  const cls = n > 0 ? 'plus' : n < 0 ? 'minus' : '';
  return `<span class="${cls}">${n > 0 ? '+' : ''}${n.toLocaleString()}</span>`;
}

function formatDuration(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m ? `${m}分${s ? `${s}秒` : ''}` : `${s}秒`;
}

function formatDate(ts) {
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function champCell(champ) {
  return `<img src="${esc(champIcon(champ))}" alt="" loading="lazy">${esc(champName(champ))}`;
}

async function refreshMatches() {
  const list = await allMatches();
  const valid = list.filter((m) => !m.remake);
  const wins = valid.filter((m) => m.win).length;

  $('stored-count').textContent = `保存している試合：${list.length}件`;
  $('match-empty').hidden = list.length > 0;
  setAnalysisData(list);
  if ($('page-analysis').classList.contains('active')) renderAnalysis();
  setMatchupData(list);
  setMyChampData(list);

  $('summary').innerHTML = list.length
    ? [
        ['試合数', `${valid.length}`],
        ['勝ち - 負け', `${wins} - ${valid.length - wins}`],
        ['勝率', valid.length ? `${Math.round((wins / valid.length) * 100)}%` : '-'],
      ]
        .map(([l, v]) => `<div class="stat"><div class="label">${l}</div><div class="value">${v}</div></div>`)
        .join('')
    : '';

  $('match-rows').innerHTML = list
    .map((m) => {
      const me = m.players.find((p) => p.pid === m.me);
      const opp = m.players.find((p) => p.pid === m.opp);
      const cls = m.remake ? 'remake' : m.win ? 'win' : 'lose';
      const result = m.remake ? '<span class="muted">無効</span>' : m.win ? '勝ち' : '負け';
      const csPerMin = m.duration ? (me.cs / (m.duration / 60)).toFixed(1) : '-';
      return `<tr class="${cls}">
        <td>${formatDate(m.start)}</td>
        <td class="result ${cls}">${result}</td>
        <td class="muted">${esc(QUEUE_GROUPS[queueGroupOf(m.queue)]?.name || '-')}</td>
        <td>${esc(LANE_NAME[m.position] || '-')}</td>
        <td><div class="vs">${champCell(me.champ)}<span class="x">vs</span>${opp ? champCell(opp.champ) : '<span class="muted">（不明）</span>'}</div></td>
        <td>${me.k} / ${me.d} / ${me.a}</td>
        <td>${me.cs} <span class="muted">(${csPerMin})</span></td>
        <td>${signed(frameDiff(m, 'cs', 10))}</td>
        <td>${signed(frameDiff(m, 'gold', 15))}</td>
        <td>${formatDuration(m.duration)}</td>
        <td>${esc(m.patch)}</td>
      </tr>`;
    })
    .join('');
}

// ---------- 起動 ----------
async function start() {
  // 画面の下の版番号（公開するときに自動で入る。自分のPCで開いたときは「開発版」）
  const v = $('app-version').dataset.v;
  $('app-version').textContent = v.startsWith('__') ? '開発版（このPC）' : v;
  fillSettingsForm();
  let tab = 'matches';
  try {
    tab = localStorage.getItem(TAB_KEY) || (settings.workerUrl ? 'matches' : 'settings');
  } catch {}
  initAnalysis();
  initMatchup();
  initMyChamp();
  await initDDragon();
  await refreshMatches();
  showTab(tab);
}
start();
