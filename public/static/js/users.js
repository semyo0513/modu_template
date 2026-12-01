import { api, h, toast, modal } from './common.js';
import { setupNav } from './nav.js';

const main = document.getElementById('main');
let me;
const roleLabel = (r) => (r === 'super' ? '최고 관리자' : '관리자');

async function init() {
  me = await setupNav();
  main.append(
    h('div', { class: 'page-head' },
      h('h1', {}, '관리자 관리'),
      h('button', { class: 'btn primary', onclick: () => edit(null) }, '＋ 관리자 추가')),
    h('p', { class: 'muted', style: { marginTop: '-8px' } },
      '관리자는 자기가 만든 문서만 보고 편집합니다. 최고 관리자는 모든 문서와 관리자 계정을 관리할 수 있습니다.'),
    h('div', { class: 'card table-wrap' }, h('table', { class: 'grid', id: 'table' })),
  );
  await load();
}

async function load() {
  const list = await api('/api/admin/users');
  const table = document.getElementById('table');
  table.innerHTML = '';
  table.append(
    h('thead', {}, h('tr', {}, ['아이디', '이름', '이메일', '권한', '문서', '최근 로그인', ''].map((t) => h('th', {}, t)))),
    h('tbody', {}, list.map((a) => h('tr', {},
      h('td', {}, a.username, a.id === me.id ? h('span', { class: 'muted small' }, ' (나)') : null),
      h('td', {}, a.name),
      h('td', {}, a.email || h('span', { class: 'muted' }, '—')),
      h('td', {}, h('span', { class: 'role' + (a.role === 'super' ? '' : ' admin') }, roleLabel(a.role))),
      h('td', {}, String(a.templateCount || 0)),
      h('td', { class: 'muted small', style: { whiteSpace: 'nowrap' } }, a.lastLoginAt ? new Date(a.lastLoginAt).toLocaleString('ko-KR') : '없음'),
      h('td', { style: { whiteSpace: 'nowrap' } },
        h('button', { class: 'btn sm', onclick: () => edit(a) }, '수정'), ' ',
        a.id !== me.id ? h('button', { class: 'btn sm danger', onclick: () => remove(a) }, '삭제') : null)))),
  );
}

function edit(a) {
  const isNew = !a;
  const username = h('input', { type: 'text', value: a ? a.username : '', disabled: !isNew, placeholder: '영문·숫자 3~40자', autocomplete: 'off' });
  const name = h('input', { type: 'text', value: a ? a.name : '', maxlength: 60 });
  const email = h('input', { type: 'text', value: a ? a.email : '', placeholder: 'name@example.com' });
  const role = h('select', {}, h('option', { value: 'admin' }, '관리자 (자기 문서만)'), h('option', { value: 'super' }, '최고 관리자 (전체)'));
  role.value = a ? a.role : 'admin';
  const password = h('input', { type: 'password', autocomplete: 'new-password', placeholder: isNew ? '8자 이상' : '바꿀 때만 입력 (8자 이상)' });
  const m = modal({
    title: isNew ? '관리자 추가' : `관리자 수정 — ${a.username}`,
    body: h('div', {},
      h('label', { class: 'field' }, h('span', {}, '아이디'), username),
      h('label', { class: 'field' }, h('span', {}, '이름'), name),
      h('label', { class: 'field' }, h('span', {}, '이메일 (제출 알림 기본 주소)'), email),
      h('label', { class: 'field' }, h('span', {}, '권한'), role),
      h('label', { class: 'field' }, h('span', {}, isNew ? '비밀번호' : '비밀번호 재설정'), password),
      !isNew ? h('p', { class: 'muted small', style: { margin: 0 } }, '비밀번호를 바꾸면 그 관리자의 기존 로그인은 모두 끊깁니다.') : null),
    footer: [h('button', {
      class: 'btn primary',
      onclick: async () => {
        const body = { name: name.value, email: email.value, role: role.value };
        if (password.value) body.password = password.value;
        try {
          if (isNew) await api('/api/admin/users', { method: 'POST', json: { ...body, username: username.value } });
          else await api(`/api/admin/users/${a.id}`, { method: 'PUT', json: body });
          m.close();
          toast(isNew ? '관리자를 추가했습니다. 아이디와 비밀번호를 전달하세요.' : '저장했습니다.');
          load();
        } catch (e) { toast(e.message, true); }
      },
    }, isNew ? '추가' : '저장')],
  });
}

async function remove(a) {
  if (!confirm(`'${a.username}' 관리자를 삭제할까요?\n이 관리자의 문서 ${a.templateCount || 0}개와 제출본은 삭제되지 않고 나에게 넘어옵니다.`)) return;
  try { await api(`/api/admin/users/${a.id}`, { method: 'DELETE' }); toast('삭제했습니다.'); load(); } catch (e) { toast(e.message, true); }
}

init().catch((e) => toast(e.message, true));
