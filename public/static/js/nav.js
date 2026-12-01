// Top-right navigation shared by admin pages.
import { api, h } from './common.js';

export async function setupNav() {
  const me = await api('/api/me');
  const nav = document.getElementById('nav');
  if (nav) {
    nav.innerHTML = '';
    nav.append(...[
      h('span', { class: 'who' }, me.name || me.username, ' ', h('span', { class: 'role' + (me.role === 'super' ? '' : ' admin') }, me.role === 'super' ? '최고 관리자' : '관리자')),
      me.role === 'super' ? h('a', { class: 'btn sm', href: '/admin/users' }, '관리자 관리') : null,
      h('a', { class: 'btn sm', href: '/admin/account' }, '내 계정'),
      h('button', { class: 'btn sm', onclick: async () => { await api('/api/logout', { method: 'POST' }); location.href = '/login'; } }, '로그아웃'),
    ].filter(Boolean));
  }
  return me;
}
