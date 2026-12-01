// 中継サーバー（Cloudflare Workers）への問い合わせ。
// 開発用キーには「2分間に100回まで」「1秒に20回まで」の制限があるので、
// 問い合わせの間をあけて、制限に引っかかったら言われた秒数だけ待ってやり直す。

const MIN_INTERVAL_MS = 1300; // 2分に100回 = 1.2秒に1回。少し余裕を持たせる
const MAX_RETRY = 4;

let lastRequestAt = 0;
let queue = Promise.resolve();

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 問い合わせを1つずつ順番に、間をあけて送る
function throttled(fn) {
  const next = queue.then(async () => {
    const wait = lastRequestAt + MIN_INTERVAL_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastRequestAt = Date.now();
    return fn();
  });
  queue = next.catch(() => {});
  return next;
}

export function createApi(settings, { onWait } = {}) {
  let base = (settings.workerUrl || '').trim().replace(/\/+$/, '');
  if (base && !/^https?:\/\//i.test(base)) {
    const local = /^(localhost|127\.0\.0\.1)(:|\/|$)/.test(base);
    base = `${local ? 'http' : 'https'}://${base}`;
  }

  async function get(path, params) {
    if (!base) throw new ApiError('設定画面で「中継サーバーのURL」を入れてください', 0);
    const url = `${base}${path}?${new URLSearchParams(params)}`;
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        // 日本語の合言葉もそのままでは送れないので、英数字と記号の形に変換して送る
        const headers = { 'X-App-Password': encodeURIComponent(settings.password || '') };
        res = await throttled(() => fetch(url, { headers }));
      } catch {
        if (attempt < MAX_RETRY) {
          await sleep(3000);
          continue;
        }
        throw new ApiError(
          `中継サーバーにつながりません（${base}）。\nURL のつづりと、ネット接続を確認してください。\n広告ブロックなどのブラウザ拡張機能やセキュリティソフトが止めている場合もあります`,
          0,
        );
      }
      if (res.ok) return res.json();

      const body = await res.json().catch(() => ({}));
      if (res.status === 429 && attempt < MAX_RETRY) {
        const sec = Number(res.headers.get('Retry-After')) || 10;
        onWait?.(sec);
        await sleep(sec * 1000 + 500);
        continue;
      }
      if (res.status >= 500 && attempt < MAX_RETRY) {
        await sleep(2000 * (attempt + 1));
        continue;
      }
      throw new ApiError(explain(res.status, body), res.status);
    }
  }

  return {
    account: (gameName, tagLine) => get('/account', { gameName, tagLine }),
    matchIds: (puuid, start, count, scope) =>
      get('/match-ids', { puuid, start, count, ...(scope === 'ranked' ? { type: 'ranked' } : { queue: 420 }) }),
    match: (id) => get('/match', { id }),
    timeline: (id) => get('/timeline', { id }),
  };
}

// エラーの理由を、わかりやすい言葉にする
function explain(status, body) {
  // 中継サーバー自身のエラー（日本語のメッセージが入っている）
  if (body && typeof body.error === 'string') return body.error;
  // Riot API からのエラー
  const riotMsg = body?.status?.message || '';
  switch (status) {
    case 400:
      return `問い合わせの形が正しくありません（${riotMsg}）`;
    case 401:
    case 403:
      return 'Riot APIキーが使えません。開発用キーは24時間で切れるので、Riot開発者サイトで新しいキーを発行し、Cloudflareのシークレットを入れ替えてください';
    case 404:
      return '見つかりませんでした（Riot ID の名前とタグを確認してください）';
    case 429:
      return '問い合わせ回数の制限にかかりました。少し待ってからやり直してください';
    default:
      return `エラーが起きました（${status} ${riotMsg}）`;
  }
}
