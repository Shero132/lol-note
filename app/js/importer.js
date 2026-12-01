// 試合の取り込みの流れ
// 1. Riot ID からプレイヤーの固定ID（puuid）を調べる（初回だけ）
// 2. 最近の試合IDの一覧をもらう
// 3. まだ保存していない試合だけ、試合結果とタイムラインをもらって、数字を抜き出して保存する

import { createApi } from './api.js';
import { saveMatch, allMatchIds } from './db.js';
import { extractMatch } from './extract.js';
import { saveSettings, riotIdText, QUEUE_GROUPS } from './settings.js';

const PAGE = 100; // 試合IDは1回で100件までもらえる

export async function importMatches(settings, { want, onProgress, onWait, isCancelled }) {
  const api = createApi(settings, { onWait });
  const report = (o) => onProgress?.(o);

  // 1. puuid
  if (!settings.gameName || !settings.tagLine) throw new Error('設定画面で Riot ID（名前とタグ）を入れてください');
  const idText = riotIdText(settings);
  let puuid = settings.puuidFor === idText ? settings.puuid : '';
  if (!puuid) {
    report({ phase: 'account', message: 'プレイヤー情報を調べています…' });
    const acc = await api.account(settings.gameName, settings.tagLine);
    puuid = acc.puuid;
    settings = saveSettings({ puuid, puuidFor: idText });
  }

  // 2. 試合IDの一覧：選んだ種類（ソロ・フレックス・ノーマル）ごとにもらって、合わせて新しい順に並べる
  const queues = Object.entries(QUEUE_GROUPS)
    .filter(([key]) => settings.queues?.[key])
    .flatMap(([, g]) => g.ids);
  if (!queues.length) throw new Error('設定画面で、取り込む試合の種類を1つ以上選んでください');
  const found = new Set();
  for (const queue of queues) {
    let got = 0;
    for (let start = 0; got < want; start += PAGE) {
      if (isCancelled?.()) return { done: 0, skipped: 0, cancelled: true };
      report({ phase: 'ids', message: `試合の一覧をもらっています…（${found.size}件）` });
      const count = Math.min(PAGE, want - got);
      const page = await api.matchIds(puuid, start, count, queue);
      page.forEach((id) => found.add(id));
      got += page.length;
      if (page.length < count) break; // もう古い試合がない
    }
  }
  // 試合IDの数字は新しい試合ほど大きい
  const ids = [...found].sort((a, b) => Number(b.split('_')[1]) - Number(a.split('_')[1])).slice(0, want);

  const have = await allMatchIds();
  const todo = ids.filter((id) => !have.has(id));
  const skipped = ids.length - todo.length;

  // 3. 1試合ずつ取り込む
  let done = 0;
  const failed = [];
  for (const id of todo) {
    if (isCancelled?.()) return { done, skipped, failed, total: todo.length, cancelled: true };
    report({ phase: 'match', done, total: todo.length, message: `試合を取り込んでいます… ${done} / ${todo.length}` });
    try {
      const match = await api.match(id);
      const timeline = await api.timeline(id);
      await saveMatch(extractMatch(match, timeline, puuid));
      done++;
    } catch (e) {
      // キー切れや合言葉違いなど、続けても無駄なエラーはそこで止める
      if ([401, 403].includes(e.status) || e.status === 0) throw e;
      failed.push({ id, message: e.message });
    }
  }
  report({ phase: 'done', done, total: todo.length, message: '取り込みが終わりました' });
  return { done, skipped, failed, total: todo.length, cancelled: false };
}

// 取り込みにかかる時間の目安（1試合で2回問い合わせる）
export function estimateSeconds(count) {
  return Math.ceil(count * 2 * 1.3);
}
