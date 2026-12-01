'use strict';
const nodemailer = require('nodemailer');

/*
 * SMTP settings come from the environment. Gmail example:
 *   SMTP_HOST=smtp.gmail.com SMTP_PORT=465 SMTP_USER=you@gmail.com SMTP_PASS=<16-char app password>
 * Without SMTP_HOST, notifications are skipped silently.
 */
const cfg = {
  host: process.env.SMTP_HOST || '',
  port: Number(process.env.SMTP_PORT || 587),
  user: process.env.SMTP_USER || '',
  pass: process.env.SMTP_PASS || '',
  from: process.env.MAIL_FROM || process.env.SMTP_USER || '',
};
const enabled = !!cfg.host;

let transporter = null;
function getTransport() {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: cfg.host,
      port: cfg.port,
      secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : cfg.port === 465,
      auth: cfg.user ? { user: cfg.user, pass: cfg.pass } : undefined,
      tls: process.env.SMTP_INSECURE_TLS === 'true' ? { rejectUnauthorized: false } : undefined,
    });
  }
  return transporter;
}

const EMAIL_RE = /^[^\s@<>(),;:"\\[\]]+@[^\s@<>(),;:"\\[\]]+\.[^\s@<>(),;:"\\[\]]+$/;
function parseEmails(text) {
  return [...new Set(String(text || '').split(/[\s,;]+/).map((s) => s.trim()).filter((s) => EMAIL_RE.test(s) && s.length <= 254))].slice(0, 20);
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const oneLine = (s) => String(s ?? '').replace(/[\r\n]+/g, ' ').slice(0, 150);

/**
 * Sends a "new submission" notice. Never throws: a mail failure must not break a submission.
 * rows: [{ label, value }]
 */
async function notifySubmission({ to, template, rows, submittedAt, viewUrl, pdfBuffer, pdfName }) {
  if (!enabled || !to.length) return { skipped: true };
  const when = new Date(submittedAt).toLocaleString('ko-KR', { timeZone: process.env.TZ || 'Asia/Seoul' });
  const table = rows.map((r) => `<tr><th align="left" style="padding:6px 12px 6px 0;color:#555;font-weight:600;vertical-align:top;white-space:nowrap">${esc(r.label)}</th><td style="padding:6px 0;white-space:pre-wrap">${esc(r.value)}</td></tr>`).join('');
  const html = `<div style="font-family:'Apple SD Gothic Neo','Malgun Gothic',sans-serif;font-size:14px;color:#1d2129;max-width:600px">
    <h2 style="font-size:18px;margin:0 0 4px">새 제출: ${esc(template.title)}</h2>
    <p style="color:#6b7280;margin:0 0 16px">${esc(when)}</p>
    <table style="border-collapse:collapse;margin-bottom:16px">${table}</table>
    ${viewUrl ? `<p><a href="${esc(viewUrl)}" style="display:inline-block;background:#2f5bea;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">제출 현황 보기</a></p>` : ''}
    <p style="color:#9ca3af;font-size:12px">모두의 서식에서 자동으로 보낸 메일입니다.</p></div>`;
  const text = [`새 제출: ${template.title}`, when, '', ...rows.map((r) => `${r.label}: ${r.value}`), '', viewUrl || ''].join('\n');
  try {
    const info = await getTransport().sendMail({
      from: cfg.from,
      to: to.join(', '),
      subject: `[모두의 서식] ${oneLine(template.title)} - 새 제출`,
      text,
      html,
      attachments: pdfBuffer ? [{ filename: pdfName, content: pdfBuffer, contentType: 'application/pdf' }] : [],
    });
    return { ok: true, messageId: info.messageId };
  } catch (err) {
    console.error('[modu] 알림 메일 발송 실패:', err.message);
    return { ok: false, error: err.message };
  }
}

async function sendTest(to) {
  if (!enabled) throw new Error('서버에 SMTP 설정(SMTP_HOST 등)이 없습니다.');
  await getTransport().sendMail({
    from: cfg.from,
    to,
    subject: '[모두의 서식] 메일 설정 테스트',
    text: '알림 메일 설정이 정상입니다.',
  });
}

module.exports = { enabled, parseEmails, notifySubmission, sendTest };
