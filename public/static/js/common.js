// Shared helpers: API calls, document rendering (PDF / image), fonts, field text drawing.
// Runs both on the Node server and inside Google Apps Script, where window.__GAS__
// (gas/adapter.js) replaces fetch-based calls, URLs and file loading.
export const ENV = window.__GAS__ || null;
const PDFJS_BASE = (ENV && ENV.pdfjsBase) || '/vendor/pdfjs/';
let pdfjsPromise = null;
function pdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import(PDFJS_BASE + 'build/pdf.min.mjs').then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = PDFJS_BASE + 'build/pdf.worker.min.mjs';
      return lib;
    });
  }
  return pdfjsPromise;
}

/** Path of the current page, e.g. /admin/edit/abc (GAS pages get it from the server). */
export function currentPath() { return ENV ? ENV.path : location.pathname; }
/** Navigate to an app path such as /admin or /admin/edit/abc. */
export function go(path) { if (ENV) ENV.go(path); else location.href = path; }
/** Public address of a published form. */
export function formUrl(slug) { return ENV ? ENV.formUrl(slug) : `${location.origin}/f/${slug}`; }

export const FONTS = [
  { family: 'Noto Sans KR', label: '본고딕 (Noto Sans KR)' },
  { family: 'Noto Serif KR', label: '본명조 (Noto Serif KR)' },
  { family: 'Nanum Gothic', label: '나눔고딕' },
  { family: 'Nanum Myeongjo', label: '나눔명조' },
  { family: 'Gowun Dodum', label: '고운돋움' },
  { family: 'Gowun Batang', label: '고운바탕' },
  { family: 'Nanum Pen Script', label: '나눔손글씨 펜' },
];

export const FIELD_TYPES = {
  text: { label: '텍스트', icon: 'T', w: 0.25, h: 0.03 },
  textarea: { label: '여러 줄 텍스트', icon: '¶', w: 0.4, h: 0.08 },
  date: { label: '날짜', icon: '📅', w: 0.2, h: 0.03 },
  checkbox: { label: '체크박스', icon: '✓', w: 0.025, h: 0.018 },
  signature: { label: '서명', icon: '✍', w: 0.2, h: 0.06 },
};

export function loadFontStylesheet() {
  if (document.getElementById('gfonts')) return;
  const fams = FONTS.map((f) => 'family=' + f.family.replace(/ /g, '+') + ':wght@400;700').join('&');
  const link = document.createElement('link');
  link.id = 'gfonts';
  link.rel = 'stylesheet';
  link.href = `https://fonts.googleapis.com/css2?${fams}&display=swap`;
  document.head.appendChild(link);
}

/** Waits until the given font can render `text` (needed before drawing on canvas). */
export async function ensureFont(family, text = '가나다abc123', px = 16) {
  try { await document.fonts.load(`${px}px "${family}"`, text || 'a'); } catch { /* fallback font is fine */ }
}

// ---------- API ----------
export async function api(url, opts = {}) {
  if (ENV) return ENV.api(url, opts);
  const init = { credentials: 'same-origin', ...opts, headers: { ...(opts.headers || {}) } };
  if (opts.json !== undefined) {
    init.body = JSON.stringify(opts.json);
    init.headers['Content-Type'] = 'application/json';
    delete init.json;
  }
  const res = await fetch(url, init);
  let data = null;
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/json')) data = await res.json();
  if (!res.ok) {
    if (res.status === 401 && location.pathname.startsWith('/admin')) {
      go('/login?next=' + encodeURIComponent(location.pathname));
    }
    throw new Error((data && data.error) || `요청 실패 (${res.status})`);
  }
  return data;
}

// ---------- UI helpers ----------
export function toast(msg, isError = false) {
  let el = document.getElementById('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.appendChild(el); }
  el.textContent = msg;
  el.className = 'show' + (isError ? ' error' : '');
  clearTimeout(el._t);
  el._t = setTimeout(() => { el.className = ''; }, isError ? 4000 : 2200);
}

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
  return el;
}

export function modal({ title, body, footer, onClose, wide }) {
  const back = h('div', { class: 'modal-back' });
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey); onClose && onClose(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const box = h('div', { class: 'modal', style: wide ? { maxWidth: '680px' } : null },
    h('header', {}, h('h3', {}, title), h('button', { class: 'close-x', 'aria-label': '닫기', onclick: close }, '×')),
    h('div', { class: 'body' }, body),
    footer ? h('footer', {}, footer) : null);
  back.appendChild(box);
  back.addEventListener('pointerdown', (e) => { if (e.target === back) close(); });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(back);
  return { close, el: box };
}

export function formatDate(iso, fmt) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  if (!y) return iso;
  const p = (n) => String(n).padStart(2, '0');
  if (fmt === 'YYYY. MM. DD.') return `${y}. ${p(m)}. ${p(d)}.`;
  if (fmt === 'YYYY-MM-DD') return `${y}-${p(m)}-${p(d)}`;
  return `${y}년 ${m}월 ${d}일`;
}
export function todayIso() {
  const t = new Date();
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
}

// ---------- document loading ----------
/**
 * Loads a PDF or image and returns { pages: [{ baseW, baseH, render(canvas, widthPx) }] }.
 * baseW/baseH are the page size in "document units" (PDF points, or image pixels);
 * field font sizes are expressed in the same units so they scale with the page.
 */
export async function loadDocument(url, mime) {
  if (mime === 'application/pdf') {
    const pdfjsLib = await pdfjs();
    const pdf = await pdfjsLib.getDocument({
      ...(ENV ? { data: await ENV.bytes(url) } : { url }),
      cMapUrl: PDFJS_BASE + 'cmaps/',
      cMapPacked: true,
      standardFontDataUrl: PDFJS_BASE + 'standard_fonts/',
      wasmUrl: PDFJS_BASE + 'wasm/',
      iccUrl: PDFJS_BASE + 'iccs/',
      isEvalSupported: false,
      enableScripting: false,
      withCredentials: true,
    }).promise;
    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const vp = page.getViewport({ scale: 1 });
      pages.push({
        baseW: vp.width,
        baseH: vp.height,
        async render(canvas, widthPx) {
          const scale = widthPx / vp.width;
          const viewport = page.getViewport({ scale });
          canvas.width = Math.round(viewport.width);
          canvas.height = Math.round(viewport.height);
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          if (canvas._task) { try { canvas._task.cancel(); } catch { /* ignore */ } }
          const task = page.render({ canvasContext: ctx, canvas, viewport, annotationMode: pdfjsLib.AnnotationMode.ENABLE });
          canvas._task = task;
          try { await task.promise; } catch (e) { if (e && e.name !== 'RenderingCancelledException') throw e; }
        },
      });
    }
    return { pages, kind: 'pdf' };
  }
  const img = await new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => reject(new Error('이미지를 불러오지 못했습니다.'));
    if (ENV) ENV.bytes(url).then((b) => { im.src = URL.createObjectURL(new Blob([b], { type: mime })); }, reject);
    else im.src = url;
  });
  return {
    kind: 'image',
    pages: [{
      baseW: img.naturalWidth,
      baseH: img.naturalHeight,
      img,
      async render(canvas, widthPx) {
        canvas.width = Math.round(widthPx);
        canvas.height = Math.round(widthPx * img.naturalHeight / img.naturalWidth);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      },
    }],
  };
}

/** Resolve the effective style of a field given document defaults. */
export function fieldStyle(field, settings) {
  return {
    fontFamily: field.fontFamily || settings.fontFamily || 'Noto Sans KR',
    fontSize: Number(field.fontSize || settings.fontSize || 12),
    color: field.color || settings.color || '#111111',
    align: field.align || 'left',
  };
}

export function cssFont(family, px, bold = false) {
  return `${bold ? '700 ' : ''}${px}px "${family}", "Noto Sans KR", sans-serif`;
}

/**
 * Draws a field's value onto a canvas. rect is in canvas pixels, `k` = canvas px per document unit.
 * Mirrors the CSS used by the on-screen inputs so the output matches what the user typed.
 */
export function drawFieldValue(ctx, field, value, rect, k, settings, extra = {}) {
  const st = fieldStyle(field, settings);
  const px = st.fontSize * k;
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.w, rect.h);
  ctx.clip();
  ctx.fillStyle = st.color;
  if (field.type === 'checkbox') {
    if (value) {
      const s = Math.min(rect.w, rect.h);
      ctx.strokeStyle = st.color;
      ctx.lineWidth = Math.max(1.5, s * 0.14);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const cx = rect.x + rect.w / 2, cy = rect.y + rect.h / 2;
      ctx.beginPath();
      ctx.moveTo(cx - s * 0.32, cy + s * 0.02);
      ctx.lineTo(cx - s * 0.08, cy + s * 0.27);
      ctx.lineTo(cx + s * 0.34, cy - s * 0.28);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }
  if (field.type === 'signature') {
    const img = extra.signatureImage;
    if (img) {
      const r = Math.min(rect.w / img.width, rect.h / img.height);
      const w = img.width * r, hgt = img.height * r;
      ctx.drawImage(img, rect.x + (rect.w - w) / 2, rect.y + (rect.h - hgt) / 2, w, hgt);
    }
    ctx.restore();
    return;
  }
  let text = value || '';
  if (field.type === 'date') text = formatDate(text, field.dateFormat);
  if (!text) { ctx.restore(); return; }
  ctx.font = cssFont(st.fontFamily, px);
  ctx.textBaseline = 'middle';
  const padX = 0.15 * px;
  const alignX = (lineW) => {
    if (st.align === 'center') return rect.x + (rect.w - lineW) / 2;
    if (st.align === 'right') return rect.x + rect.w - padX - lineW;
    return rect.x + padX;
  };
  if (field.type === 'textarea') {
    const lh = px * 1.3;
    const lines = wrapText(ctx, text, rect.w - padX * 2);
    let y = rect.y + 0.1 * px + lh / 2;
    for (const line of lines) {
      ctx.fillText(line, alignX(ctx.measureText(line).width), y);
      y += lh;
    }
  } else {
    const oneLine = text.replace(/\s*\n\s*/g, ' ');
    ctx.fillText(oneLine, alignX(ctx.measureText(oneLine).width), rect.y + rect.h / 2);
  }
  ctx.restore();
}

export function wrapText(ctx, text, maxW) {
  const out = [];
  for (const para of String(text).split('\n')) {
    if (!para) { out.push(''); continue; }
    let line = '';
    // break by characters (works for Korean) but prefer spaces when possible
    const tokens = para.match(/\S+\s*|\s+/g) || [];
    for (const tok of tokens) {
      if (ctx.measureText(line + tok).width <= maxW) { line += tok; continue; }
      if (line) { out.push(line.trimEnd()); line = ''; }
      if (ctx.measureText(tok).width <= maxW) { line = tok; continue; }
      for (const ch of tok) {
        if (ctx.measureText(line + ch).width > maxW && line) { out.push(line); line = ''; }
        line += ch;
      }
    }
    out.push(line.trimEnd());
  }
  return out;
}

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
  const ta = h('textarea', { style: { position: 'fixed', opacity: '0' } });
  ta.value = text;
  document.body.appendChild(ta);
  ta.select();
  document.execCommand('copy');
  ta.remove();
  return Promise.resolve();
}
