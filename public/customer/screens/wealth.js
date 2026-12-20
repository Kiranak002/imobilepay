/** iMobile - wealth: hub, investments, insurance. */
import {
  route, navigate, api, setContent, setTopbar, markActiveNav, bind, icon, money, esc,
  loadScreen, toast, busy, confirmDialog, emptyState, fmtDate, compactMoney, renderRoute,
  PENDING_REMARK, pendingReceipt,
} from '../core.js';

/* ================================ hub ================================ */
route('/wealth', () => {
  setTopbar({ title: 'Wealth', sub: 'Invest · Protect · Save', back: false });
  setContent(`<div id="wealth-wrap"></div>`);
  markActiveNav('wealth');
  loadScreen({
    fetcher: async () => {
      const [inv, ins] = await Promise.all([
        api.get('/api/customer/investments'),
        api.get('/api/customer/insurance'),
      ]);
      return { inv, ins };
    },
    render: ({ inv, ins }) => {
      const activePolicies = ins.items.filter((p) => p.status === 'ACTIVE');
      document.querySelector('#wealth-wrap').innerHTML = `
        <div class="hero" style="background:linear-gradient(135deg,#8a3305,#e2620f 70%,#f79240)">
          <div class="row between">
            <div>
              <p class="hero-label" style="margin-top:0">Portfolio Value</p>
              <p class="hero-amount">${money(inv.portfolio.value)}</p>
              <p class="small" style="opacity:.85;margin:6px 0 0">
                invested ${money(inv.portfolio.invested)} ·
                <span style="color:#ffe6c2">${inv.portfolio.gain >= 0 ? '+' : ''}${money(inv.portfolio.gain)} (${inv.portfolio.gain_pct}%)</span>
              </p>
            </div>
            <span class="hero-chip">${icon('chart', 13)} OVERVIEW</span>
          </div>
          <div class="hero-acct" style="margin-top:14px">
            <span class="small">Deposits (FD + RD)<br/><b>${money(inv.deposits_total)}</b></span>
            <span class="small">Insurance cover<br/><b>${compactMoney(activePolicies.reduce((s, p) => s + p.coverage, 0))}</b></span>
          </div>
        </div>

        <div class="grid-2" style="margin-top:14px">
          <button class="product" data-go="/investments" style="padding:16px 8px"><span class="pico ico-blue">${icon('chart', 20)}</span><div class="plabel">Investments</div><div class="pvalue">MF · Stocks · Bonds</div></button>
          <button class="product" data-go="/deposits" style="padding:16px 8px"><span class="pico ico-green">${icon('coins', 20)}</span><div class="plabel">Deposits</div><div class="pvalue">FD · RD</div></button>
          <button class="product" data-go="/insurance" style="padding:16px 8px"><span class="pico ico-amber">${icon('shield', 20)}</span><div class="plabel">Insurance</div><div class="pvalue">${activePolicies.length} active policies</div></button>
          <button class="product" data-go="/loans" style="padding:16px 8px"><span class="pico ico-violet">${icon('bank', 20)}</span><div class="plabel">Loans</div><div class="pvalue">Manage loans</div></button>
        </div>

        <div class="section">
          <div class="section-head"><h2>Asset Allocation</h2></div>
          <div class="card card-pad">
            ${inv.groups.map((g) => {
              const pct = inv.portfolio.value ? Math.round((g.value / inv.portfolio.value) * 100) : 0;
              return `<div style="margin-bottom:12px">
                <div class="row between small"><span class="bold">${g.label}</span>
                  <span class="muted">${money(g.value)} · ${pct}%</span></div>
                <div style="height:8px;background:#eef0f7;border-radius:99px;margin-top:5px;overflow:hidden">
                  <div style="height:100%;width:${pct}%;background:linear-gradient(90deg,var(--brand),#f7a24a);border-radius:99px"></div>
                </div>
              </div>`;
            }).join('')}
            <div class="xsmall faint">${esc(inv.note)}</div>
          </div>
        </div>`;
      const b = bind();
      b.on('[data-go]', 'click', (e) => navigate(e.currentTarget.dataset.go));
    },
    skeletonKind: 'hero',
    view: document.querySelector('#wealth-wrap'),
  });
});

/* ============================== investments ============================== */
route('/investments', () => {
  setTopbar({ title: 'Investments', sub: 'Portfolio', back: true });
  setContent(`<div id="inv-wrap"></div>`);
  markActiveNav('wealth');
  loadScreen({
    fetcher: () => api.get('/api/customer/investments'),
    render: (inv) => {
      document.querySelector('#inv-wrap').innerHTML = `
        <div class="stat-grid">
          <div class="stat"><div class="s-label">Portfolio value</div><div class="s-value">${money(inv.portfolio.value)}</div>
            <div class="s-sub">market value</div></div>
          <div class="stat"><div class="s-label">Total invested</div><div class="s-value">${money(inv.portfolio.invested)}</div>
            <div class="s-sub">booked cost</div></div>
          <div class="stat"><div class="s-label">Overall gain</div>
            <div class="s-value ${inv.portfolio.gain >= 0 ? 'pos' : 'danger-text'}">${inv.portfolio.gain >= 0 ? '+' : ''}${money(inv.portfolio.gain)}</div>
            <div class="s-sub">${inv.portfolio.gain_pct}%</div></div>
          <div class="stat"><div class="s-label">Deposits (FD + RD)</div><div class="s-value">${money(inv.deposits_total)}</div>
            <div class="s-sub">principal</div></div>
        </div>

        ${inv.groups.map((g) => `
          <div class="section">
            <div class="section-head"><h2>${g.label}</h2>
              <span class="small muted">${money(g.value)}</span></div>
            <div class="card list">
              ${g.items.length ? g.items.map((it) => `
                <div class="list-row" style="cursor:default">
                  <span class="lr-ico ${g.category === 'MUTUAL_FUNDS' ? 'blue' : g.category === 'STOCKS' ? 'violet' : 'green'}">
                    ${icon(g.category === 'MUTUAL_FUNDS' ? 'pie' : g.category === 'STOCKS' ? 'chart' : 'doc', 19)}</span>
                  <span class="lr-main">
                    <span class="lr-title truncate">${esc(it.name)}</span>
                    <span class="lr-sub">${esc(it.folio)} · ${it.units} units @ ₹${it.nav}</span>
                  </span>
                  <span class="lr-end">
                    <span class="lr-amount">${money(it.current_value)}</span>
                    <span class="lr-time ${it.gain >= 0 ? 'pos' : 'danger-text'}">${it.gain >= 0 ? '+' : ''}${money(it.gain)} (${it.gain_pct}%)</span>
                  </span>
                </div>`).join('') : emptyState({ ico: 'chart', title: 'No holdings', sub: 'Nothing in this category yet.' })}
            </div>
          </div>`).join('')}

        <div class="card card-pad xsmall faint center" style="margin-top:14px">${esc(inv.note)}</div>`;
    },
    skeletonKind: 'hero',
    view: document.querySelector('#inv-wrap'),
  });
});

/* =============================== insurance =============================== */
route('/insurance', () => {
  setTopbar({ title: 'Insurance', sub: 'Policies', back: true });
  setContent(`<div id="ins-wrap"></div>`);
  markActiveNav('wealth');
  loadScreen({
    fetcher: () => api.get('/api/customer/insurance'),
    render: (res) => {
      const host = document.querySelector('#ins-wrap');
      host.innerHTML = `
        <div class="stat-grid" style="margin-bottom:12px">
          <div class="stat"><div class="s-label">Active policies</div>
            <div class="s-value">${res.items.filter((p) => p.status === 'ACTIVE').length}</div></div>
          <div class="stat"><div class="s-label">Total cover</div>
            <div class="s-value">${compactMoney(res.items.reduce((s, p) => s + p.coverage, 0))}</div></div>
        </div>
        ${res.items.map((p, i) => `
          <div class="card card-pad" style="margin-bottom:12px">
            <div class="row between">
              <div class="row" style="gap:10px">
                <span class="lr-ico ${p.kind === 'LIFE' ? 'violet' : p.kind === 'HEALTH' ? 'green' : 'blue'}">
                  ${icon(p.kind === 'MOTOR' ? 'car' : 'shield', 19)}</span>
                <div>
                  <div class="bold">${p.kind === 'LIFE' ? 'Life Insurance' : p.kind === 'HEALTH' ? 'Health Insurance' : 'Motor Insurance'}</div>
                  <div class="xsmall faint mono">${esc(p.policy_no)}</div>
                </div>
              </div>
              <span class="badge ${p.status === 'ACTIVE' ? 'green' : 'amber'}">${p.status}</span>
            </div>
            <div style="margin-top:10px">
              <div class="kv"><span class="k">Provider</span><span class="v">${esc(p.provider)} </span></div>
              <div class="kv"><span class="k">Sum assured</span><span class="v">${money(p.coverage)}</span></div>
              <div class="kv"><span class="k">Premium</span><span class="v">${money(p.premium)}</span></div>
              <div class="kv"><span class="k">Premium due</span><span class="v">${esc(p.premium_due_fmt)}</span></div>
              <div class="kv"><span class="k">Policy period</span><span class="v">${fmtDate(p.start_date)} → ${fmtDate(p.end_date)}</span></div>
            </div>
            <div class="btn-row" style="margin-top:12px">
              <button class="btn sm soft" data-pay="${p.id}">${icon('pay', 15)} Pay premium</button>
              <button class="btn sm secondary" data-docs="${i}">${icon('doc', 15)} Documents</button>
            </div>
          </div>`).join('') || emptyState({ ico: 'shield', title: 'No policies', sub: 'Your policies appear here.' })}
        <div class="card card-pad xsmall faint center">${esc(res.note || '')}</div>`;

      host.querySelectorAll('[data-pay]').forEach((btn) => btn.addEventListener('click', async () => {
        const p = res.items.find((x) => String(x.id) === btn.dataset.pay);
        const ok = await confirmDialog({
          title: 'Pay insurance premium?',
          body: `<div class="kv"><span class="k">Policy</span><span class="v mono">${esc(p.policy_no)}</span></div>
                 <div class="kv"><span class="k">Premium</span><span class="v">${money(p.premium)}</span></div>
                 <div class="xsmall faint" style="margin-top:8px">${PENDING_REMARK}. Your account is debited and the due date moves only when the payment is cleared.</div>`,
          confirmText: `Pay ${money(p.premium)}`,
        });
        if (!ok) return;
        busy(true);
        try {
          const out = await api.post(`/api/customer/insurance/${p.id}/pay-premium`, {});
          pendingReceipt({
            txn: out.transaction,
            to: { name: p.provider, account: p.policy_no },
            type: 'Insurance Premium',
            headline: 'Premium payment is under processing',
            onDone: renderRoute,
          });
        } catch (e) { toast(e.message, 'error'); } finally { busy(false); }
      }));
      host.querySelectorAll('[data-docs]').forEach((btn) => btn.addEventListener('click', () => {
        const p = res.items[Number(btn.dataset.docs)];
        const m = document.querySelector('#modal-host');
        m.classList.remove('hidden');
        m.innerHTML = `<div class="modal">
          <h3>Policy Documents </h3>
          <div class="m-body">Document set for ${esc(p.policy_no)}.</div>
          <div class="card list" style="margin-top:12px;border:1px solid var(--line)">
            <div class="list-row" style="cursor:default"><span class="lr-ico">${icon('doc', 18)}</span>
              <span class="lr-main"><span class="lr-title">Policy Schedule.pdf</span><span class="lr-sub">Generated document</span></span></div>
            <div class="list-row" style="cursor:default"><span class="lr-ico">${icon('doc', 18)}</span>
              <span class="lr-main"><span class="lr-title">Premium Receipt.pdf</span><span class="lr-sub">Last premium</span></span></div>
          </div>
          <div class="xsmall faint" style="margin-top:10px">POLICY DOCUMENTS — not issued by any insurer.</div>
          <div class="m-actions"><button class="btn secondary" data-close>Close</button></div>
        </div>`;
        m.querySelector('[data-close]').onclick = () => { m.classList.add('hidden'); m.innerHTML = ''; };
      }));
    },
    skeletonKind: 'hero',
    view: document.querySelector('#ins-wrap'),
  });
});
