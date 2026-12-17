// 모든 SQLite 저장소가 공유하는 단일 better-sqlite3 연결.
// Windows 파일 잠금(SQLITE_BUSY)을 줄이기 위해 WAL과 busy_timeout을 켠다.
const path = require('node:path');
const Database = require('better-sqlite3');
const { dataDir } = require('./assets');

const dbPath = path.join(dataDir, 'gallery.db');
const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('busy_timeout = 5000');
db.pragma('foreign_keys = ON');

module.exports = {
  db,
  dbPath,
  close: () => {
    try { db.close(); } catch { /* already closed */ }
  },
};
