// LoL上達ノート：Riot API の中継サーバー（Cloudflare Workers）
//
// 役割：秘密の Riot API キーをここだけに置き、アプリ画面には見せない。
// アプリ画面 → この中継サーバー（合言葉をチェック）→ Riot API
//
// Cloudflare の管理画面で、次の2つを「シークレット（秘密の値）」として登録する。
//   RIOT_API_KEY : Riot 開発者サイトで発行したキー（RGAPI-...）
//   APP_PASSWORD : 自分で決めた合言葉（アプリの設定画面にも同じものを入れる）
//
// 使える問い合わせ（これ以外は断る）
//   GET /account?gameName=名前&tagLine=タグ   … Riot ID から PUUID（プレイヤーの固定ID）を調べる
//   GET /match-ids?puuid=...&start=0&count=100&queue=420 … 試合IDの一覧（type=ranked でランク戦全部）
//   GET /match?id=JP1_123456789                 … 試合結果
//   GET /timeline?id=JP1_123456789              … 1分ごとの記録（タイムライン）

// 日本サーバー（JP1）のデータは「asia」の窓口から取る
const RIOT_BASE = 'https://asia.api.riotgames.com';

// アプリ画面を開いてよい場所（ここ以外のページからは使えないようにする）
const DEFAULT_ALLOWED_ORIGINS = [
  'https://shero132.github.io', // GitHub Pages で公開したアプリ
  'http://localhost:5500', // 自分のPCで開いたとき（開発・テスト用）
  'http://127.0.0.1:5500',
];

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowed = allowedOrigins(env);
    const cors = corsHeaders(origin, allowed);

    // ブラウザが本番の問い合わせの前に送る「確認」に答える
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }
    if (request.method !== 'GET') {
      return json({ error: 'GET だけ使えます' }, 405, cors);
    }
    if (origin && !allowed.includes(origin)) {
      return json({ error: 'このページからは使えません' }, 403, cors);
    }

    // 合言葉のチェック
    if (!env.APP_PASSWORD || !env.RIOT_API_KEY) {
      return json({ error: '中継サーバーの設定（シークレット）が足りません' }, 500, cors);
    }
    // アプリは日本語の合言葉も送れるよう変換して送ってくるので、元に戻してから比べる
    let password = '';
    try {
      password = decodeURIComponent(request.headers.get('X-App-Password') || '');
    } catch {
      password = '';
    }
    if (!(await sameText(password, env.APP_PASSWORD))) {
      return json({ error: '合言葉が違います' }, 401, cors);
    }

    // 問い合わせ先を組み立てる（決まった形だけ受け付ける）
    const url = new URL(request.url);
    let riotPath;
    try {
      riotPath = buildRiotPath(url);
    } catch (e) {
      return json({ error: e.message }, 400, cors);
    }
    if (!riotPath) {
      return json({ error: 'その問い合わせには対応していません' }, 404, cors);
    }

    // Riot API に問い合わせる（キーはここでだけ付ける）
    const riotRes = await fetch(RIOT_BASE + riotPath, {
      headers: { 'X-Riot-Token': env.RIOT_API_KEY },
    });
    const headers = new Headers(cors);
    headers.set('Content-Type', 'application/json; charset=utf-8');
    // 回数制限に引っかかったとき「何秒待てばいいか」をアプリに伝える
    const retryAfter = riotRes.headers.get('Retry-After');
    if (retryAfter) headers.set('Retry-After', retryAfter);
    return new Response(riotRes.body, { status: riotRes.status, headers });
  },
};

function buildRiotPath(url) {
  const q = url.searchParams;
  switch (url.pathname) {
    case '/account': {
      const gameName = q.get('gameName') || '';
      const tagLine = q.get('tagLine') || '';
      if (!gameName || gameName.length > 32) throw new Error('gameName が正しくありません');
      if (!/^[^\s#/?]{1,10}$/u.test(tagLine)) throw new Error('tagLine が正しくありません');
      return `/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(gameName)}/${encodeURIComponent(tagLine)}`;
    }
    case '/match-ids': {
      const puuid = q.get('puuid') || '';
      if (!/^[A-Za-z0-9_-]{20,100}$/.test(puuid)) throw new Error('puuid が正しくありません');
      const params = new URLSearchParams();
      params.set('start', String(intParam(q.get('start'), 0, 0, 10000)));
      params.set('count', String(intParam(q.get('count'), 20, 1, 100)));
      if (q.get('queue')) params.set('queue', String(intParam(q.get('queue'), 420, 0, 9999)));
      const type = q.get('type');
      if (type) {
        if (!['ranked', 'normal'].includes(type)) throw new Error('type が正しくありません');
        params.set('type', type);
      }
      return `/lol/match/v5/matches/by-puuid/${puuid}/ids?${params}`;
    }
    case '/match':
    case '/timeline': {
      const id = q.get('id') || '';
      if (!/^[A-Z0-9]{2,5}_\d{1,15}$/.test(id)) throw new Error('試合ID が正しくありません');
      return url.pathname === '/match'
        ? `/lol/match/v5/matches/${id}`
        : `/lol/match/v5/matches/${id}/timeline`;
    }
    default:
      return null;
  }
}

function intParam(value, fallback, min, max) {
  const n = Number.parseInt(value ?? '', 10);
  if (Number.isNaN(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function allowedOrigins(env) {
  // 管理画面の「変数」に ALLOWED_ORIGINS（カンマ区切り）を入れると、開いてよい場所を追加できる
  const extra = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  return [...DEFAULT_ALLOWED_ORIGINS, ...extra];
}

function corsHeaders(origin, allowed) {
  const h = {
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'X-App-Password',
    'Access-Control-Expose-Headers': 'Retry-After',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
  if (allowed.includes(origin)) h['Access-Control-Allow-Origin'] = origin;
  return h;
}

function json(obj, status, cors) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

// 合言葉を比べる（文字数や一致した位置から合言葉を推測されにくい比べ方）
async function sameText(a, b) {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  const va = new Uint8Array(ha);
  const vb = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < va.length; i++) diff |= va[i] ^ vb[i];
  return diff === 0;
}
