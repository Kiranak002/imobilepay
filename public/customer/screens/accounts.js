/** iMobile - accounts: hub, details, transactions, transaction detail, statement, deposits. */
import {
  route, navigate, api, setContent, setTopbar, markActiveNav, bind, icon, money, esc,
  loadScreen, toast, busy, confirmDialog, txnRow, emptyState, fmtDate, fmtTime, pendingRemark, qs,
  PENDING_REMARK, pendingReceipt,
} from '../core.js';

const TXN_FILTERS = [
  ['all', 'All'], ['credit', 'Credit'], ['debit', 'Debit'], ['upi', 'UPI'],
  ['bank-transfer', 'Bank Transfer'], ['bills', 'Bills'], ['recharge', 'Recharge'],
  ['atm', 'ATM'], ['card', 'Card'],
];

/* ================================ accounts hub ================================ */
route('/accounts', () => {
  setTopbar({ title: 'Accounts', sub: 'Current · Deposits · Statements', back: false });
  setContent(`<div id="acc-wrap"></div>`);
  markActiveNav('accounts');
  loadScreen({
    fetcher: () => api.get('/api/customer/accounts'),
    render: (res) => {
      const acctCards = res.accounts.map((a) => `
        <div class="card card-pad card-click" data-acct="${a.id}" style="margin-bottom:10px">
          <div class="row between">
            <div>
              <div class="small muted">Current Account ${a.status !== 'ACTIVE' ? `<span class="badge amber">${a.status}</span>` : ''}</div>
              <div class="bold mono" style="font-size:15.5px;margin-top:3px">${esc(a.account_no)}</div>
              <div class="xsmall faint" style="margin-top:3px">IFSC ${esc(a.ifsc)} · ${esc(a.branch)}</div>
            </div>
            <div class="row" style="gap:6px">
              <div style="text-align:right">
                <div class="bold" style="font-size:17px">${money(a.balance)}</div>
                <div class="xsmall faint">available</div>
              </div>
              ${icon('chev', 17)}
            </div>
          </div>
        </div>`).join('');

      const fdList = res.deposits.filter((d) => d.status === 'ACTIVE');
      document.querySelector('#acc-wrap').innerHTML = `
        <div class="hero" style="padding-bottom:20px">
          <p class="hero-label" style="margin-top:0">Total Account Balance</p>
          <p class="hero-amount">${money(res.total)}</p>
          <p class="small" style="opacity:.85;margin:6px 0 0">across ${res.accounts.length} account${res.accounts.length > 1 ? 's' : ''} · minimum balance ${money(res.min_balance)}</p>
        </div>

        <div class="section">
          <div class="section-head"><h2>My Accounts</h2></div>
          ${acctCards || emptyState({ ico: 'wallet', title: 'No accounts', sub: 'Visit your branch to open an account.' })}
        </div>

        <div class="section">
          <div class="section-head"><h2>Quick Access</h2></div>
          <div class="grid-3">
            <button class="product" data-go="/transactions" style="padding:15px 6px"><span class="pico ico-blue">${icon('pay', 19)}</span><div class="plabel">Transactions</div></button>
            <button class="product" data-go="/statement" style="padding:15px 6px"><span class="pico ico-green">${icon('doc', 19)}</span><div class="plabel">Statement</div></button>
            <button class="product" data-go="/deposits" style="padding:15px 6px"><span class="pico ico-amber">${icon('coins', 19)}</span><div class="plabel">Deposits</div></button>
          </div>
        </div>

        <div class="section">
          <div class="section-head"><h2>Fixed &amp; Recurring Deposits</h2>
            <button class="link" data-go="/deposits">Manage</button></div>
          <div class="card list">
            ${fdList.length ? fdList.slice(0, 3).map((d) => `
              <button class="list-row" data-go="/deposits">
                <span class="lr-ico ${d.kind === 'FD' ? 'green' : 'amber'}">${icon('coins', 19)}</span>
                <span class="lr-main"><span class="lr-title">${d.kind === 'FD' ? 'Fixed Deposit' : 'Recurring Deposit'} · ${esc(d.dep_no)}</span>
                <span class="lr-sub">${d.rate}% p.a. · matures ${fmtDate(d.maturity_date)}</span></span>
                <span class="lr-end"><span class="lr-amount">${money(d.principal)}</span><span class="lr-time">${d.tenor_left_days ?? ''} days left</span></span>
              </button>`).join('') : emptyState({ ico: 'coins', title: 'No active deposits', sub: 'Open a FD or RD to see it here.' })}
          </div>
        </div>`;

      const b = bind();
      b.on('[data-acct]', 'click', (e) => navigate(`/account/${e.currentTarget.dataset.acct}`));
      b.on('[data-go]', 'click', (e) => navigate(e.currentTarget.dataset.go));
    },
    skeletonKind: 'hero',
    view: document.querySelector('#acc-wrap'),
  });
});

/* ================================ account detail ================================ */
route('/account/:id', ({ id }) => {
  setTopbar({ title: 'Account Details', back: true });
  setContent(`<div id="a-detail"></div>`);
  markActiveNav('accounts');
  loadScreen({
    fetcher: () => api.get(`/api/customer/accounts/${id}`),
    render: (res) => {
      const a = res.account;
      document.querySelector('#a-detail').innerHTML = `
        <div class="hero">
          <p class="hero-label" style="margin-top:0">Current Account</p>
          <p class="hero-amount">${money(a.balance)}</p>
          <p class="mono small" style="opacity:.9;margin:8px 0 0">${esc(a.account_no)}</p>
        </div>
        <div class="grid-2" style="margin-top:12px">
          <button class="btn soft" data-go="/transfer">${icon('send', 16)} Send</button>
          <button class="btn soft" data-go="/statement">${icon('doc', 16)} Statement</button>
        </div>
        <div class="card card-pad" style="margin-top:12px">
          <div class="bold" style="margin-bottom:6px">Account Details</div>
          <div class="kv"><span class="k">Account number</span><span class="v mono">${esc(a.account_no)}</span></div>
          <div class="kv"><span class="k">Account type</span><span class="v">${a.type}</span></div>
          <div class="kv"><span class="k">IFSC</span><span class="v mono">${esc(a.ifsc)}</span></div>
          <div class="kv"><span class="k">Branch</span><span class="v">${esc(a.branch)}</span></div>
          <div class="kv"><span class="k">SWIFT code</span><span class="v mono">${esc(a.swift_code)}</span></div>
          <div class="kv"><span class="k">Status</span><span class="v">${a.status}</span></div>
          <div class="kv"><span class="k">Nominee</span><span class="v">${esc(a.nominee || 'Not added ')}</span></div>
          <div class="kv"><span class="k">Opened</span><span class="v">${fmtDate(a.opened_at)}</span></div>
        </div>
        <div class="section">
          <div class="section-head"><h2>Recent Activity</h2><button class="link" data-go="/transactions">See all</button></div>
          <div class="card list">
            ${res.recent.length ? res.recent.map((t) => txnRow(t)).join('')
              : emptyState({ ico: 'pay', title: 'No transactions', sub: 'Activity will appear here.' })}
          </div>
        </div>`;
      const b = bind();
      b.on('[data-go]', 'click', (e) => navigate(e.currentTarget.dataset.go));
      b.on('[data-txn]', 'click', (e) => navigate(`/txn/${encodeURIComponent(e.currentTarget.dataset.txn)}`));
    },
    skeletonKind: 'hero',
    view: document.querySelector('#a-detail'),
  });
});

/* ================================ transactions ================================ */
route('/transactions', (params, query) => {
  const filter = (query && query.filter) || 'all';
  setTopbar({
    title: 'Transactions', sub: 'Full history',
    actions: [{ icon: 'download', label: 'Statement', onClick: () => navigate('/statement') }],
    back: true,
  });
  setContent(`
    <div class="input-group" style="margin-bottom:10px">
      <span class="ig-prefix" style="left:12px">${icon('search', 17)}</span>
      <input class="input" id="q" style="padding-left:40px" placeholder="Search reference, description, amount…" />
    </div>
    <div class="chip-row" id="filters" style="margin-bottom:10px">
      ${TXN_FILTERS.map(([k, l]) => `<button class="chip ${k === filter ? 'active' : ''}" data-f="${k}">${l}</button>`).join('')}
    </div>
    <div class="stat-grid" id="summary" style="margin-bottom:12px">
      <div class="stat"><div class="s-label">Credits</div><div class="s-value pos" id="sum-credit">—</div></div>
      <div class="stat"><div class="s-label">Debits</div><div class="s-value" id="sum-debit">—</div></div>
    </div>
    <div class="card list" id="txn-list"></div>
    <div class="center" style="margin-top:12px"><button class="btn secondary" id="more" hidden>Load more</button></div>
  `);
  markActiveNav('accounts');

  let state = { filter, page: 1, q: '' };
  const list = document.querySelector('#txn-list');

  async function load(reset = true) {
    if (reset) { state.page = 1; list.innerHTML = `<div class="skeleton sk-row"></div><div class="skeleton sk-row"></div><div class="skeleton sk-row"></div>`; }
    try {
      const res = await api.get(`/api/customer/transactions?filter=${encodeURIComponent(state.filter)}&page=${state.page}&q=${encodeURIComponent(state.q)}`);
      document.querySelector('#sum-credit').textContent = money(res.summary.credit);
      document.querySelector('#sum-debit').textContent = money(res.summary.debit);
      const rows = res.items.map((t) => txnRow(t, { time: fmtDate(t.created_at) })).join('');
      if (reset) list.innerHTML = rows || emptyState({ ico: 'pay', title: 'Nothing found', sub: 'Try another filter or search term.' });
      else list.insertAdjacentHTML('beforeend', rows);
      list.querySelectorAll('[data-txn]').forEach((n) =>
        n.addEventListener('click', () => navigate(`/txn/${encodeURIComponent(n.dataset.txn)}`)));
      const more = document.querySelector('#more');
      more.hidden = res.page * res.size >= res.total;
      more.onclick = async () => { state.page += 1; await load(false); };
    } catch (err) {
      list.innerHTML = `<div class="errbox">${esc(err.message)}<button class="btn soft sm" onclick="location.reload()">Retry</button></div>`;
    }
  }

  document.querySelector('#q').addEventListener('input', debounce((e) => {
    state.q = e.target.value; load(true);
  }, 350));
  document.querySelectorAll('#filters .chip').forEach((c) => c.addEventListener('click', () => {
    document.querySelectorAll('#filters .chip').forEach((x) => x.classList.remove('active'));
    c.classList.add('active');
    state.filter = c.dataset.f;
    load(true);
  }));
  load(true);
});

function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

/* ============================ transaction detail ============================ */
route('/txn/:ref', ({ ref }) => {
  setTopbar({ title: 'Transaction Details', back: true });
  setContent(`<div id="txn-detail"></div>`);
  markActiveNav('accounts');
  loadScreen({
    fetcher: () => api.get(`/api/customer/transactions/${encodeURIComponent(ref)}`),
    render: (res) => {
      const t = res.transaction;
      const credit = t.direction === 'CREDIT';
      // Date and Time come from the same instant and are rendered by the same device that
      // reads them. The server's pre-formatted `t.date` is deliberately not used: it is
      // rendered in the bank's timezone, so a transaction made late at night (after 6:30 pm
      // UTC) showed the PREVIOUS day here while the time field showed the right one.
      const when = t.date_iso || t.created_at;
      document.querySelector('#txn-detail').innerHTML = `
        <div class="amount-hero">
          <div class="ah-label">${credit ? 'CREDITED' : 'DEBITED'}</div>
          <div class="ah-value ${credit ? 'pos' : ''}">${credit ? '+' : '−'}${money(t.amount)}</div>
          <div>${t.status === 'SUCCESSFUL' ? '<span class="badge green">SUCCESSFUL</span>'
            : t.status === 'PENDING' ? '<span class="badge amber">PENDING</span>'
            : t.status === 'FAILED' ? '<span class="badge red">FAILED</span>'
            : '<span class="badge grey">REVERSED</span>'}</div>
        </div>
        <div class="card card-pad" style="margin-top:8px">
          <div class="kv"><span class="k">Amount</span><span class="v">${money(t.amount)}</span></div>
          <div class="kv"><span class="k">Date</span><span class="v">${esc(fmtDate(when))}</span></div>
          <div class="kv"><span class="k">Time</span><span class="v">${esc(fmtTime(when))}</span></div>
          <div class="kv"><span class="k">Status</span><span class="v">${t.status}</span></div>
          ${pendingRemark(t) ? `<div class="kv"><span class="k">Remark</span><span class="v">${esc(pendingRemark(t))}</span></div>` : ''}
          <div class="kv"><span class="k">Reference no.</span><span class="v mono">${esc(t.reference || t.ref)}</span></div>
          <div class="kv"><span class="k">Transaction type</span><span class="v">${esc(t.type)} (${esc(t.category)})</span></div>
          <div class="kv"><span class="k">Account</span><span class="v mono">${esc(t.account_masked || '—')}</span></div>
          <div class="kv"><span class="k">Counterparty</span><span class="v">${esc(t.counterparty || '—')}</span></div>
          <div class="kv"><span class="k">Channel</span><span class="v">${esc(t.channel || '—')}</span></div>
          <div class="kv"><span class="k">Description</span><span class="v">${esc(t.description)}</span></div>
          <div class="kv"><span class="k">Balance after</span><span class="v">${t.balance_after !== null && t.balance_after !== undefined ? money(t.balance_after) : '—'}</span></div>
        </div>`;
    },
    skeletonKind: 'hero',
    view: document.querySelector('#txn-detail'),
  });
});

/* ================================ statement ================================ */
const RANGES = [['today', 'Today'], ['7d', '7 Days'], ['1m', '1 Month'], ['3m', '3 Months'], ['custom', 'Custom']];
route('/statement', (params, query) => {
  setTopbar({ title: 'Account Statement', sub: 'Statement generator', back: true });
  setContent(`
    <div class="card card-pad">
      <div class="field"><label class="label">Account</label>
        <select class="select" id="acct"><option value="">Primary account</option></select></div>
      <div class="field"><label class="label">Period</label>
        <div class="chip-row" id="ranges">
          ${RANGES.map(([k, l]) => `<button class="chip ${k === '1m' ? 'active' : ''}" data-r="${k}">${l}</button>`).join('')}
        </div></div>
      <div class="field hidden" id="custom-dates">
        <div class="row">
          <input class="input" type="date" id="from" />
          <input class="input" type="date" id="to" />
        </div>
      </div>
      <div class="btn-row">
        <button class="btn" id="view">${icon('eye', 16)} View</button>
      </div>
      <div class="btn-row" style="margin-top:10px">
        <button class="btn secondary" id="pdf">${icon('doc', 16)} PDF</button>
        <button class="btn secondary" id="csv">${icon('download', 16)} CSV</button>
      </div>      </div>
    <div id="stmt-out"></div>`);
  markActiveNav('accounts');

  const b = bind();
  let range = '1m';
  const out = b.node('#stmt-out');

  // load account options
  api.get('/api/customer/accounts').then((res) => {
    const sel = b.node('#acct');
    res.accounts.forEach((a) => {
      const o = document.createElement('option');
      o.value = a.id;
      o.textContent = `${a.type} ${a.account_no_masked}`;
      sel.appendChild(o);
    });
  }).catch(() => { /* default option stays */ });

  b.on('#ranges .chip', 'click', (e) => {
    range = e.currentTarget.dataset.r;
    e.currentTarget.parentElement.querySelectorAll('.chip').forEach((x) => x.classList.remove('active'));
    e.currentTarget.classList.add('active');
    b.node('#custom-dates').classList.toggle('hidden', range !== 'custom');
  });

  function params_() {
    let p = `range=${range}`;
    const sel = b.node('#acct');
    if (sel.value) p += `&account_id=${sel.value}`;
    if (range === 'custom') {
      const from = b.val('#from'); const to = b.val('#to');
      if (!from || !to) throw new Error('Pick both dates for a custom range.');
      if (new Date(from) > new Date(to)) throw new Error('Start date must be before end date.');
      p += `&from=${from}&to=${to}`;
    }
    return p;
  }

  b.one('#view', 'click', async () => {
    let p;
    try { p = params_(); } catch (e) { toast(e.message, 'error'); return; }
    busy(true);
    out.innerHTML = `<div class="skeleton sk-row"></div><div class="skeleton sk-row"></div><div class="skeleton sk-row"></div>`;
    try {
      const res = await api.get(`/api/customer/statements?${p}`);
      out.innerHTML = `
        <div class="card card-pad" style="margin-top:12px">
          <div class="row between"><div class="bold">${res.account.masked} · ${res.account.type}</div>
            <span class="badge blue">STATEMENT</span></div>
          <div class="xsmall faint">${fmtDate(res.range.from)} → ${fmtDate(res.range.to)} · ${res.count} entries</div>
          <div class="stat-grid" style="margin-top:10px">
            <div class="stat"><div class="s-label">Opening balance</div><div class="s-value" style="font-size:16px">${money(res.opening_balance)}</div></div>
            <div class="stat"><div class="s-label">Closing balance</div><div class="s-value" style="font-size:16px">${money(res.closing_balance)}</div></div>
          </div>
        </div>
        <div class="card" style="margin-top:12px;overflow-x:auto">
          <table style="width:100%;border-collapse:collapse;font-size:12px">
            <thead><tr style="background:#faf7f4;color:var(--muted);text-align:left">
              <th style="padding:9px 10px">Date</th><th style="padding:9px 10px">Reference</th>
              <th style="padding:9px 10px">Type</th><th style="padding:9px 10px;text-align:right">Debit</th>
              <th style="padding:9px 10px;text-align:right">Credit</th><th style="padding:9px 10px">Status</th>
            </tr></thead>
            <tbody>
              ${res.rows.map((r) => `<tr style="border-top:1px solid var(--line)">
                <td style="padding:8px 10px;white-space:nowrap">${fmtDate(r.created_at)}</td>
                <td style="padding:8px 10px" class="mono xsmall">${esc(r.ref)}</td>
                <td style="padding:8px 10px">${esc(r.type)}</td>
                <td style="padding:8px 10px;text-align:right">${r.direction === 'DEBIT' ? money(r.amount) : ''}</td>
                <td style="padding:8px 10px;text-align:right" class="pos">${r.direction === 'CREDIT' ? money(r.amount) : ''}</td>
                <td style="padding:8px 10px">${r.status}</td></tr>`).join('') ||
                `<tr><td colspan="6" style="padding:16px;text-align:center;color:var(--muted)">No entries in this period.</td></tr>`}
            </tbody>
          </table>
        </div>`;
    } catch (e) {
      out.innerHTML = `<div class="errbox" style="margin-top:12px">${esc(e.message)}</div>`;
    } finally { busy(false); }
  });

  async function download(format) {
    let p;
    try { p = params_(); } catch (e) { toast(e.message, 'error'); return; }
    busy(true);
    try {
      await api.download(`/api/customer/statements/download?${p}&format=${format}`);
      toast(`${format.toUpperCase()} statement downloaded `, 'success');
    } catch (e) { toast(e.message, 'error'); } finally { busy(false); }
  }
  b.one('#pdf', 'click', () => download('pdf'));
  b.one('#csv', 'click', () => download('csv'));
});

/* ================================ deposits ================================ */
route('/deposits', (params, query) => {
  const tab = (query && query.tab) || 'FD';
  setTopbar({ title: 'Deposits', sub: 'Fixed & Recurring ', back: true });
  setContent(`
    <div class="tabs" id="dep-tabs">
      <button data-tab="FD" class="${tab === 'FD' ? 'active' : ''}">Fixed Deposit</button>
      <button data-tab="RD" class="${tab === 'RD' ? 'active' : ''}">Recurring Deposit</button>
      <button data-tab="OPEN" class="${tab === 'OPEN' ? 'active' : ''}">Open New</button>
    </div>
    <div id="dep-body" style="margin-top:14px"></div>`);
  markActiveNav('accounts');
  const b = bind();
  let data = null;
  let current = tab;

  function renderTab() {
    const body = b.node('#dep-body');
    if (!data) return;
    if (current === 'OPEN') {
      body.innerHTML = `
        <div class="card card-pad">
          <div class="bold" style="margin-bottom:4px">Open a Fixed Deposit</div>
          <div class="xsmall faint" style="margin-bottom:12px">Your account is debited once the booking is cleared.</div>
          <div id="fd-err" class="err-text hidden"></div>
          <div class="field"><label class="label">Amount (₹) — min ₹10,000</label>
            <div class="input-group"><span class="ig-prefix">₹</span><input class="input" id="fd-amt" inputmode="decimal" placeholder="10000" /></div></div>
          <div class="field"><label class="label">Tenure</label>
            <select class="select" id="fd-ten">
              <option value="6">6 months · 6.60%</option>
              <option value="12" selected>12 months · 7.10%</option>
              <option value="24">24 months · 7.35%</option>
              <option value="36">36 months · 7.35%</option>
              <option value="60">60 months · 7.35%</option>
            </select></div>
          <button class="btn block" id="fd-go">${icon('coins', 17)} Book FD</button>
        </div>
        <div class="card card-pad" style="margin-top:12px">
          <div class="bold" style="margin-bottom:4px">Open a Recurring Deposit</div>
          <div class="xsmall faint" style="margin-bottom:12px">The first installment is debited once the RD is cleared.</div>
          <div id="rd-err" class="err-text hidden"></div>
          <div class="field"><label class="label">Monthly installment (₹) — min ₹500</label>
            <div class="input-group"><span class="ig-prefix">₹</span><input class="input" id="rd-amt" inputmode="decimal" placeholder="5000" /></div></div>
          <div class="field"><label class="label">Tenure</label>
            <select class="select" id="rd-ten"><option value="10">10 months</option><option value="12">12 months</option><option value="24">24 months</option></select></div>
          <button class="btn block" id="rd-go">${icon('coins', 17)} Open RD</button>
        </div>
        <div class="card card-pad xsmall faint center" style="margin-top:12px">Interest rates and maturity values are calculations.</div>`;

      b.one('#fd-go', 'click', async () => {
        const err = b.node('#fd-err');
        const amount = Number(String(b.val('#fd-amt')).replace(/[^0-9.]/g, ''));
        const months = Number(b.val('#fd-ten'));
        if (!(amount >= 10000)) { err.textContent = 'Minimum FD is ₹10,000.'; err.classList.remove('hidden'); return; }
        const ok = await confirmDialog({
          title: 'Book Fixed Deposit?',
          body: `<div class="kv"><span class="k">Amount</span><span class="v">${money(amount)}</span></div>
                 <div class="kv"><span class="k">Tenure</span><span class="v">${months} months</span></div>
                 <div class="xsmall faint" style="margin-top:8px">${PENDING_REMARK}. Your account is debited only when the booking is cleared.</div>`,
          confirmText: 'Book FD',
        });
        if (!ok) return;
        busy(true);
        try {
          const res = await api.post('/api/customer/deposits/fd', { amount, tenure_months: months });
          pendingReceipt({
            txn: res.transaction,
            to: { name: 'Fixed Deposit', account: res.deposit_no },
            type: 'FD Booked',
            headline: 'Fixed deposit booking is under processing',
            onDone: () => navigate(`/deposits?tab=FD&r=${Date.now()}`),
          });
        } catch (e) { err.textContent = e.message; err.classList.remove('hidden'); } finally { busy(false); }
      });
      b.one('#rd-go', 'click', async () => {
        const err = b.node('#rd-err');
        const installment = Number(String(b.val('#rd-amt')).replace(/[^0-9.]/g, ''));
        const months = Number(b.val('#rd-ten'));
        if (!(installment >= 500)) { err.textContent = 'Minimum installment is ₹500.'; err.classList.remove('hidden'); return; }
        const ok = await confirmDialog({
          title: 'Open Recurring Deposit?',
          body: `<div class="kv"><span class="k">Monthly</span><span class="v">${money(installment)}</span></div>
                 <div class="kv"><span class="k">Tenure</span><span class="v">${months} months</span></div>
                 <div class="xsmall faint" style="margin-top:8px">${PENDING_REMARK}. Your account is debited only when the RD is cleared.</div>`,
          confirmText: 'Open RD',
        });
        if (!ok) return;
        busy(true);
        try {
          const res = await api.post('/api/customer/deposits/rd', { installment, tenure_months: months });
          pendingReceipt({
            txn: res.transaction,
            to: { name: 'Recurring Deposit', account: res.deposit_no },
            type: 'RD Installment',
            headline: 'Recurring deposit opening is under processing',
            onDone: () => navigate(`/deposits?tab=RD&r=${Date.now()}`),
          });
        } catch (e) { err.textContent = e.message; err.classList.remove('hidden'); } finally { busy(false); }
      });
      return;
    }

    const items = current === 'FD' ? data.fd : data.rd;
    body.innerHTML = `
      <div class="stat-grid" style="margin-bottom:12px">
        <div class="stat"><div class="s-label">${current === 'FD' ? 'FD principal' : 'RD invested'}</div>
          <div class="s-value">${money(current === 'FD' ? data.totals.fd_principal : data.totals.rd_principal)}</div></div>
        <div class="stat"><div class="s-label">Maturity value (active)</div><div class="s-value">${money(data.totals.maturity_value)}</div></div>
      </div>
      <div class="card list">
        ${items.length ? items.map((d) => `
          <div class="list-row" style="cursor:default">
            <span class="lr-ico ${d.kind === 'FD' ? 'green' : 'amber'}">${icon('coins', 19)}</span>
            <span class="lr-main">
              <span class="lr-title">${esc(d.dep_no)}</span>
              <span class="lr-sub">${d.rate}% p.a. · ${d.tenure_months}m · ${d.status === 'PENDING' ? '<span class="badge amber">PENDING</span>' : esc(d.status)}${d.kind === 'RD' ? ` · ${money(d.installment)}/mo` : ''}</span>
            </span>
            <span class="lr-end">
              <span class="lr-amount">${money(d.principal)}</span>
              <span class="lr-time">matures ${fmtDate(d.maturity_date)}</span>
            </span>
          </div>
          <div style="padding:0 14px 12px;margin-top:-6px">
            <div class="row between xsmall faint">
              <span>Maturity amount</span><span class="bold" style="color:var(--ink)">${money(d.maturity_amount)}</span>
            </div>
            <div class="row between xsmall faint" style="margin-top:3px">
              <span>Days to maturity</span><span>${d.tenor_left_days}</span>
            </div>
          </div>`).join('') : emptyState({ ico: 'coins', title: `No ${current === 'FD' ? 'fixed' : 'recurring'} deposits`, sub: 'Open one from the “Open New” tab.' })}
      </div>
      <div class="card card-pad xsmall faint center" style="margin-top:12px">${esc(data.note || '')}</div>`;
  }

  b.on('#dep-tabs button', 'click', (e) => {
    current = e.currentTarget.dataset.tab;
    e.currentTarget.parentElement.querySelectorAll('button').forEach((x) => x.classList.remove('active'));
    e.currentTarget.classList.add('active');
    renderTab();
  });

  loadScreen({
    fetcher: () => api.get('/api/customer/deposits'),
    render: (res) => { data = res; renderTab(); },
    skeletonKind: 'list',
    view: b.node('#dep-body'),
  });
});
