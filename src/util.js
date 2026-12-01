'use strict';
const crypto = require('crypto');

const FIELD_TYPES = ['text', 'textarea', 'date', 'checkbox', 'signature'];
const ALIGNS = ['left', 'center', 'right'];
const DATE_FORMATS = ['YYYY년 M월 D일', 'YYYY. MM. DD.', 'YYYY-MM-DD'];

function id(bytes = 12) { return crypto.randomBytes(bytes).toString('base64url'); }
function slug() {
  const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789';
  const b = crypto.randomBytes(10);
  let s = '';
  for (const x of b) s += alphabet[x % alphabet.length];
  return s;
}
const now = () => new Date().toISOString();

const clamp = (n, lo, hi, d) => {
  n = Number(n);
  if (!Number.isFinite(n)) return d;
  return Math.min(hi, Math.max(lo, n));
};
const str = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
const color = (v) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : '');

function sanitizeFields(input) {
  if (!Array.isArray(input)) return [];
  return input.slice(0, 300).map((f) => {
    const type = FIELD_TYPES.includes(f.type) ? f.type : 'text';
    const out = {
      id: str(f.id, 40) || id(6),
      type,
      page: Math.floor(clamp(f.page, 0, 9999, 0)),
      x: clamp(f.x, 0, 1, 0),
      y: clamp(f.y, 0, 1, 0),
      w: clamp(f.w, 0.002, 1, 0.2),
      h: clamp(f.h, 0.002, 1, 0.03),
      label: str(f.label, 100),
      placeholder: str(f.placeholder, 100),
      required: !!f.required,
      fontFamily: str(f.fontFamily, 60),
      fontSize: f.fontSize === '' || f.fontSize == null ? null : clamp(f.fontSize, 4, 200, null),
      color: color(f.color),
      align: ALIGNS.includes(f.align) ? f.align : 'left',
      maxLength: f.maxLength ? Math.floor(clamp(f.maxLength, 1, 5000, 0)) : 0,
    };
    if (type === 'date') {
      out.dateFormat = DATE_FORMATS.includes(f.dateFormat) ? f.dateFormat : DATE_FORMATS[0];
      out.defaultToday = !!f.defaultToday;
    }
    return out;
  });
}

function sanitizeSettings(s = {}) {
  return {
    fontFamily: str(s.fontFamily, 60) || 'Noto Sans KR',
    fontSize: clamp(s.fontSize, 4, 200, 12),
    color: color(s.color) || '#111111',
    description: str(s.description, 2000),
    thankYou: str(s.thankYou, 500) || '제출이 완료되었습니다. 감사합니다.',
    allowDownload: s.allowDownload !== false,
    notifyEmails: require('./mailer').parseEmails(s.notifyEmails).join(', '),
    notifyAttachPdf: s.notifyAttachPdf !== false,
  };
}

/** Detects the real file type from magic bytes. */
function sniffMime(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf.slice(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  // PDFs may have junk before the header (allowed within first 1024 bytes)
  if (buf.slice(0, 1024).toString('latin1').includes('%PDF-')) return 'application/pdf';
  if (buf[0] === 0x89 && buf.slice(1, 4).toString('latin1') === 'PNG') return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}
const EXT = { 'application/pdf': '.pdf', 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };

function csvCell(v) {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // CSV injection guard
  return '"' + s.replace(/"/g, '""') + '"';
}

module.exports = { id, slug, now, sanitizeFields, sanitizeSettings, sniffMime, EXT, csvCell, FIELD_TYPES };
