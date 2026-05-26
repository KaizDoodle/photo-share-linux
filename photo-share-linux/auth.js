const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('./db');

const BCRYPT_ROUNDS = 12;
const PLAN_LIMITS = {
  free: 5 * 1024 * 1024 * 1024,   // 5 GB
  pro: 50 * 1024 * 1024 * 1024,   // 50 GB
};

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}

function publicUser(u) {
  if (!u) return null;
  return { id: u.id, email: u.email, plan: u.plan };
}

function getUserById(id) {
  if (!id) return null;
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}

function getUserByEmail(email) {
  return db.prepare('SELECT * FROM users WHERE email = ?').get(normalizeEmail(email));
}

async function createUser(email, password) {
  const e = normalizeEmail(email);
  if (!isValidEmail(e)) {
    throw Object.assign(new Error('please enter a valid email address'), { status: 400, code: 'BAD_EMAIL' });
  }
  if (typeof password !== 'string' || password.length < 8) {
    throw Object.assign(new Error('password must be at least 8 characters'), { status: 400, code: 'WEAK_PASSWORD' });
  }
  if (getUserByEmail(e)) {
    throw Object.assign(new Error('an account with that email already exists'), { status: 409, code: 'EMAIL_TAKEN' });
  }
  const id = crypto.randomBytes(12).toString('hex');
  const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  db.prepare(`
    INSERT INTO users (id, email, password_hash, plan, created_at)
    VALUES (?, ?, ?, 'free', ?)
  `).run(id, e, hash, Date.now());
  return getUserById(id);
}

async function verifyCredentials(email, password) {
  const user = getUserByEmail(email);
  // Always run a compare to keep timing roughly constant whether or not the user exists.
  const hash = user ? user.password_hash : '$2a$12$0000000000000000000000000000000000000000000000000000';
  const ok = await bcrypt.compare(String(password || ''), hash);
  if (!user || !ok) return null;
  return user;
}

function planLimitBytes(plan) {
  return PLAN_LIMITS[plan] ?? PLAN_LIMITS.free;
}

function setPlan(userId, plan) {
  db.prepare('UPDATE users SET plan = ? WHERE id = ?').run(plan, userId);
  return getUserById(userId);
}

module.exports = {
  createUser, verifyCredentials, getUserById, getUserByEmail,
  publicUser, planLimitBytes, setPlan, normalizeEmail, isValidEmail,
  PLAN_LIMITS,
};
