// 設定（中継サーバーのURL・合言葉・Riot ID など）を、このPCのブラウザに保存する。
// 合言葉はコードには書かず、設定画面で入力してもらう。

const KEY = 'lolnote.settings';

const DEFAULTS = {
  workerUrl: '',
  password: '',
  gameName: '',
  tagLine: '',
  puuid: '', // Riot ID から調べたプレイヤーの固定ID
  puuidFor: '', // どの Riot ID で調べた puuid か（Riot ID を変えたら調べ直す）
  scope: 'solo', // solo: ソロランクだけ / ranked: ランク戦全部
};

export function loadSettings() {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return { ...DEFAULTS };
  }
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
