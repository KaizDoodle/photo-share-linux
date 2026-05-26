const db = require('./db');

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LEN = 6;
const DEFAULT_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function generateCode() {
  let code = '';
  for (let i = 0; i < CODE_LEN; i++) {
    code += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  }
  return code;
}

function createRoom({ label, ownerId } = {}) {
  const now = Date.now();
  const expires_at = now + DEFAULT_TTL_MS;

  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateCode();
    try {
      db.prepare(
        'INSERT INTO rooms (code, label, created_at, expires_at, owner_id) VALUES (?, ?, ?, ?, ?)'
      ).run(code, label ?? null, now, expires_at, ownerId ?? null);
      return getRoom(code);
    } catch (err) {
      if (err.code !== 'SQLITE_CONSTRAINT_PRIMARYKEY') throw err;
    }
  }
  throw new Error('could not generate unique room code');
}

function getRoom(code) {
  return db.prepare('SELECT * FROM rooms WHERE code = ?').get(code);
}

function updateRoom(code, { label, pinned } = {}) {
  const sets = [];
  const args = [];
  if (label !== undefined) {
    sets.push('label = ?');
    args.push(label === '' ? null : label);
  }
  if (pinned !== undefined) {
    sets.push('pinned = ?');
    args.push(pinned ? 1 : 0);
  }
  if (sets.length === 0) return getRoom(code);
  args.push(code);
  db.prepare(`UPDATE rooms SET ${sets.join(', ')} WHERE code = ?`).run(...args);
  return getRoom(code);
}

function listRoomsByOwner(ownerId) {
  return db.prepare('SELECT * FROM rooms WHERE owner_id = ? ORDER BY created_at DESC').all(ownerId);
}

module.exports = { createRoom, getRoom, updateRoom, listRoomsByOwner };
