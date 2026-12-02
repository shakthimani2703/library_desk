/* Library Desk — borrower portal: browse availability, request books, track due dates. */

let S = { today: '', maxBooks: 3, me: {}, books: [], loans: [], requests: [] };
const ui = { q: '', filter: 'all', cat: '' };
const view = $('#view');

const myOut = () => S.loans.filter(l => !l.returned);
const myPending = () => S.requests.filter(r => r.status === 'pending');
const holds = id => myOut().some(l => l.bookId === id);
const pendingFor = id => myPending().find(r => r.bookId === id);
const slotsLeft = () => S.maxBooks - myOut().length - myPending().length;

async function refresh() {
  S = await api('/api/my/state');
  render();
}

async function act(path, body = {}) {
  try {
    const r = await api(path, { method: 'POST', body });
    if (r.message) toast(r.message);
  } catch (e) {
    toast(esc(e.message), true);
  }
  await refresh();
}

/* Book cover colours by category, so the grid isn't a wall of identical cards. */
const hues = ['#2c5b4d', '#7a4b2a', '#3d4f7a', '#6b3b5a', '#5a6b2c', '#8a5a14', '#2f6670', '#734040'];
const hueFor = s => hues[[...String(s)].reduce((a, c) => a + c.charCodeAt(0), 0) % hues.length];

function bookCard(b) {
  const mine = holds(b.id), req = pendingFor(b.id), a = b.available;
  let action;
  if (mine) action = '<span class="tag tag--ok">With you</span>';
  else if (req) action = `<button class="btn btn--sm" data-act="cancel" data-id="${req.id}">Cancel request</button>`;
  else if (a <= 0) action = '<button class="btn btn--sm" disabled>Not available</button>';
  else if (slotsLeft() <= 0) action = `<button class="btn btn--sm" disabled title="You can hold or request ${S.maxBooks} books at a time">Limit reached</button>`;
  else action = `<button class="btn btn--sm btn--primary" data-act="request" data-id="${esc(b.id)}">Request</button>`;

  return `
    <article class="bookcard ${a <= 0 && !mine ? 'bookcard--out' : ''}">
      <div class="bookcard__cover" style="--c:${hueFor(b.category || b.title)}">
        <span>${esc(b.title)}</span>
      </div>
      <div class="bookcard__body">
        <p class="bookcard__cat">${esc(b.category || 'General')}</p>
        <h3>${esc(b.title)}</h3>
        <p class="t-sub">${esc(b.author || 'Unknown author')}</p>
        <p class="bookcard__avail">${a > 0
          ? `<span class="tag tag--ok">Available</span> <span class="t-sub">${a} of ${b.total} on the shelf</span>`
          : `<span class="tag tag--out">Not available</span> <span class="t-sub">all ${b.total} out</span>`}
          ${req ? '<br><span class="tag tag--warn">Requested · waiting for librarian</span>' : ''}</p>
        <div class="bookcard__act">${action}</div>
      </div>
    </article>`;
}

/* Browse */
function renderBrowse() {
  const out = myOut(), pend = myPending();
  const next = out.slice().sort((a, b) => a.due.localeCompare(b.due))[0];
  const late = out.filter(l => l.due < S.today);
  const cats = [...new Set(S.books.map(b => b.category).filter(Boolean))].sort();
  setHeader('Browse books', `Hello, ${esc(S.me.name.split(' ')[0])}. ${S.books.filter(b => b.available > 0).length} of ${plural(S.books.length, 'title')} have a copy on the shelf today.`);

  view.innerHTML = `
    ${late.length ? `<div class="alert alert--bad"><b>${plural(late.length, 'book is', 'books are')} overdue.</b> Please return ${late.map(l => `<i>${esc(l.bookTitle)}</i>`).join(', ')} to the library desk. <a href="#mine">See details</a></div>` : ''}
    <div class="stats stats--3">
      <a class="panel stat stat--link" href="#mine"><p class="stat__label">Books with you</p><p class="stat__num">${out.length}</p><p class="stat__note">${slotsLeft() > 0 ? `you can request ${slotsLeft()} more` : `limit of ${S.maxBooks} reached`}</p></a>
      <a class="panel stat stat--link ${next && next.due < S.today ? 'stat--warn' : ''}" href="#mine"><p class="stat__label">Next return</p><p class="stat__num stat__num--sm">${next ? fmtDate(next.due) : '—'}</p><p class="stat__note">${next ? esc(next.bookTitle) : 'Nothing to return'}</p></a>
      <a class="panel stat stat--link ${pend.length ? 'stat--amber' : ''}" href="#mine"><p class="stat__label">Waiting for approval</p><p class="stat__num">${pend.length}</p><p class="stat__note">${pend.length ? 'collect from the desk once approved' : 'no pending requests'}</p></a>
    </div>

    <div class="toolbar">
      <label class="search">${searchIcon}<input type="search" id="q" placeholder="Search title, author or category" value="${esc(ui.q)}"></label>
      <select id="cat" class="select-auto"><option value="">All categories</option>${cats.map(c => `<option ${c === ui.cat ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
      <div class="seg" id="filter"><button data-f="all">All</button><button data-f="in">Available</button><button data-f="out">Not available</button></div>
      <span class="toolbar__count" id="count"></span>
    </div>
    <div class="bookgrid" id="grid"></div>`;

  const draw = () => {
    const q = ui.q.toLowerCase();
    const list = S.books.filter(b =>
      (!q || [b.title, b.author, b.category, b.id].some(v => String(v || '').toLowerCase().includes(q))) &&
      (!ui.cat || b.category === ui.cat) &&
      (ui.filter === 'all' || (ui.filter === 'in' ? b.available > 0 : b.available <= 0)));
    $('#count').textContent = plural(list.length, 'book');
    $('#grid').innerHTML = list.length ? list.map(bookCard).join('') : '<p class="panel__empty panel" style="grid-column:1/-1">No books match your search.</p>';
  };
  $('#q').oninput = e => { ui.q = e.target.value; draw(); };
  $('#cat').onchange = e => { ui.cat = e.target.value; draw(); };
  view.querySelectorAll('#filter button').forEach(btn => {
    btn.classList.toggle('on', btn.dataset.f === ui.filter);
    btn.onclick = () => { ui.filter = btn.dataset.f; view.querySelectorAll('#filter button').forEach(x => x.classList.toggle('on', x === btn)); draw(); };
  });
  draw();
}

/* My books */
const reqStatus = r => ({
  pending: '<span class="tag tag--warn">Waiting for approval</span>',
  approved: '<span class="tag tag--ok">Approved · issued</span>',
  rejected: '<span class="tag tag--out">Declined</span>',
  cancelled: '<span class="tag tag--muted">Cancelled</span>'
}[r.status] || esc(r.status));

function renderMine() {
  const out = myOut().sort((a, b) => a.due.localeCompare(b.due));
  const past = S.loans.filter(l => l.returned).sort((a, b) => b.returned.localeCompare(a.returned));
  setHeader('My books', `${plural(out.length, 'book')} with you · ${plural(myPending().length, 'request')} waiting`,
    `<a class="btn btn--primary" href="#browse">Find a book</a>`);

  view.innerHTML = `
    <section class="panel" style="margin-bottom:18px">
      <div class="panel__head"><h2>Borrowed now</h2><span class="t-sub">Return to the library desk by the due date</span></div>
      ${out.length ? `<ul class="loanlist">${out.map(l => {
        const left = dayDiff(S.today, l.due);
        return `<li class="${left < 0 ? 'is-late' : ''}">
          <div><p class="t-title">${esc(l.bookTitle)}</p><p class="t-sub">Borrowed ${fmtDate(l.issued)}</p></div>
          <div class="loanlist__due"><p class="t-sub">Return by</p><p class="loanlist__date">${fmtDate(l.due)}</p></div>
          <div>${dueTag(l, S.today)}</div>
        </li>`; }).join('')}</ul>` : '<p class="panel__empty">You don’t have any books right now. <a href="#browse">Browse the shelf</a>.</p>'}
    </section>

    <div class="grid-2">
      <section class="panel">
        <div class="panel__head"><h2>My requests</h2></div>
        ${S.requests.length ? `<div class="tablewrap"><table class="rtable">
          <thead><tr><th>Book</th><th class="hide-sm">Requested</th><th>Status</th><th></th></tr></thead>
          <tbody>${S.requests.map(r => `<tr>
            <td class="t-title">${esc(r.bookTitle)}</td>
            <td class="hide-sm">${fmtDate(r.requested)}</td>
            <td>${reqStatus(r)}${r.note && r.status === 'rejected' ? `<div class="t-sub">“${esc(r.note)}”</div>` : ''}</td>
            <td class="actions">${r.status === 'pending' ? `<button class="btn btn--sm btn--ghost" data-act="cancel" data-id="${r.id}">Cancel</button>` : ''}</td>
          </tr>`).join('')}</tbody></table></div>` : '<p class="panel__empty">You haven’t requested any books yet.</p>'}
      </section>

      <section class="panel">
        <div class="panel__head"><h2>Reading history</h2></div>
        <ul class="mini" style="border:0">${past.length ? past.slice(0, 12).map(l => `
          <li><span>${esc(l.bookTitle)}</span><span class="t-sub">returned ${fmtDate(l.returned)}${l.returned > l.due ? ' · late' : ''}</span></li>`).join('')
          : '<li class="empty">No returned books yet</li>'}</ul>
      </section>
    </div>`;
}

/* Account */
function renderAccount() {
  const m = S.me;
  setHeader('My account', 'Your library membership details');
  view.innerHTML = `
    <div class="grid-2">
      <section class="panel">
        <div class="panel__head"><h2>Membership</h2></div>
        <div class="panel__body">
          <dl class="kv">
            <dt>Member ID</dt><dd class="mono">${esc(m.id)}</dd>
            <dt>Name</dt><dd>${esc(m.name)}</dd>
            <dt>Phone</dt><dd>${esc(m.phone || '—')}</dd>
            <dt>Email</dt><dd>${esc(m.email || '—')}</dd>
            <dt>Member since</dt><dd>${fmtDate(m.joined)}</dd>
            <dt>Borrowing limit</dt><dd>${S.maxBooks} books at a time</dd>
          </dl>
          <p class="t-sub" style="margin-top:14px">Need to change your name or phone number? Ask at the library desk.</p>
        </div>
      </section>
      <section class="panel">
        <div class="panel__head"><h2>Change password</h2></div>
        <form class="panel__body formstack" id="pwForm" novalidate>
          <div class="field"><label>Current password</label><input type="password" name="current" autocomplete="current-password"></div>
          <div class="field"><label>New password</label><input type="password" name="next" autocomplete="new-password" placeholder="At least 6 characters"></div>
          <div class="field"><label>Repeat new password</label><input type="password" name="again" autocomplete="new-password"></div>
          <div class="form-error" id="pwError"></div>
          <div><button class="btn btn--primary" type="submit">Update password</button></div>
        </form>
      </section>
    </div>`;

  $('#pwForm').onsubmit = async e => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target).entries());
    const box = $('#pwError');
    box.classList.remove('show');
    const show = msg => { box.textContent = msg; box.classList.add('show'); };
    if (f.next.length < 6) return show('New password must be at least 6 characters.');
    if (f.next !== f.again) return show('The new passwords don’t match.');
    try {
      const r = await api('/api/my/password', { method: 'POST', body: { current: f.current, next: f.next } });
      toast(r.message);
      e.target.reset();
    } catch (ex) { show(ex.message); }
  };
}

/* ---------------- router ---------------- */
const routes = { browse: renderBrowse, mine: renderMine, account: renderAccount };
function render() {
  const r = location.hash.replace('#', '');
  const key = routes[r] ? r : 'browse';
  document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('active', a.dataset.route === key));
  const late = myOut().filter(l => l.due < S.today).length, n = myOut().length;
  const badge = $('#mineBadge');
  badge.hidden = !n;
  badge.textContent = n;
  badge.classList.toggle('navbadge--bad', late > 0);
  routes[key]();
}
window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const id = el.dataset.id;
  switch (el.dataset.act) {
    case 'request': {
      const b = S.books.find(x => x.id === id);
      confirmBox({
        title: 'Request this book?',
        text: `<b>${esc(b.title)}</b> by ${esc(b.author || 'unknown author')}.<br><br>The librarian will approve your request and set a return date. Pick the book up at the library desk once it shows as issued.`,
        submit: 'Send request',
        onConfirm: async () => { await act('/api/my/requests', { bookId: id }); }
      });
      $('#modalSubmit').classList.replace('btn--danger', 'btn--primary');
      break;
    }
    case 'cancel': act(`/api/my/requests/${id}/cancel`); break;
    case 'logout': logout(); break;
  }
});

(async () => {
  try {
    const me = await requireRole('borrower');
    $('#meName').textContent = me.name;
    $('#meId').textContent = me.id;
    $('#meInitial').textContent = me.name.charAt(0).toUpperCase();
    await refresh();
  } catch (e) {
    if (e.message !== 'redirect') view.innerHTML = `<p class="panel__empty">${esc(e.message)}</p>`;
  }
})();
