const db = require('./db');

// Anonymous rooms: a single per-room cap, no account.
const ANON_ROOM_LIMIT = 500 * 1024 * 1024;             // 500 MB per anonymous room

// Accounts have BOTH a per-room cap and an account-wide total cap.
const PLAN_PER_ROOM = {
  free: 1 * 1024 * 1024 * 1024,                         // 1 GB per room
  pro: 50 * 1024 * 1024 * 1024,                         // 50 GB per room
};
const PLAN_TOTAL = {
  free: 5 * 1024 * 1024 * 1024,                         // 5 GB across all rooms
  pro: 100 * 1024 * 1024 * 1024,                        // 100 GB across all rooms
};

function roomUsageBytes(code) {
  return db.prepare('SELECT COALESCE(SUM(size_bytes), 0) AS b FROM photos WHERE room_code = ?').get(code).b;
}
function roomFileCount(code) {
  return db.prepare('SELECT COUNT(*) AS c FROM photos WHERE room_code = ?').get(code).c;
}
function userUsageBytes(ownerId) {
  return db.prepare(`
    SELECT COALESCE(SUM(p.size_bytes), 0) AS b
    FROM photos p JOIN rooms r ON p.room_code = r.code
    WHERE r.owner_id = ?
  `).get(ownerId).b;
}
function roomCount(ownerId) {
  return db.prepare('SELECT COUNT(*) AS c FROM rooms WHERE owner_id = ?').get(ownerId).c;
}
function planOf(ownerId) {
  if (!ownerId) return null;
  const u = db.prepare('SELECT plan FROM users WHERE id = ?').get(ownerId);
  return u ? u.plan : 'free';
}
function perRoomLimit(plan) {
  if (!plan) return ANON_ROOM_LIMIT;
  return PLAN_PER_ROOM[plan] ?? PLAN_PER_ROOM.free;
}
function totalLimit(plan) {
  return PLAN_TOTAL[plan] ?? PLAN_TOTAL.free;
}

// Per-room usage — drives the room page's usage bar (unchanged behaviour).
function quotaFor(room) {
  const plan = planOf(room.owner_id);
  return { scope: 'room', plan, used: roomUsageBytes(room.code), limit: perRoomLimit(plan) };
}

// Enforce BOTH caps on upload. Returns the failing cap in `reason`.
function checkQuota(room, incomingBytes) {
  const plan = planOf(room.owner_id);
  const roomUsed = roomUsageBytes(room.code);
  const roomCap = perRoomLimit(plan);
  if (roomUsed + incomingBytes > roomCap) {
    return { ok: false, reason: 'room', plan, used: roomUsed, limit: roomCap, incoming: incomingBytes };
  }
  if (plan) { // owned room → also enforce the account-wide total
    const total = userUsageBytes(room.owner_id);
    const cap = totalLimit(plan);
    if (total + incomingBytes > cap) {
      return { ok: false, reason: 'account', plan, used: total, limit: cap, incoming: incomingBytes };
    }
  }
  return { ok: true, plan };
}

// Room UI usage bar (per-room).
function usageForUI(room) {
  const q = quotaFor(room);
  return { bytes: q.used, limit_bytes: q.limit, files: roomFileCount(room.code), scope: 'room', plan: q.plan };
}

// Account page total-usage ticker.
function accountUsage(user) {
  return {
    used_bytes: userUsageBytes(user.id),
    limit_bytes: totalLimit(user.plan),
    per_room_bytes: perRoomLimit(user.plan),
    plan: user.plan,
    rooms: roomCount(user.id),
  };
}

module.exports = {
  quotaFor, checkQuota, usageForUI, accountUsage, roomCount,
  ANON_ROOM_LIMIT, PLAN_PER_ROOM, PLAN_TOTAL,
};
