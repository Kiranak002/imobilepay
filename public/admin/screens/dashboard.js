/** iMobile - Super Admin dashboard. */
import {
  route, api, setContent, crumb, icon, money, num, esc, fmtDateTime, badge, navigate,
  skeleton, can, bind, currentAdmin, openModal, closeModal, toast, run, content,
} from '../core.js';
import { focusPendingTransactions } from './ledger.js';

function bars(data, { color = '', height = 130, labelEvery = 1 } = {}) {
  const max = Math.max(...data.map((d) => d.value), 1);
  return `<div class="a-bars" style="height:${height}px">
    ${data.map((d, i) => {
      const h = Math.max(3, Math.round((d.value / max) * (height - 22)));
      return `<div class="a-bar-col" title="${esc(d.label)}: ${num(d.value)}">
        <div class="a-bar ${color}" style="height:${h}px"></div>
        <div class="a-bar-label">${i % labelEvery === 0 ? esc(d.label) : ''}</div>
      </div>`;
    }).join('')}
  </div>`;
}

function hbars(data, { color = '' } = {}) {
  const max = Math.max(...data.map((d) => d.value), 1);
  return `<div class="a-hbars">
    ${data.map((d) => `<div class="a-hbar">
      <span class="truncate" title="${esc(d.label)}">${esc(d.label)}</span>
      <span class="track"><span class="fill ${color}" style="width:${Math.max(2, Math.round((d.value / max) * 100))}%"></span></span>
      <span class="val">${num(d.value)}</span>
    </div>`).join('')}
  </div>`;
}

route('/dashboard', () => {
  crumb('Dashboard');
  setContent(`${skeleton(2)}
    <div class="a-stats" id="stats"></div>
    <div class="a-charts" id="charts"></div>`);
  if (!document.querySelector('#stats')) return;

  api.get('/api/admin/dashboard').then((d) => {
    const s = d.stats;
    setContent(`
      <div class="a-page-head">
        <div>
          <h1>Operations overview</h1>
          <div class="sub">Live figures · updated ${fmtDateTime(new Date().toISOString())}</div>
        </div>
        <div class="a-actions">
          ${can('SUPER_ADMIN', 'ADMIN') ? `<button class="a-btn" id="qa-user">${icon('plus')} Create user</button>` : ''}
          ${can('SUPER_ADMIN', 'ADMIN') ? `<button class="a-btn secondary" id="qa-notif">${icon('bell')} Broadcast notice</button>` : ''}
          <button class="a-btn secondary" id="qa-report">${icon('doc')} Reports</button>
        </div>
      </div>

      <div class="a-stats">
        <div class="a-stat"><div class="s-label">Total Customers</div><div class="s-value">${num(s.total_customers)}</div>
          <div class="s-sub">${num(s.active_customers)} active · ${num(s.total_customers - s.active_customers)} suspended/locked</div></div>
        <div class="a-stat g"><div class="s-label">Active Customers</div><div class="s-value">${num(s.active_customers)}</div>
          <div class="s-sub">${num(s.new_customers_7d)} joined in last 7 days</div></div>
        <div class="a-stat p"><div class="s-label">Total Deposits</div><div class="s-value">${money(s.total_demo_deposits, 0)}</div>
          <div class="s-sub">account balances + deposit principals</div></div>
        <div class="a-stat"><div class="s-label">Transactions Today</div><div class="s-value">${num(s.transactions_today)}</div>
          <div class="s-sub">${num(s.total_transactions)} lifetime transactions</div></div>
        <div class="a-stat a" id="stat-pending-approvals" style="cursor:pointer" title="Open the payments waiting for clearance">
          <div class="s-label">Pending Approvals</div><div class="s-value">${num(s.pending_approvals)}</div>
          <div class="s-sub">payments awaiting clearance · click to review</div></div>
        <div class="a-stat a"><div class="s-label">Pending Requests</div><div class="s-value">${num(s.pending_requests)}</div>
          <div class="s-sub">loan applications awaiting review</div></div>
        <div class="a-stat r"><div class="s-label">Support Tickets</div><div class="s-value">${num(s.support_tickets)}</div>
          <div class="s-sub">open / in progress</div></div>
      </div>

      <div class="a-stats">
        <div class="a-stat"><div class="s-label">Total Accounts</div><div class="s-value">${num(s.total_accounts)}</div>
          <div class="s-sub">${num(s.open_fds)} active deposits</div></div>
        <div class="a-stat g"><div class="s-label">Active Loans</div><div class="s-value">${num(s.active_loans)}</div>
          <div class="s-sub"> disbursals</div></div>
        <div class="a-stat a"><div class="s-label">Pending UPI Requests</div><div class="s-value">${num(s.pending_upi_requests)}</div>
          <div class="s-sub">money requests in flight</div></div>
        <div class="a-stat r"><div class="s-label">Blocked Cards</div><div class="s-value">${num(s.blocked_cards)}</div>
          <div class="s-sub">cards currently blocked</div></div>
      </div>

      <div class="a-charts">
        <div class="a-card a-chart"><h4>Customer growth</h4><div class="c-sub">New customers per month (last 12 months)</div>
          ${bars(d.charts.growth, { color: '', labelEvery: 1 })}</div>
        <div class="a-card a-chart"><h4>Transaction volume</h4><div class="c-sub">Successful amount per day (last 14 days, ₹)</div>
          ${bars(d.charts.volume, { color: 'alt', labelEvery: 2 })}</div>
        <div class="a-card a-chart"><h4>Payment activity</h4><div class="c-sub">Transaction count by category (last 30 days)</div>
          ${hbars(d.charts.activity)}</div>
        <div class="a-card a-chart"><h4>Account balances</h4><div class="c-sub">Accounts per balance bucket</div>
          ${hbars(d.charts.buckets.map((b) => ({ label: b.label, value: b.value })))}</div>
        <div class="a-card a-chart"><h4>Support activity</h4><div class="c-sub">Tickets by status</div>
          ${hbars(d.charts.support)}</div>
        <div class="a-card a-chart"><h4>Support trend</h4><div class="c-sub">Tickets raised per day (last 14 days)</div>
          ${bars(d.charts.supportDaily, { color: 'amber', labelEvery: 2 })}</div>
      </div>

      <div class="a-grid2" style="margin-top:14px">
        <div class="a-card">
          <div class="a-card-head"><h3>Recent transactions</h3><button class="a-btn xs ghost" id="all-txns">View all</button></div>
          <div class="a-table-wrap"><table class="a-table">
            <thead><tr><th>Reference</th><th>Customer</th><th>Type</th><th class="num">Amount</th><th>Status</th></tr></thead>
            <tbody>${d.recent_transactions.map((t) => `<tr>
              <td class="mono">${esc(t.ref.slice(-12))}</td>
              <td>${esc(t.customer_name)}</td>
              <td>${esc(t.type)}</td>
              <td class="num">${money(t.amount)}</td>
              <td>${badge(t.status)}</td></tr>`).join('')}</tbody>
          </table></div>
        </div>
        <div class="a-card">
          <div class="a-card-head"><h3>Recent admin activity</h3><button class="a-btn xs ghost" id="all-audit">Audit log</button></div>
          <div class="a-card-pad" style="padding-top:10px">
            <div class="a-timeline">
              ${d.recent_audit.map((a) => `<div class="a-tl">
                <div class="t">${esc(a.action)}</div>
                <div class="m">${esc(a.admin_name)} · ${esc(a.created_fmt)} · ${esc(a.result)}</div>
                ${a.details ? `<div class="b">${esc(a.details)}</div>` : ''}
              </div>`).join('')}
            </div>
          </div>
        </div>
      </div>`);

    const b = bind();
    b.one('#qa-user', 'click', () => navigate('/users?create=1'));
    b.one('#qa-report', 'click', () => navigate('/reports'));
    b.one('#all-txns', 'click', () => navigate('/transactions'));
    b.one('#stat-pending-approvals', 'click', () => { focusPendingTransactions(); navigate('/transactions'); });
    b.one('#all-audit', 'click', () => navigate('/audit'));
    b.one('#qa-notif', 'click', () => {
      const m = openModal({
        title: 'Broadcast notification',
        body: `
          <div id="bc-err" class="a-err-text hidden"></div>
          <div class="a-field"><label class="a-label">Type</label>
            <select class="a-select" id="bc-type">
              <option value="ACCOUNT">Account</option><option value="TRANSACTION">Transaction</option>
              <option value="PAYMENTS">Payments</option><option value="SECURITY">Security</option>
              <option value="OFFERS">Offers</option></select></div>
          <div class="a-field"><label class="a-label">Title</label><input class="a-input" id="bc-title" placeholder="Notice title" /></div>
          <div class="a-field"><label class="a-label">Message</label><textarea class="a-textarea" id="bc-body" placeholder="Message shown to every customer"></textarea></div>
          <div class="a-hint">Sent to all customers (broadcast notification).</div>`,
        foot: `<button class="a-btn secondary" data-cancel>Cancel</button><button class="a-btn" data-send>Send to all</button>`,
      });
      m.querySelector('[data-cancel]').onclick = closeModal;
      m.querySelector('[data-send]').onclick = async () => {
        const out = await run(() => api.post('/api/admin/notifications', {
          scope: 'all',
          type: m.querySelector('#bc-type').value,
          title: m.querySelector('#bc-title').value,
          body: m.querySelector('#bc-body').value,
        }));
        if (out) { closeModal(); toast('Broadcast queued for all customers', 'success'); }
      };
    });
  }).catch((e) => {
    setContent(`<div class="a-notice err">${esc(e.message)}</div>`);
  });
});
