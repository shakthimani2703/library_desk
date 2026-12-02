/* Shared by the librarian and borrower portals: helpers, API calls, toasts, modals. */

const $ = (sel, root = document) => root.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const plural = (n, word, many = word + 's') => `${n} ${n === 1 ? word : many}`;
const fmtDate = iso => iso ? new Date(iso + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
const dayDiff = (from, to) => Math.round((new Date(to + 'T00:00:00') - new Date(from + 'T00:00:00')) / 86400000);
const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA'); };
const timeAgo = ts => {
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hr ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
};

/* Due-date badge relative to the server's "today". */
function dueTag(loan, today) {
  if (loan.returned) return loan.returned > loan.due ? '<span class="tag tag--warn">Returned late</span>' : '<span class="tag tag--muted">Returned</span>';
  const left = dayDiff(today, loan.due);
  if (left < 0) return `<span class="tag tag--out">${plural(-left, 'day')} overdue</span>`;
  if (left === 0) return '<span class="tag tag--warn">Due today</span>';
  if (left <= 3) return `<span class="tag tag--warn">Due in ${plural(left, 'day')}</span>`;
  return `<span class="tag tag--ok">${plural(left, 'day')} left</span>`;
}

/* ---------- API ---------- */
async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body !== undefined || method !== 'GET' ? { 'Content-Type': 'application/json' } : {},
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {})
    });
  } catch (e) {
    throw new Error('Can’t reach the server. Check your connection and try again.');
  }
  let data = {};
  try { data = await res.json(); } catch (e) { /* not JSON */ }
  if (res.status === 401 && path !== '/api/login') { location.href = '/'; throw new Error('Please sign in again.'); }
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

async function requireRole(role) {
  const me = await api('/api/me');
  if (!me.signedIn || me.role !== role) { location.replace('/'); throw new Error('redirect'); }
  return me;
}

async function logout() {
  try { await api('/api/logout', { method: 'POST' }); } catch (e) { /* ignore */ }
  location.href = '/';
}

/* ---------- toasts ---------- */
function toast(msg, err = false) {
  const el = document.createElement('div');
  el.className = 'toast' + (err ? ' toast--err' : '');
  el.innerHTML = msg;              // server messages are already HTML-escaped
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), 3600);
}

/* ---------- modal ----------
   onSubmit(data) may be async. Return/throw an error message to keep the modal open. */
function openModal({ title, sub = '', body, submit = 'Save', danger = false, onSubmit, onOpen }) {
  const modal = $('#modal');
  modal.innerHTML = `
    <form method="dialog" novalidate>
      <div class="modal__head">
        <div><h2>${title}</h2>${sub ? `<p>${sub}</p>` : ''}</div>
        <button type="button" class="modal__x" data-close aria-label="Close">×</button>
      </div>
      <div class="modal__body">
        ${body}
        <div class="form-error" id="formError"></div>
      </div>
      <div class="modal__foot">
        <button type="button" class="btn" data-close>Cancel</button>
        <button type="submit" class="btn ${danger ? 'btn--danger' : 'btn--primary'}" id="modalSubmit">${submit}</button>
      </div>
    </form>`;
  const form = modal.querySelector('form');
  const btn = $('#modalSubmit');
  modal.querySelectorAll('[data-close]').forEach(b => b.onclick = () => modal.close());
  form.onsubmit = async e => {
    e.preventDefault();
    if (btn.disabled) return;
    const data = Object.fromEntries(new FormData(form).entries());
    for (const k in data) if (k !== 'password' && k !== 'current' && k !== 'next') data[k] = String(data[k]).trim();
    btn.disabled = true;
    const label = btn.textContent;
    btn.textContent = 'Working…';
    let error;
    try { error = await onSubmit(data); } catch (err) { error = err.message; }
    btn.disabled = false;
    btn.textContent = label;
    if (error) {
      const box = $('#formError');
      box.textContent = error;
      box.classList.add('show');
      return;
    }
    modal.close();
  };
  if (!modal.dataset.wired) {
    modal.addEventListener('click', e => { if (e.target === modal) modal.close(); });
    modal.dataset.wired = '1';
  }
  modal.showModal();
  if (onOpen) onOpen(form);
  const first = form.querySelector('input:not([readonly]):not([type=hidden]), select, textarea');
  if (first) first.focus();
}

function confirmBox({ title, text, submit, onConfirm }) {
  openModal({ title, body: `<p class="confirm-text">${text}</p>`, submit, danger: true, onSubmit: onConfirm });
}

const searchIcon = '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>';

function setHeader(title, sub, actions = '') {
  $('#pageTitle').textContent = title;
  $('#pageSub').innerHTML = sub;
  $('#pageActions').innerHTML = actions;
  document.title = `${title} · Library Desk`;
}
