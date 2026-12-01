// 設定（中継サーバーのURL・合言葉・Riot ID など）を、このPCのブラウザに保存する。
// 合言葉はコードには書かず、設定画面で入力してもらう。

const KEY = 'lolnote.settings';

// 取り込む試合の種類（Riot の「キューID」でまとめる）
// ARAM やアリーナはレーンがないので対象にしない
export const QUEUE_GROUPS = {
  solo: { name: 'ソロランク', ids: [420] },
  flex: { name: 'フレックス', ids: [440] },
  normal: { name: 'ノーマル', ids: [400, 430, 480, 490] }, // ドラフト・ブラインド・スイフトプレイ・クイックプレイ
};

export function queueGroupOf(queueId) {
  for (const [key, g] of Object.entries(QUEUE_GROUPS)) if (g.ids.includes(queueId)) return key;
  return null;
}

const DEFAULTS = {
  workerUrl: '',
  password: '',
  gameName: '',
  tagLine: '',
  puuid: '', // Riot ID から調べたプレイヤーの固定ID
  puuidFor: '', // どの Riot ID で調べた puuid か（Riot ID を変えたら調べ直す）
  queues: { solo: true, flex: false, normal: false },
};

export function loadSettings() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY) || '{}');
  } catch {
    saved = {};
  }
  const s = { ...DEFAULTS, ...saved };
  // 前の版の設定（scope: 'solo' / 'ranked'）を新しい形に直す
  if (!saved.queues) s.queues = { solo: true, flex: saved.scope === 'ranked', normal: false };
  delete s.scope;
  return s;
}

export function saveSettings(patch) {
  const next = { ...loadSettings(), ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // 保存できない環境でも画面は動かす
  }
  return next;
}

export function riotIdText(s) {
  return s.gameName && s.tagLine ? `${s.gameName}#${s.tagLine}` : '';
}
