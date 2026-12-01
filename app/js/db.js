// 取り込んだ試合を、このPCのブラウザ内のデータベース（IndexedDB）に保存する。
// localStorage より大きなデータを入れられるので、何百試合でも保存できる。

const DB_NAME = 'lolnote';
const DB_VERSION = 1;
let dbPromise = null;

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('matches')) {
          const store = db.createObjectStore('matches', { keyPath: 'id' });
          store.createIndex('start', 'start');
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function run(mode, fn) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction('matches', mode);
        const result = fn(tx.objectStore('matches'));
        tx.oncomplete = () => resolve(result.result ?? result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      }),
  );
}

export function saveMatch(record) {
  return run('readwrite', (store) => store.put(record));
}

export function allMatches() {
  return run('readonly', (store) => store.getAll()).then((list) => list.sort((a, b) => b.start - a.start));
}

export function allMatchIds() {
  return run('readonly', (store) => store.getAllKeys()).then((keys) => new Set(keys));
}

export function clearMatches() {
  return run('readwrite', (store) => store.clear());
}
