import { api, h, toast, modal, loadDocument, copyText, go, formUrl } from './common.js';
import { pickFromDrive } from './drive.js';
import { setupNav } from './nav.js';

const listEl = document.getElementById('list');
const emptyEl = document.getElementById('empty');
let config = { google: {} };
const state = { me: null };

async function init() {
  const [me, cfg] = await Promise.all([setupNav(), api('/api/config')]);
  state.me = me;
  config = cfg;
  if (me.role === 'super') document.querySelector('.page-head h1').textContent = '전체 문서';
  await refresh();
}

async function refresh() {
  const items = await api('/api/admin/templates');
  listEl.innerHTML = '';
  emptyEl.classList.toggle('hidden', items.length > 0);
  for (const t of items) listEl.appendChild(card(t));
}

function shareUrl(t) { return formUrl(t.slug); }

function card(t) {
  const thumb = h('div', { class: 'thumb', title: '편집', onclick: () => go(`/admin/edit/${t.id}`) });
  renderThumb(thumb, t);
  return h('div', { class: 'card tpl' },
    thumb,
    h('div', { class: 'meta' },
      h('h3', {}, t.title),
      h('div', { class: 'row', style: { flex: 'none', gap: '6px', justifyContent: 'flex-start' } },
        h('span', { class: 'badge' + (t.published ? ' on' : '') }, t.published ? '배포 중' : '미배포'),
        h('span', { class: 'muted small' }, `입력칸 ${t.fields.length}개 · 제출 ${t.submissionCount || 0}건`)),
      state.me && state.me.role === 'super' ? h('div', { class: 'owner', style: { marginTop: '4px' } }, `담당: ${t.ownerId === state.me.id ? '나' : (t.ownerName || '없음')}`) : null),
    h('div', { class: 'actions' },
      h('a', { class: 'btn sm primary', href: `/admin/edit/${t.id}` }, '편집'),
      h('a', { class: 'btn sm', href: `/admin/submissions/${t.id}` }, '제출 현황'),
      t.published ? h('button', { class: 'btn sm', onclick: () => copyText(shareUrl(t)).then(() => toast('배포 주소를 복사했습니다.')) }, '링크 복사') : null,
      h('button', { class: 'btn sm', onclick: () => duplicate(t) }, '복제'),
      h('button', { class: 'btn sm danger', onclick: () => remove(t) }, '삭제')));
}

async function renderThumb(el, t) {
  try {
    const doc = await loadDocument(`/api/admin/templates/${t.id}/file`, t.fileMime);
    const c = document.createElement('canvas');
    await doc.pages[0].render(c, 260);
    el.appendChild(c);
  } catch {
    el.textContent = t.fileMime === 'application/pdf' ? 'PDF' : '이미지';
  }
}

async function duplicate(t) {
  try {
    await api(`/api/admin/templates/${t.id}/duplicate`, { method: 'POST' });
    toast('복제했습니다.');
    refresh();
  } catch (e) { toast(e.message, true); }
}

async function remove(t) {
  if (!confirm(`'${t.title}' 문서와 제출된 ${t.submissionCount || 0}건을 모두 삭제할까요? 되돌릴 수 없습니다.`)) return;
  try {
    await api(`/api/admin/templates/${t.id}`, { method: 'DELETE' });
    toast('삭제했습니다.');
    refresh();
  } catch (e) { toast(e.message, true); }
}

// ---------- new document dialog ----------
function openNew() {
  const titleInput = h('input', { type: 'text', placeholder: '비워두면 파일 이름을 사용합니다' });
  const fileInput = h('input', { type: 'file', accept: 'application/pdf,image/png,image/jpeg,image/webp', class: 'hidden' });
  const drop = h('div', { class: 'dropzone' },
    h('div', { style: { fontSize: '28px' } }, '⬆'),
    h('div', {}, h('b', {}, '파일을 끌어다 놓거나 클릭해서 선택')),
    h('div', { class: 'small' }, 'PDF · PNG · JPG · WEBP (최대 30MB)'));
  drop.addEventListener('click', () => fileInput.click());
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => { const f = e.dataTransfer.files[0]; if (f) upload(f); });
  fileInput.addEventListener('change', () => { if (fileInput.files[0]) upload(fileInput.files[0]); });

  const g = config.google || {};
  const pickerReady = g.clientId && g.apiKey;
  const linkInput = h('input', { type: 'url', placeholder: 'https://drive.google.com/file/d/…/view' });
  // Apps Script version: browse the owner's Drive directly (super admins only)
  const browse = config.driveBrowse ? (() => {
    const q = h('input', { type: 'text', placeholder: '파일 이름으로 검색' });
    const results = h('div', { class: 'field-list', style: { maxHeight: '220px', overflowY: 'auto', marginTop: '8px' } });
    const search = async () => {
      results.textContent = '검색 중…';
      try {
        const files = await api('/api/admin/drive/search?q=' + encodeURIComponent(q.value.trim()));
        results.innerHTML = '';
        if (!files.length) results.textContent = '찾은 파일이 없습니다.';
        for (const f of files) {
          results.appendChild(h('button', { onclick: () => importDrive({ fileId: f.id, title: titleInput.value }) },
            h('span', {}, f.mimeType === 'application/pdf' ? '📄' : f.mimeType.startsWith('image/') ? '🖼' : '📝'),
            h('span', { style: { flex: '1', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, f.name),
            h('span', { class: 'muted small' }, f.modified ? new Date(f.modified).toLocaleDateString('ko-KR') : '')));
        }
      } catch (e) { results.textContent = e.message; }
    };
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter') search(); });
    return h('div', { style: { marginBottom: '18px' } },
      h('div', { class: 'share-box' }, q, h('button', { class: 'btn', onclick: search }, '검색')),
      results);
  })() : null;

  const drivePane = h('div', { class: 'hidden' },
    browse,
    browse ? null : h('div', { style: { marginBottom: '18px' } },
      h('button', {
        class: 'btn primary block', disabled: !pickerReady,
        onclick: async () => {
          try {
            const picked = await pickFromDrive(g);
            if (!picked) return;
            await importDrive({ fileId: picked.fileId, accessToken: picked.accessToken, title: titleInput.value });
          } catch (e) { toast(e.message, true); }
        },
      }, '📁 구글 드라이브에서 선택'),
      !pickerReady ? h('p', { class: 'muted small', style: { margin: '6px 0 0' } },
        '드라이브 선택 창을 쓰려면 서버에 GOOGLE_CLIENT_ID, GOOGLE_API_KEY, GOOGLE_APP_ID 환경변수를 설정하세요. (README 참고) 아래의 공유 링크 방식은 바로 사용할 수 있습니다.') : null),
    h('label', { class: 'field' }, h('span', {}, '또는 공유 링크로 불러오기 ("링크가 있는 모든 사용자" 공유 필요)'),
      h('div', { class: 'share-box' }, linkInput,
        h('button', { class: 'btn', onclick: () => linkInput.value.trim() && importDrive({ url: linkInput.value.trim(), title: titleInput.value }) }, '불러오기'))));
  const uploadPane = h('div', {}, drop, fileInput);

  const tabUp = h('button', { class: 'active' }, '파일 업로드');
  const tabDrive = h('button', {}, '구글 드라이브');
  tabUp.onclick = () => { tabUp.classList.add('active'); tabDrive.classList.remove('active'); uploadPane.classList.remove('hidden'); drivePane.classList.add('hidden'); };
  tabDrive.onclick = () => { tabDrive.classList.add('active'); tabUp.classList.remove('active'); drivePane.classList.remove('hidden'); uploadPane.classList.add('hidden'); };

  const status = h('div', { class: 'muted small', style: { marginTop: '10px', minHeight: '18px' } });
  const m = modal({
    title: '새 문서 만들기',
    body: h('div', {},
      h('label', { class: 'field' }, h('span', {}, '문서 제목'), titleInput),
      h('div', { class: 'tabs' }, tabUp, tabDrive),
      uploadPane, drivePane, status),
  });

  async function upload(file) {
    status.textContent = '업로드 중…';
    const fd = new FormData();
    fd.append('file', file);
    fd.append('title', titleInput.value);
    try {
      const t = await api('/api/admin/templates', { method: 'POST', body: fd });
      m.close();
      go(`/admin/edit/${t.id}`);
    } catch (e) { status.textContent = ''; toast(e.message, true); }
  }
  async function importDrive(body) {
    status.textContent = '드라이브에서 가져오는 중…';
    try {
      const t = await api('/api/admin/templates/import-drive', { method: 'POST', json: body });
      m.close();
      go(`/admin/edit/${t.id}`);
    } catch (e) { status.textContent = ''; toast(e.message, true); }
  }
}

document.getElementById('new').onclick = openNew;
document.getElementById('new2').onclick = openNew;
init().catch((e) => toast(e.message, true));
