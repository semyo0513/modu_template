'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { DATA_DIR, q, rowToAdmin } = require('./db');

// ---- secret (signs session cookies and receipt tokens) ----
function loadSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const file = path.join(DATA_DIR, '.secret');
  try { return fs.readFileSync(file, 'utf8').trim(); } catch { /* create below */ }
  const s = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(file, s, { mode: 0o600 });
  return s;
}
const SECRET = loadSecret();

const COOKIE = 'modu_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12h
const ROLES = ['super', 'admin'];

// ---- password hashing (scrypt, no native deps) ----
function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(password), salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}
function verifyPassword(password, stored) {
  const [alg, saltB64, hashB64] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = crypto.scryptSync(String(password), Buffer.from(saltB64, 'base64'), expected.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(actual, expected);
}
// used to keep login timing similar when the username doesn't exist
const DUMMY_HASH = hashPassword(crypto.randomBytes(8).toString('hex'));

function validatePassword(pw) {
  if (typeof pw !== 'string' || pw.length < 8) return '비밀번호는 8자 이상이어야 합니다.';
  if (pw.length > 200) return '비밀번호가 너무 깁니다.';
  return null;
}
function validateUsername(u) {
  if (typeof u !== 'string' || !/^[a-zA-Z0-9._@-]{3,40}$/.test(u)) return '아이디는 영문·숫자·._@- 3~40자로 입력하세요.';
  return null;
}

/**
 * First run: create the super admin from ADMIN_USERNAME / ADMIN_PASSWORD.
 * Templates created before multi-admin support are assigned to that account.
 */
function bootstrap() {
  if (q.countAdmins.get().n > 0) return;
  const username = process.env.ADMIN_USERNAME || 'admin';
  const password = process.env.ADMIN_PASSWORD || 'changeme';
  if (!process.env.ADMIN_PASSWORD) {
    console.warn('[modu] ADMIN_PASSWORD 환경변수가 없어 최초 관리자 비밀번호를 changeme 로 만듭니다. 로그인 후 즉시 바꾸세요.');
  }
  const id = crypto.randomBytes(9).toString('base64url');
  q.insertAdmin.run(id, username, '최고 관리자', process.env.ADMIN_EMAIL || '', hashPassword(password), 'super', new Date().toISOString());
  q.claimOrphanTemplates.run(id);
  console.log(`[modu] 최초 관리자 계정 '${username}'을(를) 만들었습니다.`);
}
bootstrap();

// ---- signed session cookie: { uid, pv (password version), exp } ----
function sign(value) {
  return crypto.createHmac('sha256', SECRET).update(value).digest('base64url');
}
function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}
function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* ignore */ }
  }
  return out;
}

function createSessionCookie(admin, secure) {
  const payload = Buffer.from(JSON.stringify({ uid: admin.id, pv: admin.passwordVersion, exp: Date.now() + SESSION_TTL_MS })).toString('base64url');
  return `${COOKIE}=${payload}.${sign(payload)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_TTL_MS / 1000}${secure ? '; Secure' : ''}`;
}
function clearSessionCookie() {
  return `${COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`;
}

/** Returns the logged-in admin, or null. Deleted accounts and changed passwords end the session. */
function readSession(req) {
  if (req._admin !== undefined) return req._admin;
  req._admin = null;
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (!token) return null;
  const [payload, mac] = token.split('.');
  if (!payload || !mac || !safeEqual(sign(payload), mac)) return null;
  let data;
  try { data = JSON.parse(Buffer.from(payload, 'base64url').toString()); } catch { return null; }
  if (!data || data.exp < Date.now()) return null;
  const admin = rowToAdmin(q.getAdmin.get(String(data.uid)));
  if (!admin || admin.passwordVersion !== data.pv) return null;
  req._admin = admin;
  return admin;
}

function login(username, password) {
  const row = q.getAdminByUsername.get(String(username || ''));
  const ok = verifyPassword(password || '', row ? row.password_hash : DUMMY_HASH);
  if (!row || !ok) return null;
  q.touchAdminLogin.run(new Date().toISOString(), row.id);
  return rowToAdmin(row);
}

// ---- very small login rate limiter ----
const attempts = new Map();
function loginAllowed(ip) {
  const now = Date.now();
  const rec = attempts.get(ip) || { n: 0, reset: now + 15 * 60 * 1000 };
  if (now > rec.reset) { rec.n = 0; rec.reset = now + 15 * 60 * 1000; }
  attempts.set(ip, rec);
  return rec.n < 10;
}
function loginFailed(ip) { const rec = attempts.get(ip); if (rec) rec.n += 1; }
function loginSucceeded(ip) { attempts.delete(ip); }

function isApi(req) { return req.originalUrl.startsWith('/api/'); }

function requireAdmin(req, res, next) {
  const admin = readSession(req);
  if (!admin) {
    if (isApi(req)) return res.status(401).json({ error: '로그인이 필요합니다.' });
    return res.redirect('/login?next=' + encodeURIComponent(req.originalUrl));
  }
  req.admin = admin;
  next();
}
function requireSuper(req, res, next) {
  requireAdmin(req, res, () => {
    if (req.admin.role !== 'super') {
      if (isApi(req)) return res.status(403).json({ error: '최고 관리자만 할 수 있습니다.' });
      return res.redirect('/admin');
    }
    next();
  });
}

function receiptToken(submissionId) { return sign('receipt:' + submissionId).slice(0, 32); }
function checkReceiptToken(submissionId, token) { return safeEqual(receiptToken(submissionId), token || ''); }

module.exports = {
  ROLES, hashPassword, verifyPassword, validatePassword, validateUsername,
  createSessionCookie, clearSessionCookie, readSession, login, requireAdmin, requireSuper,
  loginAllowed, loginFailed, loginSucceeded, receiptToken, checkReceiptToken,
};
