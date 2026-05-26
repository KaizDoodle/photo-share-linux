const fs = require('fs');
const path = require('path');
const db = require('./db');
const { UPLOAD_ROOT, CACHE_ROOT, THUMB_ROOT } = require('./photos');

function safeRm(absPath) {
  try {
    fs.rmSync(absPath, { recursive: true, force: true });
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn(`expirer: failed to remove ${absPath}:`, err.message);
  }
}

function expireRoom(room) {
  const photoIds = db.prepare('SELECT id FROM photos WHERE room_code = ?').all(room.code).map(r => r.id);

  safeRm(path.join(UPLOAD_ROOT, room.code));
  for (const id of photoIds) {
    safeRm(path.join(CACHE_ROOT, `${id}.jpg`));
    safeRm(path.join(THUMB_ROOT, `${id}.jpg`));
  }

  // photos rows cascade-delete via the FK we set up
  db.prepare('DELETE FROM rooms WHERE code = ?').run(room.code);

  return { code: room.code, label: room.label, photo_count: photoIds.length };
}

function runExpiry() {
  const now = Date.now();
  const expired = db.prepare(`
    SELECT code, label FROM rooms
    WHERE pinned = 0 AND expires_at IS NOT NULL AND expires_at < ?
  `).all(now);

  const results = [];
  for (const room of expired) {
    try {
      results.push(expireRoom(room));
    } catch (err) {
      console.error(`expirer: error expiring room ${room.code}:`, err.message);
    }
  }
  if (results.length > 0) {
    console.log(`expirer: cleaned ${results.length} room(s):`, results.map(r => r.code).join(', '));
  }

  // also reap abandoned chunked uploads (older than 24h)
  try {
    const { cleanupStaleUploads } = require('./chunked-uploads');
    const stale = cleanupStaleUploads();
    if (stale > 0) console.log(`expirer: cleaned ${stale} stale chunked upload(s)`);
  } catch (err) {
    console.error('expirer: stale-upload cleanup error:', err.message);
  }

  return results;
}

function startExpirer({ intervalMs = 60 * 60 * 1000 } = {}) {
  runExpiry();
  const handle = setInterval(runExpiry, intervalMs);
  if (handle.unref) handle.unref(); // don't keep the event loop alive just for this
  return handle;
}

module.exports = { runExpiry, startExpirer, expireRoom };
