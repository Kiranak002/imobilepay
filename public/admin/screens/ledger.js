/** iMobile - admin: accounts, transactions, payments, UPI, beneficiaries. */
import {
  route, api, setContent, crumb, icon, money, num, esc, fmtDate, fmtDateTime, badge, navigate,
  tableHtml, pagerHtml, bindPager, skeleton, can, bind, openModal, closeModal, run, toast,
  renderRoute, confirmDialog,
} from '../core.js';
import { openBalanceModal } from './users.js';

const STATUSES = ['ALL', 'SUCCESSFUL', 'PENDING', 'FAILED', 'REVERSED'];
const CATEGORIES = ['ALL', 'BANK_TRANSFER', 'UPI', 'BILL', 'RECHARGE', 'CARD', 'ATM', 'DEPOSIT', 'LOAN', 'ADJUSTMENT', 'REWARD'];

function sel(id, options, current) {
  return `<select class="a-select" id="${id}">${options.map((o) => `<option ${o === current ? 'selected' : ''}>${o}</option>`).join('')}</select>`;
}
function qsParams(state, keys) {
  return keys.map((k) => `${k}=${encodeURIComponent(state[k] || '')}`).join('&');
}
function dirBadge(d) {
  return `<span class="a-badge ${d === 'CREDIT' ? 'green' : 'grey'}">${esc(d)}</span>`;
}

/* ================================ accounts ================================ */
let acctState = { search: '', status: 'ALL', type: 'ALL', page: 1 };

route('/accounts', () => {
  crumb('Accounts');
  setContent(`
    <div class="a-page-head">
      <div><h1>Accounts</h1><div class="sub">Savings and current accounts across every customer</div></div>
      <div class="a-actions"><button class="a-btn secondary" id="btn-export">${icon('down')} Export CSV</button></div>
    </div>
    <div class="a-filterbar">
      <div class="a-field grow"><label class="a-label">Search</label>
        <input class="a-input" id="f-search" placeholder="Account number, name, customer ID or IFSC" value="${esc(acctState.search)}" /></div>
      <div class="a-field"><label class="a-label">Status</label>${sel('f-status', ['ALL', 'ACTIVE', 'SUSPENDED', 'CLOSED'], acctState.status)}</div>
      <div class="a-field"><label class="a-label">Type</label>${sel('f-type', ['ALL', 'SAVINGS', 'CURRENT'], acctState.type)}</div>
      <button class="a-btn secondary" id="f-go">Apply</button>
    </div>
    <div class="a-stats" id="acct-stats"></div>
    <div class="a-card" id="table-card">${skeleton(8)}</div>`);

  const b = bind();
  const apply = () => {
    acctState.search = b.val('#f-search');
    acctState.status = b.val('#f-status');
    acctState.type = b.val('#f-type');
    acctState.page = 1;
    load();
  };
  b.one('#f-go', 'click', apply);
  b.one('#f-search', 'keydown', (e) => { if (e.key === 'Enter') apply(); });
  b.one('#btn-export', 'click', () => run(
    () => api.download(
      `/api/admin/reports/account?format=csv&search=${encodeURIComponent(acctState.search)}&status=${acctState.status}`,
      'imobile-accounts.csv'
    ),
    'Account report exported (CSV)'
  ));

  async function load() {
    const card = document.querySelector('#table-card');
    if (!card) return;
    try {
      const res = await api.get(`/api/admin/accounts?${qsParams(acctState, ['search', 'status', 'type', 'page'])}&size=20`);
      if (!document.querySelector('#table-card')) return;
      document.querySelector('#acct-stats').innerHTML = `
        <div class="a-stat"><div class="s-label">Matched accounts</div><div class="s-value">${num(res.total)}</div>
          <div class="s-sub">current filter</div></div>
        <div class="a-stat g"><div class="s-label">Combined balance</div><div class="s-value">${money(res.total_balance, 0)}</div>
          <div class="s-sub">across all accounts</div></div>`;

      const cols = [
        { key: 'account_no', label: 'Account', render: (r) => `<span class="mono">${esc(r.masked)}</span><div class="xsmall faint mono">${esc(r.account_no)}</div>` },
        { key: 'owner', label: 'Owner', render: (r) => `<b>${esc(r.owner || '—')}</b><div class="xsmall faint mono">${esc(r.customer_id || '')}</div>` },
        { key: 'type', label: 'Type' },
        { key: 'ifsc', label: 'IFSC', render: (r) => `<span class="mono">${esc(r.ifsc)}</span>` },
        { key: 'branch', label: 'Branch' },
        { key: 'balance', label: 'Balance', num: true, render: (r) => `<b>${money(r.balance)}</b>` },
        { key: 'status', label: 'Status', render: (r) => badge(r.status) },
        { key: 'transaction_status', label: 'Customer transactions', render: (r) => badge(r.transaction_status || 'SUCCESSFUL') },
        { key: 'opened_at', label: 'Opened', render: (r) => esc(fmtDate(r.opened_at)) },
      ];
      const actions = (r) => `
        <button class="a-btn xs secondary" data-view="${r.user_id}">${icon('eye', 13)} Customer</button>
        <button class="a-btn xs secondary" data-stmt="${r.id}">Statement</button>
        ${can('SUPER_ADMIN', 'ADMIN') ? `
          <button class="a-btn xs secondary" data-bal="${r.id}">Adjust</button>
          <button class="a-btn xs secondary" data-txn-status="${r.id}" data-status="${r.transaction_status || 'SUCCESSFUL'}">Transaction status</button>
          <button class="a-btn xs ${r.status === 'ACTIVE' ? 'danger' : 'success'}" data-st="${r.id}" data-next="${r.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE'}">${r.status === 'ACTIVE' ? 'Suspend' : 'Activate'}</button>` : ''}`;

      card.innerHTML = tableHtml(cols, res.items, actions) + pagerHtml(res);
      bindPager((p) => { acctState.page = p; load(); });
      card.querySelectorAll('[data-view]').forEach((n) => n.onclick = () => navigate(`/users/${n.dataset.view}`));
      card.querySelectorAll('[data-stmt]').forEach((n) => n.onclick = () => {
        const acct = res.items.find((a) => String(a.id) === n.dataset.stmt);
        showStatement(n.dataset.stmt, acct ? acct.masked : '');
      });
      card.querySelectorAll('[data-bal]').forEach((n) => n.onclick = () => {
        const acct = res.items.find((a) => String(a.id) === n.dataset.bal);
        openBalanceModal(acct, { full_name: acct.owner, customer_id: acct.customer_id }, load);
      });
      card.querySelectorAll('[data-txn-status]').forEach((n) => n.onclick = () => {
        const acct = res.items.find((a) => String(a.id) === n.dataset.txnStatus);
        openTransactionStatusModal(acct, load);
      });
      card.querySelectorAll('[data-st]').forEach((n) => n.onclick = async () => {
        const next = n.dataset.next;
        const ok = await confirmDialog({
          title: next === 'SUSPENDED' ? 'Suspend account?' : 'Activate account?',
          body: 'Status changes are audit-logged and visible in the customer app immediately.',
          confirmText: next === 'SUSPENDED' ? 'Suspend' : 'Activate',
          danger: next === 'SUSPENDED',
        });
        if (!ok) return;
        const out = await run(() => api.post(`/api/admin/accounts/${n.dataset.st}/status`, { status: next }));
        if (out) load();
      });
    } catch (e) {
      card.innerHTML = `<div class="a-notice err">${esc(e.message)}</div>`;
    }
  }
  load();
});

function openTransactionStatusModal(acct, onDone) {
  if (!acct) return;
  const m = openModal({
    title: `Customer transaction status — ${acct.masked || acct.account_no}`,
    body: `
      <div class="a-notice info">This setting applies to transactions performed by this account/customer. PENDING entries wait for Regional Head Office clearance.</div>
      <div class="a-field"><label class="a-label">Transaction status</label>
        <select class="a-select" id="acct-txn-status">
          <option value="SUCCESSFUL" ${acct.transaction_status === 'SUCCESSFUL' ? 'selected' : ''}>SUCCESSFUL — direct success</option>
          <option value="PENDING" ${acct.transaction_status === 'PENDING' ? 'selected' : ''}>PENDING — Regional Head Office</option>
        </select></div>
      <label style="display:flex;align-items:center;gap:8px">
        <input type="checkbox" id="acct-pending-deduct" ${acct.pending_deduct_balance ? 'checked' : ''} />
        <span>Deduct balance immediately for PENDING debit transactions</span>
      </label>
      <div class="xsmall faint" style="margin-top:6px">Enable only for accounts that should show PENDING while the available balance is reduced now.</div>`,
    foot: '<button class="a-btn secondary" data-cancel>Cancel</button><button class="a-btn" data-save>Save status</button>',
  });
  m.querySelector('[data-cancel]').onclick = closeModal;
  m.querySelector('[data-save]').onclick = async () => {
    const status = m.querySelector('#acct-txn-status').value;
    const deductPending = m.querySelector('#acct-pending-deduct').checked;
    const out = await run(() => api.post(`/api/admin/accounts/${acct.id}/transaction-status`, { status, deduct_pending: deductPending }));
    if (!out) return;
    closeModal();
    toast(out.message, 'success');
    if (onDone) onDone();
  };
}

async function showStatement(accountId, label) {
  const res = await run(() => api.get(`/api/admin/accounts/${accountId}/statement`));
  if (!res) return;
  const m = openModal({
    title: `Statement — ${label || res.account.masked}`,
    wide: true,
    body: `${tableHtml([
        { key: 'ref', label: 'Reference', render: (r) => `<span class="mono">${esc(r.ref)}</span>` },
        { key: 'created_fmt', label: 'Date' },
        { key: 'type', label: 'Type' },
        { key: 'direction', label: 'Dir', render: (r) => dirBadge(r.direction) },
        { key: 'amount', label: 'Amount', num: true, render: (r) => `<b>${money(r.amount)}</b>` },
        { key: 'status', label: 'Status', render: (r) => badge(r.status) },
      ], res.rows)}`,
    foot: `<button class="a-btn secondary" data-close>Close</button>`,
  });
  m.querySelector('[data-close]').onclick = closeModal;
}

/* ================================ transactions ================================ */
let txnState = { search: '', category: 'ALL', status: 'ALL', direction: 'ALL', from: '', to: '', page: 1 };

/**
 * Open the ledger already filtered.
 * The dashboard's "Pending approvals" card uses it — a state the screen owns beats a
 * query string the hash router would then have to strip before matching the route.
 */
export function focusPendingTransactions() {
  txnState = { ...txnState, status: 'PENDING', page: 1 };
}

route('/transactions', (params, query) => {
  // `#/transactions?status=PENDING` also works, when the router hands the query over.
  if (query && query.status) txnState = { ...txnState, status: String(query.status).toUpperCase(), page: 1 };
  crumb('Transactions');
  const manager = can('SUPER_ADMIN', 'ADMIN'); // add + edit
  const superOnly = can('SUPER_ADMIN');       // delete
  setContent(`
    <div class="a-page-head">
      <div><h1>Transactions</h1><div class="sub">Every money movement written to the local double-entry-style ledger</div></div>
      <div class="a-actions">
        ${manager ? `<button class="a-btn" id="btn-new">${icon('plus')} New transaction</button>` : ''}
        ${manager ? `<button class="a-btn secondary" id="btn-bulk">${icon('plus')} Ultimate transaction posting</button>` : ''}
        <button class="a-btn secondary" id="btn-export">${icon('down')} Export CSV</button>
      </div>
    </div>
    <div class="a-filterbar">
      <div class="a-field grow"><label class="a-label">Search</label>
        <input class="a-input" id="f-search" placeholder="Reference, description, counterparty or customer" value="${esc(txnState.search)}" /></div>
      <div class="a-field"><label class="a-label">Category</label>${sel('f-cat', CATEGORIES, txnState.category)}</div>
      <div class="a-field"><label class="a-label">Status</label>${sel('f-status', STATUSES, txnState.status)}</div>
      <div class="a-field"><label class="a-label">Direction</label>${sel('f-dir', ['ALL', 'CREDIT', 'DEBIT'], txnState.direction)}</div>
      <div class="a-field"><label class="a-label">From</label><input class="a-input" id="f-from" type="date" value="${esc(txnState.from)}" /></div>
      <div class="a-field"><label class="a-label">To</label><input class="a-input" id="f-to" type="date" value="${esc(txnState.to)}" /></div>
      <button class="a-btn secondary" id="f-go">Apply</button>
    </div>
    <div class="a-stats" id="txn-stats"></div>
    <div class="a-card" id="table-card">${skeleton(8)}</div>`);

  const b = bind();
  const apply = () => {
    txnState.search = b.val('#f-search');
    txnState.category = b.val('#f-cat');
    txnState.status = b.val('#f-status');
    txnState.direction = b.val('#f-dir');
    txnState.from = b.val('#f-from');
    txnState.to = b.val('#f-to');
    txnState.page = 1;
    load();
  };
  b.one('#f-go', 'click', apply);
  b.one('#f-search', 'keydown', (e) => { if (e.key === 'Enter') apply(); });
  b.one('#btn-export', 'click', () => run(
    () => api.download(
      `/api/admin/reports/transaction?format=csv&search=${encodeURIComponent(txnState.search)}&status=${txnState.status}&from=${txnState.from}&to=${txnState.to}`,
      'imobile-transactions.csv'
    ),
    'Transaction report exported (CSV)'
  ));

  async function load() {
    const card = document.querySelector('#table-card');
    if (!card) return;
    try {
      const res = await api.get(`/api/admin/transactions?${qsParams(txnState, ['search', 'category', 'status', 'direction', 'from', 'to', 'page'])}&size=20`);
      if (!document.querySelector('#table-card')) return;
      const s = res.summary;
      document.querySelector('#txn-stats').innerHTML = `
        <div class="a-stat"><div class="s-label">Matched</div><div class="s-value">${num(res.total)}</div><div class="s-sub">of ${num(res.status_counts.SUCCESSFUL || 0)} successful lifetime</div></div>
        <div class="a-stat g"><div class="s-label">Credits (filter)</div><div class="s-value">${money(s.credits, 0)}</div><div class="s-sub">successful inflow</div></div>
        <div class="a-stat r"><div class="s-label">Debits (filter)</div><div class="s-value">${money(s.debits, 0)}</div><div class="s-sub">successful outflow</div></div>
        <div class="a-stat a"><div class="s-label">Pending</div><div class="s-value">${num(s.pending)}</div><div class="s-sub">${num(s.failed)} failed · ${num(s.reversed)} reversed</div></div>`;

      const cols = [
        { key: 'ref', label: 'Reference', render: (r) => `<span class="mono">${esc(r.ref)}</span>` },
        { key: 'created_fmt', label: 'Booked', render: (r) => esc(r.created_fmt) },
        { key: 'customer_name', label: 'Customer', render: (r) => `<b>${esc(r.customer_name)}</b><div class="xsmall faint mono">${esc(r.customer_id)}</div>` },
        { key: 'type', label: 'Type', render: (r) => `${esc(r.type)}<div class="xsmall faint">${esc(r.category)}</div>` },
        { key: 'direction', label: 'Dir', render: (r) => dirBadge(r.direction) },
        { key: 'amount', label: 'Amount', num: true, render: (r) => `<b>${money(r.amount)}</b>` },
        { key: 'status', label: 'Status', render: (r) => badge(r.status) },
      ];
      const byRef = new Map(res.items.map((r) => [r.ref, r]));
      card.innerHTML = tableHtml(cols, res.items, (r) => `
        <button class="a-btn xs secondary" data-txn="${esc(r.ref)}">${icon('eye', 13)} Details</button>
        ${manager ? `<button class="a-btn xs secondary" data-edit="${esc(r.ref)}">${icon('edit', 13)} Edit</button>` : ''}
        ${superOnly ? `<button class="a-btn xs secondary" data-del="${esc(r.ref)}">${icon('ban', 13)} Delete</button>` : ''}`)
        + pagerHtml(res);
      bindPager((p) => { txnState.page = p; load(); });
      card.querySelectorAll('[data-txn]').forEach((n) => n.onclick = () => showTxnModal(n.dataset.txn, load));
      card.querySelectorAll('[data-edit]').forEach((n) => n.onclick = () => openTxnForm({ row: byRef.get(n.dataset.edit), onDone: load }));
      card.querySelectorAll('[data-del]').forEach((n) => n.onclick = () => deleteTxn(byRef.get(n.dataset.del), load));
    } catch (e) {
      card.innerHTML = `<div class="a-notice err">${esc(e.message)}</div>`;
    }
  }

  /* ---------------------------- add / edit / delete ---------------------------- */
  /* A successful entry moves money, so the API moves the account by the same amount and
   * rewrites the running balances that follow. The toast always names the resulting
   * balance so the operator can see the figure they just created. */
  const TXN_DIRS = ['CREDIT', 'DEBIT'];
  const TXN_STATUSES = ['SUCCESSFUL', 'PENDING', 'FAILED', 'REVERSED'];
  const TXN_CATEGORIES = CATEGORIES.filter((c) => c !== 'ALL');

  const toLocalInput = (iso) => {
    const d = new Date(iso);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  };

  async function openTxnForm({ row = null, onDone }) {
    const editing = !!row;
    let accounts = [];
    if (!editing) {
      const res = await run(() => api.get('/api/admin/accounts?status=ACTIVE&size=100'));
      if (!res) return;
      accounts = res.items || [];
      if (!accounts.length) { toast('No active account is available to post against', 'error'); return; }
    }
    const opts = (list, current) => list.map((v) => `<option value="${esc(v)}" ${v === current ? 'selected' : ''}>${esc(v)}</option>`).join('');

    const m = openModal({
      title: editing ? `Edit transaction — ${row.ref}` : 'New transaction',
      wide: true,
      body: `
        <div class="a-notice warn">A successful entry moves the account balance by its amount, and the running balances after it are rewritten so the statement still adds up to the balance the customer sees. Every change is audit-logged.</div>
        <div class="a-form-grid">
          <div class="a-field"><label class="a-label">Transaction ID</label>
            <input class="a-input mono" id="f-ref" value="${esc(editing ? row.ref : '')}" ${editing ? '' : 'disabled'} /></div>
          <div class="a-field"><label class="a-label">Account</label>
            ${editing
              ? `<input class="a-input" value="${esc(row.account_no || '')} · ${esc(row.customer_name || '')}" disabled />`
              : `<select class="a-select" id="f-acct">${accounts.map((a) => `<option value="${a.id}">${esc(a.masked || a.account_no)} — ${esc(a.owner || '')} (${money(a.balance, 0)})</option>`).join('')}</select>`}
          </div>
          <div class="a-field"><label class="a-label">Direction</label>
            <select class="a-select" id="f-dir">${opts(TXN_DIRS, editing ? row.direction : 'CREDIT')}</select></div>
          <div class="a-field"><label class="a-label">Amount (₹)</label>
            <input class="a-input" id="f-amount" inputmode="decimal" placeholder="0.00" value="${editing ? row.amount : ''}" /></div>
          <div class="a-field"><label class="a-label">Status</label>
            <select class="a-select" id="f-status">${opts(TXN_STATUSES, editing ? row.status : 'SUCCESSFUL')}</select></div>
          <div class="a-field"><label class="a-label">Category</label>
            <select class="a-select" id="f-cat">${opts(TXN_CATEGORIES, editing ? row.category : 'ADJUSTMENT')}</select></div>
          <div class="a-field"><label class="a-label">Type</label>
            <input class="a-input" id="f-type" value="${esc(editing ? row.type : 'Balance adjustment')}" /></div>
          <div class="a-field"><label class="a-label">Booked at</label>
            <input class="a-input" type="datetime-local" id="f-when" value="${editing ? toLocalInput(row.created_at) : ''}" /></div>
          <div class="a-field"><label class="a-label">Counterparty (name on the statement)</label>
            <input class="a-input" id="f-party" value="${esc(editing ? row.counterparty : 'iMobile Operations')}" /></div>
        </div>
        <div class="a-field"><label class="a-label">Description</label>
          <input class="a-input" id="f-desc" placeholder="What this entry is for" value="${esc(editing ? row.description : '')}" /></div>
        <div class="a-notice err hidden" id="f-err"></div>`,
      foot: `<button class="a-btn secondary" data-close>Cancel</button>
        <button class="a-btn" data-save>${editing ? 'Save changes' : 'Post transaction'}</button>`,
    });

    const fail = (text) => {
      const e = m.querySelector('#f-err');
      e.textContent = text;
      e.classList.remove('hidden');
    };
    m.querySelector('[data-close]').onclick = closeModal;
    m.querySelector('[data-save]').onclick = async () => {
      if (editing) {
        const transactionId = m.querySelector('#f-ref').value.trim();
        if (!/^[A-Za-z0-9][A-Za-z0-9_-]{2,79}$/.test(transactionId)) {
          return fail('Transaction ID must be 3 to 80 characters and use letters, numbers, hyphen or underscore.');
        }
      }
      const amount = Number(String(m.querySelector('#f-amount').value).replace(/[^0-9.]/g, ''));
      if (!(amount > 0)) return fail('Enter an amount greater than zero.');
      const counterparty = m.querySelector('#f-party').value.trim();
      if (!counterparty) return fail('The counterparty (the name shown on the statement) is required.');
      const description = m.querySelector('#f-desc').value.trim();
      if (!description) return fail('A description is required.');
      const when = m.querySelector('#f-when').value;
      const body = {
        ref: editing ? m.querySelector('#f-ref').value.trim() : undefined,
        direction: m.querySelector('#f-dir').value,
        amount,
        status: m.querySelector('#f-status').value,
        category: m.querySelector('#f-cat').value,
        type: m.querySelector('#f-type').value.trim() || 'Balance adjustment',
        counterparty,
        description,
        // An empty date means "leave the booking time alone" (the API keeps the old value).
        created_at: when ? new Date(when).toISOString() : undefined,
      };
      if (!editing) body.account_id = Number(m.querySelector('#f-acct').value);
      const out = await run(() => (editing
        ? api.patch(`/api/admin/transactions/${encodeURIComponent(row.ref)}`, body)
        : api.post('/api/admin/transactions', body)));
      if (!out) return; // run() has already reported the API's own message
      closeModal();
      toast(`${out.message} · balance now ${money(out.new_balance)}`, 'success', 4500);
      if (onDone) onDone();
    };
  }

  async function deleteTxn(row, onDone) {
    const moves = row.status === 'SUCCESSFUL';
    const ok = await confirmDialog({
      title: 'Delete transaction',
      danger: true,
      confirmText: 'Delete permanently',
      body: `Remove <b class="mono">${esc(row.ref)}</b> — ${esc(row.direction)} ${money(row.amount)}
        for <b>${esc(row.customer_name || 'this account')}</b>?<br/><br/>
        ${moves
          ? 'The account balance moves back by this amount and the running balances after it are rewritten.'
          : 'This entry never moved money, so no balance changes.'}
        The customer app sees the change immediately and it cannot be undone.`,
    });
    if (!ok) return;
    const out = await run(() => api.del(`/api/admin/transactions/${encodeURIComponent(row.ref)}`));
    if (!out) return;
    toast(`${out.message} · balance now ${money(out.new_balance)}`, 'success', 4500);
    if (onDone) onDone();
  }

  if (manager) {
    document.querySelector('#btn-new')?.addEventListener('click', () => openTxnForm({ onDone: load }));
    document.querySelector('#btn-bulk')?.addEventListener('click', () => openBulkTxnForm(load));
  }
  load();
});

async function openBulkTxnForm(onDone) {
  const res = await run(() => api.get('/api/admin/accounts?status=ACTIVE&size=100'));
  if (!res) return;
  const accounts = res.items || [];
  if (!accounts.length) { toast('No active account is available to post against', 'error'); return; }

  const rowHtml = () => `
    <div class="bulk-txn-row a-form-grid" style="border:1px solid #e2e8f0;border-radius:10px;padding:10px;margin-bottom:8px">
      <div class="a-field"><label class="a-label">Direction</label>
        <select class="a-select bulk-dir"><option>CREDIT</option><option>DEBIT</option></select></div>
      <div class="a-field"><label class="a-label">Amount (₹)</label>
        <input class="a-input bulk-amount" type="number" min="0.01" step="0.01" placeholder="0.00" /></div>
      <div class="a-field"><label class="a-label">Type</label>
        <input class="a-input bulk-type" value="Admin Transaction" /></div>
      <div class="a-field" style="grid-column:1/-1"><label class="a-label">Description</label>
        <input class="a-input bulk-desc" placeholder="Transaction purpose" /></div>
    </div>`;

  const m = openModal({
    title: 'Ultimate transaction posting',
    wide: true,
    body: `
      <div class="a-notice info">Post one or multiple normal transactions to any customer account. These entries are not labelled as balance adjustments.</div>
      <div class="a-field"><label class="a-label">Customer account</label>
        <select class="a-select" id="bulk-acct">${accounts.map((a) => `<option value="${a.id}">${esc(a.masked || a.account_no)} — ${esc(a.owner || '')} (${esc(a.customer_id || '')})</option>`).join('')}</select></div>
      <div id="bulk-rows">${rowHtml()}</div>
      <button class="a-btn secondary" id="bulk-add">${icon('plus', 13)} Add another transaction</button>
      <div class="a-notice err hidden" id="bulk-err"></div>`,
    foot: `<button class="a-btn secondary" data-close>Cancel</button><button class="a-btn" data-save>Post all transactions</button>`,
  });
  m.querySelector('[data-close]').onclick = closeModal;
  m.querySelector('#bulk-add').onclick = () => m.querySelector('#bulk-rows').insertAdjacentHTML('beforeend', rowHtml());
  m.querySelector('[data-save]').onclick = async () => {
    const err = m.querySelector('#bulk-err');
    const transactions = [...m.querySelectorAll('.bulk-txn-row')].map((row) => ({
      direction: row.querySelector('.bulk-dir').value,
      amount: Number(row.querySelector('.bulk-amount').value),
      type: row.querySelector('.bulk-type').value.trim() || 'Admin Transaction',
      description: row.querySelector('.bulk-desc').value.trim(),
      category: 'BANK_TRANSFER',
      counterparty: 'iMobile Operations',
    }));
    if (!transactions.length || transactions.some((t) => !(t.amount > 0) || !t.description)) {
      err.textContent = 'Every transaction needs an amount and description.';
      err.classList.remove('hidden');
      return;
    }
    const out = await run(() => api.post('/api/admin/transactions/bulk', {
      account_id: Number(m.querySelector('#bulk-acct').value),
      transactions,
    }));
    if (!out) return;
    closeModal();
    toast(`${out.message} · balance now ${money(out.new_balance)} · ${out.refs.join(', ')}`, 'success', 4500);
    if (onDone) onDone();
  };
}

/**
 * Transaction detail + admin status change.
 * Exported — the user detail screen also opens this modal.
 */
export async function showTxnModal(ref, after) {
  const res = await run(() => api.get(`/api/admin/transactions/${encodeURIComponent(ref)}`));
  if (!res) return;
  const t = res.transaction;
  const manager = can('SUPER_ADMIN', 'ADMIN');
  const kv = (k, v) => `<div class="a-kv"><span class="k">${esc(k)}</span><span class="v">${v}</span></div>`;
  /* A payment the customer has made is written PENDING and no money has moved yet, so it
   * shows up here for clearance before the balance changes. */
  const pending = t.status === 'PENDING';
  const m = openModal({
    title: `Transaction — ${t.ref}`,
    wide: true,
    body: `
      <div class="a-grid2">
        <div class="a-card a-card-pad" style="border:none">
          <h3 style="margin:0 0 8px">Details</h3>
          ${kv('Reference', `<span class="mono">${esc(t.ref)}</span>`)}
          ${kv('Customer', `${esc(t.customer_name || '—')} <span class="mono">(${esc(t.customer_id || '—')})</span>`)}
          ${kv('Account', `<span class="mono">${esc(t.account_no || (res.account && res.account.masked) || '—')}</span>`)}
          ${kv('Type', esc(t.type))}
          ${kv('Category', esc(t.category))}
          ${kv('Direction', dirBadge(t.direction))}
          ${kv('Amount', `<b>${money(t.amount)}</b>`)}
          ${kv('Status', badge(t.status))}
        </div>
        <div class="a-card a-card-pad" style="border:none">
          <h3 style="margin:0 0 8px">Ledger entry</h3>
          ${kv('Channel', esc(t.channel || '—'))}
          ${kv('Counterparty', esc(t.counterparty || '—'))}
          ${kv('Description', esc(t.description || '—'))}
          ${pending ? kv('Remark', esc(t.remark || 'Approval pending with the Regional Head Office')) : ''}
          ${kv('Balance after', t.balance_after != null ? money(t.balance_after) : '—')}
          ${kv('Booked at', fmtDateTime(t.created_at))}
          ${res.account ? kv('Account balance now', `${money(res.account.balance)} ${badge(res.account.status)}`) : ''}
        </div>
      </div>
      ${manager && pending ? `
      <div class="a-notice warn" style="margin-top:12px">This payment is held for clearance. Approving releases the funds to the beneficiary; rejecting leaves the balance untouched. The customer only ever sees the status.</div>
      <div class="a-field"><label class="a-label">Clearance reason (stored in the audit log)</label>
        <input class="a-input" id="txn-approve-reason" placeholder="Regional Head Office reference" /></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="a-btn success" data-approve>${icon('check', 14)} Approve payment</button>
        <button class="a-btn danger" data-reject>${icon('ban', 14)} Reject payment</button>
      </div>` : ''}
      ${manager ? `
      <div class="a-notice warn" style="margin-top:12px">Status — moving a SUCCESSFUL transaction to FAILED/REVERSED also writes a linked reversal entry and corrects the balance. Everything is audit-logged and the customer app sees it immediately.</div>
      <div class="a-form-grid">
        <div class="a-field"><label class="a-label">New status</label>
          <select class="a-select" id="txn-next">${['SUCCESSFUL', 'PENDING', 'FAILED', 'REVERSED'].map((s) => `<option ${s === t.status ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
        <div class="a-field"><label class="a-label">Reason (stored in audit log)</label>
          <input class="a-input" id="txn-reason" placeholder="e.g. failure for the" /></div>
      </div>` : ''}`,
    foot: `<button class="a-btn secondary" data-close>Close</button>
      ${manager ? '<button class="a-btn" data-apply>Apply status</button>' : ''}`,
  });
  m.querySelector('[data-close]').onclick = closeModal;
  if (manager) {
    /* Clearance: approve releases the money (the API does it and reports any paired
     * recipient row), reject leaves the balance exactly where it is. */
    const decide = async (status, fallbackReason) => {
      const input = m.querySelector('#txn-approve-reason');
      const reason = (input && input.value.trim()) || fallbackReason;
      const out = await run(() => api.patch(`/api/admin/transactions/${encodeURIComponent(ref)}/status`, { status, reason }));
      if (!out) return;
      closeModal();
      const linked = out.linked_credit_ref ? ` · linked credit ${out.linked_credit_ref}` : '';
      toast(`${out.message}${linked}${out.reversal_ref ? ` · linked reversal ${out.reversal_ref}` : ''}`, 'success', 4500);
      if (after) after();
      else renderRoute();
    };
    const approve = m.querySelector('[data-approve]');
    if (approve) approve.onclick = () => decide('SUCCESSFUL', 'Approval — Regional Head Office');
    const reject = m.querySelector('[data-reject]');
    if (reject) reject.onclick = () => decide('FAILED', 'Rejected at Regional Head Office');
    m.querySelector('[data-apply]').onclick = async () => {
      const next = m.querySelector('#txn-next').value;
      const reason = m.querySelector('#txn-reason').value.trim() || 'Admin status change';
      if (next === t.status) { toast('Status unchanged — pick a different status', 'error'); return; }
      const out = await run(() => api.patch(`/api/admin/transactions/${encodeURIComponent(ref)}/status`, { status: next, reason }));
      if (!out) return;
      closeModal();
      toast(out.reversal_ref ? `${out.message} · linked reversal ${out.reversal_ref}` : out.message, 'success', 4500);
      if (after) after();
      else renderRoute();
    };
  }
}

/* ================================ payments ================================ */
const PAYMENT_KINDS = [
  ['ALL', 'All payments'], ['bill', 'Bills'], ['recharge', 'Recharges'], ['transfer', 'Transfers'],
  ['card', 'Card spends'], ['atm', 'ATM'], ['deposit', 'Deposits'],
];
let payState = { kind: 'ALL', search: '', status: 'ALL', page: 1 };

route('/payments', () => {
  crumb('Payments');
  setContent(`
    <div class="a-page-head">
      <div><h1>Payments</h1><div class="sub">Bill payments, recharges, transfers and card spends</div></div>
      <div class="a-actions"><button class="a-btn secondary" id="btn-export">${icon('down')} Export CSV</button></div>
    </div>
    <div class="a-filterbar">
      <div class="a-field"><label class="a-label">Kind</label>
        <select class="a-select" id="f-kind">${PAYMENT_KINDS.map(([v, l]) => `<option value="${v}" ${v === payState.kind ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="a-field grow"><label class="a-label">Search</label>
        <input class="a-input" id="f-search" placeholder="Reference, description or customer" value="${esc(payState.search)}" /></div>
      <div class="a-field"><label class="a-label">Status</label>${sel('f-status', STATUSES, payState.status)}</div>
      <button class="a-btn secondary" id="f-go">Apply</button>
    </div>
    <div class="a-stats" id="pay-stats"></div>
    <div class="a-card" id="table-card">${skeleton(8)}</div>`);

  const b = bind();
  const apply = () => {
    payState.kind = b.val('#f-kind');
    payState.search = b.val('#f-search');
    payState.status = b.val('#f-status');
    payState.page = 1;
    load();
  };
  b.one('#f-go', 'click', apply);
  b.one('#f-search', 'keydown', (e) => { if (e.key === 'Enter') apply(); });
  b.one('#btn-export', 'click', () => run(
    () => api.download(
      `/api/admin/reports/payment?format=csv&search=${encodeURIComponent(payState.search)}&status=${payState.status}`,
      'imobile-payments.csv'
    ),
    'Payment report exported (CSV)'
  ));

  async function load() {
    const card = document.querySelector('#table-card');
    if (!card) return;
    try {
      const res = await api.get(`/api/admin/payments?kind=${payState.kind}&search=${encodeURIComponent(payState.search)}&status=${payState.status}&page=${payState.page}&size=20`);
      if (!document.querySelector('#table-card')) return;
      document.querySelector('#pay-stats').innerHTML =
        res.by_category.map((c) => `<div class="a-stat"><div class="s-label">${esc(c.category)}</div>
          <div class="s-value">${num(c.count)}</div><div class="s-sub">${money(c.amount, 0)} successful</div></div>`).join('')
        + `<div class="a-stat g"><div class="s-label">Matched</div><div class="s-value">${num(res.total)}</div><div class="s-sub">current filter</div></div>`;

      const cols = [
        { key: 'ref', label: 'Reference', render: (r) => `<span class="mono">${esc(r.ref)}</span>` },
        { key: 'created_fmt', label: 'Booked' },
        { key: 'customer_name', label: 'Customer', render: (r) => `<b>${esc(r.customer_name)}</b><div class="xsmall faint mono">${esc(r.customer_id)}</div>` },
        { key: 'type', label: 'Type', render: (r) => `${esc(r.type)}<div class="xsmall faint">${esc(r.category)}</div>` },
        { key: 'direction', label: 'Dir', render: (r) => dirBadge(r.direction) },
        { key: 'amount', label: 'Amount', num: true, render: (r) => `<b>${money(r.amount)}</b>` },
        { key: 'status', label: 'Status', render: (r) => badge(r.status) },
      ];
      card.innerHTML = tableHtml(cols, res.items, (r) => `<button class="a-btn xs secondary" data-txn="${esc(r.ref)}">Details</button>`)
        + pagerHtml(res);
      bindPager((p) => { payState.page = p; load(); });
      card.querySelectorAll('[data-txn]').forEach((n) => n.onclick = () => showTxnModal(n.dataset.txn, load));
    } catch (e) {
      card.innerHTML = `<div class="a-notice err">${esc(e.message)}</div>`;
    }
  }
  load();
});

/* ================================ UPI ================================ */
let upiState = { search: '', status: 'ALL', page: 1 };

route('/upi', () => {
  crumb('UPI');
  setContent(`
    <div class="a-page-head">
      <div><h1>UPI</h1><div class="sub">UPI payments and money requests</div></div>
      <div class="a-actions"><button class="a-btn secondary" id="btn-export">${icon('down')} Export CSV</button></div>
    </div>
    <div class="a-notice warn">UPI IDs like kiran@icici are aliases inside this local app. No PSP, bank or NPCI endpoint is contacted.</div>
    <div class="a-stats" id="upi-stats"></div>
    <div class="a-filterbar">
      <div class="a-field grow"><label class="a-label">Search</label>
        <input class="a-input" id="f-search" placeholder="Reference, counterparty or customer" value="${esc(upiState.search)}" /></div>
      <div class="a-field"><label class="a-label">Status</label>${sel('f-status', STATUSES, upiState.status)}</div>
      <button class="a-btn secondary" id="f-go">Apply</button>
    </div>
    <div class="a-card" id="table-card">${skeleton(8)}</div>
    <div class="a-card" style="margin-top:14px" id="req-card">${skeleton(4)}</div>`);

  const b = bind();
  const apply = () => {
    upiState.search = b.val('#f-search');
    upiState.status = b.val('#f-status');
    upiState.page = 1;
    load();
  };
  b.one('#f-go', 'click', apply);
  b.one('#f-search', 'keydown', (e) => { if (e.key === 'Enter') apply(); });
  b.one('#btn-export', 'click', () => run(
    () => api.download(
      `/api/admin/reports/upi?format=csv&search=${encodeURIComponent(upiState.search)}&status=${upiState.status}`,
      'imobile-upi.csv'
    ),
    'UPI report exported (CSV)'
  ));

  async function load() {
    const card = document.querySelector('#table-card');
    if (!card) return;
    try {
      const res = await api.get(`/api/admin/upi?search=${encodeURIComponent(upiState.search)}&status=${upiState.status}&page=${upiState.page}&size=20`);
      if (!document.querySelector('#table-card')) return;
      document.querySelector('#upi-stats').innerHTML = `
        <div class="a-stat"><div class="s-label">Registered UPI users</div><div class="s-value">${num(res.summary.registered_users)}</div><div class="s-sub">handles</div></div>
        <div class="a-stat g"><div class="s-label">UPI volume</div><div class="s-value">${money(res.summary.volume, 0)}</div><div class="s-sub">successful lifetime</div></div>
        <div class="a-stat a"><div class="s-label">Pending requests</div><div class="s-value">${num(res.summary.pending_requests)}</div><div class="s-sub">collect requests in flight</div></div>
        <div class="a-stat"><div class="s-label">Matched txns</div><div class="s-value">${num(res.total)}</div><div class="s-sub">current filter</div></div>`;

      card.innerHTML = `<div class="a-card-head"><h3>UPI transactions</h3></div>` + tableHtml([
        { key: 'ref', label: 'Reference', render: (r) => `<span class="mono">${esc(r.ref)}</span>` },
        { key: 'created_fmt', label: 'Booked' },
        { key: 'customer_name', label: 'Customer', render: (r) => `<b>${esc(r.customer_name)}</b><div class="xsmall faint mono">${esc(r.customer_id)}</div>` },
        { key: 'counterparty', label: 'Counterparty', render: (r) => esc(r.counterparty || '—') },
        { key: 'direction', label: 'Dir', render: (r) => dirBadge(r.direction) },
        { key: 'amount', label: 'Amount', num: true, render: (r) => `<b>${money(r.amount)}</b>` },
        { key: 'status', label: 'Status', render: (r) => badge(r.status) },
      ], res.items, (r) => `<button class="a-btn xs secondary" data-txn="${esc(r.ref)}">Details</button>`) + pagerHtml(res);
      bindPager((p) => { upiState.page = p; load(); });
      card.querySelectorAll('[data-txn]').forEach((n) => n.onclick = () => showTxnModal(n.dataset.txn, load));

      const rc = document.querySelector('#req-card');
      if (rc) {
        rc.innerHTML = `<div class="a-card-head"><h3>Money requests (latest 50)</h3></div>` + tableHtml([
          { key: 'id', label: '#', render: (r) => `<span class="mono">${r.id}</span>` },
          { key: 'requester_name', label: 'Requested by', render: (r) => `<b>${esc(r.requester_name)}</b>` },
          { key: 'payer_name', label: 'From', render: (r) => esc(r.payer_name) },
          { key: 'amount', label: 'Amount', num: true, render: (r) => `<b>${money(r.amount)}</b>` },
          { key: 'note', label: 'Note', render: (r) => esc(r.note || '—') },
          { key: 'status', label: 'Status', render: (r) => badge(r.status) },
          { key: 'created_fmt', label: 'Raised' },
        ], res.requests);
      }
    } catch (e) {
      card.innerHTML = `<div class="a-notice err">${esc(e.message)}</div>`;
    }
  }
  load();
});

/* ================================ beneficiaries ================================ */
let benState = { search: '', page: 1 };

route('/beneficiaries', () => {
  crumb('Beneficiaries');
  setContent(`
    <div class="a-page-head">
      <div><h1>Beneficiaries</h1><div class="sub">Saved payees across all customers</div></div>
    </div>
    <div class="a-filterbar">
      <div class="a-field grow"><label class="a-label">Search</label>
        <input class="a-input" id="f-search" placeholder="Name, account, IFSC or owner" value="${esc(benState.search)}" /></div>
      <button class="a-btn secondary" id="f-go">Apply</button>
    </div>
    <div class="a-card" id="table-card">${skeleton(8)}</div>`);

  const b = bind();
  const apply = () => { benState.search = b.val('#f-search'); benState.page = 1; load(); };
  b.one('#f-go', 'click', apply);
  b.one('#f-search', 'keydown', (e) => { if (e.key === 'Enter') apply(); });

  async function load() {
    const card = document.querySelector('#table-card');
    if (!card) return;
    try {
      const res = await api.get(`/api/admin/beneficiaries?search=${encodeURIComponent(benState.search)}&page=${benState.page}&size=20`);
      card.innerHTML = tableHtml([
        { key: 'name', label: 'Beneficiary', render: (r) => `<b>${esc(r.name)}</b>` },
        { key: 'account_masked', label: 'Account', render: (r) => `<span class="mono">${esc(r.account_masked)}</span>` },
        { key: 'ifsc', label: 'IFSC', render: (r) => `<span class="mono">${esc(r.ifsc)}</span>` },
        { key: 'bank_name', label: 'Bank' },
        { key: 'upi_id', label: 'UPI ID', render: (r) => `<span class="mono">${esc(r.upi_id || '—')}</span>` },
        { key: 'owner', label: 'Saved by', render: (r) => `<b>${esc(r.owner)}</b><div class="xsmall faint mono">${esc(r.customer_id)}</div>` },
        { key: 'created_fmt', label: 'Added' },
      ], res.items) + pagerHtml(res);
      bindPager((p) => { benState.page = p; load(); });
    } catch (e) {
      card.innerHTML = `<div class="a-notice err">${esc(e.message)}</div>`;
    }
  }
  load();
});
