'use strict';
const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
const FILES_DIR = path.join(DATA_DIR, 'files');
const SUBMISSIONS_DIR = path.join(DATA_DIR, 'submissions');
for (const d of [DATA_DIR, FILES_DIR, SUBMISSIONS_DIR]) fs.mkdirSync(d, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'modu.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS templates (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    file_name TEXT NOT NULL,
    file_mime TEXT NOT NULL,
    file_path TEXT NOT NULL,
    fields TEXT NOT NULL DEFAULT '[]',
    settings TEXT NOT NULL DEFAULT '{}',
    published INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS submissions (
    id TEXT PRIMARY KEY,
    template_id TEXT NOT NULL REFERENCES templates(id) ON DELETE CASCADE,
    field_values TEXT NOT NULL DEFAULT '{}',
    pdf_path TEXT NOT NULL,
    ip TEXT,
    user_agent TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_submissions_template ON submissions(template_id, created_at);
  CREATE TABLE IF NOT EXISTS admins (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'admin',
    password_version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    last_login_at TEXT
  );
`);
// migration: templates.owner_id (added in v1.1)
if (!db.prepare('PRAGMA table_info(templates)').all().some((c) => c.name === 'owner_id')) {
  db.exec('ALTER TABLE templates ADD COLUMN owner_id TEXT');
}
db.exec('CREATE INDEX IF NOT EXISTS idx_templates_owner ON templates(owner_id)');

const DEFAULT_SETTINGS = {
  fontFamily: 'Noto Sans KR',
  fontSize: 12,
  color: '#111111',
  description: '',
  thankYou: '제출이 완료되었습니다. 감사합니다.',
  allowDownload: true,
  notifyEmails: '',
  notifyAttachPdf: true,
};

function rowToTemplate(r) {
  if (!r) return null;
  return {
    id: r.id,
    title: r.title,
    slug: r.slug,
    fileName: r.file_name,
    fileMime: r.file_mime,
    filePath: r.file_path,
    fields: JSON.parse(r.fields),
    settings: { ...DEFAULT_SETTINGS, ...JSON.parse(r.settings) },
    published: !!r.published,
    ownerId: r.owner_id || null,
    ownerName: r.owner_name ?? undefined,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    submissionCount: r.submission_count ?? undefined,
  };
}

const q = {
  listTemplates: db.prepare(`
    SELECT t.*, a.name AS owner_name,
      (SELECT COUNT(*) FROM submissions s WHERE s.template_id = t.id) AS submission_count
    FROM templates t LEFT JOIN admins a ON a.id = t.owner_id ORDER BY t.updated_at DESC`),
  listTemplatesByOwner: db.prepare(`
    SELECT t.*, (SELECT COUNT(*) FROM submissions s WHERE s.template_id = t.id) AS submission_count
    FROM templates t WHERE t.owner_id = ? ORDER BY t.updated_at DESC`),
  getTemplate: db.prepare('SELECT * FROM templates WHERE id = ?'),
  getTemplateBySlug: db.prepare('SELECT * FROM templates WHERE slug = ?'),
  insertTemplate: db.prepare(`INSERT INTO templates
    (id, title, slug, file_name, file_mime, file_path, fields, settings, published, created_at, updated_at, owner_id)
    VALUES (?, ?, ?, ?, ?, ?, '[]', ?, 0, ?, ?, ?)`),
  setTemplateOwner: db.prepare('UPDATE templates SET owner_id = ? WHERE id = ?'),
  claimOrphanTemplates: db.prepare('UPDATE templates SET owner_id = ? WHERE owner_id IS NULL'),
  // admins
  countAdmins: db.prepare('SELECT COUNT(*) AS n FROM admins'),
  listAdmins: db.prepare(`SELECT a.*, (SELECT COUNT(*) FROM templates t WHERE t.owner_id = a.id) AS template_count
    FROM admins a ORDER BY a.created_at`),
  getAdmin: db.prepare('SELECT * FROM admins WHERE id = ?'),
  getAdminByUsername: db.prepare('SELECT * FROM admins WHERE username = ?'),
  insertAdmin: db.prepare(`INSERT INTO admins (id, username, name, email, password_hash, role, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`),
  updateAdminProfile: db.prepare('UPDATE admins SET name = ?, email = ?, role = ? WHERE id = ?'),
  updateAdminPassword: db.prepare('UPDATE admins SET password_hash = ?, password_version = password_version + 1 WHERE id = ?'),
  touchAdminLogin: db.prepare('UPDATE admins SET last_login_at = ? WHERE id = ?'),
  deleteAdmin: db.prepare('DELETE FROM admins WHERE id = ?'),
  countSupers: db.prepare("SELECT COUNT(*) AS n FROM admins WHERE role = 'super'"),
  updateTemplate: db.prepare(`UPDATE templates SET title = ?, fields = ?, settings = ?, published = ?, updated_at = ? WHERE id = ?`),
  updateTemplateFile: db.prepare(`UPDATE templates SET file_name = ?, file_mime = ?, file_path = ?, updated_at = ? WHERE id = ?`),
  deleteTemplate: db.prepare('DELETE FROM templates WHERE id = ?'),
  listSubmissions: db.prepare('SELECT * FROM submissions WHERE template_id = ? ORDER BY created_at DESC'),
  getSubmission: db.prepare('SELECT * FROM submissions WHERE id = ?'),
  insertSubmission: db.prepare(`INSERT INTO submissions (id, template_id, field_values, pdf_path, ip, user_agent, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`),
  deleteSubmission: db.prepare('DELETE FROM submissions WHERE id = ?'),
};

function rowToSubmission(r) {
  if (!r) return null;
  return {
    id: r.id,
    templateId: r.template_id,
    values: JSON.parse(r.field_values),
    pdfPath: r.pdf_path,
    ip: r.ip,
    userAgent: r.user_agent,
    createdAt: r.created_at,
  };
}

function rowToAdmin(r) {
  if (!r) return null;
  return {
    id: r.id,
    username: r.username,
    name: r.name,
    email: r.email,
    role: r.role,
    passwordVersion: r.password_version,
    createdAt: r.created_at,
    lastLoginAt: r.last_login_at,
    templateCount: r.template_count ?? undefined,
  };
}

module.exports = {
  db, q, rowToAdmin, DATA_DIR, FILES_DIR, SUBMISSIONS_DIR, DEFAULT_SETTINGS,
  rowToTemplate, rowToSubmission,
};
