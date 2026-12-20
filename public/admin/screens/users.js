/** iMobile - admin: customer user management. */
import {
  route, api, setContent, crumb, icon, money, num, esc, fmtDate, fmtDateTime, badge, navigate,
  tableHtml, pagerHtml, bindPager, skeleton, empty, can, bind, openModal, closeModal, run,
  confirmDialog, toast, qs, currentPath, renderRoute,
} from '../core.js';

const STATUS_FILTERS = ['ALL', 'ACTIVE', 'SUSPENDED', 'LOCKED'];
let state = { search: '', status: 'ALL', page: 1 };

/* ================================ list ================================ */
route('/users', (params, query) => {
  crumb('Users');
  setContent(`
    <div class="a-page-head">
      <div><h1>Customers</h1><div class="sub">Customer accounts, profiles and status</div></div>
      <div class="a-actions">
        ${can('SUPER_ADMIN', 'ADMIN') ? `<button class="a-btn" id="btn-create">${icon('plus')} Create user</button>` : ''}
        <button class="a-btn secondary" id="btn-export">${icon('down')} Export CSV</button>
      </div>
    </div>
    <div class="a-filterbar">
      <div class="a-field grow"><label class="a-label">Search</label>
        <input class="a-input" id="f-search" placeholder="Name, mobile, email or customer ID" value="${esc(state.search)}" /></div>
      <div class="a-field"><label class="a-label">Status</label>
        <select class="a-select" id="f-status">${STATUS_FILTERS.map((s) => `<option ${s === state.status ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
      <button class="a-btn secondary" id="f-go">Apply</button>
    </div>
    <div class="a-stats" id="status-stats"></div>
    <div class="a-card" id="table-card">${skeleton(8)}</div>`);

  const b = bind();
  b.one('#btn-create', 'click', () => openCreateUser());
  b.one('#btn-export', 'click', () => run(
    () => api.download(`/api/admin/reports/customer?format=csv&search=${encodeURIComponent(state.search)}&status=${state.status}`, 'customers.csv'),
    'Customer report exported (CSV)'
  ));
  b.one('#f-go', 'click', () => { state.search = b.val('#f-search'); state.status = b.val('#f-status'); state.page = 1; load(); });
  b.one('#f-search', 'keydown', (e) => { if (e.key === 'Enter') { state.search = b.val('#f-search'); state.page = 1; load(); } });

  async function load() {
    const card = document.querySelector('#table-card');
    try {
      const res = await api.get(`/api/admin/users?search=${encodeURIComponent(state.search)}&status=${state.status}&page=${state.page}&size=20`);
      document.querySelector('#status-stats').innerHTML = ['ACTIVE', 'SUSPENDED', 'LOCKED'].map((s, i) => `
        <div class="a-stat ${i === 0 ? 'g' : i === 1 ? 'r' : 'a'}">
          <div class="s-label">${s}</div><div class="s-value">${num(res.status_counts[s] || 0)}</div>
          <div class="s-sub">${s === 'ACTIVE' ? 'can sign in to the app' : 'blocked from customer login'}</div></div>`).join('')
        + `<div class="a-stat"><div class="s-label">Matched</div><div class="s-value">${num(res.total)}</div><div class="s-sub">current filter</div></div>`;

      const cols = [
        { key: 'customer_id', label: 'Customer ID', render: (r) => `<span class="mono">${esc(r.customer_id)}</span>` },
        { key: 'full_name', label: 'Name', render: (r) => `<b>${esc(r.full_name)}</b><div class="xsmall faint">${esc(r.city || '')}</div>` },
        { key: 'mobile', label: 'Mobile', render: (r) => `<span class="mono">${esc(r.mobile)}</span>` },
        { key: 'email', label: 'Email', render: (r) => esc(r.email || '—') },
        { key: 'status', label: 'Status', render: (r) => badge(r.status) },
        { key: 'primary_account', label: 'Primary account', render: (r) => r.primary_account ? `<span class="mono">${esc(r.primary_account)}</span>` : '—' },
        { key: 'balance', label: 'Balance', num: true, render: (r) => `<b>${money(r.balance)}</b>` },
        { key: 'reward_points', label: 'Points', num: true, render: (r) => num(r.reward_points) },
        { key: 'created_fmt', label: 'Joined', render: (r) => esc(r.created_fmt) },
      ];
      const actions = (r) => `
        <button class="a-btn xs secondary" data-view="${r.id}">${icon('eye', 13)} View</button>
        ${can('SUPER_ADMIN', 'ADMIN') ? `<button class="a-btn xs ${r.status === 'ACTIVE' ? 'danger' : 'success'}" data-toggle="${r.id}" data-next="${r.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE'}">
          ${r.status === 'ACTIVE' ? 'Suspend' : 'Activate'}</button>` : ''}`;

      card.innerHTML = tableHtml(cols, res.items, actions) + pagerHtml(res);
      bindPager((p) => { state.page = p; load(); });
      card.querySelectorAll('[data-view]').forEach((n) => n.onclick = () => navigate(`/users/${n.dataset.view}`));
      card.querySelectorAll('[data-toggle]').forEach((n) => n.onclick = async () => {
        const next = n.dataset.next;
        const ok = await confirmDialog({
          title: `${next === 'SUSPENDED' ? 'Suspend' : 'Activate'} customer?`,
          body: next === 'SUSPENDED'
            ? 'The customer will be signed out and blocked from the customer app until reactivated. Action is audit-logged.'
            : 'The customer will be able to sign in again. Action is audit-logged.',
          confirmText: next === 'SUSPENDED' ? 'Suspend' : 'Activate',
          danger: next === 'SUSPENDED',
        });
        if (!ok) return;
        const out = await run(() => api.post(`/api/admin/users/${n.dataset.toggle}/status`, { status: next, reason: `From user list (${next})` }));
        if (out) load();
      });
    } catch (e) {
      card.innerHTML = `<div class="a-notice err">${esc(e.message)}</div>`;
    }
  }
  load();

  if (query && query.create === '1') openCreateUser();
});

/* ================================ create ================================ */
function openCreateUser() {
  const m = openModal({
    title: 'Create customer',
    wide: true,
    body: `
      <div class="a-notice info">Creates a customer, a savings account and a customer ID.</div>
      <div id="cu-err" class="a-err-text hidden"></div>
      <div class="a-form-grid">
        <div class="a-field"><label class="a-label">Full name *</label><input class="a-input" id="cu-name" placeholder="e.g. Aarti Rao" /></div>
        <div class="a-field"><label class="a-label">Mobile *</label><input class="a-input" id="cu-mobile" maxlength="10" placeholder="10-digit mobile number" /></div>
        <div class="a-field"><label class="a-label">Email</label><input class="a-input" id="cu-email" placeholder="name@imobile.local" /></div>
        <div class="a-field"><label class="a-label">Date of birth</label><input class="a-input" id="cu-dob" type="date" /></div>
        <div class="a-field"><label class="a-label">Account type</label>
          <select class="a-select" id="cu-type"><option value="SAVINGS">Savings</option><option value="CURRENT">Current</option></select></div>
        <div class="a-field"><label class="a-label">Initial balance (₹)</label><input class="a-input" id="cu-balance" type="number" min="0" value="10000" /></div>
        <div class="a-field"><label class="a-label">Login PIN (4 digits)</label><input class="a-input" id="cu-pin" maxlength="4" value="1234" /></div>
        <div class="a-field"><label class="a-label">City</label><input class="a-input" id="cu-city" placeholder="City" /></div>
      </div>
      <div class="a-field"><label class="a-label">Address</label><input class="a-input" id="cu-addr" placeholder="Address" /></div>`,
    foot: `<button class="a-btn secondary" data-cancel>Cancel</button><button class="a-btn" data-save>Create customer</button>`,
  });
  m.querySelector('[data-cancel]').onclick = () => { closeModal(); if (currentPath().includes('create')) navigate('/users'); };
  m.querySelector('[data-save]').onclick = async () => {
    const err = m.querySelector('#cu-err');
    const payload = {
      full_name: m.querySelector('#cu-name').value.trim(),
      mobile: m.querySelector('#cu-mobile').value.trim(),
      email: m.querySelector('#cu-email').value.trim() || undefined,
      dob: m.querySelector('#cu-dob').value || undefined,
      account_type: m.querySelector('#cu-type').value,
      initial_balance: Number(m.querySelector('#cu-balance').value || 0),
      pin: m.querySelector('#cu-pin').value.trim(),
      city: m.querySelector('#cu-city').value.trim() || undefined,
      address: m.querySelector('#cu-addr').value.trim() || undefined,
    };
    const out = await run(() => api.post('/api/admin/users', payload));
    if (!out) { err.textContent = 'Check the highlighted fields and try again.'; err.classList.remove('hidden'); return; }
    closeModal();
    openModal({
      title: 'Customer created',
      body: `<div class="a-notice ok">${esc(out.message)}</div>
        <div class="a-kv"><span class="k">Customer ID</span><span class="v mono">${esc(out.customer_id)}</span></div>
        <div class="a-kv"><span class="k">Account number</span><span class="v mono">${esc(out.account_no)}</span></div>
        <div class="a-kv"><span class="k">Customer profile</span><span class="v">created automatically</span></div>`,
      foot: `<button class="a-btn secondary" data-close>Close</button><button class="a-btn" data-open>Open customer</button>`,
    });
    const mm = document.querySelector('.a-modal');
    mm.querySelector('[data-close]').onclick = () => { closeModal(); renderRoute(); };
    mm.querySelector('[data-open]').onclick = () => { closeModal(); navigate(`/users/${out.user_id}`); };
  };
}

/* ================================ detail ================================ */
route('/users/:id', ({ id }) => {
  crumb('Users / Detail');
  setContent(skeleton(6));

  const TABS = ['overview', 'accounts', 'cards', 'loans', 'deposits', 'transactions', 'logins', 'tickets'];
  let tab = 'overview';

  async function load() {
    const d = await api.get(`/api/admin/users/${id}`);
    const u = d.user;
    const render = () => {
      setContent(`
        <div class="a-page-head">
          <div>
            <button class="a-btn xs ghost" id="back">← Back to users</button>
            <h1 style="margin-top:6px">${esc(u.full_name)} ${badge(u.status)}</h1>
            <div class="sub"><span class="mono">${esc(u.customer_id)}</span> · ${esc(u.mobile)} · ${esc(u.email || 'no email')} · joined ${esc(u.created_fmt)}</div>
          </div>
          <div class="a-actions">
            ${can('SUPER_ADMIN', 'ADMIN') ? `
              <button class="a-btn secondary" id="act-edit">${icon('edit', 14)} Edit</button>
              <button class="a-btn secondary" id="act-pin">Reset PIN</button>
              <button class="a-btn ${u.status === 'ACTIVE' ? 'danger' : 'success'}" id="act-status">
                ${u.status === 'ACTIVE' ? 'Suspend' : 'Activate'}</button>` : ''}
          </div>
        </div>

        <div class="a-stats">
          <div class="a-stat"><div class="s-label">Total balance</div><div class="s-value">${money(d.totals.balance)}</div>
            <div class="s-sub">${d.accounts.length} account(s)</div></div>
          <div class="a-stat g"><div class="s-label">Transactions</div><div class="s-value">${num(d.totals.transactions)}</div>
            <div class="s-sub">lifetime activity</div></div>
          <div class="a-stat p"><div class="s-label">Reward points</div><div class="s-value">${num(d.rewards.points)}</div>
            <div class="s-sub">points</div></div>
          <div class="a-stat a"><div class="s-label">UPI ID</div><div class="s-value" style="font-size:17px">${esc(u.upi_id || '—')}</div>
            <div class="s-sub">UPI alias</div></div>
        </div>

        <div class="a-tabs" id="tabs">
          ${TABS.map((t) => `<button data-tab="${t}" class="${t === tab ? 'active' : ''}">${t[0].toUpperCase() + t.slice(1)}</button>`).join('')}
        </div>
        <div id="tab-body">${skeleton(4)}</div>`);

      const b = bind();
      b.one('#back', 'click', () => navigate('/users'));
      b.on('#tabs button', 'click', (e) => { tab = e.currentTarget.dataset.tab; render(); });
      if (can('SUPER_ADMIN', 'ADMIN')) {
        b.one('#act-edit', 'click', () => editUser(u, render));
        b.one('#act-pin', 'click', async () => {
          const ok = await confirmDialog({
            title: 'Reset PIN?',
            body: 'Sets the customer PIN back to a value you choose (default 1234) and signs out every session. Audit-logged.',
            confirmText: 'Reset PIN',
          });
          if (!ok) return;
          const out = await run(() => api.post(`/api/admin/users/${id}/reset-pin`, { pin: '1234' }));
          if (out) toast('PIN reset to 1234', 'success');
        });
        b.one('#act-status', 'click', async () => {
          const next = u.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
          const ok = await confirmDialog({
            title: `${next === 'SUSPENDED' ? 'Suspend' : 'Activate'} customer?`,
            body: next === 'SUSPENDED' ? 'Blocks customer-app login and ends sessions. Audit-logged.' : 'Restores customer-app access. Audit-logged.',
            confirmText: next === 'SUSPENDED' ? 'Suspend' : 'Activate', danger: next === 'SUSPENDED',
          });
          if (!ok) return;
          const out = await run(() => api.post(`/api/admin/users/${id}/status`, { status: next, reason: 'Managed from user detail' }));
          if (out) load();
        });
      }
      renderTab(tab, d, id, render);
    };
    render();
  }

  async function renderTab(t, d, uid, rerender) {
    const body = document.querySelector('#tab-body');
    try {
      if (t === 'overview') {
        body.innerHTML = `<div class="a-grid2">
          <div class="a-card a-card-pad"><h3 style="margin:0 0 8px">Profile</h3>
            <div class="a-kv"><span class="k">Customer ID</span><span class="v mono">${esc(d.user.customer_id)}</span></div>
            <div class="a-kv"><span class="k">Full name</span><span class="v">${esc(d.user.full_name)}</span></div>
            <div class="a-kv"><span class="k">Mobile</span><span class="v mono">${esc(d.user.mobile)}</span></div>
            <div class="a-kv"><span class="k">Email</span><span class="v">${esc(d.user.email || '—')}</span></div>
            <div class="a-kv"><span class="k">Date of birth</span><span class="v">${esc(d.user.dob || '—')}</span></div>
            <div class="a-kv"><span class="k">Address</span><span class="v">${esc(d.user.address || '—')}</span></div>
            <div class="a-kv"><span class="k">City</span><span class="v">${esc(d.user.city || '—')}</span></div>
            <div class="a-kv"><span class="k">Status</span><span class="v">${badge(d.user.status)}</span></div>
            <div class="a-kv"><span class="k">Last login</span><span class="v">${d.user.last_login_at ? fmtDateTime(d.user.last_login_at) : 'Never'}</span></div>
          </div>
          <div class="a-card a-card-pad"><h3 style="margin:0 0 8px">Holdings snapshot</h3>
            <div class="a-kv"><span class="k">Accounts</span><span class="v">${d.accounts.length}</span></div>
            <div class="a-kv"><span class="k">Cards</span><span class="v">${d.cards.length}</span></div>
            <div class="a-kv"><span class="k">Loans</span><span class="v">${d.loans.length} (${d.loans.filter((l) => l.status === 'ACTIVE').length} active)</span></div>
            <div class="a-kv"><span class="k">Deposits</span><span class="v">${d.deposits.length}</span></div>
            <div class="a-kv"><span class="k">Investments</span><span class="v">${d.investments.length}</span></div>
            <div class="a-kv"><span class="k">Insurance policies</span><span class="v">${d.insurance.length}</span></div>
            <div class="a-kv"><span class="k">Beneficiaries</span><span class="v">${d.beneficiaries.length}</span></div>
            <div class="a-kv"><span class="k">Support tickets</span><span class="v">${d.tickets.length}</span></div>
          </div>
        </div>
        <div class="a-card" style="margin-top:14px">
          <div class="a-card-head"><h3>Recent transactions</h3></div>
          ${tableHtml([
            { key: 'ref', label: 'Reference', render: (r) => `<span class="mono">${esc(r.ref)}</span>` },
            { key: 'created_at', label: 'Date', render: (r) => esc(fmtDateTime(r.created_at)) },
            { key: 'type', label: 'Type' },
            { key: 'direction', label: 'Dir', render: (r) => `<span class="a-badge ${r.direction === 'CREDIT' ? 'green' : 'grey'}">${r.direction}</span>` },
            { key: 'amount', label: 'Amount', num: true, render: (r) => `<b>${money(r.amount)}</b>` },
            { key: 'status', label: 'Status', render: (r) => badge(r.status) },
          ], d.recent_transactions)}
        </div>`;
      } else if (t === 'accounts') {
        body.innerHTML = `<div class="a-card">
          <div class="a-card-head"><h3>Accounts</h3>${can('SUPER_ADMIN', 'ADMIN') ? `<button class="a-btn sm" id="add-acct">${icon('plus', 13)} New account</button>` : ''}</div>
          ${tableHtml([
            { key: 'account_no', label: 'Account number', render: (r) => `<span class="mono">${esc(r.account_no)}</span>` },
            { key: 'type', label: 'Type' },
            { key: 'ifsc', label: 'IFSC', render: (r) => `<span class="mono">${esc(r.ifsc)}</span>` },
            { key: 'branch', label: 'Branch' },
            { key: 'swift_code', label: 'SWIFT', render: (r) => `<span class="mono">${esc(r.swift_code)}</span>` },
            { key: 'balance', label: 'Balance', num: true, render: (r) => `<b>${money(r.balance)}</b>` },
            { key: 'status', label: 'Status', render: (r) => badge(r.status) },
            { key: 'transaction_status', label: 'Transactions', render: (r) => badge(r.transaction_status || 'SUCCESSFUL') },
            { key: 'opened_at', label: 'Opened', render: (r) => esc(fmtDate(r.opened_at)) },
          ], d.accounts, (r) => can('SUPER_ADMIN', 'ADMIN') ? `
            <button class="a-btn xs secondary" data-edit="${r.id}">Edit details</button>
            <button class="a-btn xs secondary" data-bal="${r.id}">Adjust balance</button>
            <button class="a-btn xs secondary" data-txn-status="${r.id}">Transaction status</button>
            <button class="a-btn xs secondary" data-stmt="${r.id}">Statement</button>
            <button class="a-btn xs ${r.status === 'ACTIVE' ? 'danger' : 'success'}" data-st="${r.id}" data-next="${r.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE'}">${r.status === 'ACTIVE' ? 'Suspend' : 'Activate'}</button>` : '')}
        </div>`;
        bindAccountActions(body, d, rerender);
        const add = body.querySelector('#add-acct');
        if (add) add.onclick = () => openCreateAccount(d.user, rerender);
      } else if (t === 'cards') {
        body.innerHTML = `<div class="a-card">
          <div class="a-card-head"><h3>Cards</h3>${can('SUPER_ADMIN', 'ADMIN') ? `<button class="a-btn sm" id="add-card">${icon('plus', 13)} Issue card</button>` : ''}</div>
          ${d.cards.length ? tableHtml([
            { key: 'kind', label: 'Kind' },
            { key: 'brand', label: 'Brand' },
            { key: 'masked', label: 'Number', render: (r) => `<span class="mono">${esc(r.masked)}</span>` },
            { key: 'expiry', label: 'Expiry' },
            { key: 'status', label: 'Status', render: (r) => badge(r.status) },
            { key: 'per_txn_limit', label: 'Per-txn limit', num: true, render: (r) => money(r.per_txn_limit, 0) },
            { key: 'daily_limit', label: 'Daily limit', num: true, render: (r) => money(r.daily_limit, 0) },
            { key: 'outstanding', label: 'Outstanding', num: true, render: (r) => r.kind === 'CREDIT' ? money(r.outstanding) : '—' },
          ], d.cards, (r) => can('SUPER_ADMIN', 'ADMIN') ? `
            <button class="a-btn xs ${r.status === 'ACTIVE' ? 'danger' : 'success'}" data-card-toggle="${r.id}" data-next="${r.status === 'ACTIVE' ? 'BLOCKED' : 'ACTIVE'}">${r.status === 'ACTIVE' ? 'Block' : 'Unblock'}</button>
            <button class="a-btn xs secondary" data-card-tx="${r.id}">Txns</button>` : '')
            : empty('No cards', 'Issue one with the button above.')}
        </div>`;
        const add = body.querySelector('#add-card');
        if (add) add.onclick = async () => {
          const ok = await confirmDialog({ title: 'Issue a card?', body: `Creates a ${'debit'} card (PIN 0000) for this customer.`, confirmText: 'Issue card' });
          if (!ok) return;
          const out = await run(() => api.post('/api/admin/cards', { user_id: d.user.id, kind: 'DEBIT' }));
          if (out) rerender();
        };
        body.querySelectorAll('[data-card-toggle]').forEach((n) => n.onclick = async () => {
          const ok = await confirmDialog({ title: `${n.dataset.next === 'BLOCKED' ? 'Block' : 'Unblock'} card?`, body: 'Audit-logged action.', confirmText: n.dataset.next === 'BLOCKED' ? 'Block' : 'Unblock', danger: n.dataset.next === 'BLOCKED' });
          if (!ok) return;
          const out = await run(() => api.post(`/api/admin/cards/${n.dataset.cardToggle}/${n.dataset.next === 'BLOCKED' ? 'block' : 'unblock'}`, {}));
          if (out) rerender();
        });
        body.querySelectorAll('[data-card-tx]').forEach((n) => n.onclick = () => showCardTxns(n.dataset.cardTx));
      } else if (t === 'loans') {
        body.innerHTML = `<div class="a-card">
          <div class="a-card-head"><h3>Loans</h3>${can('SUPER_ADMIN', 'ADMIN') ? `<button class="a-btn sm" id="add-loan">${icon('plus', 13)} Create loan</button>` : ''}</div>
          ${d.loans.length ? tableHtml([
            { key: 'application_no', label: 'Application', render: (r) => `<span class="mono">${esc(r.application_no)}</span>` },
            { key: 'kind', label: 'Kind' },
            { key: 'principal', label: 'Principal', num: true, render: (r) => money(r.principal) },
            { key: 'outstanding', label: 'Outstanding', num: true, render: (r) => money(r.outstanding) },
            { key: 'emi', label: 'EMI', num: true, render: (r) => money(r.emi) },
            { key: 'rate', label: 'Rate', num: true, render: (r) => r.rate + '%' },
            { key: 'status', label: 'Status', render: (r) => badge(r.status) },
            { key: 'next_due_date', label: 'Next due', render: (r) => r.next_due_date ? esc(fmtDate(r.next_due_date)) : '—' },
          ], d.loans, (r) => can('SUPER_ADMIN', 'ADMIN') && r.status === 'PENDING' ? `
            <button class="a-btn xs success" data-approve="${r.id}">Approve</button>
            <button class="a-btn xs danger" data-reject="${r.id}">Reject</button>` : '')
            : empty('No loans', 'Create a loan.')}
        </div>`;
        const add = body.querySelector('#add-loan');
        if (add) add.onclick = () => openCreateLoan(d.user, rerender);
        body.querySelectorAll('[data-approve]').forEach((n) => n.onclick = () => decideLoan(n.dataset.approve, 'APPROVE', rerender));
        body.querySelectorAll('[data-reject]').forEach((n) => n.onclick = () => decideLoan(n.dataset.reject, 'REJECT', rerender));
      } else if (t === 'deposits') {
        body.innerHTML = `<div class="a-card">
          <div class="a-card-head"><h3>Deposits</h3>${can('SUPER_ADMIN', 'ADMIN') ? `<button class="a-btn sm" id="add-dep">${icon('plus', 13)} Create deposit</button>` : ''}</div>
          ${d.deposits.length ? tableHtml([
            { key: 'dep_no', label: 'Deposit no', render: (r) => `<span class="mono">${esc(r.dep_no)}</span>` },
            { key: 'kind', label: 'Kind' },
            { key: 'principal', label: 'Principal', num: true, render: (r) => money(r.principal) },
            { key: 'rate', label: 'Rate', num: true, render: (r) => r.rate + '%' },
            { key: 'tenure_months', label: 'Tenure', num: true, render: (r) => r.tenure_months + 'm' },
            { key: 'maturity_date', label: 'Maturity', render: (r) => esc(fmtDate(r.maturity_date)) },
            { key: 'maturity_amount', label: 'Maturity amount', num: true, render: (r) => money(r.maturity_amount) },
            { key: 'status', label: 'Status', render: (r) => badge(r.status) },
          ], d.deposits) : empty('No deposits', 'Fixed or recurring deposits appear here.')}
        </div>`;
        const add = body.querySelector('#add-dep');
        if (add) add.onclick = () => openCreateDeposit(d.user, rerender);
      } else if (t === 'transactions') {
        body.innerHTML = `<div class="a-card" id="txn-box">${skeleton(5)}</div>`;
        const tx = await api.get(`/api/admin/transactions?user_id=${uid}&size=25`);
        document.querySelector('#txn-box').innerHTML = tableHtml([
          { key: 'ref', label: 'Reference', render: (r) => `<span class="mono">${esc(r.ref)}</span>` },
          { key: 'created_fmt', label: 'Date', render: (r) => esc(r.created_fmt) },
          { key: 'type', label: 'Type' },
          { key: 'direction', label: 'Dir', render: (r) => `<span class="a-badge ${r.direction === 'CREDIT' ? 'green' : 'grey'}">${r.direction}</span>` },
          { key: 'amount', label: 'Amount', num: true, render: (r) => `<b>${money(r.amount)}</b>` },
          { key: 'status', label: 'Status', render: (r) => badge(r.status) },
        ], tx.items, (r) => `<button class="a-btn xs secondary" data-txn="${esc(r.ref)}">Details</button>`);
        document.querySelectorAll('[data-txn]').forEach((n) => n.onclick = () => import('../ledger.js').then((m) => m.showTxnModal(n.dataset.txn)));
      } else if (t === 'logins') {
        const lh = await api.get(`/api/admin/users/${uid}/logins`);
        body.innerHTML = `<div class="a-card">
          <div class="a-card-head"><h3>Login history</h3></div>
          ${tableHtml([
            { key: 'created_fmt', label: 'When' },
            { key: 'device', label: 'Device' },
            { key: 'ip', label: 'IP', render: (r) => `<span class="mono">${esc(r.ip)}</span>` },
            { key: 'status', label: 'Result', render: (r) => badge(r.status === 'SUCCESS' ? 'ACTIVE' : 'FAILED').replace('ACTIVE', 'SUCCESS').replace('FAILED', r.status.replace('_', ' ')) },
          ], lh.items)}
        </div>`;
      } else if (t === 'tickets') {
        body.innerHTML = `<div class="a-card">
          <div class="a-card-head"><h3>Support tickets</h3><button class="a-btn xs ghost" id="open-tickets">Open support desk</button></div>
          ${d.tickets.length ? tableHtml([
            { key: 'code', label: 'Ticket', render: (r) => `<span class="mono">${esc(r.code)}</span>` },
            { key: 'subject', label: 'Subject' },
            { key: 'category', label: 'Category' },
            { key: 'priority', label: 'Priority', render: (r) => `<span class="a-badge ${r.priority === 'HIGH' ? 'red' : r.priority === 'LOW' ? 'grey' : 'amber'}">${r.priority}</span>` },
            { key: 'status', label: 'Status', render: (r) => badge(r.status) },
            { key: 'created_at', label: 'Created', render: (r) => esc(fmtDateTime(r.created_at)) },
          ], d.tickets, (r) => `<button class="a-btn xs secondary" data-tkt="${esc(r.code)}">Open</button>`)
            : empty('No tickets', 'This customer never raised a complaint.')}
        </div>`;
        const ot = body.querySelector('#open-tickets');
        if (ot) ot.onclick = () => navigate('/tickets');
        body.querySelectorAll('[data-tkt]').forEach((n) => n.onclick = () => navigate(`/tickets/${n.dataset.tkt}`));
      }
    } catch (e) {
      body.innerHTML = `<div class="a-notice err">${esc(e.message)}</div>`;
    }
  }

  load().catch((e) => setContent(`<div class="a-notice err">${esc(e.message)}</div>`));
});

function bindAccountActions(body, d, rerender) {
  body.querySelectorAll('[data-edit]').forEach((n) => n.onclick = () => {
    const acct = d.accounts.find((a) => String(a.id) === n.dataset.edit);
    openEditAccountModal(acct, rerender);
  });
  body.querySelectorAll('[data-bal]').forEach((n) => n.onclick = () => {
    const acct = d.accounts.find((a) => String(a.id) === n.dataset.bal);
    openBalanceModal(acct, d.user, rerender);
  });
  body.querySelectorAll('[data-txn-status]').forEach((n) => n.onclick = () => {
    const acct = d.accounts.find((a) => String(a.id) === n.dataset.txnStatus);
    openTransactionStatusModal(acct, rerender);
  });
  body.querySelectorAll('[data-stmt]').forEach((n) => n.onclick = async () => {
    const res = await api.get(`/api/admin/accounts/${n.dataset.stmt}/statement`);
    openModal({
      title: `Statement — ${res.account.masked}`,
      wide: true,
      body: `${tableHtml([
          { key: 'ref', label: 'Reference', render: (r) => `<span class="mono">${esc(r.ref)}</span>` },
          { key: 'created_fmt', label: 'Date' },
          { key: 'type', label: 'Type' },
          { key: 'amount', label: 'Amount', num: true, render: (r) => money(r.amount) },
          { key: 'status', label: 'Status', render: (r) => badge(r.status) },
        ], res.rows)}`,
      foot: `<button class="a-btn secondary" data-close>Close</button>`,
    });
    document.querySelector('.a-modal [data-close]').onclick = closeModal;
  });
  body.querySelectorAll('[data-st]').forEach((n) => n.onclick = async () => {
    const next = n.dataset.next;
    const ok = await confirmDialog({
      title: `${next === 'SUSPENDED' ? 'Suspend' : 'Activate'} account?`,
      body: 'Balance and account state changes are recorded in the audit log.',
      confirmText: next === 'SUSPENDED' ? 'Suspend' : 'Activate', danger: next === 'SUSPENDED',
    });
    if (!ok) return;
    const out = await run(() => api.post(`/api/admin/accounts/${n.dataset.st}/status`, { status: next }));
    if (out) rerender();
  });
}

export function openTransactionStatusModal(acct, after) {
  if (!acct) return;
  const m = openModal({
    title: `Transaction status — ${acct.masked || acct.account_no}`,
    body: `
      <div class="a-notice info">Choose how customer transactions for this account should be recorded.</div>
      <div class="a-field"><label class="a-label">Transaction status</label>
        <select class="a-select" id="acct-txn-status">
          <option value="SUCCESSFUL" ${acct.transaction_status === 'SUCCESSFUL' ? 'selected' : ''}>SUCCESS — direct success</option>
          <option value="PENDING" ${acct.transaction_status === 'PENDING' ? 'selected' : ''}>PENDING — Regional Head Office</option>
        </select></div>
      <label style="display:flex;align-items:center;gap:8px">
        <input type="checkbox" id="acct-pending-deduct" ${acct.pending_deduct_balance ? 'checked' : ''} />
        <span>Deduct balance immediately for PENDING debit transactions</span>
      </label>
      <div class="xsmall faint" style="margin-top:6px">Enable only for accounts that should show PENDING while the available balance is reduced now.</div>`,
    foot: `<button class="a-btn secondary" data-cancel>Cancel</button><button class="a-btn" data-save>Save</button>`,
  });
  m.querySelector('[data-cancel]').onclick = closeModal;
  m.querySelector('[data-save]').onclick = async () => {
    const status = m.querySelector('#acct-txn-status').value;
    const deductPending = m.querySelector('#acct-pending-deduct').checked;
    const out = await run(() => api.post(`/api/admin/accounts/${acct.id}/transaction-status`, { status, deduct_pending: deductPending }));
    if (!out) return;
    closeModal();
    toast(out.message, 'success');
    if (after) after();
  };
}

export function openEditAccountModal(acct, after) {
  if (!acct) return;
  const m = openModal({
    title: `Edit account details — ${acct.account_no}`,
    body: `
      <div id="ea-err" class="a-err-text hidden"></div>
      <div class="a-field"><label class="a-label">Account number</label>
        <input class="a-input mono" id="ea-account-no" inputmode="numeric" value="${esc(acct.account_no)}" /></div>
      <div class="a-field"><label class="a-label">IFSC</label>
        <input class="a-input mono" id="ea-ifsc" value="${esc(acct.ifsc)}" /></div>
      <div class="a-field"><label class="a-label">Branch address</label>
        <input class="a-input" id="ea-branch" value="${esc(acct.branch)}" /></div>
      <div class="a-field"><label class="a-label">SWIFT code</label>
        <input class="a-input mono" id="ea-swift" value="${esc(acct.swift_code || 'ICICINBBXXX')}" /></div>`,
    foot: `<button class="a-btn secondary" data-cancel>Cancel</button><button class="a-btn" data-save>Save details</button>`,
  });
  m.querySelector('[data-cancel]').onclick = closeModal;
  m.querySelector('[data-save]').onclick = async () => {
    const accountNo = m.querySelector('#ea-account-no').value.trim();
    const ifsc = m.querySelector('#ea-ifsc').value.trim();
    const branch = m.querySelector('#ea-branch').value.trim();
    const swiftCode = m.querySelector('#ea-swift').value.trim();
    const err = m.querySelector('#ea-err');
    const fail = (msg) => { err.textContent = msg; err.classList.remove('hidden'); };
    if (!/^[0-9]{8,18}$/.test(accountNo)) return fail('Account number must contain 8 to 18 digits.');
    if (!ifsc) return fail('IFSC is required.');
    if (!branch) return fail('Branch address is required.');
    if (!swiftCode) return fail('SWIFT code is required.');
    const out = await run(() => api.patch(`/api/admin/accounts/${acct.id}/details`, {
      account_no: accountNo, ifsc, branch, swift_code: swiftCode,
    }));
    if (!out) { if (!err.textContent) fail('Account details could not be updated.'); return; }
    closeModal();
    toast('Account details updated (audit logged)', 'success');
    if (after) after();
  };
}

export function openBalanceModal(acct, user, after) {
  const m = openModal({
    title: `Adjust balance — ${acct.masked || acct.account_no}`,
    body: `
      <div class="a-notice warn">Balance adjustments are written to the audit log and appear in the customer app immediately.</div>
      <div id="bal-err" class="a-err-text hidden"></div>
      <div class="a-field"><label class="a-label">Customer</label>
        <input class="a-input" value="${esc((user && user.full_name) || '')} (${esc((user && user.customer_id) || '')})" disabled /></div>
      <div class="a-field"><label class="a-label">Direction</label>
        <select class="a-select" id="bal-dir"><option value="CREDIT">Credit (+)</option><option value="DEBIT">Debit (−)</option></select></div>
      <div class="a-field"><label class="a-label">Amount (₹)</label>
        <input class="a-input" id="bal-amt" type="number" min="1" placeholder="e.g. 2500" /></div>
      <div class="a-field"><label class="a-label">Reason (required for audit)</label>
        <input class="a-input" id="bal-reason" placeholder="e.g. correction approved by operations" /></div>`,
    foot: `<button class="a-btn secondary" data-cancel>Cancel</button><button class="a-btn" data-save>Apply adjustment</button>`,
  });
  m.querySelector('[data-cancel]').onclick = closeModal;
  m.querySelector('[data-save]').onclick = async () => {
    const dir = m.querySelector('#bal-dir').value;
    const amt = Number(m.querySelector('#bal-amt').value);
    const reason = m.querySelector('#bal-reason').value.trim();
    const err = m.querySelector('#bal-err');
    const fail = (msg) => { err.textContent = msg; err.classList.remove('hidden'); };
    if (!(amt > 0)) return fail('Enter a positive amount.');
    if (!reason) return fail('A reason is required — every adjustment is audit-logged.');
    const out = await run(() => api.post(`/api/admin/accounts/${acct.id}/balance`, {
      amount: dir === 'CREDIT' ? amt : -amt, reason,
    }));
    if (!out) { if (!err.textContent) fail('Adjustment rejected.'); return; }
    closeModal();
    toast(`Balance updated to ${money(out.new_balance)} · ${out.ref}`, 'success', 4200);
    if (after) after();
  };
}

function openCreateAccount(user, after) {
  const m = openModal({
    title: `New account for ${user.full_name}`,
    body: `<div id="ca-err" class="a-err-text hidden"></div>
      <div class="a-field"><label class="a-label">Account type</label>
        <select class="a-select" id="ca-type"><option value="SAVINGS">Savings</option><option value="CURRENT">Current</option></select></div>
      <div class="a-field"><label class="a-label">Branch</label><input class="a-input" id="ca-branch" value="ICICI Main Branch" /></div>
      <div class="a-field"><label class="a-label">Opening balance (₹)</label><input class="a-input" id="ca-bal" type="number" min="0" value="0" /></div>`,
    foot: `<button class="a-btn secondary" data-cancel>Cancel</button><button class="a-btn" data-save>Create</button>`,
  });
  m.querySelector('[data-cancel]').onclick = closeModal;
  m.querySelector('[data-save]').onclick = async () => {
    const out = await run(() => api.post('/api/admin/accounts', {
      user_id: user.id, type: m.querySelector('#ca-type').value,
      branch: m.querySelector('#ca-branch').value, balance: Number(m.querySelector('#ca-bal').value || 0),
    }));
    if (out) { closeModal(); toast('Account created (audit logged)', 'success'); after(); }
  };
}

function openCreateLoan(user, after) {
  const m = openModal({
    title: `Create loan — ${user.full_name}`,
    body: `<div class="a-notice warn"> loan only — no money is disbursed and no lender is involved.</div>
      <div id="cl-err" class="a-err-text hidden"></div>
      <div class="a-field"><label class="a-label">Loan type</label>
        <select class="a-select" id="cl-kind"><option value="PERSONAL">Personal</option><option value="HOME">Home</option><option value="CAR">Car</option></select></div>
      <div class="a-field"><label class="a-label">Principal (₹)</label><input class="a-input" id="cl-principal" type="number" min="1000" value="200000" /></div>
      <div class="a-field"><label class="a-label">Tenure (months)</label><input class="a-input" id="cl-tenure" type="number" min="6" value="60" /></div>
      <div class="a-field"><label class="a-label">Initial status</label>
        <select class="a-select" id="cl-status"><option value="PENDING">Pending review</option><option value="ACTIVE">Active (approved)</option></select></div>`,
    foot: `<button class="a-btn secondary" data-cancel>Cancel</button><button class="a-btn" data-save>Create loan</button>`,
  });
  m.querySelector('[data-cancel]').onclick = closeModal;
  m.querySelector('[data-save]').onclick = async () => {
    const out = await run(() => api.post('/api/admin/loans', {
      user_id: user.id, kind: m.querySelector('#cl-kind').value,
      principal: Number(m.querySelector('#cl-principal').value),
      tenure_months: Number(m.querySelector('#cl-tenure').value),
      status: m.querySelector('#cl-status').value,
    }));
    if (out) { closeModal(); toast(`${out.application_no} created · EMI ${money(out.emi)}`, 'success'); after(); }
  };
}

function openCreateDeposit(user, after) {
  const m = openModal({
    title: `Create deposit — ${user.full_name}`,
    body: `<div id="cd-err" class="a-err-text hidden"></div>
      <div class="a-field"><label class="a-label">Type</label>
        <select class="a-select" id="cd-kind"><option value="FD">Fixed Deposit</option><option value="RD">Recurring Deposit</option></select></div>
      <div class="a-field"><label class="a-label">Principal (₹)</label><input class="a-input" id="cd-principal" type="number" min="1000" value="100000" /></div>
      <div class="a-field"><label class="a-label">Tenure (months)</label><input class="a-input" id="cd-tenure" type="number" min="6" value="12" /></div>
      <div class="a-field"><label class="a-label">Interest rate (%)</label><input class="a-input" id="cd-rate" type="number" step="0.05" value="7.1" /></div>`,
    foot: `<button class="a-btn secondary" data-cancel>Cancel</button><button class="a-btn" data-save>Create deposit</button>`,
  });
  m.querySelector('[data-cancel]').onclick = closeModal;
  m.querySelector('[data-save]').onclick = async () => {
    const out = await run(() => api.post('/api/admin/deposits', {
      user_id: user.id, kind: m.querySelector('#cd-kind').value,
      principal: Number(m.querySelector('#cd-principal').value),
      tenure_months: Number(m.querySelector('#cd-tenure').value),
      rate: Number(m.querySelector('#cd-rate').value),
    }));
    if (out) { closeModal(); after(); }
  };
}

function editUser(u, after) {
  const m = openModal({
    title: 'Edit customer profile',
    body: `<div id="eu-err" class="a-err-text hidden"></div>
      <div class="a-field"><label class="a-label">Full name</label><input class="a-input" id="eu-name" value="${esc(u.full_name)}" /></div>
      <div class="a-field"><label class="a-label">Email</label><input class="a-input" id="eu-email" value="${esc(u.email || '')}" /></div>
      <div class="a-field"><label class="a-label">Date of birth</label><input class="a-input" id="eu-dob" type="date" value="${esc(u.dob || '')}" /></div>
      <div class="a-field"><label class="a-label">City</label><input class="a-input" id="eu-city" value="${esc(u.city || '')}" /></div>
      <div class="a-field"><label class="a-label">Address</label><input class="a-textarea" id="eu-addr">${esc(u.address || '')}</textarea></div>`,
    foot: `<button class="a-btn secondary" data-cancel>Cancel</button><button class="a-btn" data-save>Save</button>`,
  });
  m.querySelector('[data-cancel]').onclick = closeModal;
  m.querySelector('[data-save]').onclick = async () => {
    const out = await run(() => api.put(`/api/admin/users/${u.id}`, {
      full_name: m.querySelector('#eu-name').value,
      email: m.querySelector('#eu-email').value || null,
      dob: m.querySelector('#eu-dob').value || null,
      city: m.querySelector('#eu-city').value || null,
      address: m.querySelector('#eu-addr').value || null,
    }));
    if (out) { closeModal(); after(); }
  };
}

async function decideLoan(id, decision, after) {
  const ok = await confirmDialog({
    title: decision === 'APPROVE' ? 'Approve loan?' : 'Reject loan?',
    body: ' decision — recorded in the audit log and pushed to the customer app.',
    confirmText: decision === 'APPROVE' ? 'Approve' : 'Reject',
    danger: decision === 'REJECT',
  });
  if (!ok) return;
  const out = await run(() => api.patch(`/api/admin/loans/${id}`, { decision }));
  if (out) after();
}

async function showCardTxns(cardId) {
  const res = await api.get(`/api/admin/cards/${cardId}/transactions`);
  openModal({
    title: `Card transactions — ${res.card.masked}`,
    wide: true,
    body: tableHtml([
      { key: 'created_fmt', label: 'Date' },
      { key: 'merchant', label: 'Merchant' },
      { key: 'category', label: 'Category' },
      { key: 'amount', label: 'Amount', num: true, render: (r) => money(r.amount) },
      { key: 'status', label: 'Status', render: (r) => badge(r.status) },
    ], res.items),
    foot: `<button class="a-btn secondary" data-close>Close</button>`,
  });
  document.querySelector('.a-modal [data-close]').onclick = closeModal;
}
