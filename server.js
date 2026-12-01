'use strict';
const path = require('path');
const fs = require('fs');
const express = require('express');
const multer = require('multer');
const { PDFDocument } = require('pdf-lib');

const { q, FILES_DIR, SUBMISSIONS_DIR, DEFAULT_SETTINGS, rowToTemplate, rowToSubmission } = require('./src/db');
const auth = require('./src/auth');
const U = require('./src/util');

const PORT = Number(process.env.PORT || 3000);
const MAX_TEMPLATE_MB = Number(process.env.MAX_TEMPLATE_MB || 30);
const PUBLIC_DIR = path.join(__dirname, 'public');

const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY) app.set('trust proxy', process.env.TRUST_PROXY === 'true' ? true : process.env.TRUST_PROXY);

// ---------- security headers ----------
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' https://apis.google.com https://accounts.google.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  "connect-src 'self' https://www.googleapis.com https://accounts.google.com https://content.googleapis.com",
  "frame-src https://docs.google.com https://drive.google.com https://accounts.google.com https://content.googleapis.com",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'self'",
].join('; ');
app.use((req, res, next) => {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  next();
});

app.use(express.json({ limit: '2mb' }));

// ---------- static ----------
app.use('/static', express.static(path.join(PUBLIC_DIR, 'static'), { maxAge: '1h' }));
app.use('/vendor/pdfjs', express.static(path.join(__dirname, 'node_modules', 'pdfjs-dist'), {
  maxAge: '7d',
  setHeaders(res, p) { if (p.endsWith('.mjs')) res.setHeader('Content-Type', 'text/javascript; charset=utf-8'); },
}));

const sendPage = (name) => (req, res) => res.sendFile(path.join(PUBLIC_DIR, name));
const isSecure = (req) => req.secure || process.env.COOKIE_SECURE === 'true';

// ---------- pages ----------
app.get('/', (req, res) => res.redirect(auth.readSession(req) ? '/admin' : '/login'));
app.get('/login', sendPage('login.html'));
app.get('/admin', auth.requireAdmin, sendPage('admin.html'));
app.get('/admin/edit/:id', auth.requireAdmin, sendPage('editor.html'));
app.get('/admin/submissions/:id', auth.requireAdmin, sendPage('submissions.html'));
app.get('/f/:slug', sendPage('fill.html'));
app.get('/healthz', (req, res) => res.json({ ok: true }));

// ---------- helpers ----------
const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

const templateUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_TEMPLATE_MB * 1024 * 1024, files: 1 },
});
const submissionUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024, files: 200, fieldSize: 1024 * 1024 },
});

function storeTemplateFile(buffer, originalName) {
  const mime = U.sniffMime(buffer);
  if (!mime) throw new HttpError(400, 'PDF, PNG, JPG, WEBP 파일만 업로드할 수 있습니다.');
  const fileName = `${U.id(16)}${U.EXT[mime]}`;
  fs.writeFileSync(path.join(FILES_DIR, fileName), buffer);
  const name = (originalName || `document${U.EXT[mime]}`).slice(0, 200);
  return { mime, fileName, name };
}

function createTemplate({ title, buffer, originalName }) {
  const f = storeTemplateFile(buffer, originalName);
  const id = U.id();
  const t = U.now();
  const settings = JSON.stringify(DEFAULT_SETTINGS);
  const cleanTitle = (title || originalName || '새 문서').replace(/\.(pdf|png|jpe?g|webp)$/i, '').slice(0, 200) || '새 문서';
  q.insertTemplate.run(id, cleanTitle, U.slug(), f.name, f.mime, f.fileName, settings, t, t);
  return rowToTemplate(q.getTemplate.get(id));
}

function adminView(t) {
  const { filePath, ...rest } = t;
  return rest;
}
function publicView(t) {
  return {
    title: t.title,
    slug: t.slug,
    fileMime: t.fileMime,
    fields: t.fields,
    settings: t.settings,
  };
}
function sendTemplateFile(res, t) {
  const p = path.join(FILES_DIR, path.basename(t.filePath));
  res.setHeader('Content-Type', t.fileMime);
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.sendFile(p);
}

function getTemplateOr404(id) {
  const t = rowToTemplate(q.getTemplate.get(id));
  if (!t) throw new HttpError(404, '문서를 찾을 수 없습니다.');
  return t;
}

// ---------- auth API ----------
app.post('/api/login', (req, res) => {
  const ip = req.ip;
  if (!auth.loginAllowed(ip)) return res.status(429).json({ error: '로그인 시도가 너무 많습니다. 15분 후 다시 시도하세요.' });
  const { username, password } = req.body || {};
  if (!auth.checkCredentials(username || '', password || '')) {
    auth.loginFailed(ip);
    return res.status(401).json({ error: '아이디 또는 비밀번호가 올바르지 않습니다.' });
  }
  auth.loginSucceeded(ip);
  res.setHeader('Set-Cookie', auth.createSessionCookie(username, isSecure(req)));
  res.json({ ok: true });
});
app.post('/api/logout', (req, res) => {
  res.setHeader('Set-Cookie', auth.clearSessionCookie());
  res.json({ ok: true });
});
app.get('/api/me', auth.requireAdmin, (req, res) => res.json({ username: req.admin }));
app.get('/api/config', auth.requireAdmin, (req, res) => res.json({
  google: {
    clientId: process.env.GOOGLE_CLIENT_ID || '',
    apiKey: process.env.GOOGLE_API_KEY || '',
    appId: process.env.GOOGLE_APP_ID || '',
  },
}));

// ---------- admin: templates ----------
const admin = express.Router();
admin.use(auth.requireAdmin);

admin.get('/templates', (req, res) => {
  res.json(q.listTemplates.all().map((r) => adminView(rowToTemplate(r))));
});

admin.post('/templates', templateUpload.single('file'), (req, res) => {
  if (!req.file) throw new HttpError(400, '파일을 선택하세요.');
  const t = createTemplate({ title: req.body.title, buffer: req.file.buffer, originalName: fixName(req.file.originalname) });
  res.status(201).json(adminView(t));
});

// multer decodes filenames as latin1; recover UTF-8 (Korean) names
function fixName(name) {
  try { return Buffer.from(name, 'latin1').toString('utf8'); } catch { return name; }
}

/** Import from Google Drive: either a picker selection (fileId + accessToken) or a public share link. */
admin.post('/templates/import-drive', ah(async (req, res) => {
  const { fileId: rawId, url, accessToken, title } = req.body || {};
  const fileId = rawId || extractDriveId(url || '');
  if (!fileId || !/^[\w-]{10,}$/.test(fileId)) throw new HttpError(400, '올바른 구글 드라이브 파일 ID 또는 링크가 아닙니다.');

  let buffer; let name = title || '';
  if (accessToken) {
    const headers = { Authorization: `Bearer ${accessToken}` };
    const metaRes = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?fields=name,mimeType,size&supportsAllDrives=true`, { headers });
    if (!metaRes.ok) throw new HttpError(400, `드라이브 파일 정보를 가져오지 못했습니다. (${metaRes.status})`);
    const meta = await metaRes.json();
    name = name || meta.name;
    const isGoogleDoc = String(meta.mimeType).startsWith('application/vnd.google-apps.');
    const dlUrl = isGoogleDoc
      ? `https://www.googleapis.com/drive/v3/files/${fileId}/export?mimeType=application/pdf`
      : `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&supportsAllDrives=true`;
    if (isGoogleDoc && !/\.pdf$/i.test(name)) name += '.pdf';
    buffer = await download(dlUrl, headers);
  } else {
    buffer = await download(`https://drive.google.com/uc?export=download&id=${fileId}`, {});
    if (!U.sniffMime(buffer)) {
      throw new HttpError(400, '파일을 내려받지 못했습니다. 링크 공유가 "링크가 있는 모든 사용자"로 설정되어 있는지 확인하거나, "드라이브에서 선택"을 사용하세요.');
    }
  }
  const t = createTemplate({ title, buffer, originalName: name });
  res.status(201).json(adminView(t));
}));

function extractDriveId(url) {
  const m = String(url).match(/\/d\/([\w-]{10,})/) || String(url).match(/[?&]id=([\w-]{10,})/);
  if (m) return m[1];
  return /^[\w-]{20,}$/.test(url) ? url : '';
}
async function download(url, headers) {
  const r = await fetch(url, { headers, redirect: 'follow' });
  if (!r.ok) throw new HttpError(400, `파일 다운로드에 실패했습니다. (${r.status})`);
  const len = Number(r.headers.get('content-length') || 0);
  if (len > MAX_TEMPLATE_MB * 1024 * 1024) throw new HttpError(413, `파일이 너무 큽니다. (최대 ${MAX_TEMPLATE_MB}MB)`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > MAX_TEMPLATE_MB * 1024 * 1024) throw new HttpError(413, `파일이 너무 큽니다. (최대 ${MAX_TEMPLATE_MB}MB)`);
  return buf;
}

admin.get('/templates/:id', (req, res) => res.json(adminView(getTemplateOr404(req.params.id))));
admin.get('/templates/:id/file', (req, res) => sendTemplateFile(res, getTemplateOr404(req.params.id)));

admin.put('/templates/:id', (req, res) => {
  const t = getTemplateOr404(req.params.id);
  const b = req.body || {};
  const title = typeof b.title === 'string' && b.title.trim() ? b.title.trim().slice(0, 200) : t.title;
  const fields = b.fields ? U.sanitizeFields(b.fields) : t.fields;
  const settings = b.settings ? U.sanitizeSettings(b.settings) : t.settings;
  const published = typeof b.published === 'boolean' ? b.published : t.published;
  q.updateTemplate.run(title, JSON.stringify(fields), JSON.stringify(settings), published ? 1 : 0, U.now(), t.id);
  res.json(adminView(getTemplateOr404(t.id)));
});

admin.put('/templates/:id/file', templateUpload.single('file'), (req, res) => {
  const t = getTemplateOr404(req.params.id);
  if (!req.file) throw new HttpError(400, '파일을 선택하세요.');
  const f = storeTemplateFile(req.file.buffer, fixName(req.file.originalname));
  q.updateTemplateFile.run(f.name, f.mime, f.fileName, U.now(), t.id);
  fs.rm(path.join(FILES_DIR, path.basename(t.filePath)), { force: true }, () => {});
  res.json(adminView(getTemplateOr404(t.id)));
});

admin.post('/templates/:id/duplicate', (req, res) => {
  const t = getTemplateOr404(req.params.id);
  const buf = fs.readFileSync(path.join(FILES_DIR, path.basename(t.filePath)));
  const copy = createTemplate({ title: `${t.title} (사본)`, buffer: buf, originalName: t.fileName });
  q.updateTemplate.run(copy.title, JSON.stringify(t.fields), JSON.stringify(t.settings), 0, U.now(), copy.id);
  res.status(201).json(adminView(getTemplateOr404(copy.id)));
});

admin.delete('/templates/:id', (req, res) => {
  const t = getTemplateOr404(req.params.id);
  for (const s of q.listSubmissions.all(t.id)) {
    fs.rm(path.join(SUBMISSIONS_DIR, path.basename(s.pdf_path)), { force: true }, () => {});
  }
  q.deleteTemplate.run(t.id);
  fs.rm(path.join(FILES_DIR, path.basename(t.filePath)), { force: true }, () => {});
  res.json({ ok: true });
});

// ---------- admin: submissions ----------
admin.get('/templates/:id/submissions', (req, res) => {
  const t = getTemplateOr404(req.params.id);
  const list = q.listSubmissions.all(t.id).map(rowToSubmission).map(({ pdfPath, ...s }) => s);
  res.json({ template: adminView(t), submissions: list });
});

admin.get('/templates/:id/submissions.csv', (req, res) => {
  const t = getTemplateOr404(req.params.id);
  const cols = t.fields.filter((f) => f.type !== 'signature');
  const sigs = t.fields.filter((f) => f.type === 'signature');
  const header = ['제출일시', ...cols.map((f, i) => f.label || `${typeLabel(f.type)} ${i + 1}`), ...sigs.map((f, i) => `${f.label || `서명 ${i + 1}`}(서명여부)`)];
  const lines = [header.map(U.csvCell).join(',')];
  for (const r of q.listSubmissions.all(t.id)) {
    const s = rowToSubmission(r);
    const v = s.values || {};
    lines.push([
      new Date(s.createdAt).toLocaleString('ko-KR', { timeZone: process.env.TZ || 'Asia/Seoul' }),
      ...cols.map((f) => (f.type === 'checkbox' ? (v[f.id] ? 'V' : '') : v[f.id] ?? '')),
      ...sigs.map((f) => (v[f.id] ? 'O' : '')),
    ].map(U.csvCell).join(','));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(t.title)}_submissions.csv`);
  res.send('﻿' + lines.join('\r\n'));
});

admin.get('/submissions/:id/pdf', (req, res) => {
  const s = rowToSubmission(q.getSubmission.get(req.params.id));
  if (!s) throw new HttpError(404, '제출본을 찾을 수 없습니다.');
  const t = rowToTemplate(q.getTemplate.get(s.templateId));
  sendSubmissionPdf(res, s, t, req.query.download === '1');
});

admin.delete('/submissions/:id', (req, res) => {
  const s = rowToSubmission(q.getSubmission.get(req.params.id));
  if (!s) throw new HttpError(404, '제출본을 찾을 수 없습니다.');
  q.deleteSubmission.run(s.id);
  fs.rm(path.join(SUBMISSIONS_DIR, path.basename(s.pdfPath)), { force: true }, () => {});
  res.json({ ok: true });
});

function typeLabel(t) {
  return { text: '텍스트', textarea: '여러 줄', date: '날짜', checkbox: '체크', signature: '서명' }[t] || t;
}
function sendSubmissionPdf(res, s, t, download) {
  const stamp = s.createdAt.slice(0, 19).replace(/[:T]/g, '-');
  const name = `${t ? t.title : 'submission'}_${stamp}.pdf`;
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.sendFile(path.join(SUBMISSIONS_DIR, path.basename(s.pdfPath)));
}

app.use('/api/admin', admin);

// ---------- public (form fillers) ----------
function getPublished(slug) {
  const t = rowToTemplate(q.getTemplateBySlug.get(String(slug)));
  if (!t || !t.published) throw new HttpError(404, '문서를 찾을 수 없거나 아직 배포되지 않았습니다.');
  return t;
}
// admins may preview unpublished forms
function getForFill(req) {
  const t = rowToTemplate(q.getTemplateBySlug.get(String(req.params.slug)));
  if (t && (t.published || auth.readSession(req))) return t;
  throw new HttpError(404, '문서를 찾을 수 없거나 아직 배포되지 않았습니다.');
}

app.get('/api/f/:slug', (req, res) => {
  const t = getForFill(req);
  res.json({ ...publicView(t), preview: !t.published });
});
app.get('/api/f/:slug/file', (req, res) => sendTemplateFile(res, getForFill(req)));

app.post('/api/f/:slug/submit', submissionUpload.array('pages', 200), ah(async (req, res) => {
  const t = getPublished(req.params.slug);
  let meta;
  try { meta = JSON.parse(req.body.meta || '{}'); } catch { throw new HttpError(400, '잘못된 요청입니다.'); }
  const files = req.files || [];
  const sizes = Array.isArray(meta.pages) ? meta.pages : [];
  if (!files.length || files.length !== sizes.length) throw new HttpError(400, '페이지 데이터가 올바르지 않습니다.');

  // validate values against field definitions
  const values = {};
  const raw = meta.values && typeof meta.values === 'object' ? meta.values : {};
  const missing = [];
  for (const f of t.fields) {
    let v = raw[f.id];
    if (f.type === 'checkbox' || f.type === 'signature') v = !!v;
    else v = typeof v === 'string' ? v.slice(0, f.maxLength || 5000) : '';
    values[f.id] = v;
    if (f.required && !v) missing.push(f.label || typeLabel(f.type));
  }
  if (missing.length) throw new HttpError(400, `필수 항목을 입력하세요: ${missing.join(', ')}`);

  const pdf = await PDFDocument.create();
  pdf.setTitle(t.title);
  pdf.setCreator('modu_template');
  for (let i = 0; i < files.length; i++) {
    const buf = files[i].buffer;
    const mime = U.sniffMime(buf);
    if (mime !== 'image/jpeg' && mime !== 'image/png') throw new HttpError(400, '페이지 이미지 형식이 올바르지 않습니다.');
    const img = mime === 'image/jpeg' ? await pdf.embedJpg(buf) : await pdf.embedPng(buf);
    // page size in PDF points: PDFs keep their original size, images are fit to A4 width
    let w = Number(sizes[i].w) || img.width;
    let h = Number(sizes[i].h) || img.height;
    if (t.fileMime !== 'application/pdf') { const k = 595.28 / w; w *= k; h *= k; }
    w = Math.min(Math.max(w, 50), 14400); h = Math.min(Math.max(h, 50), 14400);
    const page = pdf.addPage([w, h]);
    page.drawImage(img, { x: 0, y: 0, width: w, height: h });
  }
  const bytes = await pdf.save();
  const sid = U.id();
  const pdfName = `${sid}.pdf`;
  fs.writeFileSync(path.join(SUBMISSIONS_DIR, pdfName), bytes);
  q.insertSubmission.run(sid, t.id, JSON.stringify(values), pdfName, req.ip, String(req.headers['user-agent'] || '').slice(0, 300), U.now());
  res.status(201).json({
    ok: true,
    id: sid,
    receiptUrl: t.settings.allowDownload ? `/api/receipt/${sid}?token=${auth.receiptToken(sid)}` : null,
  });
}));

app.get('/api/receipt/:id', (req, res) => {
  const s = rowToSubmission(q.getSubmission.get(req.params.id));
  if (!s || !auth.checkReceiptToken(s.id, req.query.token)) throw new HttpError(404, '찾을 수 없습니다.');
  sendSubmissionPdf(res, s, rowToTemplate(q.getTemplate.get(s.templateId)), true);
});

// ---------- errors ----------
app.use('/api', (req, res) => res.status(404).json({ error: '없는 API입니다.' }));
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  let status = err.status || 500;
  let msg = err.message;
  if (err instanceof multer.MulterError) {
    status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    msg = err.code === 'LIMIT_FILE_SIZE' ? '파일이 너무 큽니다.' : '업로드 오류: ' + err.code;
  }
  if (status >= 500) { console.error(err); msg = '서버 오류가 발생했습니다.'; }
  if (req.originalUrl.startsWith('/api/')) return res.status(status).json({ error: msg });
  res.status(status).type('text/plain; charset=utf-8').send(msg);
});

if (require.main === module) {
  app.listen(PORT, () => console.log(`[modu] http://localhost:${PORT} 에서 실행 중`));
}
module.exports = app;
