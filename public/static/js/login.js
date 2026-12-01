import { api } from './common.js';

const form = document.getElementById('form');
const err = document.getElementById('err');
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  err.textContent = '';
  const fd = new FormData(form);
  try {
    await api('/api/login', { method: 'POST', json: { username: fd.get('username'), password: fd.get('password') } });
    const next = new URLSearchParams(location.search).get('next');
    location.href = next && next.startsWith('/') && !next.startsWith('//') ? next : '/admin';
  } catch (ex) {
    err.textContent = ex.message;
  }
});
