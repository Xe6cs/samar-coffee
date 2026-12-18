/* Local owner/editor authentication for the database mode.
   This is the local stand-in for Supabase Auth: opaque bearer sessions are
   stored hashed in PostgreSQL, and every admin write is authorized by role. */
'use strict';

const crypto = require('crypto');
const db = require('./db');

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };
const SESSION_HOURS = Number(process.env.SESSION_TTL_HOURS) || 12;

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(String(password), salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), derived.toString('base64')].join('$');
}

function verifyPassword(password, stored) {
  try {
    const parts = String(stored || '').split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const N = Number(parts[1]), r = Number(parts[2]), p = Number(parts[3]);
    const salt = Buffer.from(parts[4], 'base64');
    const expected = Buffer.from(parts[5], 'base64');
    const actual = crypto.scryptSync(String(password), salt, expected.length, { N, r, p });
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch (e) {
    return false;
  }
}

function tokenHash(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

async function login(email, password) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized || !password) throw db.httpError(400, 'invalid_login', 'أدخل البريد وكلمة المرور');
  const r = await db.query(
    'select id, email, display_name, role, is_active, password_hash from app_users where lower(email) = $1',
    [normalized]
  );
  if (!r.rowCount || !r.rows[0].is_active || !verifyPassword(password, r.rows[0].password_hash)) {
    throw db.httpError(401, 'invalid_login', 'البريد أو كلمة المرور غير صحيحة');
  }
  const user = r.rows[0];
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_HOURS * 3600 * 1000);
  await db.query(
    'insert into admin_sessions (token_hash, user_id, expires_at) values ($1, $2, $3)',
    [tokenHash(token), user.id, expires]
  );
  return {
    token,
    expiresAt: expires.toISOString(),
    user: publicUser(user)
  };
}

async function logout(token) {
  if (!token) return;
  await db.query('delete from admin_sessions where token_hash = $1', [tokenHash(token)]);
}

function bearer(req) {
  const header = String(req.headers.authorization || '');
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match ? match[1].trim() : '';
}

async function authenticate(req) {
  const token = bearer(req);
  if (!token) throw db.httpError(401, 'auth_required', 'يلزم تسجيل الدخول');
  const r = await db.query(
    `select u.id, u.email, u.display_name, u.role, u.is_active, s.expires_at
       from admin_sessions s
       join app_users u on u.id = s.user_id
      where s.token_hash = $1 and s.expires_at > now()`,
    [tokenHash(token)]
  );
  if (!r.rowCount || !r.rows[0].is_active) {
    throw db.httpError(401, 'auth_expired', 'انتهت الجلسة، سجّل الدخول من جديد');
  }
  await db.query('update admin_sessions set last_used_at = now() where token_hash = $1', [tokenHash(token)]);
  return publicUser(r.rows[0]);
}

function publicUser(u) {
  return {
    id: u.id,
    email: u.email,
    displayName: u.display_name || '',
    role: u.role
  };
}

function requireRole(user, roles, message) {
  if (!user || !roles.includes(user.role)) {
    throw db.httpError(403, 'forbidden', message || 'لا تملك صلاحية لهذه العملية');
  }
  return user;
}

function canWrite(user) {
  return !!user && (user.role === 'owner' || user.role === 'editor');
}

function canAdmin(user) {
  return !!user && ['owner', 'editor', 'viewer'].includes(user.role);
}

module.exports = {
  hashPassword,
  verifyPassword,
  tokenHash,
  login,
  logout,
  authenticate,
  requireRole,
  canWrite,
  canAdmin,
  publicUser
};
