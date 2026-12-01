import { api, h, toast, copyText, FIELD_TYPES, currentPath, formUrl } from './common.js';
import { setupNav } from './nav.js';

setupNav();

const id = currentPath().split('/').pop();
const table = document.getElementById('table');

async function load() {
  const { template: t, submissions } = await api(`/api/admin/templates/${id}/submissions`);
  document.title = `${t.title} · 제출 현황`;
  document.getElementById('title').textContent = `${t.title} — 제출 현황`;
  document.getElementById('editLink').href = `/admin/edit/${t.id}`;
  const csv = document.getElementById('csv');
  if (t.sheetUrl) { // Apps Script version: responses live in a Google Sheet
    Object.assign(csv, { href: t.sheetUrl, target: '_blank', rel: 'noopener', textContent: '구글 시트에서 보기' });
  } else {
    csv.href = `/api/admin/templates/${t.id}/submissions.csv`;
  }
  const link = formUrl(t.slug);
  const summary = document.getElementById('summary');
  summary.innerHTML = '';
  summary.append(`총 ${submissions.length}건 · `, t.published ? '배포 중 ' : '미배포 ',
    h('a', { href: '#', onclick: (e) => { e.preventDefault(); copyText(link).then(() => toast('주소를 복사했습니다.')); } }, link));

  const cols = t.fields;
  table.innerHTML = '';
  table.appendChild(h('thead', {}, h('tr', {},
    h('th', {}, '#'), h('th', {}, '제출일시'),
    cols.map((f, i) => h('th', {}, f.label || `${FIELD_TYPES[f.type].label} ${i + 1}`)),
    h('th', {}, '문서'))));
  const tbody = h('tbody');
  if (!submissions.length) {
    tbody.appendChild(h('tr', {}, h('td', { colspan: cols.length + 3, class: 'empty' }, '아직 제출된 문서가 없습니다.')));
  }
  submissions.forEach((s, i) => {
    tbody.appendChild(h('tr', {},
      h('td', { class: 'muted' }, submissions.length - i),
      h('td', { style: { whiteSpace: 'nowrap' } }, new Date(s.createdAt).toLocaleString('ko-KR')),
      cols.map((f) => {
        const v = s.values[f.id];
        if (f.type === 'signature') return h('td', {}, v ? '✍ 서명함' : h('span', { class: 'muted' }, '—'));
        if (f.type === 'checkbox') return h('td', {}, v ? '✔' : '');
        return h('td', { style: { whiteSpace: 'pre-wrap', maxWidth: '280px' } }, v ?? '');
      }),
      h('td', { style: { whiteSpace: 'nowrap' } },
        s.driveUrl
          ? h('a', { class: 'btn sm', href: s.driveUrl, target: '_blank', rel: 'noopener' }, '드라이브')
          : h('a', { class: 'btn sm', href: `/api/admin/submissions/${s.id}/pdf`, target: '_blank', rel: 'noopener' }, '보기'), ' ',
        h('a', { class: 'btn sm', href: `/api/admin/submissions/${s.id}/pdf?download=1` }, '저장'), ' ',
        h('button', { class: 'btn sm danger', onclick: () => del(s) }, '삭제'))));
  });
  table.appendChild(tbody);
}

async function del(s) {
  if (!confirm('이 제출본을 삭제할까요? 되돌릴 수 없습니다.')) return;
  try { await api(`/api/admin/submissions/${s.id}`, { method: 'DELETE' }); toast('삭제했습니다.'); load(); } catch (e) { toast(e.message, true); }
}

load().catch((e) => toast(e.message, true));
