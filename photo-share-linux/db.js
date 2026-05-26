const Database = require('better-sqlite3');
const path = require('path');

const db = new Database(path.join(__dirname, 'photo-share.db'));
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS rooms (
    code        TEXT PRIMARY KEY,
    label       TEXT,
    created_at  INTEGER NOT NULL,
    expires_at  INTEGER,
    pinned      INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS photos (
    id            TEXT PRIMARY KEY,
    room_code     TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
    original_name TEXT NOT NULL,
    stored_path   TEXT NOT NULL,
    size_bytes    INTEGER NOT NULL,
    mime_type     TEXT,
    uploaded_at   INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_photos_room ON photos(room_code);

  CREATE TABLE IF NOT EXISTS users (
    id                 TEXT PRIMARY KEY,
    email              TEXT UNIQUE NOT NULL,
    password_hash      TEXT NOT NULL,
    plan               TEXT NOT NULL DEFAULT 'free',
    stripe_customer_id TEXT,
    created_at         INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS pending_uploads (
    id            TEXT PRIMARY KEY,
    room_code     TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
    original_name TEXT NOT NULL,
    size_bytes    INTEGER NOT NULL,
    mime_type     TEXT,
    chunk_size    INTEGER NOT NULL,
    total_chunks  INTEGER NOT NULL,
    created_at    INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS albums (
    id          TEXT PRIMARY KEY,
    room_code   TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    created_at  INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_albums_room ON albums(room_code);
`);
db.pragma('foreign_keys = ON');

// --- lightweight idempotent migrations ---
function ensureColumn(table, column, type) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
}
ensureColumn('photos', 'uploader_id', 'TEXT');
ensureColumn('pending_uploads', 'uploader_id', 'TEXT');
ensureColumn('rooms', 'owner_id', 'TEXT');
ensureColumn('photos', 'album_id', 'TEXT');
ensureColumn('pending_uploads', 'album_id', 'TEXT');

module.exports = db;
