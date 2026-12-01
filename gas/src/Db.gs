/**
 * Storage: one "DB" spreadsheet (서식·관리자·제출 목록) + Drive folders.
 *
 *   내 드라이브/모두의 서식/
 *     모두의서식_DB          ← this spreadsheet (owner only – holds password hashes)
 *     원본/                  ← uploaded templates
 *     제출본/<문서 제목>/     ← submitted PDFs + "응답 - <제목>" sheet (shared with the doc's admin)
 *
 * Every cell is stored as plain text so Sheets never re-interprets values (dates, leading zeros…).
 * Functions ending with "_" are private: google.script.run cannot call them.
 */

var ROOT_FOLDER_NAME = '모두의 서식';
var TABLES = {
  Templates: ['id', 'title', 'slug', 'fileId', 'fileName', 'fileMime', 'fields', 'settings', 'published',
    'ownerId', 'folderId', 'sheetId', 'createdAt', 'updatedAt'],
  Admins: ['id', 'username', 'name', 'email', 'passwordHash', 'role', 'passwordVersion', 'createdAt', 'lastLoginAt'],
  Submissions: ['id', 'templateId', 'createdAt', 'values', 'pdfFileId'],
};
var CELL_LIMIT = 49000;

function props_() { return PropertiesService.getScriptProperties(); }

function isSetUp_() { return !!props_().getProperty('DB_ID'); }

var dbCache_ = null;
function db_() {
  if (!dbCache_) {
    var id = props_().getProperty('DB_ID');
    if (!id) throw new Error('아직 설정되지 않았습니다. Apps Script 편집기에서 setup 함수를 먼저 실행하세요.');
    dbCache_ = SpreadsheetApp.openById(id);
  }
  return dbCache_;
}

function sheet_(name) {
  var sh = db_().getSheetByName(name);
  if (!sh) throw new Error('DB 시트가 없습니다: ' + name);
  return sh;
}

/** Reads a table as an array of objects (all values are strings). */
function readTable_(name) {
  var sh = sheet_(name);
  var cols = TABLES[name];
  var n = sh.getLastRow() - 1;
  if (n <= 0) return [];
  var values = sh.getRange(2, 1, n, cols.length).getValues();
  var out = [];
  for (var i = 0; i < values.length; i++) {
    if (!values[i][0]) continue;
    var o = { _row: i + 2 };
    for (var c = 0; c < cols.length; c++) o[cols[c]] = String(values[i][c] == null ? '' : values[i][c]);
    out.push(o);
  }
  return out;
}

function findRow_(name, key, value) {
  var rows = readTable_(name);
  for (var i = 0; i < rows.length; i++) if (rows[i][key] === String(value)) return rows[i];
  return null;
}

function toRow_(name, obj) {
  return TABLES[name].map(function (c) {
    var v = obj[c] == null ? '' : String(obj[c]);
    if (v.length > CELL_LIMIT) throw new Error('저장할 내용이 너무 큽니다. (입력칸 수를 줄여 주세요)');
    return v;
  });
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function insertRow_(name, obj) {
  var sh = sheet_(name);
  sh.appendRow(toRow_(name, obj));
}

function updateRow_(name, id, patch) {
  var row = findRow_(name, 'id', id);
  if (!row) throw new Error('데이터를 찾을 수 없습니다.');
  var merged = {};
  TABLES[name].forEach(function (c) { merged[c] = patch.hasOwnProperty(c) ? patch[c] : row[c]; });
  sheet_(name).getRange(row._row, 1, 1, TABLES[name].length).setValues([toRow_(name, merged)]);
  return merged;
}

function deleteRow_(name, id) {
  var row = findRow_(name, 'id', id);
  if (row) sheet_(name).deleteRow(row._row);
}

function folder_(key) { return DriveApp.getFolderById(props_().getProperty(key)); }

function nowIso_() { return new Date().toISOString(); }
function newId_(len) {
  return Utilities.getUuid().replace(/-/g, '').slice(0, len || 16);
}
function newSlug_() {
  var alphabet = 'abcdefghijkmnpqrstuvwxyz23456789';
  var s = '';
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid());
  for (var i = 0; i < 10; i++) s += alphabet[(bytes[i] & 0xff) % alphabet.length];
  return s;
}

/** Creates the folders and DB spreadsheet (idempotent). */
function createStorage_() {
  var p = props_();
  if (p.getProperty('DB_ID')) return false;
  var root = DriveApp.createFolder(ROOT_FOLDER_NAME);
  var originals = root.createFolder('원본');
  var submissions = root.createFolder('제출본');
  var ss = SpreadsheetApp.create('모두의서식_DB');
  DriveApp.getFileById(ss.getId()).moveTo(root);
  Object.keys(TABLES).forEach(function (name, i) {
    var sh = i === 0 ? ss.getSheets()[0].setName(name) : ss.insertSheet(name);
    sh.getRange(1, 1, sh.getMaxRows(), TABLES[name].length).setNumberFormat('@');
    sh.getRange(1, 1, 1, TABLES[name].length).setValues([TABLES[name]]).setFontWeight('bold');
    sh.setFrozenRows(1);
  });
  p.setProperties({
    ROOT_ID: root.getId(), ORIGINALS_ID: originals.getId(), SUBMISSIONS_ID: submissions.getId(), DB_ID: ss.getId(),
  });
  dbCache_ = ss;
  return true;
}
