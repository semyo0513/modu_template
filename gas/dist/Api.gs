/**
 * Single entry point for the browser: google.script.run.api(action, token, payload).
 * Mirrors the REST API of the Node version (gas/adapter.js maps URLs to actions).
 */

var MAX_UPLOAD_MB = 20;
var FIELD_TYPES = ['text', 'textarea', 'date', 'checkbox', 'signature'];
var DATE_FORMATS = ['YYYY년 M월 D일', 'YYYY. MM. DD.', 'YYYY-MM-DD'];
var DEFAULT_SETTINGS = {
  fontFamily: 'Noto Sans KR', fontSize: 12, color: '#111111', description: '',
  thankYou: '제출이 완료되었습니다. 감사합니다.', allowDownload: true, notifyEmails: '', notifyAttachPdf: true,
};

function api(action, token, payload) {
  var p = payload || {};
  var h = PUBLIC_ACTIONS_[action];
  if (h) return h(p, token);
  h = ADMIN_ACTIONS_[action];
  if (!h) throw new Error('알 수 없는 요청입니다: ' + action);
  var admin = requireAdmin_(token);
  return h(p, admin, token);
}

var PUBLIC_ACTIONS_ = {
  login: function (p) { return login_(p.username, p.password); },
  logout: function (p, token) {
    if (token) CacheService.getScriptCache().remove('s:' + token);
    return { ok: true };
  },
  'form.get': function (p, token) {
    var t = formForFill_(p.slug, token);
    return { title: t.title, slug: t.slug, fileMime: t.fileMime, fields: t.fields, settings: t.settings, preview: !t.published };
  },
  'form.file': function (p, token) {
    var t = formForFill_(p.slug, token);
    return { b64: Utilities.base64Encode(DriveApp.getFileById(t.fileId).getBlob().getBytes()) };
  },
  'form.submit': function (p) { return submit_(p); },
};

var ADMIN_ACTIONS_ = {
  me: function (p, a) { var v = adminView_(a); v.mailEnabled = true; v.mailQuota = MailApp.getRemainingDailyQuota(); return v; },
  config: function (p, a) { return { google: {}, driveBrowse: a.role === 'super' }; },

  // ---- templates
  'templates.list': function (p, a) {
    var admins = readTable_('Admins');
    var names = {};
    admins.forEach(function (x) { names[x.id] = x.name || x.username; });
    var counts = {};
    readTable_('Submissions').forEach(function (s) { counts[s.templateId] = (counts[s.templateId] || 0) + 1; });
    return readTable_('Templates')
      .filter(function (t) { return (a.role === 'super' && !p.mine) || t.ownerId === a.id; })
      .map(function (r) { var t = templateView_(r); t.ownerName = names[t.ownerId]; t.submissionCount = counts[t.id] || 0; return t; })
      .sort(function (x, y) { return x.updatedAt < y.updatedAt ? 1 : -1; });
  },
  'templates.get': function (p, a) { return templateView_(ownedTemplate_(p.id, a)); },
  'templates.file': function (p, a) {
    var t = ownedTemplate_(p.id, a);
    return { b64: Utilities.base64Encode(DriveApp.getFileById(t.fileId).getBlob().getBytes()) };
  },
  'templates.create': function (p, a) {
    if (!p.b64) throw new Error('파일을 선택하세요.');
    if (p.b64.length > MAX_UPLOAD_MB * 1.37 * 1024 * 1024) throw new Error('파일이 너무 큽니다. (최대 ' + MAX_UPLOAD_MB + 'MB)');
    var bytes = Utilities.base64Decode(p.b64);
    return createTemplate_(a, p.title, bytes, p.name);
  },
  'templates.importDrive': function (p, a) {
    var id = p.fileId || extractDriveId_(p.url || '');
    if (!id || !/^[\w-]{10,}$/.test(id)) throw new Error('올바른 구글 드라이브 파일 ID 또는 링크가 아닙니다.');
    var file;
    try { file = DriveApp.getFileById(id); } catch (e) {
      throw new Error('파일을 열 수 없습니다. 링크 공유가 "링크가 있는 모든 사용자"로 되어 있는지 확인하세요.');
    }
    if (a.role !== 'super' && !canImport_(file, a)) {
      throw new Error('이 파일을 불러올 권한이 없습니다. 파일을 "링크가 있는 모든 사용자"로 공유하거나 내 이메일에 공유하세요.');
    }
    var mime = file.getMimeType();
    var blob = mime.indexOf('application/vnd.google-apps.') === 0 ? file.getAs('application/pdf') : file.getBlob();
    var name = file.getName();
    if (mime.indexOf('application/vnd.google-apps.') === 0 && !/\.pdf$/i.test(name)) name += '.pdf';
    var bytes = blob.getBytes();
    if (bytes.length > MAX_UPLOAD_MB * 1024 * 1024) throw new Error('파일이 너무 큽니다. (최대 ' + MAX_UPLOAD_MB + 'MB)');
    return createTemplate_(a, p.title, bytes, name);
  },
  'drive.search': function (p, a) {
    if (a.role !== 'super') throw new Error('최고 관리자만 드라이브를 검색할 수 있습니다.');
    var q = String(p.q || '').slice(0, 100).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    var types = "(mimeType = 'application/pdf' or mimeType = 'image/png' or mimeType = 'image/jpeg' or mimeType = 'image/webp'"
      + " or mimeType = 'application/vnd.google-apps.document' or mimeType = 'application/vnd.google-apps.presentation')";
    var query = 'trashed = false and ' + types + (q ? " and title contains '" + q + "'" : '');
    var it = DriveApp.searchFiles(query);
    var out = [];
    // skip the app's own files: uploaded originals and submitted PDFs (personal data)
    var own = {};
    own[props_().getProperty('ORIGINALS_ID')] = true;
    own[props_().getProperty('SUBMISSIONS_ID')] = true;
    readTable_('Templates').forEach(function (t) { if (t.folderId) own[t.folderId] = true; });
    while (it.hasNext() && out.length < 40) {
      var f = it.next();
      var parents = f.getParents();
      if (parents.hasNext() && own[parents.next().getId()]) continue;
      out.push({ id: f.getId(), name: f.getName(), mimeType: f.getMimeType(), modified: f.getLastUpdated().toISOString() });
    }
    return out;
  },
  'templates.save': function (p, a) {
    var t = ownedTemplate_(p.id, a);
    return withLock_(function () {
      var patch = { updatedAt: nowIso_() };
      if (typeof p.title === 'string' && p.title.trim()) patch.title = p.title.trim().slice(0, 200);
      if (p.fields) patch.fields = JSON.stringify(sanitizeFields_(p.fields));
      if (p.settings) patch.settings = JSON.stringify(sanitizeSettings_(p.settings));
      if (typeof p.published === 'boolean') patch.published = p.published ? '1' : '0';
      if (p.ownerId && p.ownerId !== t.ownerId) {
        if (a.role !== 'super') throw new Error('담당자 변경은 최고 관리자만 할 수 있습니다.');
        var owner = findRow_('Admins', 'id', p.ownerId);
        if (!owner) throw new Error('없는 관리자입니다.');
        patch.ownerId = owner.id;
        shareFolderWith_(t.folderId, owner);
      }
      var merged = updateRow_('Templates', t.id, patch);
      if (patch.title && patch.title !== t.title) renameTemplateStorage_(merged);
      merged.id = t.id;
      return templateView_(merged);
    });
  },
  'templates.replaceFile': function (p, a) {
    var t = ownedTemplate_(p.id, a);
    if (!p.b64) throw new Error('파일을 선택하세요.');
    var f = storeOriginal_(Utilities.base64Decode(p.b64), p.name);
    try { DriveApp.getFileById(t.fileId).setTrashed(true); } catch (e) { /* already gone */ }
    return withLock_(function () {
      var merged = updateRow_('Templates', t.id, { fileId: f.id, fileName: f.name, fileMime: f.mime, updatedAt: nowIso_() });
      return templateView_(merged);
    });
  },
  'templates.duplicate': function (p, a) {
    var t = ownedTemplate_(p.id, a);
    var bytes = DriveApp.getFileById(t.fileId).getBlob().getBytes();
    var copy = createTemplate_(a, t.title + ' (사본)', bytes, t.fileName);
    return withLock_(function () {
      return templateView_(updateRow_('Templates', copy.id, { fields: t.fields, settings: t.settings }));
    });
  },
  'templates.delete': function (p, a) {
    var t = ownedTemplate_(p.id, a);
    withLock_(function () {
      var subs = readTable_('Submissions').filter(function (s) { return s.templateId === t.id; });
      subs.sort(function (x, y) { return y._row - x._row; }).forEach(function (s) { sheet_('Submissions').deleteRow(s._row); });
      deleteRow_('Templates', t.id);
    });
    // moved to Drive trash (recoverable for 30 days)
    [t.fileId].forEach(function (id) { try { DriveApp.getFileById(id).setTrashed(true); } catch (e) { /* ignore */ } });
    if (t.folderId) { try { DriveApp.getFolderById(t.folderId).setTrashed(true); } catch (e) { /* ignore */ } }
    return { ok: true };
  },

  // ---- submissions
  'submissions.list': function (p, a) {
    var t = ownedTemplate_(p.id, a);
    var view = templateView_(t);
    var list = readTable_('Submissions')
      .filter(function (s) { return s.templateId === t.id; })
      .map(function (s) {
        return { id: s.id, templateId: s.templateId, createdAt: s.createdAt, values: JSON.parse(s.values || '{}'),
          driveUrl: 'https://drive.google.com/file/d/' + s.pdfFileId + '/view' };
      })
      .sort(function (x, y) { return x.createdAt < y.createdAt ? 1 : -1; });
    return { template: view, submissions: list };
  },
  'submissions.pdf': function (p, a) {
    var s = findRow_('Submissions', 'id', p.id);
    if (!s) throw new Error('제출본을 찾을 수 없습니다.');
    ownedTemplate_(s.templateId, a);
    var f = DriveApp.getFileById(s.pdfFileId);
    return { b64: Utilities.base64Encode(f.getBlob().getBytes()), name: f.getName() };
  },
  'submissions.delete': function (p, a) {
    var s = findRow_('Submissions', 'id', p.id);
    if (!s) throw new Error('제출본을 찾을 수 없습니다.');
    var t = ownedTemplate_(s.templateId, a);
    withLock_(function () {
      deleteRow_('Submissions', s.id);
      removeResponseRow_(t, s.id);
    });
    try { DriveApp.getFileById(s.pdfFileId).setTrashed(true); } catch (e) { /* ignore */ }
    return { ok: true };
  },

  // ---- my account
  'me.update': function (p, a) {
    var email = typeof p.email === 'string' ? p.email.trim() : a.email;
    if (email && !parseEmails_(email).length) throw new Error('이메일 형식이 올바르지 않습니다.');
    var name = typeof p.name === 'string' ? p.name.trim().slice(0, 60) : a.name;
    return withLock_(function () { return adminView_(updateRow_('Admins', a.id, { name: name, email: email })); });
  },
  'me.password': function (p, a, token) {
    if (!verifyPassword_(p.current || '', a.passwordHash)) throw new Error('현재 비밀번호가 올바르지 않습니다.');
    var err = validatePassword_(p.next);
    if (err) throw new Error(err);
    var updated = withLock_(function () {
      return updateRow_('Admins', a.id, { passwordHash: hashPassword_(p.next), passwordVersion: String(Number(a.passwordVersion) + 1) });
    });
    CacheService.getScriptCache().remove('s:' + token);
    updated.id = a.id;
    return { ok: true, token: newSession_(updated) }; // other sessions end, this browser gets a new token
  },
  'mail.test': function (p, a) {
    var to = parseEmails_(p.to || a.email)[0];
    if (!to) throw new Error('받을 이메일 주소가 없습니다. 내 계정에서 이메일을 먼저 등록하세요.');
    MailApp.sendEmail({ to: to, subject: '[' + APP_NAME + '] 메일 설정 테스트', body: '알림 메일이 정상적으로 발송됩니다.', name: APP_NAME });
    return { ok: true, to: to };
  },

  // ---- admins (super only)
  'users.list': function (p, a) {
    if (a.role !== 'super') throw new Error('최고 관리자만 할 수 있습니다.');
    var counts = {};
    readTable_('Templates').forEach(function (t) { counts[t.ownerId] = (counts[t.ownerId] || 0) + 1; });
    return readTable_('Admins').map(function (r) { var v = adminView_(r); v.templateCount = counts[r.id] || 0; return v; });
  },
  'users.create': function (p, a) {
    if (a.role !== 'super') throw new Error('최고 관리자만 할 수 있습니다.');
    var username = String(p.username || '').trim();
    var err = validateUsername_(username) || validatePassword_(p.password);
    if (err) throw new Error(err);
    var email = String(p.email || '').trim();
    if (email && !parseEmails_(email).length) throw new Error('이메일 형식이 올바르지 않습니다.');
    return withLock_(function () {
      if (findAdminByUsername_(username)) throw new Error('이미 있는 아이디입니다.');
      var row = {
        id: newId_(12), username: username, name: String(p.name || '').trim().slice(0, 60), email: email,
        passwordHash: hashPassword_(p.password), role: p.role === 'super' ? 'super' : 'admin', passwordVersion: '1', createdAt: nowIso_(),
      };
      insertRow_('Admins', row);
      return adminView_(row);
    });
  },
  'users.update': function (p, a) {
    if (a.role !== 'super') throw new Error('최고 관리자만 할 수 있습니다.');
    return withLock_(function () {
      var u = findRow_('Admins', 'id', p.id);
      if (!u) throw new Error('없는 관리자입니다.');
      var role = p.role === 'super' || p.role === 'admin' ? p.role : u.role;
      if (u.role === 'super' && role !== 'super' && superCount_() <= 1) throw new Error('최고 관리자는 최소 1명 있어야 합니다.');
      var email = typeof p.email === 'string' ? p.email.trim() : u.email;
      if (email && !parseEmails_(email).length) throw new Error('이메일 형식이 올바르지 않습니다.');
      var patch = { name: typeof p.name === 'string' ? p.name.trim().slice(0, 60) : u.name, email: email, role: role };
      if (p.password) {
        var err = validatePassword_(p.password);
        if (err) throw new Error(err);
        patch.passwordHash = hashPassword_(p.password);
        patch.passwordVersion = String(Number(u.passwordVersion) + 1);
      }
      var merged = updateRow_('Admins', u.id, patch);
      if (email && email !== u.email) {
        readTable_('Templates').forEach(function (t) { if (t.ownerId === u.id) shareFolderWith_(t.folderId, merged); });
      }
      return adminView_(merged);
    });
  },
  'users.delete': function (p, a) {
    if (a.role !== 'super') throw new Error('최고 관리자만 할 수 있습니다.');
    return withLock_(function () {
      var u = findRow_('Admins', 'id', p.id);
      if (!u) throw new Error('없는 관리자입니다.');
      if (u.id === a.id) throw new Error('자기 자신은 삭제할 수 없습니다.');
      if (u.role === 'super' && superCount_() <= 1) throw new Error('최고 관리자는 최소 1명 있어야 합니다.');
      readTable_('Templates').forEach(function (t) {
        if (t.ownerId === u.id) updateRow_('Templates', t.id, { ownerId: a.id });
      });
      deleteRow_('Admins', u.id);
      return { ok: true };
    });
  },
};

// ---------------------------------------------------------------- helpers
function superCount_() { return readTable_('Admins').filter(function (x) { return x.role === 'super'; }).length; }

function templateView_(r) {
  return {
    id: r.id, title: r.title, slug: r.slug, fileName: r.fileName, fileMime: r.fileMime,
    fields: JSON.parse(r.fields || '[]'),
    settings: Object.assign({}, DEFAULT_SETTINGS, JSON.parse(r.settings || '{}')),
    published: r.published === '1', ownerId: r.ownerId || null,
    createdAt: r.createdAt, updatedAt: r.updatedAt,
    sheetUrl: r.sheetId ? 'https://docs.google.com/spreadsheets/d/' + r.sheetId + '/edit' : null,
    folderUrl: r.folderId ? 'https://drive.google.com/drive/folders/' + r.folderId : null,
  };
}

function ownedTemplate_(id, admin) {
  var t = findRow_('Templates', 'id', id);
  if (!t || (admin.role !== 'super' && t.ownerId !== admin.id)) throw new Error('문서를 찾을 수 없습니다.');
  return t;
}

function formForFill_(slug, token) {
  var r = findRow_('Templates', 'slug', String(slug || ''));
  var preview = false;
  if (r && r.published !== '1') {
    try { requireAdmin_(token); preview = true; } catch (e) { r = null; }
  }
  if (!r) throw new Error('문서를 찾을 수 없거나 아직 배포되지 않았습니다.');
  var v = templateView_(r);
  v.fileId = r.fileId;
  v.published = !preview;
  return v;
}

function sniffMime_(bytes) {
  var b = function (i) { return bytes[i] & 0xff; };
  var head = '';
  for (var i = 0; i < Math.min(1024, bytes.length); i++) head += String.fromCharCode(b(i));
  if (head.indexOf('%PDF-') >= 0) return 'application/pdf';
  if (b(0) === 0x89 && head.slice(1, 4) === 'PNG') return 'image/png';
  if (b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return 'image/jpeg';
  if (head.slice(0, 4) === 'RIFF' && head.slice(8, 12) === 'WEBP') return 'image/webp';
  return null;
}
var EXT_ = { 'application/pdf': '.pdf', 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };

function storeOriginal_(bytes, name) {
  var mime = sniffMime_(bytes);
  if (!mime) throw new Error('PDF, PNG, JPG, WEBP 파일만 업로드할 수 있습니다.');
  var fileName = String(name || ('document' + EXT_[mime])).slice(0, 200);
  var file = folder_('ORIGINALS_ID').createFile(Utilities.newBlob(bytes, mime, fileName));
  return { id: file.getId(), name: fileName, mime: mime };
}

function safeName_(s) { return String(s).replace(/[\\/:*?"<>|]/g, '_').slice(0, 100); }

function createTemplate_(admin, title, bytes, originalName) {
  var f = storeOriginal_(bytes, originalName);
  var clean = String(title || originalName || '새 문서').replace(/\.(pdf|png|jpe?g|webp)$/i, '').slice(0, 200) || '새 문서';
  var folder = folder_('SUBMISSIONS_ID').createFolder(safeName_(clean));
  var ss = SpreadsheetApp.create('응답 - ' + safeName_(clean));
  DriveApp.getFileById(ss.getId()).moveTo(folder);
  var sh = ss.getSheets()[0].setName('응답');
  sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).setNumberFormat('@');
  sh.getRange(1, 1).setValue('제출일시').setFontWeight('bold'); // field columns, PDF and 제출ID are added on first submission
  sh.setFrozenRows(1);
  shareFolderWith_(folder.getId(), admin);
  var t = nowIso_();
  var settings = Object.assign({}, DEFAULT_SETTINGS, { notifyEmails: admin.email || '' });
  var row = {
    id: newId_(16), title: clean, slug: newSlug_(), fileId: f.id, fileName: f.name, fileMime: f.mime,
    fields: '[]', settings: JSON.stringify(settings), published: '0', ownerId: admin.id,
    folderId: folder.getId(), sheetId: ss.getId(), createdAt: t, updatedAt: t,
  };
  withLock_(function () { insertRow_('Templates', row); });
  return templateView_(row);
}

function renameTemplateStorage_(t) {
  try { DriveApp.getFolderById(t.folderId).setName(safeName_(t.title)); } catch (e) { /* ignore */ }
  try { DriveApp.getFileById(t.sheetId).setName('응답 - ' + safeName_(t.title)); } catch (e) { /* ignore */ }
}

/** Lets an admin (other than the script owner) open their documents' submission folder in Drive. */
function shareFolderWith_(folderId, admin) {
  if (!folderId || !admin || !admin.email) return;
  if (admin.email.toLowerCase() === Session.getEffectiveUser().getEmail().toLowerCase()) return;
  try { DriveApp.getFolderById(folderId).addViewer(admin.email); } catch (e) {
    console.warn('폴더 공유 실패 (' + admin.email + '): ' + e.message);
  }
}

function canImport_(file, admin) {
  try {
    var access = file.getSharingAccess();
    if (access === DriveApp.Access.ANYONE || access === DriveApp.Access.ANYONE_WITH_LINK) return true;
  } catch (e) { /* ignore */ }
  if (!admin.email) return false;
  var me = admin.email.toLowerCase();
  var people = [];
  try { people = file.getEditors().concat(file.getViewers()); } catch (e) { /* ignore */ }
  return people.some(function (u) { return String(u.getEmail()).toLowerCase() === me; });
}

function extractDriveId_(url) {
  var m = String(url).match(/\/d\/([\w-]{10,})/) || String(url).match(/[?&]id=([\w-]{10,})/);
  if (m) return m[1];
  return /^[\w-]{20,}$/.test(url) ? url : '';
}

// ---------------------------------------------------------------- validation (same rules as the Node version)
function clamp_(n, lo, hi, d) { n = Number(n); if (!isFinite(n)) return d; return Math.min(hi, Math.max(lo, n)); }
function str_(v, max) { return typeof v === 'string' ? v.slice(0, max || 200) : ''; }
function color_(v) { return typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : ''; }

function sanitizeFields_(input) {
  if (!Array.isArray(input)) return [];
  return input.slice(0, 200).map(function (f) {
    var type = FIELD_TYPES.indexOf(f.type) >= 0 ? f.type : 'text';
    var out = {
      id: str_(f.id, 40) || newId_(6), type: type,
      page: Math.floor(clamp_(f.page, 0, 9999, 0)),
      x: clamp_(f.x, 0, 1, 0), y: clamp_(f.y, 0, 1, 0), w: clamp_(f.w, 0.002, 1, 0.2), h: clamp_(f.h, 0.002, 1, 0.03),
      label: str_(f.label, 100), placeholder: str_(f.placeholder, 100), required: !!f.required,
      fontFamily: str_(f.fontFamily, 60),
      fontSize: f.fontSize === '' || f.fontSize == null ? null : clamp_(f.fontSize, 4, 200, null),
      color: color_(f.color), align: ['left', 'center', 'right'].indexOf(f.align) >= 0 ? f.align : 'left',
      maxLength: f.maxLength ? Math.floor(clamp_(f.maxLength, 1, 5000, 0)) : 0,
    };
    if (type === 'date') {
      out.dateFormat = DATE_FORMATS.indexOf(f.dateFormat) >= 0 ? f.dateFormat : DATE_FORMATS[0];
      out.defaultToday = !!f.defaultToday;
    }
    return out;
  });
}

function sanitizeSettings_(s) {
  s = s || {};
  return {
    fontFamily: str_(s.fontFamily, 60) || 'Noto Sans KR',
    fontSize: clamp_(s.fontSize, 4, 200, 12),
    color: color_(s.color) || '#111111',
    description: str_(s.description, 2000),
    thankYou: str_(s.thankYou, 500) || '제출이 완료되었습니다. 감사합니다.',
    allowDownload: s.allowDownload !== false,
    notifyEmails: parseEmails_(s.notifyEmails).join(', '),
    notifyAttachPdf: s.notifyAttachPdf !== false,
  };
}

function parseEmails_(text) {
  var re = /^[^\s@<>(),;:"\\[\]]+@[^\s@<>(),;:"\\[\]]+\.[^\s@<>(),;:"\\[\]]+$/;
  var seen = {};
  return String(text || '').split(/[\s,;]+/).filter(function (e) {
    e = e.trim();
    if (!e || seen[e] || !re.test(e) || e.length > 254) return false;
    seen[e] = true;
    return true;
  }).slice(0, 20);
}
