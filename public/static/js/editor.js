import {
  api, h, toast, modal, loadDocument, loadFontStylesheet, FONTS, FIELD_TYPES,
  fieldStyle, cssFont, debounce, copyText, formatDate, todayIso,
} from './common.js';

loadFontStylesheet();

const templateId = location.pathname.split('/').pop();
const $ = (id) => document.getElementById(id);
const pagesEl = $('pages');
const areaEl = $('area');
const propsEl = $('props');

const state = {
  tpl: null,
  doc: null,
  fields: [],
  settings: {},
  title: '',
  published: false,
  selected: null, // field id
  tool: 'select',
  zoom: 1,
  k: 1, // screen px per document unit
  dirty: false,
  saving: false,
};
const pageEls = []; // { wrap, canvas, overlay }

const appendAll = (el, ...children) => el.append(...children.flat().filter(Boolean));
const uid = () => Math.random().toString(36).slice(2, 10);
const byId = (id) => state.fields.find((f) => f.id === id);

// ---------------------------------------------------------------- init
async function init() {
  state.tpl = await api(`/api/admin/templates/${templateId}`);
  state.me = await api('/api/me');
  if (state.me.role === 'super') state.admins = await api('/api/admin/users').catch(() => []);
  state.fields = state.tpl.fields;
  state.settings = state.tpl.settings;
  state.title = state.tpl.title;
  state.published = state.tpl.published;
  $('title').value = state.title;
  $('preview').href = `/f/${state.tpl.slug}`;
  $('subs').href = `/admin/submissions/${state.tpl.id}`;
  document.title = `${state.title} · 서식 편집`;
  renderTools();
  renderPublishBtn();
  await loadDoc();
  renderAll();
}

async function loadDoc() {
  pagesEl.innerHTML = '<div class="muted">문서를 불러오는 중…</div>';
  state.doc = await loadDocument(`/api/admin/templates/${templateId}/file?v=${encodeURIComponent(state.tpl.updatedAt)}`, state.tpl.fileMime);
  buildPages();
}

function maxBaseW() { return Math.max(...state.doc.pages.map((p) => p.baseW)); }

function computeK() {
  const avail = Math.max(280, areaEl.clientWidth - 48);
  const fit = Math.min(avail, 900);
  state.k = (fit / maxBaseW()) * state.zoom;
  $('zoomLabel').textContent = Math.round(state.zoom * 100) + '%';
}

function buildPages() {
  pagesEl.innerHTML = '';
  pageEls.length = 0;
  state.doc.pages.forEach((p, i) => {
    const canvas = h('canvas', { class: 'bg' });
    const overlay = h('div', { class: 'overlay', dataset: { page: i } });
    const wrap = h('div', { class: 'page' }, h('span', { class: 'page-no' }, `${i + 1} / ${state.doc.pages.length}`), canvas, overlay);
    overlay.addEventListener('pointerdown', onPointerDown);
    pagesEl.appendChild(wrap);
    pageEls.push({ wrap, canvas, overlay });
  });
  layoutPages();
}

let renderToken = 0;
async function layoutPages() {
  computeK();
  const token = ++renderToken;
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  state.doc.pages.forEach((p, i) => {
    const { wrap } = pageEls[i];
    wrap.style.width = `${p.baseW * state.k}px`;
    wrap.style.height = `${p.baseH * state.k}px`;
  });
  renderBoxes();
  for (let i = 0; i < state.doc.pages.length; i++) {
    if (token !== renderToken) return;
    const p = state.doc.pages[i];
    await p.render(pageEls[i].canvas, p.baseW * state.k * dpr);
  }
}

// ---------------------------------------------------------------- tools
function renderTools() {
  const tools = [['select', { label: '선택 / 이동', icon: '↖' }, 'V'], ...Object.entries(FIELD_TYPES).map(([k, v], i) => [k, v, String(i + 1)])];
  const el = $('tools');
  el.innerHTML = '';
  for (const [key, def, kbd] of tools) {
    el.appendChild(h('button', {
      class: 'tool' + (state.tool === key ? ' active' : ''),
      onclick: () => setTool(key),
      title: `${def.label} (${kbd})`,
    }, h('span', { class: 'ico' }, def.icon), def.label, h('kbd', {}, kbd)));
  }
}
function setTool(t) {
  state.tool = t;
  document.body.classList.toggle('drawing', t !== 'select');
  renderTools();
}

// ---------------------------------------------------------------- boxes
function renderBoxes() {
  pageEls.forEach((p) => { p.overlay.querySelectorAll('.fbox').forEach((n) => n.remove()); });
  state.fields.forEach((f, idx) => {
    const pe = pageEls[f.page];
    if (!pe) return;
    pe.overlay.appendChild(boxEl(f, idx));
  });
  renderFieldList();
}

function boxEl(f, idx) {
  const st = fieldStyle(f, state.settings);
  const el = h('div', {
    class: `fbox ${f.type}${state.selected === f.id ? ' selected' : ''}`,
    dataset: { id: f.id },
    style: { left: f.x * 100 + '%', top: f.y * 100 + '%', width: f.w * 100 + '%', height: f.h * 100 + '%' },
  });
  el.appendChild(h('span', { class: 'flabel' }, `${idx + 1}. ${f.label || FIELD_TYPES[f.type].label}${f.required ? ' *' : ''}`));
  if (f.type !== 'checkbox' && f.type !== 'signature') {
    const sampleText = f.type === 'date'
      ? formatDate(todayIso(), f.dateFormat)
      : (f.placeholder || f.label || FIELD_TYPES[f.type].label);
    el.appendChild(h('div', {
      class: 'sample',
      style: {
        font: cssFont(st.fontFamily, st.fontSize * state.k),
        color: st.color,
        justifyContent: { left: 'flex-start', center: 'center', right: 'flex-end' }[st.align],
        lineHeight: f.type === 'textarea' ? '1.3' : '1.2',
        textAlign: st.align,
        padding: `${f.type === 'textarea' ? 0.1 * st.fontSize * state.k : 0}px ${0.15 * st.fontSize * state.k}px`,
      },
    }, sampleText));
  } else if (f.type === 'signature') {
    el.appendChild(h('div', { class: 'sample', style: { justifyContent: 'center', color: 'var(--sig)', fontSize: '12px' } }, '서명'));
  }
  for (const d of ['nw', 'ne', 'sw', 'se']) el.appendChild(h('span', { class: `h ${d}`, dataset: { dir: d } }));
  return el;
}

function renderFieldList() {
  const el = $('fieldList');
  el.innerHTML = '';
  $('fieldCount').textContent = `(${state.fields.length})`;
  if (!state.fields.length) {
    el.appendChild(h('p', { class: 'muted small', style: { margin: 0 } }, '아직 입력칸이 없습니다.'));
  }
  state.fields.forEach((f, i) => {
    el.appendChild(h('button', {
      class: state.selected === f.id ? 'active' : '',
      onclick: () => { select(f.id); scrollToField(f); },
    }, h('span', { class: `dot ${f.type}` }), `${i + 1}. ${f.label || FIELD_TYPES[f.type].label}`,
    h('span', { class: 'muted small', style: { marginLeft: 'auto' } }, `p.${f.page + 1}`)));
  });
}

function scrollToField(f) {
  const box = pageEls[f.page]?.overlay.querySelector(`[data-id="${f.id}"]`);
  box?.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
}

function select(id) {
  state.selected = id;
  pageEls.forEach((p) => p.overlay.querySelectorAll('.fbox').forEach((b) => b.classList.toggle('selected', b.dataset.id === id)));
  renderFieldList();
  renderProps();
}

// ---------------------------------------------------------------- pointer interactions
let drag = null;

function onPointerDown(e) {
  if (e.button !== 0) return;
  const overlay = e.currentTarget;
  const page = Number(overlay.dataset.page);
  const rect = overlay.getBoundingClientRect();
  const nx = (e.clientX - rect.left) / rect.width;
  const ny = (e.clientY - rect.top) / rect.height;
  const handle = e.target.closest('.h');
  const box = e.target.closest('.fbox');

  if (box) {
    const f = byId(box.dataset.id);
    select(f.id);
    drag = {
      mode: handle ? 'resize' : 'move', dir: handle?.dataset.dir, f, rect, startX: nx, startY: ny,
      orig: { x: f.x, y: f.y, w: f.w, h: f.h }, moved: false,
    };
  } else if (state.tool !== 'select') {
    const ghost = h('div', { class: 'drag-rect' });
    overlay.appendChild(ghost);
    drag = { mode: 'draw', page, rect, startX: nx, startY: ny, ghost, overlay };
  } else {
    select(null);
    return;
  }
  e.preventDefault();
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp, { once: true });
}

const clamp01 = (v) => Math.min(1, Math.max(0, v));

function onPointerMove(e) {
  if (!drag) return;
  const nx = (e.clientX - drag.rect.left) / drag.rect.width;
  const ny = (e.clientY - drag.rect.top) / drag.rect.height;
  const minW = 6 / drag.rect.width, minH = 6 / drag.rect.height;
  if (drag.mode === 'draw') {
    const x = clamp01(Math.min(nx, drag.startX)), y = clamp01(Math.min(ny, drag.startY));
    const x2 = clamp01(Math.max(nx, drag.startX)), y2 = clamp01(Math.max(ny, drag.startY));
    Object.assign(drag.ghost.style, { left: x * 100 + '%', top: y * 100 + '%', width: (x2 - x) * 100 + '%', height: (y2 - y) * 100 + '%' });
    drag.cur = { x, y, w: x2 - x, h: y2 - y };
    return;
  }
  const dx = nx - drag.startX, dy = ny - drag.startY;
  const { f, orig } = drag;
  if (Math.abs(dx) + Math.abs(dy) > 0.001) drag.moved = true;
  if (drag.mode === 'move') {
    f.x = Math.min(1 - f.w, Math.max(0, orig.x + dx));
    f.y = Math.min(1 - f.h, Math.max(0, orig.y + dy));
  } else {
    let { x, y, w, h: hh } = orig;
    if (drag.dir.includes('e')) w = Math.max(minW, Math.min(1 - x, orig.w + dx));
    if (drag.dir.includes('s')) hh = Math.max(minH, Math.min(1 - y, orig.h + dy));
    if (drag.dir.includes('w')) { const nx0 = Math.min(orig.x + orig.w - minW, Math.max(0, orig.x + dx)); w = orig.x + orig.w - nx0; x = nx0; }
    if (drag.dir.includes('n')) { const ny0 = Math.min(orig.y + orig.h - minH, Math.max(0, orig.y + dy)); hh = orig.y + orig.h - ny0; y = ny0; }
    Object.assign(f, { x, y, w, h: hh });
  }
  const box = pageEls[f.page].overlay.querySelector(`[data-id="${f.id}"]`);
  Object.assign(box.style, { left: f.x * 100 + '%', top: f.y * 100 + '%', width: f.w * 100 + '%', height: f.h * 100 + '%' });
}

function onPointerUp() {
  window.removeEventListener('pointermove', onPointerMove);
  const d = drag;
  drag = null;
  if (!d) return;
  if (d.mode === 'draw') {
    d.ghost.remove();
    const def = FIELD_TYPES[state.tool];
    const page = state.doc.pages[d.page];
    let r = d.cur;
    const tiny = !r || r.w * d.rect.width < 8 || r.h * d.rect.height < 6;
    if (tiny) {
      // click without dragging: create a default-sized box at the cursor
      // default sizes are fractions of an A4-shaped page; convert to this page's units
      const wUnits = def.w * maxBaseW();
      const hUnits = state.tool === 'checkbox' ? wUnits : def.h * maxBaseW() * 1.414;
      let w = wUnits / page.baseW;
      let hh = hUnits / page.baseH;
      w = Math.min(w, 1); hh = Math.min(hh, 1);
      r = { x: Math.min(1 - w, d.startX), y: Math.min(1 - hh, Math.max(0, d.startY - hh / 2)), w, h: hh };
    }
    addField({ type: state.tool, page: d.page, ...r });
    setTool('select');
    return;
  }
  if (d.moved) { markDirty(); renderProps(); }
}

function defaultFontSizeFor(r, page) {
  // fit the default font to the box height for single-line fields
  const boxH = r.h * page.baseH;
  const s = state.settings.fontSize;
  return boxH > 0 && s * 1.25 > boxH ? Math.max(6, Math.floor(boxH / 1.25)) : null;
}

function addField(partial) {
  const page = state.doc.pages[partial.page];
  const f = {
    id: uid(), label: '', placeholder: '', required: false, fontFamily: '', fontSize: null, color: '', align: 'left', maxLength: 0,
    ...partial,
  };
  if (f.type === 'text' || f.type === 'date') f.fontSize = defaultFontSizeFor(f, page);
  if (f.type === 'date') { f.dateFormat = 'YYYY년 M월 D일'; f.defaultToday = false; }
  if (f.type === 'checkbox') f.align = 'center';
  const n = state.fields.filter((x) => x.type === f.type).length + 1;
  f.label = f.type === 'text' ? `텍스트 ${n}` : `${FIELD_TYPES[f.type].label} ${n}`;
  if (f.type === 'signature') f.required = true;
  state.fields.push(f);
  state.selected = f.id;
  renderBoxes();
  renderProps();
  markDirty();
  setTimeout(() => propsEl.querySelector('input[name=label]')?.select(), 0);
}

function removeField(id) {
  state.fields = state.fields.filter((f) => f.id !== id);
  if (state.selected === id) state.selected = null;
  renderBoxes();
  renderProps();
  markDirty();
}

function duplicateField(id) {
  const f = byId(id);
  if (!f) return;
  const c = { ...f, id: uid(), label: f.label ? f.label + ' 복사' : '' };
  c.y = Math.min(1 - c.h, c.y + c.h + 0.005);
  state.fields.push(c);
  state.selected = c.id;
  renderBoxes();
  renderProps();
  markDirty();
}

// ---------------------------------------------------------------- properties panel
function fontSelect(value, withDefault, onChange) {
  const sel = h('select', { onchange: (e) => onChange(e.target.value) },
    withDefault ? h('option', { value: '' }, `문서 기본값 (${state.settings.fontFamily})`) : null,
    FONTS.map((f) => h('option', { value: f.family, style: { fontFamily: f.family } }, f.label)));
  sel.value = value || '';
  return sel;
}

function renderProps() {
  propsEl.innerHTML = '';
  const f = byId(state.selected);
  if (!f) return renderDocSettings();

  const upd = (patch, rerender = true) => { Object.assign(f, patch); markDirty(); if (rerender) renderBoxes(); };
  const num = (v) => (v === '' ? null : Number(v));

  const typeSel = h('select', { onchange: (e) => { upd({ type: e.target.value, ...(e.target.value === 'date' ? { dateFormat: f.dateFormat || 'YYYY년 M월 D일' } : {}) }); renderProps(); } },
    Object.entries(FIELD_TYPES).map(([k, v]) => h('option', { value: k }, v.label)));
  typeSel.value = f.type;

  const isText = ['text', 'textarea', 'date'].includes(f.type);
  const colorDefault = h('input', { type: 'checkbox', checked: !f.color });
  const colorInput = h('input', { type: 'color', value: f.color || state.settings.color, disabled: !f.color, style: { width: '48px', height: '32px', padding: 0, border: 0, background: 'none', flex: 'none' } });
  colorDefault.onchange = () => { colorInput.disabled = colorDefault.checked; upd({ color: colorDefault.checked ? '' : colorInput.value }); };
  colorInput.oninput = () => upd({ color: colorInput.value });

  appendAll(propsEl, 
    h('div', { class: 'section' },
      h('div', { class: 'section-title' }, '선택한 입력칸'),
      h('label', { class: 'field' }, h('span', {}, '종류'), typeSel),
      h('label', { class: 'field' }, h('span', {}, '항목 이름 (제출 현황·CSV 열 이름)'),
        h('input', { type: 'text', name: 'label', value: f.label, maxlength: 100, oninput: (e) => upd({ label: e.target.value }) })),
      f.type === 'text' || f.type === 'textarea'
        ? h('label', { class: 'field' }, h('span', {}, '안내 문구 (입력 전 흐리게 표시)'),
          h('input', { type: 'text', value: f.placeholder, maxlength: 100, oninput: (e) => upd({ placeholder: e.target.value }) }))
        : null,
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: f.required, onchange: (e) => upd({ required: e.target.checked }) }), '필수 입력'),
      f.type === 'date' ? [
        h('label', { class: 'field' }, h('span', {}, '날짜 표시 형식'),
          (() => {
            const s = h('select', { onchange: (e) => upd({ dateFormat: e.target.value }) },
              ['YYYY년 M월 D일', 'YYYY. MM. DD.', 'YYYY-MM-DD'].map((v) => h('option', { value: v }, formatDate(todayIso(), v))));
            s.value = f.dateFormat || 'YYYY년 M월 D일';
            return s;
          })()),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!f.defaultToday, onchange: (e) => upd({ defaultToday: e.target.checked }) }), '오늘 날짜로 미리 채우기'),
      ] : null,
      f.type === 'text' || f.type === 'textarea'
        ? h('label', { class: 'field' }, h('span', {}, '최대 글자 수 (0 = 제한 없음)'),
          h('input', { type: 'number', min: 0, max: 5000, value: f.maxLength || 0, oninput: (e) => upd({ maxLength: Number(e.target.value) || 0 }, false) }))
        : null),
    isText || f.type === 'checkbox' ? h('div', { class: 'section' },
      h('div', { class: 'section-title' }, '글자 모양'),
      isText ? h('label', { class: 'field' }, h('span', {}, '글꼴'), fontSelect(f.fontFamily, true, (v) => upd({ fontFamily: v }))) : null,
      isText ? h('label', { class: 'field' }, h('span', {}, `글자 크기 (pt, 비우면 기본값 ${state.settings.fontSize})`),
        h('input', { type: 'number', min: 4, max: 200, step: 0.5, value: f.fontSize ?? '', placeholder: String(state.settings.fontSize), oninput: (e) => upd({ fontSize: num(e.target.value) }) })) : null,
      h('div', { class: 'field' }, h('span', { class: 'muted small', style: { display: 'block', marginBottom: '4px' } }, '글자 색'),
        h('div', { class: 'row', style: { justifyContent: 'flex-start' } }, colorInput,
          h('label', { class: 'check', style: { margin: 0, flex: 'none' } }, colorDefault, '문서 기본 색'))),
      isText ? h('label', { class: 'field' }, h('span', {}, '정렬'),
        (() => {
          const s = h('select', { onchange: (e) => upd({ align: e.target.value }) },
            h('option', { value: 'left' }, '왼쪽'), h('option', { value: 'center' }, '가운데'), h('option', { value: 'right' }, '오른쪽'));
          s.value = f.align || 'left';
          return s;
        })()) : null) : null,
    h('div', { class: 'section' },
      h('div', { class: 'row' },
        h('button', { class: 'btn sm', onclick: () => duplicateField(f.id) }, '복제 (Ctrl+D)'),
        h('button', { class: 'btn sm danger', onclick: () => removeField(f.id) }, '삭제 (Del)')),
      h('p', { class: 'muted small' }, `페이지 ${f.page + 1} · 위치 ${(f.x * 100).toFixed(1)}%, ${(f.y * 100).toFixed(1)}% · 방향키로 미세 이동`)),
  );
}

function renderDocSettings() {
  const s = state.settings;
  const upd = (patch) => { Object.assign(s, patch); markDirty(); renderBoxes(); };
  const link = `${location.origin}/f/${state.tpl.slug}`;
  const fileInput = h('input', { type: 'file', accept: 'application/pdf,image/png,image/jpeg,image/webp', class: 'hidden', onchange: (e) => replaceFile(e.target.files[0]) });

  appendAll(propsEl, 
    h('div', { class: 'section' },
      h('div', { class: 'section-title' }, '배포'),
      h('p', { style: { margin: '0 0 8px' } }, state.published
        ? h('span', { class: 'badge on' }, '배포 중 · 사용자가 접속할 수 있습니다')
        : h('span', { class: 'badge' }, '미배포 · 관리자만 미리볼 수 있습니다')),
      h('div', { class: 'share-box' },
        h('input', { type: 'text', readonly: true, value: link, onclick: (e) => e.target.select() }),
        h('button', { class: 'btn sm', onclick: () => copyText(link).then(() => toast('주소를 복사했습니다.')) }, '복사'))),
    h('div', { class: 'section' },
      h('div', { class: 'section-title' }, '문서 기본 글자 모양'),
      h('label', { class: 'field' }, h('span', {}, '기본 글꼴'), fontSelect(s.fontFamily, false, (v) => upd({ fontFamily: v }))),
      h('div', { class: 'row' },
        h('label', { class: 'field' }, h('span', {}, '기본 크기 (pt)'),
          h('input', { type: 'number', min: 4, max: 200, step: 0.5, value: s.fontSize, oninput: (e) => e.target.value && upd({ fontSize: Number(e.target.value) }) })),
        h('label', { class: 'field', style: { flex: 'none' } }, h('span', {}, '기본 색'),
          h('input', { type: 'color', value: s.color, oninput: (e) => upd({ color: e.target.value }), style: { width: '48px', height: '36px', padding: 0, border: 0, background: 'none' } })))),
    h('div', { class: 'section' },
      h('div', { class: 'section-title' }, '사용자 화면'),
      h('label', { class: 'field' }, h('span', {}, '안내문 (문서 위에 표시)'),
        h('textarea', { class: 'input', rows: 3, maxlength: 2000, oninput: (e) => upd({ description: e.target.value }) }, s.description)),
      h('label', { class: 'field' }, h('span', {}, '제출 완료 메시지'),
        h('input', { type: 'text', maxlength: 500, value: s.thankYou, oninput: (e) => upd({ thankYou: e.target.value }) })),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.allowDownload, onchange: (e) => upd({ allowDownload: e.target.checked }) }), '제출자가 작성본 PDF를 내려받을 수 있음')),
    h('div', { class: 'section' },
      h('div', { class: 'section-title' }, '제출 알림 메일'),
      !state.me.mailEnabled ? h('div', { class: 'notice' }, '서버에 SMTP 설정이 없어 지금은 메일이 발송되지 않습니다. (README 참고)') : null,
      h('label', { class: 'field' }, h('span', {}, '받는 사람 (여러 명은 쉼표로 구분, 비우면 보내지 않음)'),
        h('textarea', { class: 'input', rows: 2, placeholder: 'teacher@school.kr, office@school.kr', oninput: (e) => upd({ notifyEmails: e.target.value }) }, s.notifyEmails || '')),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.notifyAttachPdf !== false, onchange: (e) => upd({ notifyAttachPdf: e.target.checked }) }), '작성된 PDF를 첨부')),
    state.me.role === 'super' && state.admins && state.admins.length > 1 ? h('div', { class: 'section' },
      h('div', { class: 'section-title' }, '담당 관리자'),
      (() => {
        const sel = h('select', {
          onchange: async (e) => {
            try {
              await api(`/api/admin/templates/${templateId}`, { method: 'PUT', json: { ownerId: e.target.value } });
              state.tpl.ownerId = e.target.value;
              toast('담당 관리자를 바꿨습니다.');
            } catch (err) { toast(err.message, true); }
          },
        }, state.admins.map((a) => h('option', { value: a.id }, `${a.name || a.username} (${a.username})`)));
        sel.value = state.tpl.ownerId || '';
        return sel;
      })(),
      h('p', { class: 'muted small' }, '담당 관리자는 이 문서를 편집하고 제출 현황을 볼 수 있습니다.')) : null,
    h('div', { class: 'section' },
      h('div', { class: 'section-title' }, '원본 파일'),
      h('p', { class: 'muted small', style: { marginTop: 0 } }, state.tpl.fileName),
      h('button', { class: 'btn sm', onclick: () => fileInput.click() }, '파일 교체 (입력칸 유지)'), fileInput),
    h('p', { class: 'muted small' }, '입력칸을 클릭하면 여기에서 세부 속성을 바꿀 수 있습니다.'),
  );
}

async function replaceFile(file) {
  if (!file) return;
  if (!confirm('원본 파일을 교체할까요? 입력칸의 위치(비율)는 그대로 유지됩니다.')) return;
  await save();
  const fd = new FormData();
  fd.append('file', file);
  try {
    state.tpl = await api(`/api/admin/templates/${templateId}/file`, { method: 'PUT', body: fd });
    await loadDoc();
    state.fields = state.fields.filter((f) => f.page < state.doc.pages.length);
    renderAll();
    toast('파일을 교체했습니다.');
  } catch (e) { toast(e.message, true); }
}

// ---------------------------------------------------------------- save / publish
function markDirty() {
  state.dirty = true;
  $('saveState').textContent = '저장 안 됨';
  autoSave();
}
const autoSave = debounce(() => save(), 1200);

async function save() {
  if (state.saving) { state.pendingSave = true; return; }
  if (!state.dirty) return;
  state.saving = true;
  state.dirty = false;
  $('saveState').textContent = '저장 중…';
  try {
    const t = await api(`/api/admin/templates/${templateId}`, {
      method: 'PUT',
      json: { title: state.title, fields: state.fields, settings: state.settings },
    });
    state.tpl = { ...state.tpl, updatedAt: t.updatedAt };
    $('saveState').textContent = '저장됨';
  } catch (e) {
    state.dirty = true;
    $('saveState').textContent = '저장 실패';
    toast(e.message, true);
  } finally {
    state.saving = false;
    if (state.pendingSave) { state.pendingSave = false; save(); }
  }
}

function renderPublishBtn() {
  const b = $('publishBtn');
  b.textContent = state.published ? '배포 중지' : '배포하기';
  b.className = 'btn sm ' + (state.published ? '' : 'primary');
}

async function togglePublish() {
  if (!state.published && !state.fields.length && !confirm('입력칸이 하나도 없습니다. 그래도 배포할까요?')) return;
  state.dirty = true;
  await save();
  try {
    const t = await api(`/api/admin/templates/${templateId}`, { method: 'PUT', json: { published: !state.published } });
    state.published = t.published;
    renderPublishBtn();
    renderProps();
    if (state.published) showShare();
    else toast('배포를 중지했습니다. 사용자는 더 이상 접속할 수 없습니다.');
  } catch (e) { toast(e.message, true); }
}

function showShare() {
  const link = `${location.origin}/f/${state.tpl.slug}`;
  const input = h('input', { type: 'text', readonly: true, value: link, onclick: (e) => e.target.select() });
  modal({
    title: '🎉 배포되었습니다',
    body: h('div', {},
      h('p', { style: { marginTop: 0 } }, '아래 주소를 사용자에게 보내세요. 접속하면 바로 문서가 열리고 입력·서명 후 제출할 수 있습니다.'),
      h('div', { class: 'share-box' }, input,
        h('button', { class: 'btn primary', onclick: () => copyText(link).then(() => toast('주소를 복사했습니다.')) }, '복사')),
      h('p', { class: 'muted small' }, '제출된 문서는 [제출 현황]에서 PDF로 확인하고 CSV로 내려받을 수 있습니다.')),
    footer: [h('a', { class: 'btn', href: link, target: '_blank', rel: 'noopener' }, '사용자 화면 열기')],
  });
}

// ---------------------------------------------------------------- global events
function renderAll() { layoutPages(); renderProps(); }

$('title').addEventListener('input', (e) => { state.title = e.target.value; markDirty(); });
$('saveBtn').addEventListener('click', () => { state.dirty = true; save().then(() => toast('저장했습니다.')); });
$('publishBtn').addEventListener('click', togglePublish);
$('zoomIn').addEventListener('click', () => { state.zoom = Math.min(3, +(state.zoom + 0.25).toFixed(2)); layoutPages(); });
$('zoomOut').addEventListener('click', () => { state.zoom = Math.max(0.5, +(state.zoom - 0.25).toFixed(2)); layoutPages(); });
window.addEventListener('resize', debounce(() => state.doc && layoutPages(), 200));
window.addEventListener('beforeunload', (e) => { if (state.dirty || state.saving) { save(); e.preventDefault(); e.returnValue = ''; } });

document.addEventListener('keydown', (e) => {
  const inField = e.target.closest('input, textarea, select, [contenteditable]');
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); state.dirty = true; save().then(() => toast('저장했습니다.')); return; }
  if (inField) return;
  const f = byId(state.selected);
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && f) { e.preventDefault(); duplicateField(f.id); return; }
  if ((e.key === 'Delete' || e.key === 'Backspace') && f) { e.preventDefault(); removeField(f.id); return; }
  if (e.key === 'Escape') { setTool('select'); select(null); return; }
  if (f && e.key.startsWith('Arrow')) {
    e.preventDefault();
    const page = pageEls[f.page].overlay.getBoundingClientRect();
    const step = e.shiftKey ? 10 : 1;
    if (e.key === 'ArrowLeft') f.x = Math.max(0, f.x - step / page.width);
    if (e.key === 'ArrowRight') f.x = Math.min(1 - f.w, f.x + step / page.width);
    if (e.key === 'ArrowUp') f.y = Math.max(0, f.y - step / page.height);
    if (e.key === 'ArrowDown') f.y = Math.min(1 - f.h, f.y + step / page.height);
    renderBoxes();
    markDirty();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const keys = { v: 'select', 1: 'text', 2: 'textarea', 3: 'date', 4: 'checkbox', 5: 'signature' };
  if (keys[e.key.toLowerCase()]) setTool(keys[e.key.toLowerCase()]);
});

document.fonts?.addEventListener?.('loadingdone', debounce(() => renderBoxes(), 100));

init().catch((e) => { pagesEl.innerHTML = ''; toast(e.message, true); console.error(e); });
