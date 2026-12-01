// アプリ画面（app フォルダ）を、このPCの中だけで開けるようにする小さなサーバー
// 使い方：node serve.js        → http://localhost:5500 で開ける
//         node serve.js --open → ついでにブラウザも開く
// 外のPCからはつながらないよう、自分のPC（127.0.0.1）だけで待ち受ける。

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { exec } = require('node:child_process');

const PORT = 5500;
const ROOT = path.join(__dirname, 'app');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const server = http.createServer((req, res) => {
  let urlPath;
  try {
    urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  if (urlPath.endsWith('/')) urlPath += 'index.html';
  const filePath = path.join(ROOT, urlPath);
  // app フォルダの外のファイルは見せない
  if (!filePath.startsWith(ROOT + path.sep)) {
    res.writeHead(403).end();
    return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('見つかりません');
      return;
    }
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(data);
  });
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.log(`ポート ${PORT} はすでに使われています（アプリがもう起動しているかもしれません）。`);
    if (process.argv.includes('--open')) openBrowser();
  } else {
    console.error(err);
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`LoL上達ノート：http://localhost:${PORT} で起動しました。`);
  console.log('この黒い画面を閉じるとアプリも止まります。');
  if (process.argv.includes('--open')) openBrowser();
});

function openBrowser() {
  exec(`start "" http://localhost:${PORT}`);
}
