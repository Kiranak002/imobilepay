/** iMobile - admin: product screens (cards, loans, deposits, investments, insurance, rewards). */
import {
  route, api, setContent, crumb, icon, money, num, esc, fmtDate, badge,
  tableHtml, pagerHtml, bindPager, skeleton, empty, can, bind, openModal, closeModal, run,
  confirmDialog, toast,
} from '../core.js';

function sel(id, options, current) {
  return `<select class="a-select" id="${id}">${options.map((o) => `<option ${o === current ? 'selected' : ''}>${o}</option>`).join('')}</select>`;
}

/** Resolve a customer from a mobile number / customer ID / name typed into a modal. */
export async function resolveUser(term) {
  const res = await api.get(`/api/admin/users?search=${encodeURIComponent(term)}&page=1&size=10`);
  if (!res.items.length) throw new Error('No customer matches that search.');
  const t = String(term).trim().toLowerCase();
  const exact = res.items.find((u) => u.mobile === term || String(u.customer_id).toLowerCase() === t);
  return exact || res.items[0];
}

const USER_FIELD = `
  <div class="a-field"><label class="a-label">Customer *</label>
    <input class="a-input" id="pu-user" placeholder="Mobile number, customer ID or name" />
    <div class="a-hint">Resolved when you submit — the exact match wins.</div></div>`;

/* ================================ cards ================================ */
let cardState = { search: '', kind: 'ALL', status: 'ALL', page: 1 };

route('/cards', () => {
  crumb('Cards');
  setContent(`
    <div class="a-page-head">
      <div><h1>Cards</h1><div class="sub">Debit and credit cards</div></div>
      <div class="a-actions">
        ${can('SUPER_ADMIN', 'ADMIN') ? `<button class="a-btn" id="btn-issue">${icon('plus')} Issue card</button>` : ''}
        <button class="a-btn secondary" id="btn-export">${icon('down')} Export CSV</button>
      </div>
    </div>
    <div class="a-filterbar">
      <div class="a-field grow"><label class="a-label">Search</label>
        <input class="a-input" id="f-search" placeholder="Last 4 digits, name, customer ID or mobile" value="${esc(cardState.search)}" /></div>
      <div class="a-field"><label class="a-label">Kind</label>${sel('f-kind', ['ALL', 'DEBIT', 'CREDIT'], cardState.kind)}</div>
      <div class="a-field"><label class="a-label">Status</label>${sel('f-status', ['ALL', 'ACTIVE', 'BLOCKED'], cardState.status)}</div>
      <button class="a-btn secondary" id="f-go">Apply</button>
    </div>
    <div class="a-card" id="table-card">${skeleton(8)}</div>`);

  const b = bind();
  const apply = () => {
    cardState.search = b.val('#f-search');
    cardState.kind = b.val('#f-kind');
    cardState.status = b.val('#f-status');
    cardState.page = 1;
    load();
  };
  b.one('#f-go', 'click', apply);
  b.one('#f-search', 'keydown', (e) => { if (e.key === 'Enter') apply(); });
  b.one('#btn-issue', 'click', () => openIssueCard(load));
  b.one('#btn-export', 'click', () => run(
    () => api.download(`/api/admin/reports/card?format=csv&search=${encodeURIComponent(cardState.search)}&status=${cardState.status}`, 'imobile-cards.csv'),
    'Card report exported (CSV)'
  ));

  async function load() {
    const card = document.querySelector('#table-card');
    if (!card) return;
    try {
      const res = await api.get(`/api/admin/cards?search=${encodeURIComponent(cardState.search)}&kind=${cardState.kind}&status=${cardState.status}&page=${cardState.page}&size=20`);
      if (!document.querySelector('#table-card')) return;
      const cols = [
        { key: 'masked', label: 'Number', render: (r) => `<span class="mono">${esc(r.masked)}</span><div class="xsmall faint">${esc(r.brand)}</div>` },
        { key: 'kind', label: 'Kind' },
        { key: 'owner', label: 'Owner', render: (r) => `<b>${esc(r.owner)}</b><div class="xsmall faint mono">${esc(r.customer_id)}</div>` },
        { key: 'expiry', label: 'Expiry' },
        { key: 'status', label: 'Status', render: (r) => badge(r.status) },
        { key: 'per_txn_limit', label: 'Per-txn', num: true, render: (r) => money(r.per_txn_limit, 0) },
        { key: 'daily_limit', label: 'Daily', num: true, render: (r) => money(r.daily_limit, 0) },
        { key: 'outstanding', label: 'Outstanding', num: true, render: (r) => (r.kind === 'CREDIT' ? `<b>${money(r.outstanding)}</b>` : '—') },
        { key: 'toggles', label: 'Controls', render: (r) => `
          <span class="a-badge ${r.online_on ? 'green' : 'grey'}">ONLINE</span>
          <span class="a-badge ${r.intl_on ? 'green' : 'grey'}">INTL</span>
          <span class="a-badge ${r.contactless_on ? 'green' : 'grey'}">NFC</span>` },
      ];
      card.innerHTML = tableHtml(cols, res.items, (r) => `
        <button class="a-btn xs secondary" data-tx="${r.id}">Txns</button>
        ${can('SUPER_ADMIN', 'ADMIN') ? `
          <button class="a-btn xs secondary" data-limits="${r.id}">Limits</button>
          <button class="a-btn xs ${r.status === 'ACTIVE' ? 'danger' : 'success'}" data-toggle="${r.id}" data-next="${r.status === 'ACTIVE' ? 'BLOCKED' : 'ACTIVE'}">${r.status === 'ACTIVE' ? 'Block' : 'Unblock'}</button>` : ''}`)
        + pagerHtml(res);
      bindPager((p) => { cardState.page = p; load(); });
      card.querySelectorAll('[data-tx]').forEach((n) => n.onclick = () => showCardTxns(n.dataset.tx));
      card.querySelectorAll('[data-toggle]').forEach((n) => n.onclick = async () => {
        const next = n.dataset.next;
        const ok = await confirmDialog({
          title: next === 'BLOCKED' ? 'Block card?' : 'Unblock card?',
          body: 'The customer sees the new state instantly and a notification is queued. Audit-logged.',
          confirmText: next === 'BLOCKED' ? 'Block' : 'Unblock', danger: next === 'BLOCKED',
        });
        if (!ok) return;
        const out = await run(() => api.post(`/api/admin/cards/${n.dataset.toggle}/${next === 'BLOCKED' ? 'block' : 'unblock'}`, {}));
        if (out) load();
      });
      card.querySelectorAll('[data-limits]').forEach((n) => n.onclick = () => {
        const c = res.items.find((x) => String(x.id) === n.dataset.limits);
        openLimitsModal(c, load);
      });
    } catch (e) {
      card.innerHTML = `<div class="a-notice err">${esc(e.message)}</div>`;
    }
  }
  load();
});

function openLimitsModal(c, after) {
  const m = openModal({
    title: `Card limits — ${c.masked}`,
    body: `
      <div class="a-notice info">Limits apply immediately in the customer app. Values are rupees.</div>
      <div id="cl-err" class="a-err-text hidden"></div>
      <div class="a-form-grid">
        <div class="a-field"><label class="a-label">Per-transaction limit (₹)</label><input class="a-input" id="lim-txn" type="number" min="1" value="${c.per_txn_limit}" /></div>
        <div class="a-field"><label class="a-label">Daily limit (₹)</label><input class="a-input" id="lim-day" type="number" min="1" value="${c.daily_limit}" /></div>
      </div>
      <div class="a-field"><label class="a-label">Controls</label>
        <div style="display:flex;gap:18px;flex-wrap:wrap;padding-top:4px">
          <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="lim-online" ${c.online_on ? 'checked' : ''} /> Online payments</label>
          <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="lim-intl" ${c.intl_on ? 'checked' : ''} /> International</label>
          <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="lim-nfc" ${c.contactless_on ? 'checked' : ''} /> Contactless</label>
        </div></div>`,
    foot: `<button class="a-btn secondary" data-cancel>Cancel</button><button class="a-btn" data-save>Save limits</button>`,
  });
  m.querySelector('[data-cancel]').onclick = closeModal;
  m.querySelector('[data-save]').onclick = async () => {
    const per = Number(m.querySelector('#lim-txn').value);
    const daily = Number(m.querySelector('#lim-day').value);
    const err = m.querySelector('#cl-err');
    if (!(per > 0) || !(daily > 0) || per > daily) {
      err.textContent = 'Per-transaction limit must be positive and not exceed the daily limit.';
      err.classList.remove('hidden');
      return;
    }
    const out = await run(() => api.put(`/api/admin/cards/${c.id}/limits`, {
      per_txn_limit: per, daily_limit: daily,
      online_on: m.querySelector('#lim-online').checked,
      intl_on: m.querySelector('#lim-intl').checked,
      contactless_on: m.querySelector('#lim-nfc').checked,
    }));
    if (out) { closeModal(); if (after) after(); }
  };
}

function openIssueCard(after) {
  const m = openModal({
    title: 'Issue a card',
    body: `<div class="a-notice warn">Creates a card with PIN 0000 — no card network or issuer is involved.</div>
      <div id="ic-err" class="a-err-text hidden"></div>
      ${USER_FIELD}
      <div class="a-form-grid">
        <div class="a-field"><label class="a-label">Kind</label>${sel('ic-kind', ['DEBIT', 'CREDIT'], 'DEBIT')}</div>
        <div class="a-field"><label class="a-label">Credit limit (₹, credit cards)</label><input class="a-input" id="ic-limit" type="number" min="0" value="100000" /></div>
      </div>`,
    foot: `<button class="a-btn secondary" data-cancel>Cancel</button><button class="a-btn" data-save>Issue card</button>`,
  });
  m.querySelector('[data-cancel]').onclick = closeModal;
  m.querySelector('[data-save]').onclick = async () => {
    const err = m.querySelector('#ic-err');
    const term = m.querySelector('#pu-user').value.trim();
    if (!term) { err.textContent = 'Enter a mobile number, customer ID or name.'; err.classList.remove('hidden'); return; }
    let user;
    try { user = await resolveUser(term); } catch (e) { err.textContent = e.message; err.classList.remove('hidden'); return; }
    const out = await run(() => api.post('/api/admin/cards', {
      user_id: user.id, kind: m.querySelector('#ic-kind').value,
      credit_limit: Number(m.querySelector('#ic-limit').value || 100000),
    }));
    if (out) { closeModal(); toast(`${out.message} for ${user.full_name} · ending ${out.last4}`, 'success', 4200); if (after) after(); }
  };
}

async function showCardTxns(cardId) {
  const res = await run(() => api.get(`/api/admin/cards/${cardId}/transactions`));
  if (!res) return;
  const m = openModal({
    title: `Card transactions — ${res.card.masked}`,
    wide: true,
    body: res.items.length ? tableHtml([
      { key: 'created_fmt', label: 'Date' },
      { key: 'merchant', label: 'Merchant', render: (r) => esc(r.merchant || '—') },
      { key: 'category', label: 'Category' },
      { key: 'amount', label: 'Amount', num: true, render: (r) => `<b>${money(r.amount)}</b>` },
      { key: 'status', label: 'Status', render: (r) => badge(r.status) },
    ], res.items) : empty('No card transactions', 'This card has not been used yet.'),
    foot: `<button class="a-btn secondary" data-close>Close</button>`,
  });
  m.querySelector('[data-close]').onclick = closeModal;
}

/* ================================ loans ================================ */
let loanState = { search: '', status: 'ALL', kind: 'ALL', page: 1 };

route('/loans', () => {
  crumb('Loans');
  setContent(`
    <div class="a-page-head">
      <div><h1>Loans</h1><div class="sub"> loan applications and active loans</div></div>
      <div class="a-actions">
        ${can('SUPER_ADMIN', 'ADMIN') ? `<button class="a-btn" id="btn-create">${icon('plus')} Create loan</button>` : ''}
        <button class="a-btn secondary" id="btn-export">${icon('down')} Export CSV</button>
      </div>
    </div>
    <div class="a-filterbar">
      <div class="a-field grow"><label class="a-label">Search</label>
        <input class="a-input" id="f-search" placeholder="Application no, name, customer ID or mobile" value="${esc(loanState.search)}" /></div>
      <div class="a-field"><label class="a-label">Status</label>${sel('f-status', ['ALL', 'PENDING', 'ACTIVE', 'REJECTED', 'PAID_OFF'], loanState.status)}</div>
      <div class="a-field"><label class="a-label">Kind</label>${sel('f-kind', ['ALL', 'PERSONAL', 'HOME', 'CAR'], loanState.kind)}</div>
      <button class="a-btn secondary" id="f-go">Apply</button>
    </div>
    <div class="a-stats" id="loan-stats"></div>
    <div class="a-card" id="table-card">${skeleton(8)}</div>`);

  const b = bind();
  const apply = () => {
    loanState.search = b.val('#f-search');
    loanState.status = b.val('#f-status');
    loanState.kind = b.val('#f-kind');
    loanState.page = 1;
    load();
  };
  b.one('#f-go', 'click', apply);
  b.one('#f-search', 'keydown', (e) => { if (e.key === 'Enter') apply(); });
  b.one('#btn-create', 'click', () => openCreateLoan(load));
  b.one('#btn-export', 'click', () => run(
    () => api.download(`/api/admin/reports/loan?format=csv&search=${encodeURIComponent(loanState.search)}&status=${loanState.status}`, 'imobile-loans.csv'),
    'Loan report exported (CSV)'
  ));

  async function load() {
    const card = document.querySelector('#table-card');
    if (!card) return;
    try {
      const res = await api.get(`/api/admin/loans?search=${encodeURIComponent(loanState.search)}&status=${loanState.status}&kind=${loanState.kind}&page=${loanState.page}&size=20`);
      if (!document.querySelector('#table-card')) return;
      document.querySelector('#loan-stats').innerHTML = `
        <div class="a-stat"><div class="s-label">Disbursed (active)</div><div class="s-value">${money(res.summary.disbursed, 0)}</div><div class="s-sub"> principal</div></div>
        <div class="a-stat r"><div class="s-label">Outstanding</div><div class="s-value">${money(res.summary.outstanding, 0)}</div><div class="s-sub">receivable</div></div>
        <div class="a-stat a"><div class="s-label">Pending review</div><div class="s-value">${num(res.status_counts.PENDING || 0)}</div><div class="s-sub">awaiting a decision</div></div>
        <div class="a-stat g"><div class="s-label">Active loans</div><div class="s-value">${num(res.status_counts.ACTIVE || 0)}</div><div class="s-sub">${num(res.total)} total</div></div>`;

      card.innerHTML = tableHtml([
        { key: 'application_no', label: 'Application', render: (r) => `<span class="mono">${esc(r.application_no)}</span>` },
        { key: 'owner', label: 'Owner', render: (r) => `<b>${esc(r.owner)}</b><div class="xsmall faint mono">${esc(r.customer_id)}</div>` },
        { key: 'kind', label: 'Kind' },
        { key: 'principal', label: 'Principal', num: true, render: (r) => money(r.principal) },
        { key: 'rate', label: 'Rate', num: true, render: (r) => `${r.rate}%` },
        { key: 'emi', label: 'EMI', num: true, render: (r) => `<b>${money(r.emi)}</b>` },
        { key: 'outstanding', label: 'Outstanding', num: true, render: (r) => money(r.outstanding) },
        { key: 'status', label: 'Status', render: (r) => badge(r.status) },
        { key: 'next_due_date', label: 'Next due', render: (r) => (r.next_due_date ? esc(fmtDate(r.next_due_date)) : '—') },
      ], res.items, (r) => `
        <button class="a-btn xs secondary" data-view="${r.id}">Details</button>
        ${can('SUPER_ADMIN', 'ADMIN') && r.status === 'PENDING' ? `
          <button class="a-btn xs success" data-approve="${r.id}">Approve</button>
          <button class="a-btn xs danger" data-reject="${r.id}">Reject</button>` : ''}`)
        + pagerHtml(res);
      bindPager((p) => { loanState.page = p; load(); });
      card.querySelectorAll('[data-view]').forEach((n) => n.onclick = () => showLoanModal(n.dataset.view));
      card.querySelectorAll('[data-approve]').forEach((n) => n.onclick = () => decide(n.dataset.approve, 'APPROVE', load));
      card.querySelectorAll('[data-reject]').forEach((n) => n.onclick = () => decide(n.dataset.reject, 'REJECT', load));
    } catch (e) {
      card.innerHTML = `<div class="a-notice err">${esc(e.message)}</div>`;
    }
  }
  load();
});

async function decide(id, decision, after) {
  const ok = await confirmDialog({
    title: decision === 'APPROVE' ? 'Approve loan?' : 'Reject loan?',
    body: 'The decision is audit-logged and pushed to the customer app immediately.',
    confirmText: decision === 'APPROVE' ? 'Approve' : 'Reject', danger: decision === 'REJECT',
  });
  if (!ok) return;
  const out = await run(() => api.patch(`/api/admin/loans/${id}`, { decision }));
  if (out) after();
}

async function showLoanModal(id) {
  const res = await run(() => api.get(`/api/admin/loans/${id}`));
  if (!res) return;
  const l = res.loan;
  const kv = (k, v) => `<div class="a-kv"><span class="k">${esc(k)}</span><span class="v">${v}</span></div>`;
  const m = openModal({
    title: `Loan — ${l.application_no}`,
    wide: true,
    body: `
      <div class="a-grid2">
        <div class="a-card a-card-pad" style="border:none">
          <h3 style="margin:0 0 8px">Application</h3>
          ${kv('Application no', `<span class="mono">${esc(l.application_no)}</span>`)}
          ${kv('Customer', `${esc(res.customer.full_name)} <span class="mono">(${esc(res.customer.customer_id)})</span>`)}
          ${kv('Kind', esc(l.kind))}
          ${kv('Status', badge(l.status))}
          ${kv('Principal', money(l.principal))}
          ${kv('Rate', `${l.rate}%`)}
          ${kv('Tenure', `${l.tenure_months} months`)}
          ${kv('EMI', `<b>${money(l.emi)}</b>`)}
        </div>
        <div class="a-card a-card-pad" style="border:none">
          <h3 style="margin:0 0 8px">Position</h3>
          ${kv('Outstanding', money(l.outstanding))}
          ${kv('EMIs paid', num(l.emis_paid))}
          ${kv('Tenure left', l.tenure_left != null ? `${l.tenure_left} months` : '—')}
          ${kv('Next due', l.next_due_date ? fmtDate(l.next_due_date) : '—')}
          ${kv('Applied', fmtDate(l.applied_at))}
          ${kv('Decided', l.decided_at ? fmtDate(l.decided_at) : 'Not decided')}
        </div>
      </div>
      <div class="a-card" style="margin-top:12px">
        <div class="a-card-head"><h3>Recent EMI transactions</h3></div>
        ${res.emi_history.length ? tableHtml([
          { key: 'ref', label: 'Reference', render: (r) => `<span class="mono">${esc(r.ref)}</span>` },
          { key: 'created_fmt', label: 'Date' },
          { key: 'amount', label: 'Amount', num: true, render: (r) => money(r.amount) },
          { key: 'status', label: 'Status', render: (r) => badge(r.status) },
        ], res.emi_history) : empty('No EMI payments yet', 'EMIs appear here once due dates pass in the.')}
      </div>
      <div class="a-hint" style="margin-top:8px">${esc(res.note)}</div>`,
    foot: `<button class="a-btn secondary" data-close>Close</button>`,
  });
  m.querySelector('[data-close]').onclick = closeModal;
}

function openCreateLoan(after) {
  const m = openModal({
    title: 'Create loan',
    body: `<div class="a-notice warn"> loan only — no lender, no disbursal, no credit bureau.</div>
      <div id="lc-err" class="a-err-text hidden"></div>
      ${USER_FIELD}
      <div class="a-form-grid">
        <div class="a-field"><label class="a-label">Loan type</label>${sel('lc-kind', ['PERSONAL', 'HOME', 'CAR'], 'PERSONAL')}</div>
        <div class="a-field"><label class="a-label">Principal (₹)</label><input class="a-input" id="lc-principal" type="number" min="1000" value="200000" /></div>
        <div class="a-field"><label class="a-label">Tenure (months)</label><input class="a-input" id="lc-tenure" type="number" min="6" value="60" /></div>
        <div class="a-field"><label class="a-label">Initial status</label>${sel('lc-status', ['PENDING', 'ACTIVE'], 'PENDING')}</div>
      </div>`,
    foot: `<button class="a-btn secondary" data-cancel>Cancel</button><button class="a-btn" data-save>Create loan</button>`,
  });
  m.querySelector('[data-cancel]').onclick = closeModal;
  m.querySelector('[data-save]').onclick = async () => {
    const err = m.querySelector('#lc-err');
    const term = m.querySelector('#pu-user').value.trim();
    if (!term) { err.textContent = 'Enter a mobile number, customer ID or name.'; err.classList.remove('hidden'); return; }
    let user;
    try { user = await resolveUser(term); } catch (e) { err.textContent = e.message; err.classList.remove('hidden'); return; }
    const out = await run(() => api.post('/api/admin/loans', {
      user_id: user.id, kind: m.querySelector('#lc-kind').value,
      principal: Number(m.querySelector('#lc-principal').value),
      tenure_months: Number(m.querySelector('#lc-tenure').value),
      status: m.querySelector('#lc-status').value,
    }));
    if (out) { closeModal(); toast(`${out.application_no} created for ${user.full_name} · EMI ${money(out.emi)}`, 'success', 4500); if (after) after(); }
  };
}

/* ================================ deposits ================================ */
let depState = { search: '', kind: 'ALL', status: 'ALL', page: 1 };

route('/deposits', () => {
  crumb('Deposits');
  setContent(`
    <div class="a-page-head">
      <div><h1>Deposits</h1><div class="sub">Fixed and recurring deposits (indicative rates and maturities)</div></div>
      <div class="a-actions">
        ${can('SUPER_ADMIN', 'ADMIN') ? `<button class="a-btn" id="btn-create">${icon('plus')} Create deposit</button>` : ''}
        <button class="a-btn secondary" id="btn-export">${icon('down')} Export CSV</button>
      </div>
    </div>
    <div class="a-filterbar">
      <div class="a-field grow"><label class="a-label">Search</label>
        <input class="a-input" id="f-search" placeholder="Deposit no, name, customer ID or mobile" value="${esc(depState.search)}" /></div>
      <div class="a-field"><label class="a-label">Kind</label>${sel('f-kind', ['ALL', 'FD', 'RD'], depState.kind)}</div>
      <div class="a-field"><label class="a-label">Status</label>${sel('f-status', ['ALL', 'ACTIVE', 'MATURED', 'CLOSED'], depState.status)}</div>
      <button class="a-btn secondary" id="f-go">Apply</button>
    </div>
    <div class="a-stats" id="dep-stats"></div>
    <div class="a-card" id="table-card">${skeleton(8)}</div>`);

  const b = bind();
  const apply = () => {
    depState.search = b.val('#f-search');
    depState.kind = b.val('#f-kind');
    depState.status = b.val('#f-status');
    depState.page = 1;
    load();
  };
  b.one('#f-go', 'click', apply);
  b.one('#f-search', 'keydown', (e) => { if (e.key === 'Enter') apply(); });
  b.one('#btn-create', 'click', () => openCreateDeposit(load));
  b.one('#btn-export', 'click', () => run(
    () => api.download(`/api/admin/reports/deposit?format=csv&search=${encodeURIComponent(depState.search)}&status=${depState.status}`, 'imobile-deposits.csv'),
    'Deposit report exported (CSV)'
  ));

  async function load() {
    const card = document.querySelector('#table-card');
    if (!card) return;
    try {
      const res = await api.get(`/api/admin/deposits?search=${encodeURIComponent(depState.search)}&kind=${depState.kind}&status=${depState.status}&page=${depState.page}&size=20`);
      if (!document.querySelector('#table-card')) return;
      document.querySelector('#dep-stats').innerHTML = `
        <div class="a-stat"><div class="s-label">Active FD principal</div><div class="s-value">${money(res.summary.fd_principal, 0)}</div><div class="s-sub">fixed deposits</div></div>
        <div class="a-stat g"><div class="s-label">Active RD principal</div><div class="s-value">${money(res.summary.rd_principal, 0)}</div><div class="s-sub">recurring deposits</div></div>
        <div class="a-stat p"><div class="s-label">Maturity value</div><div class="s-value">${money(res.summary.maturity_value, 0)}</div><div class="s-sub">projected,</div></div>
        <div class="a-stat a"><div class="s-label">Matched</div><div class="s-value">${num(res.total)}</div><div class="s-sub">current filter</div></div>`;

      card.innerHTML = tableHtml([
        { key: 'dep_no', label: 'Deposit', render: (r) => `<span class="mono">${esc(r.dep_no)}</span>` },
        { key: 'owner', label: 'Owner', render: (r) => `<b>${esc(r.owner)}</b><div class="xsmall faint mono">${esc(r.customer_id)}</div>` },
        { key: 'kind', label: 'Kind' },
        { key: 'principal', label: 'Principal', num: true, render: (r) => money(r.principal) },
        { key: 'rate', label: 'Rate', num: true, render: (r) => `${r.rate}%` },
        { key: 'tenure_months', label: 'Tenure', num: true, render: (r) => `${r.tenure_months}m` },
        { key: 'maturity_date', label: 'Maturity', render: (r) => `${esc(fmtDate(r.maturity_date))}<div class="xsmall faint">${r.days_to_maturity > 0 ? `in ${r.days_to_maturity} days` : 'due'}</div>` },
        { key: 'maturity_amount', label: 'Maturity amount', num: true, render: (r) => `<b>${money(r.maturity_amount)}</b>` },
        { key: 'status', label: 'Status', render: (r) => badge(r.status) },
      ], res.items, (r) => can('SUPER_ADMIN', 'ADMIN')
        ? `<button class="a-btn xs secondary" data-edit="${r.id}">Edit</button>`
        : '')
        + pagerHtml(res);
      bindPager((p) => { depState.page = p; load(); });
      card.querySelectorAll('[data-edit]').forEach((n) => n.onclick = () => {
        const d = res.items.find((x) => String(x.id) === n.dataset.edit);
        openEditDeposit(d, load);
      });
    } catch (e) {
      card.innerHTML = `<div class="a-notice err">${esc(e.message)}</div>`;
    }
  }
  load();
});

function openEditDeposit(d, after) {
  const m = openModal({
    title: `Edit deposit — ${d.dep_no}`,
    body: `<div class="a-notice info">Revalues interest only — principal is never changed.</div>
      <div id="ed-err" class="a-err-text hidden"></div>
      <div class="a-form-grid">
        <div class="a-field"><label class="a-label">Interest rate (%)</label><input class="a-input" id="ed-rate" type="number" step="0.05" value="${d.rate}" /></div>
        <div class="a-field"><label class="a-label">Tenure (months)</label><input class="a-input" id="ed-months" type="number" min="1" value="${d.tenure_months}" /></div>
        <div class="a-field"><label class="a-label">Status</label>${sel('ed-status', ['ACTIVE', 'MATURED', 'CLOSED'], d.status)}</div>
      </div>
      <div class="a-kv"><span class="k">Principal</span><span class="v">${money(d.principal)}</span></div>`,
    foot: `<button class="a-btn secondary" data-cancel>Cancel</button><button class="a-btn" data-save>Save</button>`,
  });
  m.querySelector('[data-cancel]').onclick = closeModal;
  m.querySelector('[data-save]').onclick = async () => {
    const out = await run(() => api.patch(`/api/admin/deposits/${d.id}`, {
      rate: Number(m.querySelector('#ed-rate').value),
      tenure_months: Number(m.querySelector('#ed-months').value),
      status: m.querySelector('#ed-status').value,
    }));
    if (out) { closeModal(); toast(`${out.message} · maturity ${money(out.maturity_amount)}`, 'success', 4200); if (after) after(); }
  };
}

function openCreateDeposit(after) {
  const m = openModal({
    title: 'Create deposit',
    body: `<div class="a-notice warn">Deposit booking — rates are indicative values; no deposit insurance or bank is involved.</div>
      <div id="dc-err" class="a-err-text hidden"></div>
      ${USER_FIELD}
      <div class="a-form-grid">
        <div class="a-field"><label class="a-label">Type</label>${sel('dc-kind', ['FD', 'RD'], 'FD')}</div>
        <div class="a-field"><label class="a-label">Principal (₹)</label><input class="a-input" id="dc-principal" type="number" min="1000" value="100000" /></div>
        <div class="a-field"><label class="a-label">Tenure (months)</label><input class="a-input" id="dc-tenure" type="number" min="6" value="12" /></div>
        <div class="a-field"><label class="a-label">Interest rate (%)</label><input class="a-input" id="dc-rate" type="number" step="0.05" value="7.1" /></div>
      </div>`,
    foot: `<button class="a-btn secondary" data-cancel>Cancel</button><button class="a-btn" data-save>Create deposit</button>`,
  });
  m.querySelector('[data-cancel]').onclick = closeModal;
  m.querySelector('[data-save]').onclick = async () => {
    const err = m.querySelector('#dc-err');
    const term = m.querySelector('#pu-user').value.trim();
    if (!term) { err.textContent = 'Enter a mobile number, customer ID or name.'; err.classList.remove('hidden'); return; }
    let user;
    try { user = await resolveUser(term); } catch (e) { err.textContent = e.message; err.classList.remove('hidden'); return; }
    const out = await run(() => api.post('/api/admin/deposits', {
      user_id: user.id, kind: m.querySelector('#dc-kind').value,
      principal: Number(m.querySelector('#dc-principal').value),
      tenure_months: Number(m.querySelector('#dc-tenure').value),
      rate: Number(m.querySelector('#dc-rate').value),
    }));
    if (out) { closeModal(); toast(`${out.dep_no} created for ${user.full_name}`, 'success'); if (after) after(); }
  };
}

/* ================================ investments ================================ */
let invState = { search: '', page: 1 };

route('/investments', () => {
  crumb('Investments');
  setContent(`
    <div class="a-page-head">
      <div><h1>Investments</h1><div class="sub"> mutual funds, stocks and bonds held by customers</div></div>
    </div>
    <div class="a-filterbar">
      <div class="a-field grow"><label class="a-label">Search</label>
        <input class="a-input" id="f-search" placeholder="Fund name, category or customer" value="${esc(invState.search)}" /></div>
      <button class="a-btn secondary" id="f-go">Apply</button>
    </div>
    <div class="a-stats" id="inv-stats"></div>
    <div class="a-card" id="table-card">${skeleton(8)}</div>`);

  const b = bind();
  const apply = () => { invState.search = b.val('#f-search'); invState.page = 1; load(); };
  b.one('#f-go', 'click', apply);
  b.one('#f-search', 'keydown', (e) => { if (e.key === 'Enter') apply(); });

  async function load() {
    const card = document.querySelector('#table-card');
    if (!card) return;
    try {
      const res = await api.get(`/api/admin/investments?search=${encodeURIComponent(invState.search)}&page=${invState.page}&size=20`);
      if (!document.querySelector('#table-card')) return;
      const gain = res.portfolio.value - res.portfolio.invested;
      const pct = res.portfolio.invested ? ((gain / res.portfolio.invested) * 100).toFixed(2) : '0.00';
      document.querySelector('#inv-stats').innerHTML = `
        <div class="a-stat"><div class="s-label">Total invested</div><div class="s-value">${money(res.portfolio.invested, 0)}</div><div class="s-sub">portfolio</div></div>
        <div class="a-stat g"><div class="s-label">Current value</div><div class="s-value">${money(res.portfolio.value, 0)}</div><div class="s-sub">${gain >= 0 ? '+' : ''}${pct}% </div></div>
        <div class="a-stat a"><div class="s-label">Matched holdings</div><div class="s-value">${num(res.total)}</div><div class="s-sub">current filter</div></div>`;

      card.innerHTML = tableHtml([
        { key: 'name', label: 'Instrument', render: (r) => `<b>${esc(r.name)}</b><div class="xsmall faint">${esc(r.category)} · ${esc(r.folio)}</div>` },
        { key: 'owner', label: 'Owner', render: (r) => `<b>${esc(r.owner)}</b><div class="xsmall faint mono">${esc(r.customer_id)}</div>` },
        { key: 'units', label: 'Units', num: true, render: (r) => num(r.units) },
        { key: 'nav', label: 'NAV', num: true, render: (r) => money(r.nav) },
        { key: 'invested', label: 'Invested', num: true, render: (r) => money(r.invested) },
        { key: 'current_value', label: 'Current value', num: true, render: (r) => `<b>${money(r.current_value)}</b>` },
        { key: 'gain', label: 'P&L', num: true, render: (r) => `<b style="color:${r.gain >= 0 ? '#0f9d58' : '#d93025'}">${r.gain >= 0 ? '+' : ''}${money(r.gain)}</b>` },
      ], res.items) + pagerHtml(res);
      bindPager((p) => { invState.page = p; load(); });
    } catch (e) {
      card.innerHTML = `<div class="a-notice err">${esc(e.message)}</div>`;
    }
  }
  load();
});

/* ================================ insurance ================================ */
let insState = { search: '', page: 1 };

route('/insurance', () => {
  crumb('Insurance');
  setContent(`
    <div class="a-page-head">
      <div><h1>Insurance</h1><div class="sub">Policies, premiums and renewals</div></div>
    </div>
    <div class="a-filterbar">
      <div class="a-field grow"><label class="a-label">Search</label>
        <input class="a-input" id="f-search" placeholder="Policy number, kind or customer" value="${esc(insState.search)}" /></div>
      <button class="a-btn secondary" id="f-go">Apply</button>
    </div>
    <div class="a-stats" id="ins-stats"></div>
    <div class="a-card" id="table-card">${skeleton(8)}</div>`);

  const b = bind();
  const apply = () => { insState.search = b.val('#f-search'); insState.page = 1; load(); };
  b.one('#f-go', 'click', apply);
  b.one('#f-search', 'keydown', (e) => { if (e.key === 'Enter') apply(); });

  async function load() {
    const card = document.querySelector('#table-card');
    if (!card) return;
    try {
      const res = await api.get(`/api/admin/insurance?search=${encodeURIComponent(insState.search)}&page=${insState.page}&size=20`);
      if (!document.querySelector('#table-card')) return;
      document.querySelector('#ins-stats').innerHTML = `
        <div class="a-stat"><div class="s-label">Policies</div><div class="s-value">${num(res.summary.policies)}</div><div class="s-sub">covers</div></div>
        <div class="a-stat g"><div class="s-label">Total coverage</div><div class="s-value">${money(res.summary.coverage, 0)}</div><div class="s-sub">total sum insured</div></div>
        <div class="a-stat a"><div class="s-label">Premium due ≤ 30 days</div><div class="s-value">${money(res.summary.premium_due, 0)}</div><div class="s-sub">renewal reminder window</div></div>`;

      card.innerHTML = tableHtml([
        { key: 'policy_no', label: 'Policy', render: (r) => `<span class="mono">${esc(r.policy_no)}</span>` },
        { key: 'owner', label: 'Owner', render: (r) => `<b>${esc(r.owner)}</b><div class="xsmall faint mono">${esc(r.customer_id)}</div>` },
        { key: 'kind', label: 'Kind' },
        { key: 'provider', label: 'Provider' },
        { key: 'coverage', label: 'Coverage', num: true, render: (r) => money(r.coverage, 0) },
        { key: 'premium', label: 'Premium', num: true, render: (r) => money(r.premium) },
        { key: 'premium_due_fmt', label: 'Premium due' },
        { key: 'status', label: 'Status', render: (r) => (r.status === 'LAPSING' ? '<span class="a-badge amber">LAPSING</span>' : badge(r.status)) },
      ], res.items) + pagerHtml(res);
      bindPager((p) => { insState.page = p; load(); });
    } catch (e) {
      card.innerHTML = `<div class="a-notice err">${esc(e.message)}</div>`;
    }
  }
  load();
});

/* ================================ rewards ================================ */
let rewState = { search: '', page: 1 };

route('/rewards', () => {
  crumb('Rewards');
  setContent(`
    <div class="a-page-head">
      <div><h1>Rewards</h1><div class="sub">Loyalty points — 1 point ≈ ₹1 while redeeming in-app</div></div>
      <div class="a-actions">
        ${can('SUPER_ADMIN', 'ADMIN') ? `<button class="a-btn" id="btn-adjust">${icon('edit', 14)} Adjust points</button>` : ''}
      </div>
    </div>
    <div class="a-filterbar">
      <div class="a-field grow"><label class="a-label">Search</label>
        <input class="a-input" id="f-search" placeholder="Name, customer ID or mobile" value="${esc(rewState.search)}" /></div>
      <button class="a-btn secondary" id="f-go">Apply</button>
    </div>
    <div class="a-stats" id="rew-stats"></div>
    <div class="a-grid2" style="margin-top:14px">
      <div class="a-card" id="table-card">${skeleton(8)}</div>
      <div class="a-card" id="ledger-card">${skeleton(6)}</div>
    </div>`);

  const b = bind();
  const apply = () => { rewState.search = b.val('#f-search'); rewState.page = 1; load(); };
  b.one('#f-go', 'click', apply);
  b.one('#f-search', 'keydown', (e) => { if (e.key === 'Enter') apply(); });
  b.one('#btn-adjust', 'click', () => openAdjust(null, load));

  async function load() {
    const card = document.querySelector('#table-card');
    if (!card) return;
    try {
      const res = await api.get(`/api/admin/rewards?search=${encodeURIComponent(rewState.search)}&page=${rewState.page}&size=20`);
      if (!document.querySelector('#table-card')) return;
      document.querySelector('#rew-stats').innerHTML = `
        <div class="a-stat"><div class="s-label">Points in circulation</div><div class="s-value">${num(res.summary.total_points)}</div><div class="s-sub">across ${num(res.total)} holders matched</div></div>
        <div class="a-stat g"><div class="s-label">Top holder</div><div class="s-value" style="font-size:18px">${esc(res.items[0] ? res.items[0].full_name : '—')}</div>
          <div class="s-sub">${res.items[0] ? num(res.items[0].points) : 0} points</div></div>`;

      card.innerHTML = `<div class="a-card-head"><h3>Point holders</h3></div>` + tableHtml([
        { key: 'full_name', label: 'Customer', render: (r) => `<b>${esc(r.full_name)}</b><div class="xsmall faint mono">${esc(r.customer_id)}</div>` },
        { key: 'mobile', label: 'Mobile', render: (r) => `<span class="mono">${esc(r.mobile)}</span>` },
        { key: 'points', label: 'Points', num: true, render: (r) => `<b>${num(r.points)}</b>` },
      ], res.items, (r) => can('SUPER_ADMIN', 'ADMIN')
        ? `<button class="a-btn xs secondary" data-adj="${r.id}">Adjust</button>` : '')
        + pagerHtml(res);
      bindPager((p) => { rewState.page = p; load(); });
      card.querySelectorAll('[data-adj]').forEach((n) => n.onclick = () => openAdjust(Number(n.dataset.adj), load));

      const lc = document.querySelector('#ledger-card');
      if (lc) {
        lc.innerHTML = `<div class="a-card-head"><h3>Recent point movements</h3></div>` + tableHtml([
          { key: 'created_fmt', label: 'When' },
          { key: 'full_name', label: 'Customer' },
          { key: 'delta', label: 'Delta', num: true, render: (r) => `<b style="color:${r.delta >= 0 ? '#0f9d58' : '#d93025'}">${r.delta >= 0 ? '+' : ''}${num(r.delta)}</b>` },
          { key: 'type', label: 'Type', render: (r) => `<span class="a-badge ${r.type === 'EARN' ? 'green' : 'blue'}">${esc(r.type)}</span>` },
          { key: 'note', label: 'Note', render: (r) => `<span title="${esc(r.note)}">${esc(String(r.note).slice(0, 42))}${String(r.note).length > 42 ? '…' : ''}</span>` },
        ], res.ledger);
      }
    } catch (e) {
      card.innerHTML = `<div class="a-notice err">${esc(e.message)}</div>`;
    }
  }
  load();
});

function openAdjust(presetUserId, after) {
  const m = openModal({
    title: 'Adjust reward points',
    body: `<div class="a-notice warn">Points are and audit-logged. Negative values deduct (redeem).</div>
      <div id="ra-err" class="a-err-text hidden"></div>
      ${presetUserId ? '<div class="a-field"><label class="a-label">Customer</label><input class="a-input" value="Selected from the list" disabled /></div>' : USER_FIELD}
      <div class="a-form-grid">
        <div class="a-field"><label class="a-label">Points delta *</label><input class="a-input" id="ra-points" type="number" placeholder="e.g. 500 or -200" /></div>
        <div class="a-field"><label class="a-label">Reason (audit)</label><input class="a-input" id="ra-reason" placeholder="e.g. Service recovery goodwill" /></div>
      </div>
      <input type="hidden" id="ra-uid" value="${presetUserId || ''}" />`,
    foot: `<button class="a-btn secondary" data-cancel>Cancel</button><button class="a-btn" data-save>Apply</button>`,
  });
  m.querySelector('[data-cancel]').onclick = closeModal;
  m.querySelector('[data-save]').onclick = async () => {
    const err = m.querySelector('#ra-err');
    const delta = Math.round(Number(m.querySelector('#ra-points').value));
    if (!delta || Number.isNaN(delta)) { err.textContent = 'Enter a non-zero points value.'; err.classList.remove('hidden'); return; }
    let userId = m.querySelector('#ra-uid').value;
    if (!userId) {
      const term = m.querySelector('#pu-user').value.trim();
      if (!term) { err.textContent = 'Enter a mobile number, customer ID or name.'; err.classList.remove('hidden'); return; }
      try { userId = (await resolveUser(term)).id; } catch (e) { err.textContent = e.message; err.classList.remove('hidden'); return; }
    }
    const out = await run(() => api.post('/api/admin/rewards/adjust', {
      user_id: userId, points: delta,
      reason: m.querySelector('#ra-reason').value.trim() || 'Admin adjustment',
    }));
    if (out) { closeModal(); toast(`${out.message} · new balance ${num(out.new_balance)}`, 'success', 4000); if (after) after(); }
  };
}
