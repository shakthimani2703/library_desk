/* Library Desk — librarian console. All data lives on the C++ server; this file only draws it. */

let S = { today: '', loanDays: 14, books: [], borrowers: [], loans: [], requests: [], activity: [] };

const book = id => S.books.find(b => b.id === id);
const borrower = id => S.borrowers.find(m => m.id === id);
const activeLoans = () => S.loans.filter(l => !l.returned);
const available = b => b.total - b.out;
const loansOf = id => S.loans.filter(l => l.borrowerId === id);
const isOverdue = l => !l.returned && l.due < S.today;
const overdueLoans = () => activeLoans().filter(isOverdue);
const pendingRequests = () => S.requests.filter(r => r.status === 'pending');
const categories = () => [...new Set(S.books.map(b => b.category).filter(Boolean))].sort();

async function refresh() {
  S = await api('/api/staff/state');
  render();
}

// Call an API that changes data, show its message, reload everything.
async function act(path, method = 'POST', body = {}) {
  const r = await api(path, { method, body });
  if (r.message) toast(r.message);
  await refresh();
}
const tryAct = (...a) => act(...a).catch(e => toast(esc(e.message), true));

/* ---------------- book forms ---------------- */
function bookForm(id) {
  const b = id ? book(id) : null;
  const out = b ? b.out : 0;
  const nextBookId = 'B' + String(Math.max(0, ...S.books.map(x => parseInt(x.id.replace(/\D/g, ''), 10) || 0)) + 1).padStart(3, '0');
  openModal({
    title: b ? 'Edit book' : 'Add a book',
    sub: b ? `${esc(b.id)} · ${plural(out, 'copy', 'copies')} currently issued` : 'New books can be issued straight away.',
    submit: b ? 'Save changes' : 'Add book',
    body: `
      <div class="field"><label>Book ID</label>
        <input type="text" name="id" value="${esc(b ? b.id : nextBookId)}" ${b ? 'readonly' : ''} maxlength="12"></div>
      <div class="field"><label>Number of copies</label>
        <input type="number" name="total" min="${Math.max(1, out)}" value="${b ? b.total : 1}">
        ${b && out ? `<small>Can't go below ${out} (issued right now)</small>` : ''}</div>
      <div class="field field--full"><label>Title</label>
        <input type="text" name="title" value="${esc(b?.title)}" placeholder="e.g. Clean Code"></div>
      <div class="field field--full"><label>Author</label>
        <input type="text" name="author" value="${esc(b?.author)}" placeholder="e.g. Robert C. Martin"></div>
      <div class="field field--full"><label>Category</label>
        <input type="text" name="category" value="${esc(b?.category)}" list="catList" placeholder="e.g. Programming">
        <datalist id="catList">${categories().map(c => `<option value="${esc(c)}">`).join('')}</datalist></div>`,
    onSubmit: async d => {
      if (!d.title) return 'Title is required.';
      if (!(parseInt(d.total, 10) >= 1)) return 'Number of copies must be at least 1.';
      await act(b ? `/api/books/${encodeURIComponent(b.id)}` : '/api/books', b ? 'PUT' : 'POST', d);
    }
  });
}

function deleteBook(id) {
  const b = book(id);
  if (b.out > 0) return toast(`Can't remove <b>${esc(b.title)}</b> while copies are issued.`, true);
  confirmBox({
    title: 'Remove this book?',
    text: `<b>${esc(b.title)}</b> (${esc(b.id)}) will be removed from the catalogue. Past lending records are kept.`,
    submit: 'Remove book',
    onConfirm: async () => {
      await act(`/api/books/${encodeURIComponent(id)}`, 'DELETE');
      if (drawerFor === 'book:' + id) closeDrawer();
    }
  });
}

/* ---------------- borrower forms ---------------- */
function borrowerForm(id) {
  const m = id ? borrower(id) : null;
  const nextMemId = 'M' + String(Math.max(0, ...S.borrowers.map(x => parseInt(x.id.replace(/\D/g, ''), 10) || 0)) + 1).padStart(3, '0');
  openModal({
    title: m ? 'Edit borrower' : 'Add a borrower',
    sub: m ? '' : 'They sign in to the borrower portal with this ID and password.',
    submit: m ? 'Save changes' : 'Add borrower',
    body: `
      <div class="field"><label>Borrower ID</label>
        <input type="text" name="id" value="${esc(m ? m.id : nextMemId)}" ${m ? 'readonly' : ''} maxlength="12"></div>
      <div class="field"><label>Phone</label>
        <input type="tel" name="phone" value="${esc(m?.phone)}" placeholder="98400 00000"></div>
      <div class="field field--full"><label>Full name</label>
        <input type="text" name="name" value="${esc(m?.name)}"></div>
      <div class="field field--full"><label>Email <small>(optional, can also be used to sign in)</small></label>
        <input type="email" name="email" value="${esc(m?.email)}"></div>
      <div class="field field--full"><label>${m ? 'Reset password' : 'Password'}</label>
        <input type="text" name="password" autocomplete="new-password" placeholder="${m ? 'Leave blank to keep the current password' : 'At least 6 characters'}">
        <small>${m ? 'Only fill this in if they forgot their password.' : 'Share this with the borrower — they can change it after signing in.'}</small></div>`,
    onSubmit: async d => {
      if (!d.name) return 'Name is required.';
      if (!d.phone) return 'A phone number is required.';
      if (!m && (d.password || '').length < 6) return 'Give the borrower a password of at least 6 characters.';
      await act(m ? `/api/borrowers/${encodeURIComponent(m.id)}` : '/api/borrowers', m ? 'PUT' : 'POST', d);
    }
  });
}

function deleteBorrower(id) {
  const m = borrower(id);
  const holding = loansOf(id).filter(l => !l.returned).length;
  if (holding) return toast(`<b>${esc(m.name)}</b> still has ${plural(holding, 'book')} to return.`, true);
  confirmBox({
    title: 'Remove this borrower?',
    text: `<b>${esc(m.name)}</b> (${esc(m.id)}) will be removed and can no longer sign in. Their past lending records are kept.`,
    submit: 'Remove borrower',
    onConfirm: async () => {
      await act(`/api/borrowers/${encodeURIComponent(id)}`, 'DELETE');
      if (drawerFor === 'borrower:' + id) closeDrawer();
    }
  });
}

/* ---------------- issue / return / due dates ---------------- */
const dueChips = `<div class="chips" id="dueChips">
  <button type="button" data-days="7">1 week</button><button type="button" data-days="14">2 weeks</button>
  <button type="button" data-days="21">3 weeks</button><button type="button" data-days="30">1 month</button></div>`;

function wireDueChips(form, baseInput, dueInput) {
  form.querySelectorAll('#dueChips button').forEach(b => b.onclick = () => {
    dueInput.value = addDays(baseInput ? baseInput.value || S.today : S.today, +b.dataset.days);
    dueInput.dispatchEvent(new Event('input'));
  });
}

function issueForm(preBook = '', preBorrower = '') {
  if (!S.books.length || !S.borrowers.length) return toast('Add at least one book and one borrower first.', true);
  const bookOpts = S.books.slice().sort((a, b) => a.title.localeCompare(b.title)).map(b => {
    const a = available(b);
    return `<option value="${esc(b.id)}" ${b.id === preBook ? 'selected' : ''}>${esc(b.title)} — ${a ? a + ' available' : 'none available'}</option>`;
  }).join('');
  const memOpts = S.borrowers.slice().sort((a, b) => a.name.localeCompare(b.name))
    .map(m => `<option value="${esc(m.id)}" ${m.id === preBorrower ? 'selected' : ''}>${esc(m.name)} (${esc(m.id)})</option>`).join('');

  openModal({
    title: 'Issue a book',
    sub: 'Availability is checked again on the server before the issue goes through.',
    submit: 'Issue book',
    body: `
      <div class="field field--full"><label>Book</label>
        <select name="bookId"><option value="">Choose a book…</option>${bookOpts}</select></div>
      <div class="field field--full"><label>Borrower</label>
        <select name="borrowerId"><option value="">Choose a borrower…</option>${memOpts}</select></div>
      <div class="field"><label>Issue date</label>
        <input type="date" name="issued" value="${S.today}" max="${S.today}"></div>
      <div class="field"><label>Return by (due date)</label>
        <input type="date" name="due" value="${addDays(S.today, S.loanDays)}" min="${S.today}"></div>
      <div class="field field--full">${dueChips}</div>
      <div class="hint-box" id="availHint">Pick a book to see how many copies are on the shelf.</div>`,
    onOpen: form => {
      const sel = form.querySelector('[name=bookId]'), memSel = form.querySelector('[name=borrowerId]');
      const issued = form.querySelector('[name=issued]'), due = form.querySelector('[name=due]');
      const hint = form.querySelector('#availHint'), btn = $('#modalSubmit');
      let dueTouched = false;
      due.oninput = () => { dueTouched = true; };
      issued.onchange = () => {
        due.min = issued.value;
        if (!dueTouched) due.value = addDays(issued.value || S.today, S.loanDays);
      };
      wireDueChips(form, issued, due);
      const update = () => {
        const b = book(sel.value);
        hint.className = 'hint-box';
        btn.disabled = false;
        if (!b) { hint.textContent = 'Pick a book to see how many copies are on the shelf.'; return; }
        const a = available(b);
        if (a > 0) {
          hint.classList.add('ok');
          hint.innerHTML = `<b>${a} of ${b.total}</b> copies on the shelf. Issuing will leave ${a - 1}.`;
        } else {
          hint.classList.add('bad');
          hint.innerHTML = `All ${b.total} copies are out. This book can't be issued until one is returned.`;
          btn.disabled = true;
        }
        if (memSel.value && S.loans.some(l => !l.returned && l.bookId === b.id && l.borrowerId === memSel.value)) {
          hint.className = 'hint-box bad';
          hint.textContent = 'This borrower already has a copy of this book.';
          btn.disabled = true;
        }
      };
      sel.onchange = update; memSel.onchange = update;
      update();
    },
    onSubmit: async d => {
      if (!d.bookId) return 'Choose a book.';
      if (!d.borrowerId) return 'Choose a borrower.';
      if (!d.due) return 'Set a due date.';
      if (d.due < d.issued) return 'Due date can’t be before the issue date.';
      await act('/api/loans', 'POST', d);
    }
  });
}

function returnLoan(loanId) { tryAct(`/api/loans/${loanId}/return`); }

function returnForm() {
  const list = activeLoans();
  if (!list.length) return toast('Nothing is issued right now.', true);
  openModal({
    title: 'Return a book',
    submit: 'Mark as returned',
    body: `<div class="field field--full"><label>Issued book</label>
      <select name="loanId"><option value="">Choose…</option>
      ${list.sort((a, b) => a.borrowerName.localeCompare(b.borrowerName)).map(l =>
        `<option value="${l.id}">${esc(l.borrowerName)} — ${esc(l.bookTitle)} (due ${fmtDate(l.due)}${isOverdue(l) ? ', overdue' : ''})</option>`).join('')}
      </select></div>`,
    onSubmit: async d => {
      if (!d.loanId) return 'Choose the book being returned.';
      await act(`/api/loans/${d.loanId}/return`);
    }
  });
}

function dueForm(loanId) {
  const l = S.loans.find(x => x.id === loanId);
  if (!l) return;
  openModal({
    title: 'Change due date',
    sub: `<b>${esc(l.bookTitle)}</b> · ${esc(l.borrowerName)} · issued ${fmtDate(l.issued)}`,
    submit: 'Save due date',
    body: `
      <div class="field field--full"><label>Return by</label>
        <input type="date" name="due" value="${l.due}" min="${l.issued}"></div>
      <div class="field field--full">
        <div class="chips" id="dueChips"><span class="t-sub">Extend from today:</span>
        <button type="button" data-days="7">+1 week</button><button type="button" data-days="14">+2 weeks</button></div></div>
      <div class="hint-box">Currently ${dueTag(l, S.today)}</div>`,
    onOpen: form => wireDueChips(form, null, form.querySelector('[name=due]')),
    onSubmit: async d => {
      if (!d.due) return 'Pick a date.';
      if (d.due < l.issued) return 'Due date can’t be before the issue date.';
      await act(`/api/loans/${l.id}/due`, 'PUT', d);
    }
  });
}

/* ---------------- requests ---------------- */
function approveForm(reqId) {
  const r = S.requests.find(x => x.id === reqId);
  if (!r) return;
  const b = book(r.bookId), a = b ? available(b) : 0;
  openModal({
    title: 'Approve request',
    sub: `${esc(r.borrowerName)} wants <b>${esc(r.bookTitle)}</b>`,
    submit: 'Approve & issue',
    body: `
      <div class="field field--full"><label>Return by (due date)</label>
        <input type="date" name="due" value="${addDays(S.today, S.loanDays)}" min="${S.today}"></div>
      <div class="field field--full">${dueChips}</div>
      <div class="hint-box ${a > 0 ? 'ok' : 'bad'}">${a > 0
        ? `<b>${a} of ${b.total}</b> copies on the shelf. The book is issued today when you approve.`
        : 'No copies are on the shelf right now, so this request can’t be approved yet.'}</div>`,
    onOpen: form => {
      wireDueChips(form, null, form.querySelector('[name=due]'));
      if (!(a > 0)) $('#modalSubmit').disabled = true;
    },
    onSubmit: async d => {
      if (!d.due) return 'Set a due date.';
      await act(`/api/requests/${r.id}/approve`, 'POST', d);
    }
  });
}

function rejectForm(reqId) {
  const r = S.requests.find(x => x.id === reqId);
  if (!r) return;
  openModal({
    title: 'Decline request',
    sub: `${esc(r.borrowerName)} · <b>${esc(r.bookTitle)}</b>`,
    submit: 'Decline request',
    danger: true,
    body: `<div class="field field--full"><label>Reason <small>(optional — the borrower will see this)</small></label>
      <input type="text" name="note" maxlength="140" placeholder="e.g. Reserved for a class this week"></div>`,
    onSubmit: async d => { await act(`/api/requests/${r.id}/reject`, 'POST', d); }
  });
}

/* ---------------- detail drawers ---------------- */
const drawer = $('#drawer');
let drawerFor = null;
function openDrawer(html, key) {
  drawerFor = key;
  drawer.innerHTML = html;
  drawer.querySelectorAll('[data-close]').forEach(b => b.onclick = () => closeDrawer());
  if (!drawer.open) drawer.showModal();
}
function closeDrawer() { drawerFor = null; drawer.close(); }
drawer.addEventListener('click', e => { if (e.target === drawer) closeDrawer(); });
drawer.addEventListener('close', () => { drawerFor = null; });

function bookDrawer(id) {
  const b = book(id);
  if (!b) return closeDrawer();
  const a = available(b);
  const out = S.loans.filter(l => l.bookId === id && !l.returned).sort((x, y) => x.due.localeCompare(y.due));
  const past = S.loans.filter(l => l.bookId === id && l.returned).sort((x, y) => y.returned.localeCompare(x.returned));
  const waiting = pendingRequests().filter(r => r.bookId === id);
  openDrawer(`
    <div class="drawer__head">
      <button class="modal__x" data-close aria-label="Close">×</button>
      <p class="drawer__id">${esc(b.id)}</p>
      <h2>${esc(b.title)}</h2>
      <p>${esc(b.author || 'Unknown author')}</p>
      <div class="drawer__btns">
        <button class="btn btn--primary btn--sm" data-act="issue" data-book="${esc(b.id)}" ${a ? '' : 'disabled'}>Issue this book</button>
        <button class="btn btn--sm" data-act="edit-book" data-id="${esc(b.id)}">Edit</button>
        <button class="btn btn--sm btn--ghost" data-act="del-book" data-id="${esc(b.id)}">Remove</button>
      </div>
    </div>
    <div class="drawer__body">
      <h3>Details</h3>
      <dl class="kv">
        <dt>Category</dt><dd>${esc(b.category || '—')}</dd>
        <dt>Total copies</dt><dd>${b.total}</dd>
        <dt>On the shelf</dt><dd>${a ? `<span class="tag tag--ok">${a} available</span>` : '<span class="tag tag--out">None available</span>'}</dd>
        <dt>Times issued</dt><dd>${S.loans.filter(l => l.bookId === id).length}</dd>
        <dt>Added</dt><dd>${fmtDate(b.added)}</dd>
      </dl>
      <h3>Currently with</h3>
      <ul class="mini">${out.length ? out.map(l => `
        <li><span><a href="#" data-act="view-borrower" data-id="${esc(l.borrowerId)}">${esc(l.borrowerName)}</a>
          <span class="t-sub">· due ${fmtDate(l.due)}</span> ${isOverdue(l) ? dueTag(l, S.today) : ''}</span>
        <button class="btn btn--sm" data-act="return" data-id="${l.id}">Return</button></li>`).join('')
        : '<li class="empty">All copies are on the shelf</li>'}</ul>
      ${waiting.length ? `<h3>Waiting requests</h3><ul class="mini">${waiting.map(r => `
        <li><span>${esc(r.borrowerName)} <span class="t-sub">· ${fmtDate(r.requested)}</span></span>
        <button class="btn btn--sm btn--primary" data-act="approve" data-id="${r.id}">Approve</button></li>`).join('')}</ul>` : ''}
      <h3>Past loans</h3>
      <ul class="mini">${past.length ? past.slice(0, 8).map(l => `
        <li><span>${esc(l.borrowerName)}</span><span class="t-sub">${fmtDate(l.issued)} → ${fmtDate(l.returned)}</span></li>`).join('')
        : '<li class="empty">No past loans</li>'}</ul>
    </div>`, 'book:' + id);
}

function borrowerDrawer(id) {
  const m = borrower(id);
  if (!m) return closeDrawer();
  const all = loansOf(id);
  const out = all.filter(l => !l.returned).sort((x, y) => x.due.localeCompare(y.due));
  const past = all.filter(l => l.returned).sort((x, y) => y.returned.localeCompare(x.returned));
  const reqs = S.requests.filter(r => r.borrowerId === id && r.status === 'pending');
  const late = out.filter(isOverdue).length;
  openDrawer(`
    <div class="drawer__head">
      <button class="modal__x" data-close aria-label="Close">×</button>
      <p class="drawer__id">${esc(m.id)}</p>
      <h2>${esc(m.name)}</h2>
      <p>${plural(out.length, 'book')} out · ${plural(all.length, 'loan')} in total ${late ? `· <span class="tag tag--out">${late} overdue</span>` : ''}</p>
      <div class="drawer__btns">
        <button class="btn btn--primary btn--sm" data-act="issue" data-borrower="${esc(m.id)}">Issue a book</button>
        <button class="btn btn--sm" data-act="edit-borrower" data-id="${esc(m.id)}">Edit</button>
        <button class="btn btn--sm btn--ghost" data-act="del-borrower" data-id="${esc(m.id)}">Remove</button>
      </div>
    </div>
    <div class="drawer__body">
      <h3>Contact</h3>
      <dl class="kv">
        <dt>Phone</dt><dd>${m.phone ? `<a href="tel:${esc(m.phone.replace(/\s/g, ''))}">${esc(m.phone)}</a>` : '—'}</dd>
        <dt>Email</dt><dd>${m.email ? `<a href="mailto:${esc(m.email)}">${esc(m.email)}</a>` : '—'}</dd>
        <dt>Member since</dt><dd>${fmtDate(m.joined)}</dd>
        <dt>Portal sign-in</dt><dd class="mono">${esc(m.id)}</dd>
      </dl>
      <h3>Books with them now</h3>
      <ul class="mini">${out.length ? out.map(l => `
        <li><span>${esc(l.bookTitle)}<br><span class="t-sub">issued ${fmtDate(l.issued)} · due ${fmtDate(l.due)}</span> ${dueTag(l, S.today)}</span>
        <span class="nowrap"><button class="btn btn--sm btn--ghost" data-act="due" data-id="${l.id}">Due date</button>
        <button class="btn btn--sm" data-act="return" data-id="${l.id}">Return</button></span></li>`).join('')
        : '<li class="empty">Nothing borrowed right now</li>'}</ul>
      ${reqs.length ? `<h3>Pending requests</h3><ul class="mini">${reqs.map(r => `
        <li><span>${esc(r.bookTitle)} <span class="t-sub">· ${fmtDate(r.requested)}</span></span>
        <span class="nowrap"><button class="btn btn--sm btn--ghost" data-act="reject" data-id="${r.id}">Decline</button>
        <button class="btn btn--sm btn--primary" data-act="approve" data-id="${r.id}">Approve</button></span></li>`).join('')}</ul>` : ''}
      <h3>History</h3>
      <ul class="mini">${past.length ? past.slice(0, 10).map(l => `
        <li><span>${esc(l.bookTitle)}</span><span class="t-sub">returned ${fmtDate(l.returned)}${l.returned > l.due ? ' · late' : ''}</span></li>`).join('')
        : '<li class="empty">No returned books yet</li>'}</ul>
    </div>`, 'borrower:' + id);
}

/* ---------------- views ---------------- */
const view = $('#view');
const ui = { bookQuery: '', bookFilter: 'all', memQuery: '', lendTab: 'active', lendQuery: '', reqTab: 'pending' };

function availCell(b) {
  const a = available(b);
  if (a === 0) return `<span class="tag tag--out">None available</span> <span class="avail__txt t-sub">0 / ${b.total}</span>`;
  const pct = Math.round(a / b.total * 100);
  return `<span class="avail"><span class="avail__bar"><i style="width:${pct}%"></i></span><span class="avail__txt">${a} / ${b.total}</span></span>`;
}

function requestRows(list, withActions = true) {
  return list.map(r => {
    const b = book(r.bookId), a = b ? available(b) : 0;
    return `<tr>
      <td><a href="#" data-act="view-borrower" data-id="${esc(r.borrowerId)}" class="t-title">${esc(r.borrowerName)}</a><div class="t-sub mono">${esc(r.borrowerId)}</div></td>
      <td><div class="t-title">${esc(r.bookTitle)}</div><div class="t-sub">${b ? (a ? `${a} on shelf` : '<span style="color:var(--red)">none on shelf</span>') : 'removed'}</div></td>
      <td class="hide-sm">${fmtDate(r.requested)}</td>
      ${withActions ? `<td class="actions">
        <button class="btn btn--sm btn--ghost" data-act="reject" data-id="${r.id}">Decline</button>
        <button class="btn btn--sm btn--primary" data-act="approve" data-id="${r.id}" ${a ? '' : 'disabled title="No copies on the shelf"'}>Approve</button></td>`
      : `<td>${statusTag(r)}${r.note ? `<div class="t-sub">${esc(r.note)}</div>` : ''}</td><td class="hide-sm">${fmtDate(r.decided)}</td>`}
    </tr>`;
  }).join('');
}

const statusTag = r => ({
  pending: '<span class="tag tag--warn">Pending</span>',
  approved: '<span class="tag tag--ok">Approved</span>',
  rejected: '<span class="tag tag--out">Declined</span>',
  cancelled: '<span class="tag tag--muted">Cancelled</span>'
}[r.status] || esc(r.status));

/* Dashboard */
function renderDashboard() {
  const totalCopies = S.books.reduce((s, b) => s + b.total, 0);
  const out = activeLoans();
  const shelf = totalCopies - out.length;
  const late = overdueLoans();
  const pend = pendingRequests();
  const empty = S.books.filter(b => available(b) === 0);
  const today = new Date(S.today + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

  setHeader('Dashboard', `Welcome back, ${esc(S.me.name)} · ${today}`, `
    <button class="btn" data-act="return-form">Return a book</button>
    <button class="btn btn--primary" data-act="issue">Issue a book</button>`);

  view.innerHTML = `
    <div class="stats">
      <div class="panel stat"><p class="stat__label">Copies on the shelf</p><p class="stat__num">${shelf}</p><p class="stat__note">of ${totalCopies} across ${plural(S.books.length, 'title')}</p></div>
      <div class="panel stat"><p class="stat__label">Books issued</p><p class="stat__num">${out.length}</p><p class="stat__note">to ${plural(new Set(out.map(l => l.borrowerId)).size, 'borrower')}</p></div>
      <div class="panel stat ${late.length ? 'stat--warn' : ''}"><p class="stat__label">Overdue</p><p class="stat__num">${late.length}</p><p class="stat__note">${late.length ? 'past their due date' : 'Everything is on time'}</p></div>
      <a class="panel stat stat--link ${pend.length ? 'stat--amber' : ''}" href="#requests"><p class="stat__label">Pending requests</p><p class="stat__num">${pend.length}</p><p class="stat__note">${pend.length ? 'waiting for you →' : 'All caught up'}</p></a>
    </div>

    <div class="grid-2">
      <div class="stack">
        ${pend.length ? `<section class="panel">
          <div class="panel__head"><h2>Requests from borrowers</h2><a class="btn btn--sm btn--ghost" href="#requests">See all</a></div>
          <div class="tablewrap"><table class="rtable">
            <thead><tr><th>Borrower</th><th>Book</th><th class="hide-sm">Requested</th><th></th></tr></thead>
            <tbody>${requestRows(pend.slice(0, 5))}</tbody></table></div>
        </section>` : ''}

        <section class="panel">
          <div class="panel__head"><h2>Due soonest</h2><a class="btn btn--sm btn--ghost" href="#lending">See all</a></div>
          ${out.length ? `<div class="tablewrap"><table class="rtable">
            <thead><tr><th>Book</th><th>Borrower</th><th>Due</th><th></th></tr></thead>
            <tbody>${out.slice().sort((a, b) => a.due.localeCompare(b.due)).slice(0, 6).map(l => `
              <tr><td class="t-title">${esc(l.bookTitle)}</td>
              <td><a href="#" data-act="view-borrower" data-id="${esc(l.borrowerId)}">${esc(l.borrowerName)}</a></td>
              <td><span class="nowrap">${fmtDate(l.due)}</span> ${dueTag(l, S.today)}</td>
              <td class="actions"><button class="btn btn--sm" data-act="return" data-id="${l.id}">Return</button></td></tr>`).join('')}
            </tbody></table></div>` : '<p class="panel__empty">No books are out right now.</p>'}
        </section>
      </div>

      <div class="stack">
        <section class="panel">
          <div class="panel__head"><h2>Quick actions</h2></div>
          <div class="panel__body quick">
            <button data-act="issue"><strong>Issue</strong><span>Lend a book with a due date</span></button>
            <button data-act="return-form"><strong>Return</strong><span>Check a book back in</span></button>
            <button data-act="add-book"><strong>Add a book</strong><span>New title or copies</span></button>
            <button data-act="add-borrower"><strong>Add a borrower</strong><span>Register a member</span></button>
          </div>
        </section>

        ${empty.length ? `<section class="panel">
          <div class="panel__head"><h2>No copies left</h2><a class="btn btn--sm btn--ghost" href="#books" data-act="filter-out">Open in books</a></div>
          <ul class="mini" style="border:0">${empty.map(b => `
            <li><span><b>${esc(b.title)}</b> <span class="t-sub">· ${b.total} of ${b.total} issued</span></span>
            <button class="btn btn--sm btn--ghost" data-act="view-book" data-id="${esc(b.id)}">Who has it?</button></li>`).join('')}</ul>
        </section>` : ''}

        <section class="panel">
          <div class="panel__head"><h2>Recent activity</h2></div>
          ${S.activity.length ? `<ul class="activity">${S.activity.slice(0, 8).map(a => `
            <li><span class="dot dot--${esc(a.type)}"></span><span>${a.text}</span><time>${timeAgo(a.t)}</time></li>`).join('')}</ul>`
            : '<p class="panel__empty">Nothing yet.</p>'}
        </section>
      </div>
    </div>`;
}

/* Requests */
function renderRequests() {
  const pend = pendingRequests();
  const done = S.requests.filter(r => r.status !== 'pending');
  setHeader('Requests', pend.length ? `${plural(pend.length, 'borrower request')} waiting for approval` : 'No requests waiting');
  view.innerHTML = `
    <div class="tabs" id="reqTabs">
      <button data-t="pending">Waiting<span class="count">${pend.length}</span></button>
      <button data-t="done">Handled<span class="count">${done.length}</span></button>
    </div>
    <section class="panel tablewrap"><table class="rtable">
      <thead>${ui.reqTab === 'pending'
        ? '<tr><th>Borrower</th><th>Book</th><th class="hide-sm">Requested</th><th></th></tr>'
        : '<tr><th>Borrower</th><th>Book</th><th class="hide-sm">Requested</th><th>Outcome</th><th class="hide-sm">Decided</th></tr>'}</thead>
      <tbody>${ui.reqTab === 'pending'
        ? (pend.length ? requestRows(pend.slice().reverse()) : '<tr><td colspan="4" class="panel__empty">No requests waiting. Borrowers request books from their portal.</td></tr>')
        : (done.length ? requestRows(done, false) : '<tr><td colspan="5" class="panel__empty">Nothing handled yet.</td></tr>')}</tbody>
    </table></section>`;
  view.querySelectorAll('#reqTabs button').forEach(b => {
    b.classList.toggle('on', b.dataset.t === ui.reqTab);
    b.onclick = () => { ui.reqTab = b.dataset.t; renderRequests(); };
  });
}

/* Books */
function renderBooks() {
  setHeader('Books', `${plural(S.books.length, 'title')} · ${S.books.reduce((s, b) => s + b.total, 0)} copies`,
    `<button class="btn btn--primary" data-act="add-book"><span class="plus">+</span> Add book</button>`);

  view.innerHTML = `
    <div class="toolbar">
      <label class="search">${searchIcon}<input type="search" id="bookSearch" placeholder="Search by ID, title, author or category" value="${esc(ui.bookQuery)}"></label>
      <div class="seg" id="bookFilter">
        <button data-f="all">All</button><button data-f="in">Available</button><button data-f="out">None left</button>
      </div>
      <span class="toolbar__count" id="bookCount"></span>
    </div>
    <section class="panel tablewrap">
      <table class="rtable">
        <thead><tr><th>ID</th><th>Title</th><th class="hide-sm">Category</th><th>Availability</th><th class="hide-sm">Issued</th><th></th></tr></thead>
        <tbody id="bookRows"></tbody>
      </table>
    </section>`;

  const rows = () => {
    const q = ui.bookQuery.toLowerCase();
    const list = S.books.filter(b => {
      const hit = !q || [b.id, b.title, b.author, b.category].some(v => String(v || '').toLowerCase().includes(q));
      const a = available(b);
      return hit && (ui.bookFilter === 'all' || (ui.bookFilter === 'in' ? a > 0 : a === 0));
    });
    $('#bookCount').textContent = `${plural(list.length, 'title')} shown`;
    $('#bookRows').innerHTML = list.length ? list.map(b => `
      <tr class="clickable" data-act="view-book" data-id="${esc(b.id)}">
        <td class="mono">${esc(b.id)}</td>
        <td><div class="t-title">${esc(b.title)}</div><div class="t-sub">${esc(b.author || '—')}</div></td>
        <td class="hide-sm">${esc(b.category || '—')}</td>
        <td>${availCell(b)}</td>
        <td class="hide-sm mono">${b.out}</td>
        <td class="actions">
          <button class="btn btn--sm" data-act="issue" data-book="${esc(b.id)}" ${available(b) ? '' : 'disabled title="No copies available"'}>Issue</button>
          <button class="btn btn--sm btn--ghost" data-act="edit-book" data-id="${esc(b.id)}">Edit</button>
          <button class="btn btn--sm btn--ghost" data-act="del-book" data-id="${esc(b.id)}">Remove</button>
        </td>
      </tr>`).join('') : `<tr><td colspan="6" class="panel__empty">No books match.</td></tr>`;
  };

  $('#bookSearch').oninput = e => { ui.bookQuery = e.target.value; rows(); };
  view.querySelectorAll('#bookFilter button').forEach(btn => {
    btn.classList.toggle('on', btn.dataset.f === ui.bookFilter);
    btn.onclick = () => { ui.bookFilter = btn.dataset.f; view.querySelectorAll('#bookFilter button').forEach(x => x.classList.toggle('on', x === btn)); rows(); };
  });
  rows();
}

/* Borrowers */
function renderBorrowers() {
  setHeader('Borrowers', plural(S.borrowers.length, 'registered borrower'),
    `<button class="btn btn--primary" data-act="add-borrower"><span class="plus">+</span> Add borrower</button>`);

  view.innerHTML = `
    <div class="toolbar">
      <label class="search">${searchIcon}<input type="search" id="memSearch" placeholder="Search by ID, name, phone or email" value="${esc(ui.memQuery)}"></label>
      <span class="toolbar__count" id="memCount"></span>
    </div>
    <section class="panel tablewrap">
      <table class="rtable">
        <thead><tr><th>ID</th><th>Name</th><th class="hide-sm">Phone</th><th>Books out</th><th class="hide-sm">Total loans</th><th></th></tr></thead>
        <tbody id="memRows"></tbody>
      </table>
    </section>`;

  const rows = () => {
    const q = ui.memQuery.toLowerCase();
    const list = S.borrowers.filter(m => !q || [m.id, m.name, m.phone, m.email].some(v => String(v || '').toLowerCase().includes(q)));
    $('#memCount').textContent = `${plural(list.length, 'borrower')} shown`;
    $('#memRows').innerHTML = list.length ? list.map(m => {
      const all = loansOf(m.id), outL = all.filter(l => !l.returned), late = outL.filter(isOverdue).length;
      return `
      <tr class="clickable" data-act="view-borrower" data-id="${esc(m.id)}">
        <td class="mono">${esc(m.id)}</td>
        <td><div class="t-title">${esc(m.name)}</div><div class="t-sub">${esc(m.email || '')}</div></td>
        <td class="hide-sm">${esc(m.phone || '—')}</td>
        <td>${outL.length ? `<span class="tag tag--warn">${outL.length} out</span>` : '<span class="tag tag--muted">None</span>'}
          ${late ? `<span class="tag tag--out">${late} overdue</span>` : ''}</td>
        <td class="hide-sm mono">${all.length}</td>
        <td class="actions">
          <button class="btn btn--sm" data-act="issue" data-borrower="${esc(m.id)}">Issue</button>
          <button class="btn btn--sm btn--ghost" data-act="edit-borrower" data-id="${esc(m.id)}">Edit</button>
          <button class="btn btn--sm btn--ghost" data-act="del-borrower" data-id="${esc(m.id)}">Remove</button>
        </td>
      </tr>`;
    }).join('') : `<tr><td colspan="6" class="panel__empty">No borrowers match.</td></tr>`;
  };
  $('#memSearch').oninput = e => { ui.memQuery = e.target.value; rows(); };
  rows();
}

/* Lending */
function renderLending() {
  const actv = activeLoans();
  const late = overdueLoans();
  const hist = S.loans.filter(l => l.returned);
  setHeader('Issue & return', `${plural(actv.length, 'book')} out right now${late.length ? ` · <span style="color:var(--red)">${late.length} overdue</span>` : ''}`,
    `<button class="btn" data-act="return-form">Return a book</button>
     <button class="btn btn--primary" data-act="issue">Issue a book</button>`);

  view.innerHTML = `
    <div class="tabs" id="lendTabs">
      <button data-t="active">Issued now<span class="count">${actv.length}</span></button>
      <button data-t="overdue">Overdue<span class="count">${late.length}</span></button>
      <button data-t="history">Returned<span class="count">${hist.length}</span></button>
    </div>
    <div class="toolbar">
      <label class="search">${searchIcon}<input type="search" id="lendSearch" placeholder="Search by book or borrower" value="${esc(ui.lendQuery)}"></label>
      <span class="toolbar__count" id="lendCount"></span>
    </div>
    <section class="panel tablewrap"><table class="rtable">
      <thead id="lendHead"></thead><tbody id="lendRows"></tbody>
    </table></section>`;

  const rows = () => {
    const q = ui.lendQuery.toLowerCase();
    const open = ui.lendTab !== 'history';
    const src = (ui.lendTab === 'active' ? activeLoans() : ui.lendTab === 'overdue' ? overdueLoans() : S.loans.filter(l => l.returned))
      .filter(l => !q || [l.bookTitle, l.borrowerName, l.bookId, l.borrowerId].some(v => String(v).toLowerCase().includes(q)))
      .sort((a, b) => open ? a.due.localeCompare(b.due) : b.returned.localeCompare(a.returned));
    $('#lendCount').textContent = plural(src.length, 'record');
    $('#lendHead').innerHTML = open
      ? '<tr><th>Book</th><th>Borrower</th><th class="hide-sm">Issued on</th><th>Due date</th><th></th></tr>'
      : '<tr><th>Book</th><th>Borrower</th><th class="hide-sm">Issued on</th><th class="hide-sm">Was due</th><th>Returned on</th></tr>';
    $('#lendRows').innerHTML = src.length ? src.map(l => open ? `
      <tr>
        <td><div class="t-title">${esc(l.bookTitle)}</div><div class="t-sub mono">${esc(l.bookId)}</div></td>
        <td><a href="#" data-act="view-borrower" data-id="${esc(l.borrowerId)}">${esc(l.borrowerName)}</a></td>
        <td class="hide-sm">${fmtDate(l.issued)}</td>
        <td><span class="nowrap">${fmtDate(l.due)}</span><br>${dueTag(l, S.today)}</td>
        <td class="actions">
          <button class="btn btn--sm btn--ghost" data-act="due" data-id="${l.id}">Change due</button>
          <button class="btn btn--sm btn--primary" data-act="return" data-id="${l.id}">Mark returned</button></td>
      </tr>` : `
      <tr>
        <td><div class="t-title">${esc(l.bookTitle)}</div><div class="t-sub mono">${esc(l.bookId)}</div></td>
        <td>${esc(l.borrowerName)}</td>
        <td class="hide-sm">${fmtDate(l.issued)}</td>
        <td class="hide-sm">${fmtDate(l.due)}</td>
        <td>${fmtDate(l.returned)} ${l.returned > l.due ? '<span class="tag tag--warn">Late</span>' : ''}</td>
      </tr>`).join('')
      : `<tr><td colspan="5" class="panel__empty">${ui.lendTab === 'history' ? 'No returns recorded yet.' : ui.lendTab === 'overdue' ? 'Nothing is overdue. 🎉' : 'No books are issued right now.'}</td></tr>`;
  };

  view.querySelectorAll('#lendTabs button').forEach(b => {
    b.classList.toggle('on', b.dataset.t === ui.lendTab);
    b.onclick = () => { ui.lendTab = b.dataset.t; view.querySelectorAll('#lendTabs button').forEach(x => x.classList.toggle('on', x === b)); rows(); };
  });
  $('#lendSearch').oninput = e => { ui.lendQuery = e.target.value; rows(); };
  rows();
}

/* Reports */
function renderReports() {
  const actv = activeLoans();
  const late = overdueLoans().sort((a, b) => a.due.localeCompare(b.due));
  const issuedCount = {};
  S.loans.forEach(l => { issuedCount[l.bookTitle] = (issuedCount[l.bookTitle] || 0) + 1; });
  const top = Object.entries(issuedCount).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const maxTop = top[0]?.[1] || 1;

  const cats = {};
  S.books.forEach(b => {
    const c = b.category || 'Uncategorised';
    cats[c] = cats[c] || { titles: 0, copies: 0, out: 0 };
    cats[c].titles++; cats[c].copies += b.total; cats[c].out += b.out;
  });

  const byBorrower = S.borrowers.map(m => {
    const all = loansOf(m.id);
    return { m, out: all.filter(l => !l.returned), total: all.length };
  }).filter(r => r.total).sort((a, b) => b.out.length - a.out.length || b.total - a.total);

  setHeader('Reports', `Generated ${new Date(S.today + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}`,
    `<button class="btn" data-act="print">Print report</button>`);

  view.innerHTML = `
    <div class="stats">
      <div class="panel stat"><p class="stat__label">Loans recorded</p><p class="stat__num">${S.loans.length}</p><p class="stat__note">since records began</p></div>
      <div class="panel stat"><p class="stat__label">Returned</p><p class="stat__num">${S.loans.length - actv.length}</p><p class="stat__note">${S.loans.filter(l => l.returned && l.returned > l.due).length} returned late</p></div>
      <div class="panel stat ${late.length ? 'stat--warn' : ''}"><p class="stat__label">Overdue now</p><p class="stat__num">${late.length}</p><p class="stat__note">of ${actv.length} still out</p></div>
      <div class="panel stat"><p class="stat__label">Active borrowers</p><p class="stat__num">${new Set(actv.map(l => l.borrowerId)).size}</p><p class="stat__note">of ${S.borrowers.length} registered</p></div>
    </div>

    ${late.length ? `<section class="panel" style="margin-bottom:18px">
      <div class="panel__head"><h2>Overdue books</h2><span class="t-sub">Contact these borrowers</span></div>
      <div class="tablewrap"><table class="rtable">
        <thead><tr><th>Borrower</th><th class="hide-sm">Phone</th><th>Book</th><th>Due</th></tr></thead>
        <tbody>${late.map(l => { const m = borrower(l.borrowerId); return `
          <tr class="clickable" data-act="view-borrower" data-id="${esc(l.borrowerId)}">
            <td class="t-title">${esc(l.borrowerName)}</td><td class="hide-sm">${esc(m?.phone || '—')}</td>
            <td>${esc(l.bookTitle)}</td><td><span class="nowrap">${fmtDate(l.due)}</span> ${dueTag(l, S.today)}</td></tr>`; }).join('')}</tbody>
      </table></div></section>` : ''}

    <div class="grid-2">
      <section class="panel">
        <div class="panel__head"><h2>Borrower-wise lending</h2></div>
        ${byBorrower.length ? `<div class="tablewrap"><table>
          <thead><tr><th>Borrower</th><th>Holding now</th><th>Total</th></tr></thead>
          <tbody>${byBorrower.map(r => `
            <tr class="clickable" data-act="view-borrower" data-id="${esc(r.m.id)}">
              <td><div class="t-title">${esc(r.m.name)}</div><div class="t-sub mono">${esc(r.m.id)}</div></td>
              <td>${r.out.length ? r.out.map(l => `${esc(l.bookTitle)} <span class="t-sub">· due ${fmtDate(l.due)}</span>`).join('<br>') : '<span class="t-sub">—</span>'}</td>
              <td class="mono">${r.total}</td>
            </tr>`).join('')}</tbody></table></div>` : '<p class="panel__empty">No lending yet.</p>'}
      </section>

      <div class="stack">
        <section class="panel">
          <div class="panel__head"><h2>Most borrowed</h2></div>
          ${top.length ? `<ul class="bars" style="padding:8px 0">${top.map(([t, n]) => `
            <li><span>${esc(t)}</span><span class="bars__track"><i style="width:${Math.round(n / maxTop * 100)}%"></i></span><b>${n}</b></li>`).join('')}</ul>`
            : '<p class="panel__empty">No loans yet.</p>'}
        </section>

        <section class="panel">
          <div class="panel__head"><h2>Stock by category</h2></div>
          <div class="tablewrap"><table>
            <thead><tr><th>Category</th><th>Titles</th><th>Copies</th><th>Out</th></tr></thead>
            <tbody>${Object.entries(cats).sort().map(([c, v]) => `
              <tr><td>${esc(c)}</td><td class="mono">${v.titles}</td><td class="mono">${v.copies}</td><td class="mono">${v.out}</td></tr>`).join('')}</tbody>
          </table></div>
        </section>
      </div>
    </div>`;
}

/* ---------------- router ---------------- */
const routes = { dashboard: renderDashboard, requests: renderRequests, books: renderBooks, borrowers: renderBorrowers, lending: renderLending, reports: renderReports };

function render() {
  const r = location.hash.replace('#', '') || 'dashboard';
  const key = routes[r] ? r : 'dashboard';
  document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('active', a.dataset.route === key));
  const pend = pendingRequests().length;
  const badge = $('#reqBadge');
  badge.hidden = !pend;
  badge.textContent = pend;
  routes[key]();
  if (drawer.open && drawerFor) {
    const [kind, id] = drawerFor.split(':');
    kind === 'book' ? bookDrawer(id) : borrowerDrawer(id);
  }
}
window.addEventListener('hashchange', () => { if (drawer.open) closeDrawer(); render(); window.scrollTo(0, 0); });

/* ---------------- global click actions ---------------- */
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const actName = el.dataset.act, id = el.dataset.id;
  if (el.tagName === 'TR' && e.target.closest('button, a')) return;   // button inside a clickable row
  if (el.tagName === 'A' && actName !== 'filter-out') e.preventDefault();

  switch (actName) {
    case 'add-book': bookForm(); break;
    case 'edit-book': bookForm(id); break;
    case 'del-book': deleteBook(id); break;
    case 'view-book': bookDrawer(id); break;
    case 'add-borrower': borrowerForm(); break;
    case 'edit-borrower': borrowerForm(id); break;
    case 'del-borrower': deleteBorrower(id); break;
    case 'view-borrower': borrowerDrawer(id); break;
    case 'issue': issueForm(el.dataset.book || '', el.dataset.borrower || ''); break;
    case 'return': returnLoan(id); break;
    case 'return-form': returnForm(); break;
    case 'due': dueForm(id); break;
    case 'approve': approveForm(+id); break;
    case 'reject': rejectForm(+id); break;
    case 'filter-out': ui.bookFilter = 'out'; ui.bookQuery = ''; break;
    case 'print': window.print(); break;
    case 'logout': logout(); break;
    case 'reset-data':
      confirmBox({
        title: 'Reset to sample data?',
        text: 'Every book, borrower, request and lending record will be replaced with the sample set. Borrowers will be signed out. Librarian accounts are kept.',
        submit: 'Reset data',
        onConfirm: async () => { await act('/api/reset'); }
      });
      break;
  }
});

/* ---------------- start ---------------- */
(async () => {
  try {
    const me = await requireRole('librarian');
    $('#meName').textContent = me.name;
    $('#meInitial').textContent = me.name.charAt(0).toUpperCase();
    await refresh();
    // Pick up new borrower requests every 30s (skipped while a form or search box is in use).
    setInterval(() => {
      if (!$('#modal').open && !document.activeElement?.matches('input, select')) refresh().catch(() => {});
    }, 30000);
  } catch (e) {
    if (e.message !== 'redirect') view.innerHTML = `<p class="panel__empty">${esc(e.message)}</p>`;
  }
})();
