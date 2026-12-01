import {
  api, h, toast, modal, loadDocument, loadFontStylesheet, fieldStyle, cssFont,
  drawFieldValue, ensureFont, formatDate, todayIso, debounce, FIELD_TYPES, currentPath,
} from './common.js';

loadFontStylesheet();

const slug = currentPath().split('/').filter(Boolean).pop();
const app = document.getElementById('app');
const state = { form: null, doc: null, values: {}, k: 1, sigImages: {} };
const pageEls = [];
const inputEls = {}; // field id -> element

async function init() {
  let form;
  try {
    form = await api(`/api/f/${encodeURIComponent(slug)}`);
  } catch (e) {
    app.innerHTML = '';
    app.appendChild(h('div', { class: 'done-wrap' }, h('div', {},
      h('div', { class: 'big' }, '🔒'), h('h2', {}, '문서를 열 수 없습니다'), h('p', { class: 'muted' }, e.message))));
    return;
  }
  state.form = form;
  document.title = form.title;
  for (const f of form.fields) {
    if (f.type === 'checkbox') state.values[f.id] = false;
    else if (f.type === 'date') state.values[f.id] = f.defaultToday ? todayIso() : '';
    else if (f.type === 'signature') state.values[f.id] = null;
    else state.values[f.id] = '';
  }

  app.innerHTML = '';
  app.append(...[
    form.preview ? h('div', { style: { background: '#fff4ce', padding: '8px 16px', textAlign: 'center', fontSize: '13px' } },
      '미리보기 모드 — 아직 배포되지 않은 문서입니다. 이 화면에서는 제출할 수 없습니다.') : null,
    h('div', { class: 'fill-head' },
      h('h1', {}, form.title),
      form.settings.description ? h('div', { class: 'desc' }, form.settings.description) : null,
      form.fields.length ? h('p', { class: 'muted small', style: { margin: '8px 0 0' } }, '노란색 칸을 눌러 입력하고, 보라색 칸에는 서명하세요. 모두 작성한 뒤 아래의 [제출하기]를 누르세요.') : null),
    h('div', { class: 'fill-pages' }, h('div', { class: 'pages', id: 'pages' }, h('div', { class: 'muted' }, '문서를 불러오는 중…'))),
  ].filter(Boolean));

  state.doc = await loadDocument(`/api/f/${encodeURIComponent(slug)}/file`, form.fileMime);
  buildPages();
  buildSubmitBar();
  window.addEventListener('resize', debounce(layout, 150));
}

function maxBaseW() { return Math.max(...state.doc.pages.map((p) => p.baseW)); }

function buildPages() {
  const pagesEl = document.getElementById('pages');
  pagesEl.innerHTML = '';
  state.doc.pages.forEach((p, i) => {
    const canvas = h('canvas', { class: 'bg' });
    const overlay = h('div', { class: 'overlay' });
    const wrap = h('div', { class: 'page' }, canvas, overlay);
    pagesEl.appendChild(wrap);
    pageEls.push({ wrap, canvas, overlay });
  });
  state.form.fields.forEach((f, idx) => {
    const pe = pageEls[f.page];
    if (!pe) return;
    const el = makeInput(f, idx);
    Object.assign(el.style, { left: f.x * 100 + '%', top: f.y * 100 + '%', width: f.w * 100 + '%', height: f.h * 100 + '%' });
    inputEls[f.id] = el;
    pe.overlay.appendChild(el);
  });
  layout();
}

let renderToken = 0;
async function layout() {
  const container = document.getElementById('pages');
  const avail = Math.min(900, container.clientWidth || window.innerWidth - 24);
  state.k = avail / maxBaseW();
  state.doc.pages.forEach((p, i) => {
    pageEls[i].wrap.style.width = `${p.baseW * state.k}px`;
    pageEls[i].wrap.style.height = `${p.baseH * state.k}px`;
  });
  for (const f of state.form.fields) styleInput(f);
  const token = ++renderToken;
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  for (let i = 0; i < state.doc.pages.length; i++) {
    if (token !== renderToken) return;
    const p = state.doc.pages[i];
    await p.render(pageEls[i].canvas, p.baseW * state.k * dpr);
  }
}

function styleInput(f) {
  const el = inputEls[f.id];
  if (!el) return;
  const st = fieldStyle(f, state.form.settings);
  const px = st.fontSize * state.k;
  if (f.type === 'checkbox') {
    const boxPx = Math.min(f.w * state.doc.pages[f.page].baseW, f.h * state.doc.pages[f.page].baseH) * state.k;
    el.style.fontSize = `${boxPx * 0.85}px`;
    el.style.color = st.color;
    return;
  }
  if (f.type === 'signature') return;
  Object.assign(el.style, { font: cssFont(st.fontFamily, px), color: st.color, textAlign: st.align, padding: `${f.type === 'textarea' ? 0.1 * px : 0}px ${0.15 * px}px` });
  el.style.lineHeight = f.type === 'textarea' ? '1.3' : '1.2';
  if (f.type === 'date') el.style.justifyContent = { left: 'flex-start', center: 'center', right: 'flex-end' }[st.align];
}

function makeInput(f) {
  const title = f.label + (f.required ? ' (필수)' : '');
  const onChange = () => { el.classList.remove('invalid'); updateProgress(); };
  let el;
  if (f.type === 'text') {
    el = h('input', { class: 'fin', type: 'text', title, 'aria-label': title, placeholder: f.placeholder || '', maxlength: f.maxLength || null, autocomplete: 'off' });
    el.addEventListener('input', () => { state.values[f.id] = el.value; onChange(); });
  } else if (f.type === 'textarea') {
    el = h('textarea', { class: 'fin', title, 'aria-label': title, placeholder: f.placeholder || '', maxlength: f.maxLength || null });
    el.addEventListener('input', () => { state.values[f.id] = el.value; onChange(); });
  } else if (f.type === 'date') {
    // a styled display (so it matches the final document) backed by a native date picker
    const native = h('input', { type: 'date', class: 'hidden', 'aria-hidden': 'true', tabindex: '-1', value: state.values[f.id] || '' });
    const label = h('span', {}, '');
    el = h('div', { class: 'fin', role: 'button', tabindex: '0', title, 'aria-label': title, style: { display: 'flex', alignItems: 'center', cursor: 'pointer', whiteSpace: 'nowrap' } }, label, native);
    const show = () => {
      label.textContent = state.values[f.id] ? formatDate(state.values[f.id], f.dateFormat) : '날짜 선택';
      label.style.opacity = state.values[f.id] ? '1' : '.45';
    };
    show();
    native.addEventListener('change', () => { state.values[f.id] = native.value; show(); onChange(); });
    const open = () => {
      native.classList.remove('hidden');
      Object.assign(native.style, { position: 'absolute', inset: '0', opacity: '0', width: '100%', height: '100%' });
      try { native.showPicker(); } catch { native.focus(); }
    };
    el.addEventListener('click', open);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
  } else if (f.type === 'checkbox') {
    el = h('div', { class: 'fin-check', role: 'checkbox', 'aria-checked': 'false', tabindex: '0', title, 'aria-label': title });
    const toggle = () => {
      state.values[f.id] = !state.values[f.id];
      el.textContent = state.values[f.id] ? '✔' : '';
      el.setAttribute('aria-checked', String(state.values[f.id]));
      onChange();
    };
    el.addEventListener('click', toggle);
    el.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggle(); } });
  } else if (f.type === 'signature') {
    el = h('div', { class: 'fin-sig', role: 'button', tabindex: '0', title, 'aria-label': title }, '✍ 눌러서 서명');
    const open = () => openSignaturePad(f);
    el.addEventListener('click', open);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
  }
  return el;
}

function setSignature(f, dataUrl) {
  state.values[f.id] = dataUrl;
  const el = inputEls[f.id];
  el.innerHTML = '';
  el.classList.remove('invalid');
  el.classList.toggle('done', !!dataUrl);
  if (dataUrl) el.appendChild(h('img', { src: dataUrl, alt: '서명' }));
  else el.textContent = '✍ 눌러서 서명';
  updateProgress();
}

// ---------------------------------------------------------------- signature pad
function openSignaturePad(field) {
  const canvas = h('canvas', { class: 'sig-pad' });
  const colors = ['#111111', '#1a3fbf'];
  let color = colors[0];
  let strokes = [];
  let current = null;
  const others = state.form.fields.filter((f) => f.type === 'signature' && f.id !== field.id);
  const applyAll = h('input', { type: 'checkbox', checked: true });

  const swatches = colors.map((c) => h('span', {
    class: 'swatch' + (c === color ? ' active' : ''), style: { background: c }, title: c === colors[0] ? '검정' : '파랑',
    onclick: (e) => { color = c; swatches.forEach((s) => s.classList.remove('active')); e.target.classList.add('active'); redraw(); },
  }));

  const m = modal({
    title: `서명하기${field.label ? ' — ' + field.label : ''}`,
    wide: true,
    body: h('div', {},
      h('p', { class: 'muted small', style: { marginTop: 0 } }, '아래 칸에 손가락이나 마우스로 서명하세요.'),
      canvas,
      h('div', { class: 'sig-tools' }, h('span', { class: 'small muted' }, '펜 색'), ...swatches,
        h('div', { class: 'spacer' }),
        h('button', { class: 'btn sm', onclick: () => { strokes.pop(); redraw(); } }, '되돌리기'),
        h('button', { class: 'btn sm', onclick: () => { strokes = []; redraw(); } }, '지우기')),
      others.length ? h('label', { class: 'check', style: { marginTop: '12px' } }, applyAll, `비어 있는 다른 서명칸(${others.length}개)에도 같은 서명 넣기`) : null),
    footer: [
      state.values[field.id] ? h('button', { class: 'btn danger', onclick: () => { setSignature(field, null); m.close(); } }, '서명 삭제') : null,
      h('button', { class: 'btn primary', onclick: done }, '서명 완료'),
    ],
  });

  const ctx = canvas.getContext('2d');
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const resize = () => {
    canvas.width = canvas.clientWidth * dpr;
    canvas.height = canvas.clientHeight * dpr;
    redraw();
  };
  requestAnimationFrame(resize);

  function drawStroke(s) {
    const pts = s.points;
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.6 * dpr;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    if (pts.length === 1) {
      ctx.arc(pts[0][0], pts[0][1], ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      return;
    }
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
      ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last[0], last[1]);
    ctx.stroke();
  }
  function redraw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    // guide line
    ctx.save();
    ctx.strokeStyle = '#e3e6eb';
    ctx.setLineDash([6 * dpr, 6 * dpr]);
    ctx.lineWidth = dpr;
    ctx.beginPath();
    ctx.moveTo(20 * dpr, canvas.height * 0.75);
    ctx.lineTo(canvas.width - 20 * dpr, canvas.height * 0.75);
    ctx.stroke();
    ctx.restore();
    strokes.forEach(drawStroke);
  }
  const pos = (e) => {
    const r = canvas.getBoundingClientRect();
    return [(e.clientX - r.left) * dpr, (e.clientY - r.top) * dpr];
  };
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    current = { points: [pos(e)] };
    strokes.push(current);
    redraw();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!current) return;
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of evs) current.points.push(pos(ev));
    redraw();
  });
  const end = () => { current = null; };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);

  function done() {
    if (!strokes.length) { toast('서명을 그려 주세요.', true); return; }
    // export only the stroke area (without guide line), trimmed with padding
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const s of strokes) for (const [x, y] of s.points) {
      minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
    }
    const pad = 6 * dpr;
    minX -= pad; minY -= pad; maxX += pad; maxY += pad;
    const out = document.createElement('canvas');
    out.width = Math.max(1, Math.ceil(maxX - minX));
    out.height = Math.max(1, Math.ceil(maxY - minY));
    const octx = out.getContext('2d');
    octx.translate(-minX, -minY);
    // reuse drawing code on the output context
    const drawOn = (c) => {
      for (const s of strokes) {
        const pts = s.points;
        c.strokeStyle = color; c.fillStyle = color;
        c.lineWidth = 2.6 * dpr; c.lineCap = 'round'; c.lineJoin = 'round';
        c.beginPath();
        if (pts.length === 1) { c.arc(pts[0][0], pts[0][1], c.lineWidth / 2, 0, Math.PI * 2); c.fill(); continue; }
        c.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length - 1; i++) {
          c.quadraticCurveTo(pts[i][0], pts[i][1], (pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2);
        }
        c.lineTo(pts[pts.length - 1][0], pts[pts.length - 1][1]);
        c.stroke();
      }
    };
    drawOn(octx);
    const url = out.toDataURL('image/png');
    setSignature(field, url);
    if (others.length && applyAll.checked) for (const o of others) if (!state.values[o.id]) setSignature(o, url);
    m.close();
  }
}

// ---------------------------------------------------------------- submit
let progressEl;
function buildSubmitBar() {
  progressEl = h('span', { class: 'progress' });
  const btn = h('button', { class: 'btn primary lg', disabled: !!state.form.preview, onclick: submit }, '제출하기');
  document.body.appendChild(h('div', { class: 'submit-bar' }, progressEl, btn));
  updateProgress();
}

function isFilled(f) {
  const v = state.values[f.id];
  return f.type === 'checkbox' || f.type === 'signature' ? !!v : !!(v && String(v).trim());
}

function updateProgress() {
  if (!progressEl) return;
  const req = state.form.fields.filter((f) => f.required);
  const done = req.filter(isFilled).length;
  progressEl.textContent = req.length ? `필수 항목 ${done} / ${req.length}` : '';
}

async function submit() {
  const missing = state.form.fields.filter((f) => f.required && !isFilled(f));
  if (missing.length) {
    missing.forEach((f) => inputEls[f.id]?.classList.add('invalid'));
    const first = inputEls[missing[0].id];
    first?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (first && first.tagName !== 'DIV') setTimeout(() => first.focus({ preventScroll: true }), 300);
    toast(`필수 항목 ${missing.length}개를 입력하세요: ${missing.map((f) => f.label || FIELD_TYPES[f.type].label).slice(0, 3).join(', ')}${missing.length > 3 ? ' …' : ''}`, true);
    return;
  }
  if (!confirm('작성한 내용으로 제출할까요? 제출 후에는 수정할 수 없습니다.')) return;

  const busy = h('div', { class: 'overlay-busy' }, h('div', {}, h('div', { class: 'spinner' }), h('div', {}, '문서를 만드는 중…')));
  document.body.appendChild(busy);
  try {
    const settings = state.form.settings;
    // make sure every font used is loaded before drawing on canvas
    const fontJobs = new Map();
    for (const f of state.form.fields) {
      const fam = fieldStyle(f, settings).fontFamily;
      fontJobs.set(fam, (fontJobs.get(fam) || '') + String(state.values[f.id] || '') + formatDate(String(state.values[f.id] || ''), f.dateFormat));
    }
    await Promise.all([...fontJobs].map(([fam, text]) => ensureFont(fam, text.slice(0, 2000) || 'a')));
    for (const f of state.form.fields) {
      if (f.type === 'signature' && state.values[f.id]) state.sigImages[f.id] = await loadImage(state.values[f.id]);
    }

    const fd = new FormData();
    const pages = [];
    for (let i = 0; i < state.doc.pages.length; i++) {
      const p = state.doc.pages[i];
      const W = Math.round(Math.min(2000, Math.max(1000, p.baseW * 2.5)));
      const k = W / p.baseW;
      const c = document.createElement('canvas');
      await p.render(c, W);
      const ctx = c.getContext('2d');
      for (const f of state.form.fields.filter((x) => x.page === i)) {
        const rect = { x: f.x * c.width, y: f.y * c.height, w: f.w * c.width, h: f.h * c.height };
        drawFieldValue(ctx, f, state.values[f.id], rect, k, settings, { signatureImage: state.sigImages[f.id] });
      }
      const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.9));
      fd.append('pages', blob, `page-${i + 1}.jpg`);
      pages.push({ w: p.baseW, h: p.baseH });
    }
    const values = {};
    for (const f of state.form.fields) {
      const v = state.values[f.id];
      if (f.type === 'signature' || f.type === 'checkbox') values[f.id] = !!v;
      else if (f.type === 'date') values[f.id] = v ? formatDate(v, f.dateFormat) : '';
      else values[f.id] = v || '';
    }
    fd.append('meta', JSON.stringify({ values, pages }));
    const res = await api(`/api/f/${encodeURIComponent(slug)}/submit`, { method: 'POST', body: fd });
    showDone(res);
  } catch (e) {
    toast(e.message || '제출에 실패했습니다.', true);
  } finally {
    busy.remove();
  }
}

function loadImage(src) {
  return new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = src; });
}

function showDone(res) {
  document.querySelector('.submit-bar')?.remove();
  app.innerHTML = '';
  app.appendChild(h('div', { class: 'done-wrap' }, h('div', {},
    h('div', { class: 'big' }, '✅'),
    h('h2', { style: { margin: '8px 0' } }, state.form.title),
    h('p', { style: { whiteSpace: 'pre-wrap' } }, state.form.settings.thankYou),
    res.receiptUrl ? h('a', { class: 'btn primary', href: res.receiptUrl, download: `${state.form.title}.pdf`, target: '_blank', rel: 'noopener' }, '작성한 문서 PDF 내려받기') : null)));
  window.scrollTo(0, 0);
}

init().catch((e) => { console.error(e); toast(e.message, true); });
