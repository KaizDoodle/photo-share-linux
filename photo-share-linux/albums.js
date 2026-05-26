const crypto = require('crypto');
const db = require('./db');

function newId() {
  return crypto.randomBytes(8).toString('hex');
}

function createAlbum(roomCode, name) {
  const clean = String(name || '').trim().slice(0, 60);
  if (!clean) {
    throw Object.assign(new Error('album name required'), { status: 400, code: 'BAD_NAME' });
  }
  const id = newId();
  db.prepare('INSERT INTO albums (id, room_code, name, created_at) VALUES (?, ?, ?, ?)')
    .run(id, roomCode, clean, Date.now());
  return getAlbum(id);
}

function getAlbum(id) {
  return db.prepare('SELECT * FROM albums WHERE id = ?').get(id);
}

// Albums for a room, each with how many photos it holds.
function listAlbums(roomCode) {
  return db.prepare(`
    SELECT a.id, a.name, a.created_at,
           (SELECT COUNT(*) FROM photos p WHERE p.album_id = a.id) AS photo_count
    FROM albums a
    WHERE a.room_code = ?
    ORDER BY a.created_at ASC
  `).all(roomCode);
}

// Deleting an album keeps the photos — they just become "unsorted" (album_id NULL).
function deleteAlbum(id) {
  db.prepare('UPDATE photos SET album_id = NULL WHERE album_id = ?').run(id);
  db.prepare('DELETE FROM albums WHERE id = ?').run(id);
}

module.exports = { createAlbum, getAlbum, listAlbums, deleteAlbum };
