'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./db');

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

const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'changeme';
if (!process.env.ADMIN_PASSWORD) {
  console.warn('[modu] ADMIN_PASSWORD 환경변수가 없어 기본 비밀번호(changeme)를 사용합니다. 배포 전 반드시 설정하세요.');
}

const COOKIE = 'modu_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12h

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
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function createSessionCookie(username, secure) {
  const payload = Buffer.from(JSON.stringify({ u: username, exp: Date.now() + SESSION_TTL_MS })).toString('base64url');
  const token = `${payload}.${sign(payload)}`;
  return `${COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_TTL_MS / 1000}${secure ? '; Secure' : ''}`;
}
function clearSessionCookie() {
  return `${COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`;
}

function readSession(req) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (!token) return null;
  const [payload, mac] = token.split('.');
  if (!payload || !mac || !safeEqual(sign(payload), mac)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (data.exp < Date.now()) return null;
    return data;
  } catch { return null; }
}

function checkCredentials(username, password) {
  // compare hashes so both comparisons are constant-length
  const h = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
  const okUser = safeEqual(h(username), h(ADMIN_USERNAME));
  const okPass = safeEqual(h(password), h(ADMIN_PASSWORD));
  return okUser && okPass;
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
function loginFailed(ip) {
  const rec = attempts.get(ip);
  if (rec) rec.n += 1;
}
function loginSucceeded(ip) { attempts.delete(ip); }

function requireAdmin(req, res, next) {
  const s = readSession(req);
  if (!s) {
    if (req.path.startsWith('/api/') || req.originalUrl.startsWith('/api/')) {
      return res.status(401).json({ error: '로그인이 필요합니다.' });
    }
    return res.redirect('/login?next=' + encodeURIComponent(req.originalUrl));
  }
  req.admin = s.u;
  next();
}

function receiptToken(submissionId) { return sign('receipt:' + submissionId).slice(0, 32); }
function checkReceiptToken(submissionId, token) { return safeEqual(receiptToken(submissionId), token || ''); }

module.exports = {
  createSessionCookie, clearSessionCookie, readSession, checkCredentials, requireAdmin,
  loginAllowed, loginFailed, loginSucceeded, receiptToken, checkReceiptToken,
};
