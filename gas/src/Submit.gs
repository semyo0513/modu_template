/**
 * Form submission: the browser builds the finished PDF (pdf-lib) and sends it with the values.
 * The PDF is saved to the document's Drive folder, a row is added to its response sheet,
 * and a notification e-mail is sent.
 */

var MAX_SUBMISSION_MB = 25;

function typeLabel_(t) {
  return { text: '텍스트', textarea: '여러 줄', date: '날짜', checkbox: '체크', signature: '서명' }[t] || t;
}

function submit_(p) {
  var r = findRow_('Templates', 'slug', String(p.slug || ''));
  if (!r || r.published !== '1') throw new Error('문서를 찾을 수 없거나 아직 배포되지 않았습니다.');
  var t = templateView_(r);

  // validate values against the field definitions
  var raw = p.values && typeof p.values === 'object' ? p.values : {};
  var values = {};
  var missing = [];
  t.fields.forEach(function (f) {
    var v = raw[f.id];
    if (f.type === 'checkbox' || f.type === 'signature') v = !!v;
    else v = typeof v === 'string' ? v.slice(0, f.maxLength || 5000) : '';
    values[f.id] = v;
    if (f.required && !v) missing.push(f.label || typeLabel_(f.type));
  });
  if (missing.length) throw new Error('필수 항목을 입력하세요: ' + missing.join(', '));

  if (!p.pdf || typeof p.pdf !== 'string') throw new Error('문서 데이터가 없습니다.');
  if (p.pdf.length > MAX_SUBMISSION_MB * 1.37 * 1024 * 1024) throw new Error('문서가 너무 큽니다.');
  var bytes = Utilities.base64Decode(p.pdf);
  if (sniffMime_(bytes) !== 'application/pdf') throw new Error('문서 형식이 올바르지 않습니다.');

  var id = newId_(16);
  var createdAt = nowIso_();
  var stamp = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyyMMdd_HHmmss');
  var pdfName = safeName_(t.title) + '_' + stamp + '_' + id.slice(0, 4) + '.pdf';
  var folder = r.folderId ? DriveApp.getFolderById(r.folderId) : folder_('SUBMISSIONS_ID');
  var file = folder.createFile(Utilities.newBlob(bytes, 'application/pdf', pdfName));

  withLock_(function () {
    insertRow_('Submissions', { id: id, templateId: t.id, createdAt: createdAt, values: JSON.stringify(values), pdfFileId: file.getId() });
    try { appendResponseRow_(r, t, values, id, file); } catch (e) { console.error('응답 시트 기록 실패: ' + e.message); }
  });

  try { notify_(t, values, createdAt, file); } catch (e) { console.error('알림 메일 실패: ' + e.message); }
  return { ok: true, id: id };
}

function displayValue_(f, v) {
  if (f.type === 'signature') return v ? '서명함' : '';
  if (f.type === 'checkbox') return v ? '✔' : '';
  return v || '';
}

function fieldLabels_(fields) {
  var used = {};
  return fields.map(function (f, i) {
    var base = f.label || (typeLabel_(f.type) + ' ' + (i + 1));
    var name = base;
    var n = 2;
    while (used[name]) name = base + ' (' + (n++) + ')';
    used[name] = true;
    return name;
  });
}

/** Adds a row to the document's "응답" sheet, adding columns for new fields as needed. */
function appendResponseRow_(r, t, values, id, file) {
  if (!r.sheetId) return;
  var sh = SpreadsheetApp.openById(r.sheetId).getSheets()[0];
  var lastCol = Math.max(1, sh.getLastColumn());
  var headers = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
  var labels = fieldLabels_(t.fields);
  var wanted = ['제출일시'].concat(labels, ['PDF', '제출ID']);
  wanted.forEach(function (name) {
    if (headers.indexOf(name) < 0) {
      headers.push(name);
      sh.getRange(1, headers.length).setValue(name).setFontWeight('bold');
    }
  });
  var row = headers.map(function () { return ''; });
  row[headers.indexOf('제출일시')] = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss');
  t.fields.forEach(function (f, i) { row[headers.indexOf(labels[i])] = String(displayValue_(f, values[f.id])); });
  row[headers.indexOf('PDF')] = file.getUrl();
  row[headers.indexOf('제출ID')] = id;
  var at = sh.getLastRow() + 1;
  var range = sh.getRange(at, 1, 1, row.length);
  range.setNumberFormat('@');
  range.setValues([row]);
}

function removeResponseRow_(r, submissionId) {
  if (!r.sheetId) return;
  try {
    var sh = SpreadsheetApp.openById(r.sheetId).getSheets()[0];
    var lastCol = sh.getLastColumn();
    var lastRow = sh.getLastRow();
    if (lastRow < 2) return;
    var headers = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
    var col = headers.indexOf('제출ID');
    if (col < 0) return;
    var ids = sh.getRange(2, col + 1, lastRow - 1, 1).getValues();
    for (var i = ids.length - 1; i >= 0; i--) if (String(ids[i][0]) === submissionId) sh.deleteRow(i + 2);
  } catch (e) { console.error('응답 시트 행 삭제 실패: ' + e.message); }
}

function esc_(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function notify_(t, values, createdAt, file) {
  var to = parseEmails_(t.settings.notifyEmails);
  if (!to.length) return;
  if (MailApp.getRemainingDailyQuota() < to.length) {
    console.warn('오늘 메일 발송 한도를 모두 사용해 알림을 보내지 못했습니다.');
    return;
  }
  var labels = fieldLabels_(t.fields);
  var rows = t.fields.map(function (f, i) { return { label: labels[i], value: displayValue_(f, values[f.id]) || '-' }; });
  var when = Utilities.formatDate(new Date(createdAt), 'Asia/Seoul', 'yyyy년 M월 d일 a h:mm').replace('AM', '오전').replace('PM', '오후');
  var listUrl = ScriptApp.getService().getUrl() + '?page=submissions&id=' + encodeURIComponent(t.id);
  var table = rows.map(function (r) {
    return '<tr><th align="left" style="padding:6px 12px 6px 0;color:#555;vertical-align:top;white-space:nowrap">' + esc_(r.label)
      + '</th><td style="padding:6px 0;white-space:pre-wrap">' + esc_(r.value) + '</td></tr>';
  }).join('');
  var html = '<div style="font-family:sans-serif;font-size:14px;color:#1d2129;max-width:600px">'
    + '<h2 style="font-size:18px;margin:0 0 4px">새 제출: ' + esc_(t.title) + '</h2>'
    + '<p style="color:#6b7280;margin:0 0 16px">' + esc_(when) + '</p>'
    + '<table style="border-collapse:collapse;margin-bottom:16px">' + table + '</table>'
    + '<p><a href="' + esc_(listUrl) + '" style="display:inline-block;background:#2f5bea;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">제출 현황 보기</a> '
    + (t.sheetUrl ? '&nbsp;<a href="' + esc_(t.sheetUrl) + '">응답 시트</a>' : '') + '</p>'
    + '<p style="color:#9ca3af;font-size:12px">' + APP_NAME + '에서 자동으로 보낸 메일입니다.</p></div>';
  var text = ['새 제출: ' + t.title, when, ''].concat(rows.map(function (r) { return r.label + ': ' + r.value; }), ['', listUrl]).join('\n');
  var opts = {
    to: to.join(','),
    subject: '[' + APP_NAME + '] ' + String(t.title).replace(/[\r\n]+/g, ' ').slice(0, 150) + ' - 새 제출',
    body: text, htmlBody: html, name: APP_NAME,
  };
  if (t.settings.notifyAttachPdf && file.getSize() < 20 * 1024 * 1024) opts.attachments = [file.getBlob()];
  MailApp.sendEmail(opts);
}
