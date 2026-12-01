/**
 * Admin accounts (stored in the DB sheet) and login sessions (CacheService, 6 h).
 * Passwords: PBKDF2-HMAC-SHA256, 2000 iterations, random salt.
 */

var SESSION_SECONDS = 6 * 60 * 60;
var PBKDF2_ITER = 2000;

function bytesOf_(s) { return Utilities.newBlob(String(s)).getBytes(); }

function pbkdf2_(password, saltBytes, iter) {
  var key = bytesOf_(password);
  var u = Utilities.computeHmacSha256Signature(saltBytes.concat([0, 0, 0, 1]), key);
  var t = u.slice();
  for (var i = 1; i < iter; i++) {
    u = Utilities.computeHmacSha256Signature(u, key);
    for (var j = 0; j < t.length; j++) t[j] ^= u[j];
  }
  return t;
}

function hashPassword_(password) {
  var salt = bytesOf_(Utilities.getUuid());
  return ['pbkdf2', PBKDF2_ITER, Utilities.base64Encode(salt), Utilities.base64Encode(pbkdf2_(password, salt, PBKDF2_ITER))].join('$');
}

function verifyPassword_(password, stored) {
  var parts = String(stored || '').split('$');
  if (parts[0] !== 'pbkdf2' || parts.length !== 4) return false;
  var expected = parts[3];
  var actual = Utilities.base64Encode(pbkdf2_(password, Utilities.base64Decode(parts[2]), Number(parts[1])));
  // constant-time compare
  if (actual.length !== expected.length) return false;
  var diff = 0;
  for (var i = 0; i < actual.length; i++) diff |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

function validatePassword_(pw) {
  if (typeof pw !== 'string' || pw.length < 8) return '비밀번호는 8자 이상이어야 합니다.';
  if (pw.length > 200) return '비밀번호가 너무 깁니다.';
  return null;
}
function validateUsername_(u) {
  if (typeof u !== 'string' || !/^[a-zA-Z0-9._@-]{3,40}$/.test(u)) return '아이디는 영문·숫자·._@- 3~40자로 입력하세요.';
  return null;
}

function adminView_(r) {
  return {
    id: r.id, username: r.username, name: r.name, email: r.email, role: r.role,
    createdAt: r.createdAt, lastLoginAt: r.lastLoginAt || null,
  };
}

function findAdminByUsername_(username) {
  var u = String(username || '').toLowerCase();
  var rows = readTable_('Admins');
  for (var i = 0; i < rows.length; i++) if (rows[i].username.toLowerCase() === u) return rows[i];
  return null;
}

function newSession_(admin) {
  var token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  CacheService.getScriptCache().put('s:' + token, JSON.stringify({ uid: admin.id, pv: admin.passwordVersion }), SESSION_SECONDS);
  return token;
}

/** Returns the admin for a session token, or throws an AUTH error. */
function requireAdmin_(token) {
  if (!token || typeof token !== 'string' || token.length > 100) throw new Error('AUTH: 로그인이 필요합니다.');
  var raw = CacheService.getScriptCache().get('s:' + token);
  if (!raw) throw new Error('AUTH: 로그인이 만료되었습니다. 다시 로그인하세요.');
  var s = JSON.parse(raw);
  var admin = findRow_('Admins', 'id', s.uid);
  if (!admin || admin.passwordVersion !== String(s.pv)) throw new Error('AUTH: 다시 로그인하세요.');
  return admin;
}

function requireSuper_(token) {
  var a = requireAdmin_(token);
  if (a.role !== 'super') throw new Error('최고 관리자만 할 수 있습니다.');
  return a;
}

function login_(username, password) {
  var cache = CacheService.getScriptCache();
  var key = 'login:' + String(username || '').toLowerCase().slice(0, 60);
  var tries = Number(cache.get(key) || 0);
  if (tries >= 10) throw new Error('로그인 시도가 너무 많습니다. 15분 후 다시 시도하세요.');
  var row = findAdminByUsername_(username);
  if (!row || !verifyPassword_(password || '', row.passwordHash)) {
    cache.put(key, String(tries + 1), 15 * 60);
    throw new Error('아이디 또는 비밀번호가 올바르지 않습니다.');
  }
  cache.remove(key);
  withLock_(function () { updateRow_('Admins', row.id, { lastLoginAt: nowIso_() }); });
  return { token: newSession_(row), me: adminView_(row) };
}

/**
 * The script owner, when signed in to Google, is logged in automatically as the
 * super admin created by setup (matched by e-mail). Returns a token or null.
 */
function ownerAutoLogin_() {
  try {
    var active = Session.getActiveUser().getEmail();
    var owner = Session.getEffectiveUser().getEmail();
    if (!active || active !== owner || !isSetUp_()) return null;
    var rows = readTable_('Admins');
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].role === 'super' && rows[i].email.toLowerCase() === owner.toLowerCase()) return newSession_(rows[i]);
    }
  } catch (e) { /* identity not available */ }
  return null;
}

function isOwnerRunning_() {
  var active = '';
  try { active = Session.getActiveUser().getEmail(); } catch (e) { /* ignore */ }
  return !!active && active === Session.getEffectiveUser().getEmail();
}
