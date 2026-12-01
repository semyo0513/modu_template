import { api, h, toast } from './common.js';
import { setupNav } from './nav.js';

const main = document.getElementById('main');
main.classList.add('narrow');

async function init() {
  const me = await setupNav();
  const name = h('input', { type: 'text', value: me.name, maxlength: 60 });
  const email = h('input', { type: 'text', value: me.email, placeholder: 'name@example.com' });
  const cur = h('input', { type: 'password', autocomplete: 'current-password' });
  const next = h('input', { type: 'password', autocomplete: 'new-password', placeholder: '8자 이상' });
  const next2 = h('input', { type: 'password', autocomplete: 'new-password' });

  main.append(
    h('div', { class: 'page-head' }, h('h1', {}, '내 계정')),
    h('div', { class: 'card' }, h('div', { class: 'card-body' },
      h('h2', {}, '기본 정보'),
      h('label', { class: 'field' }, h('span', {}, '아이디'), h('input', { type: 'text', value: me.username, disabled: true })),
      h('label', { class: 'field' }, h('span', {}, '이름'), name),
      h('label', { class: 'field' }, h('span', {}, '이메일 (새 문서의 제출 알림을 받을 기본 주소)'), email),
      h('button', {
        class: 'btn primary',
        onclick: async () => {
          try { await api('/api/admin/me', { method: 'PUT', json: { name: name.value, email: email.value } }); toast('저장했습니다.'); setupNav(); } catch (e) { toast(e.message, true); }
        },
      }, '저장'))),
    h('div', { class: 'card' }, h('div', { class: 'card-body' },
      h('h2', {}, '비밀번호 변경'),
      h('label', { class: 'field' }, h('span', {}, '현재 비밀번호'), cur),
      h('label', { class: 'field' }, h('span', {}, '새 비밀번호'), next),
      h('label', { class: 'field' }, h('span', {}, '새 비밀번호 확인'), next2),
      h('p', { class: 'muted small', style: { marginTop: 0 } }, '변경하면 다른 기기에서 로그인된 세션은 모두 로그아웃됩니다.'),
      h('button', {
        class: 'btn primary',
        onclick: async () => {
          if (next.value !== next2.value) return toast('새 비밀번호가 서로 다릅니다.', true);
          try {
            await api('/api/admin/me/password', { method: 'PUT', json: { current: cur.value, next: next.value } });
            cur.value = next.value = next2.value = '';
            toast('비밀번호를 바꿨습니다.');
          } catch (e) { toast(e.message, true); }
        },
      }, '비밀번호 변경'))),
    h('div', { class: 'card' }, h('div', { class: 'card-body' },
      h('h2', {}, '알림 메일'),
      me.mailEnabled
        ? h('p', { class: 'muted', style: { marginTop: 0 } }, '메일 발송이 설정되어 있습니다. 아래 버튼으로 내 이메일에 테스트 메일을 보내 확인하세요.',
          me.mailQuota != null ? h('br') : null, me.mailQuota != null ? `오늘 남은 발송 한도: ${me.mailQuota}명` : null)
        : h('div', { class: 'notice' }, '서버에 SMTP 설정이 없어 알림 메일이 발송되지 않습니다. 서버 관리자에게 SMTP_HOST 등 환경변수 설정을 요청하세요. (README 참고)'),
      h('button', {
        class: 'btn', disabled: !me.mailEnabled,
        onclick: async () => {
          try { const r = await api('/api/admin/mail-test', { method: 'POST', json: {} }); toast(`${r.to} 로 테스트 메일을 보냈습니다.`); } catch (e) { toast(e.message, true); }
        },
      }, '테스트 메일 보내기'))),
  );
}
init().catch((e) => toast(e.message, true));
