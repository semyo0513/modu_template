// Builds the Google Apps Script project into gas/dist from gas/src (server) + public/ (screens).
//   node gas/build.mjs
// The screens are shared with the Node version: ES-module imports/exports are stripped and the
// files are inlined, with gas/adapter.js providing window.__GAS__.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const out = path.join(here, 'dist');
const pub = path.join(root, 'public');
const read = (p) => fs.readFileSync(p, 'utf8');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

// server files
for (const f of fs.readdirSync(path.join(here, 'src'))) fs.copyFileSync(path.join(here, 'src', f), path.join(out, f));

function stripModule(code) {
  return code
    .replace(/^import\s[\s\S]*?\sfrom\s+['"][^'"]+['"];?[ \t]*\r?\n/gm, '')
    .replace(/^export\s+(?=(async\s+)?function\b|const\b|let\b|class\b)/gm, '');
}
const js = (name) => stripModule(read(path.join(pub, 'static', 'js', name)));
const guard = (code) => code.replace(/<\/script/gi, '<\\/script');

fs.writeFileSync(path.join(out, 'css.html'), `<style>\n${read(path.join(pub, 'static', 'css', 'app.css'))}\n</style>\n`);
fs.writeFileSync(path.join(out, 'lib.html'), `<script>\n${guard(read(path.join(here, 'adapter.js')))}\n</script>\n<script>\n${guard(js('common.js'))}\n${guard(js('nav.js'))}\nwindow.__toast = toast;\n</script>\n`);

const pages = { login: 'login', admin: 'admin', editor: 'editor', submissions: 'submissions', users: 'users', account: 'account', fill: 'fill' };
for (const [html, script] of Object.entries(pages)) {
  let page = read(path.join(pub, `${html}.html`));
  page = page.replace('<link rel="stylesheet" href="/static/css/app.css">', '<!--INCLUDE:css-->');
  const tag = `<script type="module" src="/static/js/${script}.js"></script>`;
  if (!page.includes(tag)) throw new Error(`script tag not found in ${html}.html`);
  page = page.replace(tag, () => `<!--INCLUDE:lib-->\n<script>\n(() => {\n${guard(js(`${script}.js`))}\n})();\n</script>`);
  fs.writeFileSync(path.join(out, `page_${html}.html`), page);
}

console.log('built', fs.readdirSync(out).length, 'files →', path.relative(root, out));

// single-file bundle for copy & paste into the Apps Script editor: all .gs + HTML embedded as strings
const bundleDir = path.join(here, 'bundle');
fs.mkdirSync(bundleDir, { recursive: true });
const order = ['Code.gs', 'Db.gs', 'Auth.gs', 'Api.gs', 'Submit.gs'];
const htmlFiles = {};
for (const f of fs.readdirSync(out).filter((x) => x.endsWith('.html'))) htmlFiles[f.replace(/\.html$/, '')] = read(path.join(out, f));
const bundle = [
  '// 모두의 서식 – Google Apps Script 단일 파일 버전 (gas/build.mjs 로 자동 생성, 직접 수정하지 마세요)',
  '// 이 파일 하나를 Apps Script 편집기의 Code.gs 에 통째로 붙여넣으면 됩니다. 설치 방법: gas/README.md',
  '',
  ...order.map((f) => `// ===== ${f} =====\n${read(path.join(out, f))}`),
  `// ===== 화면 (HTML) =====\nvar HTML_FILES_ = ${JSON.stringify(htmlFiles, null, 0).replace(/<\/script/gi, '<\\/script')};`,
  '',
].join('\n');
fs.writeFileSync(path.join(bundleDir, 'Code.gs'), bundle);
console.log('bundle', (bundle.length / 1024).toFixed(0) + 'KB →', path.relative(root, path.join(bundleDir, 'Code.gs')));
