// Runs the Node version's screens inside Google Apps Script.
// Maps the REST calls in public/static/js/*.js to google.script.run.api(action, token, payload),
// rewrites app links (/admin/edit/...) to web-app URLs, and builds the submitted PDF in the browser.
(function () {
  const BOOT = window.__GAS_BOOT__ || {};
  const BASE = BOOT.base || '';
  const TOKEN_KEY = 'modu_token';
  let memToken = null;

  const getToken = () => { try { return localStorage.getItem(TOKEN_KEY) || memToken; } catch (e) { return memToken; } };
  const setToken = (t) => {
    memToken = t;
    try { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); } catch (e) { /* storage blocked */ }
  };
  if (BOOT.ownerToken && !getToken()) setToken(BOOT.ownerToken);

  function run(action, payload) {
    return new Promise((resolve, reject) => {
      google.script.run
        .withSuccessHandler(resolve)
        .withFailureHandler((err) => {
          let msg = (err && err.message) || String(err);
          msg = msg.replace(/^(Exception|Error):\s*/, '');
          if (msg.startsWith('AUTH:')) {
            setToken(null);
            if (BOOT.path && BOOT.path.startsWith('/admin')) setTimeout(() => go('/login'), 600);
            msg = msg.slice(5).trim();
          }
          reject(new Error(msg));
        })
        .api(action, getToken(), payload || {});
    });
  }

  // ---------------------------------------------------------------- URLs & navigation
  function toUrl(path) {
    const [p] = String(path).split('?');
    let m;
    if (p === '/login') return BASE + '?page=login';
    if (p === '/admin' || p === '/') return BASE + '?page=admin';
    if ((m = p.match(/^\/admin\/edit\/([^/]+)$/))) return BASE + '?page=edit&id=' + encodeURIComponent(m[1]);
    if ((m = p.match(/^\/admin\/submissions\/([^/]+)$/))) return BASE + '?page=submissions&id=' + encodeURIComponent(m[1]);
    if (p === '/admin/users') return BASE + '?page=users';
    if (p === '/admin/account') return BASE + '?page=account';
    if ((m = p.match(/^\/f\/([^/]+)$/))) return BASE + '?f=' + encodeURIComponent(m[1]);
    return BASE;
  }

  function go(path) {
    const url = toUrl(path);
    try { window.top.location.href = url; } catch (e) { /* blocked: fall through to the link */ }
    // the sandbox only allows top-level navigation right after a click; offer a link if we are still here
    setTimeout(() => {
      if (document.getElementById('gas-go')) return;
      const box = document.createElement('div');
      box.id = 'gas-go';
      box.className = 'overlay-busy';
      box.innerHTML = '<div style="text-align:center"><p>다음 화면으로 이동합니다.</p></div>';
      const a = document.createElement('a');
      a.className = 'btn primary lg';
      a.href = url;
      a.target = '_top';
      a.textContent = '계속하기';
      box.firstChild.appendChild(a);
      document.body.appendChild(box);
    }, 1500);
  }

  // app links (<a href="/admin/...">) → web-app URLs opened in the top window
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a) return;
    const href = a.getAttribute('href');
    if (!href || !href.startsWith('/') || href.startsWith('//')) return;
    const m = href.match(/^\/api\/admin\/submissions\/([^/?]+)\/pdf/);
    if (m) { e.preventDefault(); downloadSubmission(m[1]); return; }
    if (href.startsWith('/api/')) { e.preventDefault(); return; }
    a.setAttribute('href', toUrl(href));
    a.setAttribute('target', a.getAttribute('target') === '_blank' ? '_blank' : '_top');
  }, true);

  async function downloadSubmission(id) {
    try {
      const r = await run('submissions.pdf', { id });
      saveBlob(new Blob([b64ToBytes(r.b64)], { type: 'application/pdf' }), r.name);
    } catch (err) { if (window.__toast) window.__toast(err.message, true); else alert(err.message); }
  }
  function saveBlob(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { a.remove(); URL.revokeObjectURL(a.href); }, 30000);
  }

  // ---------------------------------------------------------------- bytes helpers
  function b64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function bytesToB64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  async function fileToB64(file) {
    if (!file) throw new Error('파일을 선택하세요.');
    if (file.size > 20 * 1024 * 1024) throw new Error('파일이 너무 큽니다. (최대 20MB)');
    return bytesToB64(new Uint8Array(await file.arrayBuffer()));
  }

  let pdfLibPromise = null;
  function loadPdfLib() {
    if (window.PDFLib) return Promise.resolve(window.PDFLib);
    if (!pdfLibPromise) {
      pdfLibPromise = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = BOOT.pdfLibUrl;
        s.onload = () => resolve(window.PDFLib);
        s.onerror = () => reject(new Error('PDF 라이브러리를 불러오지 못했습니다. 인터넷 연결을 확인하세요.'));
        document.head.appendChild(s);
      });
    }
    return pdfLibPromise;
  }

  // ---------------------------------------------------------------- REST → actions
  let lastForm = null;

  async function submitForm(slug, fd) {
    const meta = JSON.parse(fd.get('meta') || '{}');
    const pages = fd.getAll('pages');
    const { PDFDocument } = await loadPdfLib();
    const pdf = await PDFDocument.create();
    pdf.setTitle(lastForm ? lastForm.title : '');
    pdf.setCreator('modu_template');
    for (let i = 0; i < pages.length; i++) {
      const img = await pdf.embedJpg(new Uint8Array(await pages[i].arrayBuffer()));
      let w = Number(meta.pages[i].w) || img.width;
      let hgt = Number(meta.pages[i].h) || img.height;
      if (lastForm && lastForm.fileMime !== 'application/pdf') { const k = 595.28 / w; w *= k; hgt *= k; } // images → A4 width
      pdf.addPage([w, hgt]).drawImage(img, { x: 0, y: 0, width: w, height: hgt });
    }
    const bytes = await pdf.save();
    const r = await run('form.submit', { slug, values: meta.values, pdf: bytesToB64(bytes) });
    const allow = !lastForm || lastForm.settings.allowDownload;
    return { ok: true, id: r.id, receiptUrl: allow ? URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' })) : null };
  }

  const ID = '([^/]+)';
  const routes = [
    ['POST', '/api/login', async (m, q, b) => { const r = await run('login', b); setToken(r.token); return { ok: true }; }],
    ['POST', '/api/logout', async () => { await run('logout').catch(() => {}); setToken(null); return { ok: true }; }],
    ['GET', '/api/me', () => run('me')],
    ['GET', '/api/config', () => run('config')],
    ['GET', '/api/admin/templates', (m, q) => run('templates.list', { mine: q.get('mine') === '1' })],
    ['POST', '/api/admin/templates', async (m, q, b, fd) => {
      const f = fd.get('file');
      return run('templates.create', { title: fd.get('title') || '', name: f && f.name, b64: await fileToB64(f) });
    }],
    ['POST', '/api/admin/templates/import-drive', (m, q, b) => run('templates.importDrive', b)],
    ['GET', '/api/admin/drive/search', (m, q) => run('drive.search', { q: q.get('q') || '' })],
    ['GET', `/api/admin/templates/${ID}`, (m) => run('templates.get', { id: m[1] })],
    ['PUT', `/api/admin/templates/${ID}`, (m, q, b) => run('templates.save', Object.assign({}, b, { id: m[1] }))],
    ['DELETE', `/api/admin/templates/${ID}`, (m) => run('templates.delete', { id: m[1] })],
    ['PUT', `/api/admin/templates/${ID}/file`, async (m, q, b, fd) => {
      const f = fd.get('file');
      return run('templates.replaceFile', { id: m[1], name: f && f.name, b64: await fileToB64(f) });
    }],
    ['POST', `/api/admin/templates/${ID}/duplicate`, (m) => run('templates.duplicate', { id: m[1] })],
    ['GET', `/api/admin/templates/${ID}/submissions`, (m) => run('submissions.list', { id: m[1] })],
    ['DELETE', `/api/admin/submissions/${ID}`, (m) => run('submissions.delete', { id: m[1] })],
    ['PUT', '/api/admin/me', (m, q, b) => run('me.update', b)],
    ['PUT', '/api/admin/me/password', async (m, q, b) => { const r = await run('me.password', b); setToken(r.token); return { ok: true }; }],
    ['POST', '/api/admin/mail-test', (m, q, b) => run('mail.test', b)],
    ['GET', '/api/admin/users', () => run('users.list')],
    ['POST', '/api/admin/users', (m, q, b) => run('users.create', b)],
    ['PUT', `/api/admin/users/${ID}`, (m, q, b) => run('users.update', Object.assign({}, b, { id: m[1] }))],
    ['DELETE', `/api/admin/users/${ID}`, (m) => run('users.delete', { id: m[1] })],
    ['GET', `/api/f/${ID}`, async (m) => { lastForm = await run('form.get', { slug: decodeURIComponent(m[1]) }); return lastForm; }],
    ['POST', `/api/f/${ID}/submit`, (m, q, b, fd) => submitForm(decodeURIComponent(m[1]), fd)],
  ].map(([method, pattern, fn]) => [method, new RegExp('^' + pattern + '$'), fn]);

  async function api(url, opts) {
    opts = opts || {};
    const method = (opts.method || 'GET').toUpperCase();
    const u = new URL(url, 'https://app.local');
    for (const [mth, re, fn] of routes) {
      const m = mth === method && u.pathname.match(re);
      if (m) return fn(m, u.searchParams, opts.json, opts.body instanceof FormData ? opts.body : null);
    }
    throw new Error('지원하지 않는 요청입니다: ' + method + ' ' + u.pathname);
  }

  async function bytes(url) {
    const p = new URL(url, 'https://app.local').pathname;
    let m;
    let r;
    if ((m = p.match(/^\/api\/admin\/templates\/([^/]+)\/file$/))) r = await run('templates.file', { id: m[1] });
    else if ((m = p.match(/^\/api\/f\/([^/]+)\/file$/))) r = await run('form.file', { slug: decodeURIComponent(m[1]) });
    else throw new Error('지원하지 않는 파일 요청입니다: ' + p);
    return b64ToBytes(r.b64);
  }

  window.__GAS__ = {
    path: BOOT.path || '/admin',
    pdfjsBase: BOOT.pdfjsBase,
    go,
    formUrl: (slug) => (BOOT.formBase || BASE) + '?f=' + encodeURIComponent(slug),
    api,
    bytes,
  };
})();
