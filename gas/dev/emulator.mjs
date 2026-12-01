// Local emulator for the Apps Script build (development/testing only).
// Implements the small subset of Apps Script services the app uses, in memory.
//   node gas/build.mjs && node gas/dev/emulator.mjs   →  http://localhost:8099/exec
// Env: PORT, EMU_OWNER_VISIT=1 (browser visits count as the script owner → auto-login)
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(here, '..', 'dist');
const PORT = Number(process.env.PORT || 8099);
const BASE = `http://localhost:${PORT}/exec`;
const OWNER = 'owner@test.local';
let activeUser = '';

// ---------- bytes (Apps Script uses signed Java bytes) ----------
const toSigned = (buf) => Array.from(buf, (b) => (b > 127 ? b - 256 : b));
const toBuf = (v) => (typeof v === 'string' ? Buffer.from(v, 'utf8') : Buffer.from(Uint8Array.from(v, (b) => b & 0xff)));

class Blob {
  constructor(bytes, type, name) { this.buf = toBuf(bytes || []); this.type = type || 'application/octet-stream'; this.name = name || ''; }
  getBytes() { return toSigned(this.buf); }
  getContentType() { return this.type; }
  getName() { return this.name; }
  setName(n) { this.name = n; return this; }
  getDataAsString() { return this.buf.toString('utf8'); }
}

const Utilities = {
  DigestAlgorithm: { SHA_256: 'sha256', MD5: 'md5' },
  getUuid: () => crypto.randomUUID(),
  base64Encode: (v) => toBuf(v).toString('base64'),
  base64Decode: (s) => toSigned(Buffer.from(s, 'base64')),
  newBlob: (data, type, name) => new Blob(data, type, name),
  computeDigest: (alg, v) => toSigned(crypto.createHash(alg).update(toBuf(v)).digest()),
  computeHmacSha256Signature: (v, key) => toSigned(crypto.createHmac('sha256', toBuf(key)).update(toBuf(v)).digest()),
  formatDate(date, tz, fmt) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
      timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hour12: false,
    }).formatToParts(date).map((p) => [p.type, p.value]));
    const H = Number(parts.hour) % 24;
    const pad = (n) => String(n).padStart(2, '0');
    const map = {
      yyyy: parts.year, MM: pad(parts.month), M: String(Number(parts.month)), dd: pad(parts.day), d: String(Number(parts.day)),
      HH: pad(H), h: String(H % 12 || 12), mm: pad(parts.minute), ss: pad(parts.second), a: H < 12 ? 'AM' : 'PM',
    };
    return fmt.replace(/yyyy|MM|M|dd|d|HH|h|mm|ss|a/g, (t) => map[t]);
  },
};

// ---------- Drive ----------
const drive = new Map();
let nextId = 1;
const newDriveId = () => `id${String(nextId++).padStart(6, '0')}_${crypto.randomBytes(8).toString('hex')}`;
const iter = (arr) => { let i = 0; return { hasNext: () => i < arr.length, next: () => arr[i++] }; };

class File {
  constructor(id) { this.id = id; }
  get r() { const r = drive.get(this.id); if (!r || r.trashed) throw new Error('File not found: ' + this.id); return r; }
  getId() { return this.id; }
  getName() { return this.r.name; }
  setName(n) { this.r.name = n; return this; }
  getMimeType() { return this.r.mime; }
  getBlob() { return new Blob(this.r.bytes, this.r.mime, this.r.name); }
  getAs(mime) { return new Blob(this.r.bytes, mime, this.r.name); }
  getSize() { return this.r.bytes.length; }
  getUrl() { return `https://drive.google.com/file/d/${this.id}/view`; }
  setTrashed(v) { this.r.trashed = !!v; return this; }
  moveTo(folder) { this.r.parentId = folder.getId(); return this; }
  getParents() { return iter(this.r.parentId ? [new Folder(this.r.parentId)] : []); }
  getLastUpdated() { return new Date(this.r.updated); }
  getSharingAccess() { return this.r.sharing || 'PRIVATE'; }
  getEditors() { return []; }
  getViewers() { return []; }
}
class Folder extends File {
  getUrl() { return `https://drive.google.com/drive/folders/${this.id}`; }
  createFolder(name) { return createDrive('folder', name, null, this.id); }
  createFile(blob) { return createDrive('file', blob.getName(), blob, this.id); }
  addViewer(email) { (this.r.viewers ||= []).push(email); return this; }
}
function createDrive(type, name, blob, parentId) {
  const id = newDriveId();
  drive.set(id, { type, name, mime: type === 'folder' ? 'application/vnd.google-apps.folder' : blob.getContentType(),
    bytes: blob ? blob.buf : Buffer.alloc(0), parentId, trashed: false, updated: Date.now() });
  return type === 'folder' ? new Folder(id) : new File(id);
}
const DriveApp = {
  Access: { ANYONE: 'ANYONE', ANYONE_WITH_LINK: 'ANYONE_WITH_LINK', PRIVATE: 'PRIVATE' },
  createFolder: (name) => createDrive('folder', name, null, 'root'),
  getFolderById: (id) => { const f = new Folder(id); f.r; return f; },
  getFileById: (id) => { const f = new File(id); f.r; return f; },
  searchFiles(q) {
    const m = q.match(/title contains '((?:[^'\\]|\\.)*)'/);
    const term = m ? m[1].replace(/\\(.)/g, '$1') : '';
    return iter([...drive.entries()]
      .filter(([, r]) => r.type === 'file' && !r.trashed && /pdf|image/.test(r.mime) && r.name.includes(term))
      .map(([id]) => new File(id)));
  },
};

// ---------- Sheets ----------
const sheets = new Map();
class Range {
  constructor(sh, r, c, nr, nc) { Object.assign(this, { sh, r, c, nr, nc }); }
  getValues() {
    return Array.from({ length: this.nr }, (_, i) => Array.from({ length: this.nc }, (_, j) => {
      const row = this.sh.rows[this.r - 1 + i];
      return row && row[this.c - 1 + j] != null ? row[this.c - 1 + j] : '';
    }));
  }
  getValue() { return this.getValues()[0][0]; }
  setValues(v) {
    v.forEach((rowVals, i) => {
      const row = (this.sh.rows[this.r - 1 + i] ||= []);
      rowVals.forEach((x, j) => { row[this.c - 1 + j] = x; });
    });
    return this;
  }
  setValue(x) { return this.setValues([[x]]); }
  setNumberFormat() { return this; }
  setFontWeight() { return this; }
}
class Sheet {
  constructor(name) { this.name = name; this.rows = []; }
  setName(n) { this.name = n; return this; }
  getName() { return this.name; }
  getLastRow() { let n = 0; this.rows.forEach((r, i) => { if (r && r.some((x) => x !== '' && x != null)) n = i + 1; }); return n; }
  getLastColumn() { return Math.max(0, ...this.rows.map((r) => (r ? r.length : 0))); }
  getMaxRows() { return 1000; }
  getMaxColumns() { return 26; }
  getRange(r, c, nr = 1, nc = 1) { return new Range(this, r, c, nr, nc); }
  appendRow(arr) { this.rows[this.getLastRow()] = [...arr]; return this; }
  deleteRow(r) { this.rows.splice(r - 1, 1); return this; }
  setFrozenRows() { return this; }
}
class Spreadsheet {
  constructor(id) { this.id = id; }
  get s() { return sheets.get(this.id); }
  getId() { return this.id; }
  getUrl() { return `https://docs.google.com/spreadsheets/d/${this.id}/edit`; }
  getSheets() { return this.s.list; }
  getSheetByName(n) { return this.s.list.find((x) => x.name === n) || null; }
  insertSheet(n) { const sh = new Sheet(n); this.s.list.push(sh); return sh; }
}
const SpreadsheetApp = {
  create(name) {
    const f = createDrive('file', name, new Blob([], 'application/vnd.google-apps.spreadsheet', name), 'root');
    sheets.set(f.getId(), { list: [new Sheet('Sheet1')] });
    return new Spreadsheet(f.getId());
  },
  openById(id) { if (!sheets.has(id)) throw new Error('Spreadsheet not found'); return new Spreadsheet(id); },
};

// ---------- misc services ----------
const props = new Map();
const cache = new Map();
const mails = [];
class HtmlOutput {
  constructor(content) { this.content = content; this.title = ''; }
  setTitle(t) { this.title = t; return this; }
  addMetaTag() { return this; }
  setXFrameOptionsMode() { return this; }
  getContent() { return this.content; }
}
const services = {
  Utilities, DriveApp, SpreadsheetApp,
  PropertiesService: { getScriptProperties: () => ({
    getProperty: (k) => (props.has(k) ? props.get(k) : null),
    setProperty(k, v) { props.set(k, String(v)); return this; },
    setProperties(o) { for (const [k, v] of Object.entries(o)) props.set(k, String(v)); return this; },
    getProperties: () => Object.fromEntries(props),
  }) },
  CacheService: { getScriptCache: () => ({
    get: (k) => { const e = cache.get(k); if (!e || e.exp < Date.now()) return null; return e.v; },
    put: (k, v, ttl = 600) => { cache.set(k, { v: String(v), exp: Date.now() + ttl * 1000 }); },
    remove: (k) => { cache.delete(k); },
  }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }) },
  MailApp: {
    sendEmail(o) { mails.push({ ...o, attachments: (o.attachments || []).map((b) => ({ name: b.getName(), type: b.getContentType(), size: b.buf.length })) }); },
    getRemainingDailyQuota: () => 100 - mails.length,
  },
  Session: {
    getActiveUser: () => ({ getEmail: () => activeUser }),
    getEffectiveUser: () => ({ getEmail: () => OWNER }),
    getScriptTimeZone: () => 'Asia/Seoul',
  },
  ScriptApp: { getService: () => ({ getUrl: () => BASE }) },
  HtmlService: {
    XFrameOptionsMode: { DEFAULT: 'DEFAULT', ALLOWALL: 'ALLOWALL' },
    createHtmlOutput: (html) => new HtmlOutput(html),
    createHtmlOutputFromFile: (name) => new HtmlOutput(fs.readFileSync(path.join(dist, `${name}.html`), 'utf8')),
  },
  Logger: { log: (...a) => console.log('[Logger]', ...a) },
  console,
};

const ctx = vm.createContext({ ...services });
if (process.env.EMU_BUNDLE === '1') {
  // test the single-file build exactly as it is pasted into the editor
  vm.runInContext(fs.readFileSync(path.resolve(here, '..', 'bundle', 'Code.gs'), 'utf8'), ctx, { filename: 'Code.gs' });
  services.HtmlService.createHtmlOutputFromFile = () => { throw new Error('bundle must not read HTML files'); };
} else {
  for (const f of fs.readdirSync(dist).filter((x) => x.endsWith('.gs')).sort()) {
    vm.runInContext(fs.readFileSync(path.join(dist, f), 'utf8'), ctx, { filename: f });
  }
}

// optional: a file in "My Drive" to test Drive search/import (EMU_SEED_PDF=/path/to/file.pdf)
if (process.env.EMU_SEED_PDF) createDrive('file', '내 드라이브 서식.pdf', new Blob(fs.readFileSync(process.env.EMU_SEED_PDF), 'application/pdf', '내 드라이브 서식.pdf'), 'root');

// run setup() as the owner from the "editor"
activeUser = OWNER;
console.log(ctx.setup());
activeUser = process.env.EMU_OWNER_VISIT === '1' ? OWNER : '';

const SHIM = `<script>
(function(){
  function runner(ok, fail) {
    return new Proxy({}, { get: function(_, name) {
      if (name === 'withSuccessHandler') return function(h){ return runner(h, fail); };
      if (name === 'withFailureHandler') return function(h){ return runner(ok, h); };
      return function() {
        var args = Array.prototype.slice.call(arguments);
        fetch('/rpc', { method: 'POST', body: JSON.stringify({ fn: name, args: args }) })
          .then(function(r){ return r.json(); })
          .then(function(r){ if (r.error) { fail && fail(new Error(r.error)); } else { ok && ok(r.result); } });
      };
    }});
  }
  window.google = { script: { run: runner() } };
})();
</script>`;

http.createServer((req, res) => {
  const url = new URL(req.url, BASE);
  if (url.pathname === '/exec' && req.method === 'GET') {
    try {
      const out = ctx.doGet({ parameter: Object.fromEntries(url.searchParams) });
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${out.title}</title>${SHIM}</head><body>${out.getContent()}</body></html>`);
    } catch (e) { res.writeHead(500); res.end(String(e.stack)); }
    return;
  }
  if (url.pathname === '/rpc' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      let result;
      try {
        const { fn, args } = JSON.parse(body);
        if (/_$/.test(fn) || typeof ctx[fn] !== 'function') throw new Error('Script function not found: ' + fn);
        result = { result: JSON.parse(JSON.stringify(ctx[fn](...args) ?? null)) };
      } catch (e) { result = { error: e.message }; }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result));
    });
    return;
  }
  if (url.pathname === '/__mail') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(mails)); return; }
  if (url.pathname === '/__drive') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify([...drive.entries()].map(([id, r]) => ({ id, name: r.name, mime: r.mime, parentId: r.parentId, trashed: r.trashed, viewers: r.viewers || [], size: r.bytes.length }))));
    return;
  }
  if (url.pathname === '/__sheet') {
    const s = sheets.get(url.searchParams.get('id'));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(s ? s.list.map((x) => ({ name: x.name, rows: x.rows })) : null));
    return;
  }
  if (url.pathname === '/__prop') { props.set(url.searchParams.get('k'), url.searchParams.get('v')); res.end('ok'); return; }
  if (url.pathname === '/__owner') { activeUser = url.searchParams.get('on') === '1' ? OWNER : ''; res.end('ok'); return; }
  res.writeHead(404); res.end('not found');
}).listen(PORT, () => console.log(`[emulator] ${BASE}`));
