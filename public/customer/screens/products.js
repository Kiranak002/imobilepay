/** iMobile - cards & loans. */
import {
  route, navigate, api, setContent, setTopbar, markActiveNav, bind, icon, money, esc,
  loadScreen, toast, busy, confirmDialog, emptyState, fmtDate, fmtDateTime, badgeFor,
} from '../core.js';

/**
 * The card as it is actually issued: near-black with a fine gold guilloche, the bank's own
 * wordmark and product line, a gold chip with the contactless mark beside it, the embossed
 * number, VALID FROM / VALID THRU, the holder's name and the network wordmark. Drawn in CSS
 * (see .card-art in styles.css) rather than using anyone's card artwork.
 *
 * The product line is the brand with the bank's own name stripped — "ICICI Platinum" reads
 * as "Platinum" — because the wordmark above it already says ICICI Bank.
 */
function cardArt(c, { clickable = false } = {}) {
  const product = String(c.brand || '').replace(/^ICICI\s*/i, '').trim() || (c.kind === 'CREDIT' ? 'Credit' : 'Debit');
  const num = esc(String(c.masked || '').replace(/X/g, '•'));
  return `<div class="card-art ${c.kind === 'CREDIT' ? 'credit' : 'debit'} ${c.status === 'BLOCKED' ? 'blocked' : ''}"
      ${clickable ? `data-card="${c.id}" style="cursor:pointer"` : ''}>
    <svg class="ca-rose" viewBox="0 0 120 120" aria-hidden="true" focusable="false">
      <g fill="none" stroke="#c9a13b" stroke-width="1">
        <path d="M34 22c9 7 9 15 0 21-9-6-9-14 0-21zM34 22c-9 7-9 15 0 21 9-6 9-14 0-21zM78 34c9 7 9 15 0 21-9-6-9-14 0-21zM78 34c-9 7-9 15 0 21 9-6 9-14 0-21zM52 62c9 7 9 15 0 21-9-6-9-14 0-21zM52 62c-9 7-9 15 0 21 9-6 9-14 0-21zM96 74c9 7 9 15 0 21-9-6-9-14 0-21zM96 74c-9 7-9 15 0 21 9-6 9-14 0-21zM22 72c9 7 9 15 0 21-9-6-9-14 0-21zM22 72c-9 7-9 15 0 21 9-6 9-14 0-21z"/>
        <path d="M34 32.5 43 43 34 53.5 25 43zM78 44.5 87 55 78 65.5 69 55zM52 72.5 61 83 52 93.5 43 83zM96 84.5 105 95 96 105.5 87 95zM22 82.5 31 93 22 103.5 13 93z"/>
      </g>
    </svg>
    <div class="ca-top">
      <div class="ca-brand">
        <span class="ca-mark">i</span>
        <span class="ca-wordmark">ICICI Bank<small>${esc(product)}</small></span>
      </div>
      <span class="ca-net">${c.kind === 'CREDIT' ? 'VISA' : 'VISA INFINITE'}</span>
    </div>
    <div class="ca-mid">
      <span class="ca-chip"></span>
      ${c.contactless_on === false ? '' : `<span class="ca-wave" aria-label="Contactless">${icon('wifi', 20)}</span>`}
    </div>
    <div class="ca-num">${num}</div>
    <div class="ca-bottom">
      <div class="ca-fields">
        <div class="ca-field"><div class="ca-cap">Valid From</div><div class="ca-val">${esc(c.valid_from || '—')}</div></div>
        <div class="ca-field"><div class="ca-cap">Valid Thru</div><div class="ca-val">${esc(c.expiry || '—')}</div></div>
      </div>
      <div class="ca-field" style="text-align:right">
        <div class="ca-cap">${c.kind === 'CREDIT' ? `Available ${money(c.available_limit)}` : 'Card Holder'}</div>
        <div class="ca-val">${esc((c.holder || '').toUpperCase() || '—')}</div>
      </div>
    </div>
  </div>`;
}

/* ================================ cards hub ================================ */
route('/cards', () => {
  setTopbar({ title: 'Cards', sub: 'Debit & credit cards', back: true });
  setContent(`<div id="cards-wrap"></div>`);
  markActiveNav('more');
  loadScreen({
    fetcher: () => api.get('/api/customer/cards'),
    render: (res) => {
      const host = document.querySelector('#cards-wrap');
      if (!res.items.length) {
        host.innerHTML = emptyState({ ico: 'card', title: 'No cards', sub: 'Cards issued to you appear here.' });
        return;
      }
      host.innerHTML = res.items.map((c) => `
        <div class="section" style="margin-top:8px">
          <div class="section-head"><h2>${c.kind === 'DEBIT' ? 'Debit Card' : 'Credit Card'}</h2>
            ${badgeFor(c.status)}</div>
          ${cardArt(c, { clickable: true })}
          <div class="stat-grid" style="margin-top:10px">
            ${c.kind === 'CREDIT' ? `
              <div class="stat"><div class="s-label">Outstanding</div><div class="s-value" style="font-size:16px">${money(c.outstanding)}</div></div>
              <div class="stat"><div class="s-label">Available limit</div><div class="s-value" style="font-size:16px">${money(c.available_limit)}</div></div>
              <div class="stat"><div class="s-label">Minimum due</div><div class="s-value" style="font-size:16px">${money(c.min_due)}</div><div class="s-sub">due ${fmtDate(c.due_date)}</div></div>
              <div class="stat"><div class="s-label">Credit limit</div><div class="s-value" style="font-size:16px">${money(c.credit_limit)}</div></div>`
              : `
              <div class="stat"><div class="s-label">Per-transaction limit</div><div class="s-value" style="font-size:16px">${money(c.per_txn_limit)}</div></div>
              <div class="stat"><div class="s-label">Daily limit</div><div class="s-value" style="font-size:16px">${money(c.daily_limit)}</div></div>`}
          </div>
        </div>`).join('') + `
        <div class="card card-pad xsmall faint center" style="margin-top:12px">
          Cards are. No card network, issuing bank or processor is involved.
        </div>`;
      host.querySelectorAll('[data-card]').forEach((n) =>
        n.addEventListener('click', () => navigate(`/card/${n.dataset.card}`)));
    },
    skeletonKind: 'hero',
    view: document.querySelector('#cards-wrap'),
  });
});

/* ============================== card detail ============================== */
route('/card/:id', ({ id }) => {
  setTopbar({ title: 'Card Controls', back: true });
  setContent(`<div id="card-detail"></div>`);
  markActiveNav('more');
  loadScreen({
    fetcher: async () => {
      const [cards, txns] = await Promise.all([
        api.get('/api/customer/cards'),
        api.get(`/api/customer/cards/${id}/transactions`),
      ]);
      return { card: cards.items.find((c) => String(c.id) === id), txns };
    },
    render: ({ card, txns }) => {
      if (!card) {
        document.querySelector('#card-detail').innerHTML = emptyState({ ico: 'card', title: 'Card not found' });
        return;
      }
      const isBlocked = card.status === 'BLOCKED';
      document.querySelector('#card-detail').innerHTML = `
        ${cardArt(card)}
        <div class="center" style="margin-top:10px">${badgeFor(card.status)}</div>

        <div class="btn-row" style="margin-top:12px">
          <button class="btn ${isBlocked ? 'success' : 'danger'}" id="toggle-block">
            ${icon(isBlocked ? 'check' : 'lock', 16)} ${isBlocked ? 'Unblock Card' : 'Block Card'}
          </button>
          <button class="btn secondary" id="change-pin">${icon('lock', 16)} Change PIN</button>
        </div>

        <div class="section">
          <div class="section-head"><h2>Card Controls</h2></div>
          <div class="card">
            <div class="setting-row"><div class="grow"><div class="sr-title">Online transactions</div>
              <div class="sr-sub">E-commerce payments</div></div>
              <label class="switch"><input type="checkbox" id="tg-online" ${card.online_on ? 'checked' : ''}><span class="slider"></span></label></div>
            <div class="setting-row"><div class="grow"><div class="sr-title">International transactions</div>
              <div class="sr-sub">Overseas payments</div></div>
              <label class="switch"><input type="checkbox" id="tg-intl" ${card.intl_on ? 'checked' : ''}><span class="slider"></span></label></div>
            <div class="setting-row"><div class="grow"><div class="sr-title">Contactless</div>
              <div class="sr-sub">Tap to pay </div></div>
              <label class="switch"><input type="checkbox" id="tg-cl" ${card.contactless_on ? 'checked' : ''}><span class="slider"></span></label></div>
          </div>
        </div>

        <div class="card card-pad" style="margin-top:12px">
          <div class="bold" style="margin-bottom:10px">Card Limits</div>
          <div id="lim-err" class="err-text hidden"></div>
          <div class="grid-2">
            <div class="field"><label class="label">Per transaction (₹)</label>
              <input class="input" id="lim-per" inputmode="decimal" value="${card.per_txn_limit}" /></div>
            <div class="field"><label class="label">Daily (₹)</label>
              <input class="input" id="lim-daily" inputmode="decimal" value="${card.daily_limit}" /></div>
          </div>
          <button class="btn secondary block" id="save-limits">Save limits</button>
        </div>

        <div class="section">
          <div class="section-head"><h2>${card.kind === 'CREDIT' ? 'Credit Card' : 'Debit Card'} Transactions</h2></div>
          <div class="card list">
            ${txns.items.length ? txns.items.map((t) => `
              <div class="list-row" style="cursor:default">
                <span class="lr-ico ${t.status === 'FAILED' ? 'red' : ''}">${icon('card', 18)}</span>
                <span class="lr-main"><span class="lr-title">${esc(t.merchant)}</span>
                  <span class="lr-sub">${esc(t.category)} · ${fmtDateTime(t.created_at)}</span></span>
                <span class="lr-end"><span class="lr-amount">−${money(t.amount)}</span>
                  <span class="lr-time">${t.status}</span></span>
              </div>`).join('') : emptyState({ ico: 'card', title: 'No card transactions', sub: 'Card spends appear here.' })}
          </div>
        </div>`;

      const b = bind();
      b.one('#toggle-block', 'click', async () => {
        const ok = await confirmDialog({
          title: isBlocked ? 'Unblock this card?' : 'Block this card?',
          body: isBlocked
            ? 'The card will become usable again.'
            : 'All transactions on this card will be declined while blocked.',
          confirmText: isBlocked ? 'Unblock' : 'Block card',
          danger: !isBlocked,
        });
        if (!ok) return;
        busy(true);
        try {
          await api.post(`/api/customer/cards/${id}/${isBlocked ? 'unblock' : 'block'}`, {});
          toast(isBlocked ? 'Card unblocked ' : 'Card blocked ', 'success');
          renderCard();
        } catch (e) { toast(e.message, 'error'); } finally { busy(false); }
      });

      b.one('#change-pin', 'click', () => {
        const m = document.querySelector('#modal-host');
        m.classList.remove('hidden');
        m.innerHTML = `<div class="modal">
          <h3>Change card PIN</h3>
          <div class="m-body">Card PIN defaults to 0000.</div>
          <div id="pin-err" class="err-text hidden" style="margin-top:8px"></div>
          <div class="field" style="margin-top:12px"><label class="label">Current PIN</label>
            <input class="input" id="old-pin" type="password" inputmode="numeric" maxlength="4" placeholder="0000" /></div>
          <div class="field"><label class="label">New 4-digit PIN</label>
            <input class="input" id="new-pin" type="password" inputmode="numeric" maxlength="4" placeholder="••••" /></div>
          <div class="m-actions"><button class="btn secondary" data-close>Cancel</button>
            <button class="btn" data-save>Update PIN</button></div></div>`;
        m.querySelector('[data-close]').onclick = () => { m.classList.add('hidden'); m.innerHTML = ''; };
        m.querySelector('[data-save]').onclick = async () => {
          busy(true);
          try {
            await api.post(`/api/customer/cards/${id}/pin`, {
              old_pin: m.querySelector('#old-pin').value, new_pin: m.querySelector('#new-pin').value,
            });
            m.classList.add('hidden'); m.innerHTML = '';
            toast('Card PIN changed ', 'success');
          } catch (e) {
            const er = m.querySelector('#pin-err');
            er.textContent = e.message; er.classList.remove('hidden');
          } finally { busy(false); }
        };
      });

      async function saveToggles() {
        busy(true);
        try {
          await api.put(`/api/customer/cards/${id}/toggles`, {
            online_on: b.node('#tg-online').checked,
            intl_on: b.node('#tg-intl').checked,
            contactless_on: b.node('#tg-cl').checked,
          });
          toast('Card controls updated ', 'success');
        } catch (e) { toast(e.message, 'error'); } finally { busy(false); }
      }
      ['#tg-online', '#tg-intl', '#tg-cl'].forEach((sel) => b.one(sel, 'change', saveToggles));

      b.one('#save-limits', 'click', async () => {
        const err = b.node('#lim-err');
        busy(true);
        try {
          await api.put(`/api/customer/cards/${id}/limits`, {
            per_txn_limit: Number(b.val('#lim-per')), daily_limit: Number(b.val('#lim-daily')),
          });
          toast('Card limits saved ', 'success');
          renderCard();
        } catch (e) { err.textContent = e.message; err.classList.remove('hidden'); } finally { busy(false); }
      });
    },
    skeletonKind: 'hero',
    view: document.querySelector('#card-detail'),
  });

  function renderCard() { window.dispatchEvent(new Event('hashchange')); }
});

/* ================================ loans ================================ */
route('/loans', () => {
  setTopbar({
    title: 'Loans', sub: 'Loan accounts',
    actions: [{ icon: 'plus', label: 'Apply', onClick: () => navigate('/loans/apply') }],
    back: true,
  });
  setContent(`<div id="loans-wrap"></div>`);
  markActiveNav('more');
  loadScreen({
    fetcher: () => api.get('/api/customer/loans'),
    render: (res) => {
      const host = document.querySelector('#loans-wrap');
      const active = res.items.filter((l) => l.status === 'ACTIVE');
      host.innerHTML = `
        <div class="stat-grid" style="margin-bottom:12px">
          <div class="stat"><div class="s-label">Active loans</div><div class="s-value">${active.length}</div></div>
          <div class="stat"><div class="s-label">Total outstanding</div><div class="s-value">${money(res.active_outstanding)}</div></div>
        </div>
        ${res.enabled === false ? '<div class="form-error">Loans are disabled in system settings.</div>' : ''}
        <div class="card list">
          ${res.items.length ? res.items.map((l) => `
            <button class="list-row" data-loan="${l.id}">
              <span class="lr-ico ${l.status === 'ACTIVE' ? 'blue' : l.status === 'PENDING' ? 'amber' : l.status === 'REJECTED' ? 'red' : 'green'}">
                ${icon('bank', 19)}</span>
              <span class="lr-main">
                <span class="lr-title">${l.kind} Loan</span>
                <span class="lr-sub mono">${esc(l.application_no)} · ${l.rate}% · EMI ${money(l.emi)}</span>
              </span>
              <span class="lr-end">
                <span class="lr-amount">${money(l.outstanding)}</span>
                <span class="lr-time">${l.status}</span>
              </span>
            </button>`).join('') : emptyState({ ico: 'bank', title: 'No loans yet', sub: 'Apply for a loan to see it here.', action: res.enabled ? 'Apply for a loan' : null })}
        </div>
        <div class="card card-pad" style="margin-top:12px">
          <div class="row between">
            <div class="small muted">Applying creates a <b>pending application</b> you can track here.</div>
            <button class="btn sm soft" data-apply>Apply</button>
          </div>
        </div>`;
      host.querySelectorAll('[data-loan]').forEach((n) =>
        n.addEventListener('click', () => navigate(`/loan/${n.dataset.loan}`)));
      host.querySelectorAll('[data-apply], [data-empty-action]').forEach((n) =>
        n.addEventListener('click', () => navigate('/loans/apply')));
    },
    skeletonKind: 'list',
    view: document.querySelector('#loans-wrap'),
  });
});

route('/loan/:id', ({ id }) => {
  setTopbar({ title: 'Loan Details', back: true });
  setContent(`<div id="loan-detail"></div>`);
  markActiveNav('more');
  loadScreen({
    fetcher: () => api.get(`/api/customer/loans/${id}`),
    render: (res) => {
      const l = res.loan;
      document.querySelector('#loan-detail').innerHTML = `
        <div class="amount-hero">
          <div class="ah-label">${l.kind} LOAN · ${l.status}</div>
          <div class="ah-value">${money(l.outstanding)}</div>
          <div class="ah-label">outstanding of ${money(l.principal)}</div>
          <div style="margin-top:8px">${badgeFor(l.status)}</div>
        </div>
        <div class="card card-pad">
          <div class="kv"><span class="k">Application no.</span><span class="v mono">${esc(l.application_no)}</span></div>
          <div class="kv"><span class="k">Loan amount</span><span class="v">${money(l.principal)}</span></div>
          <div class="kv"><span class="k">Outstanding</span><span class="v">${money(l.outstanding)}</span></div>
          <div class="kv"><span class="k">EMI</span><span class="v">${money(l.emi)}</span></div>
          <div class="kv"><span class="k">Interest rate</span><span class="v">${l.rate}% p.a.</span></div>
          <div class="kv"><span class="k">Tenure</span><span class="v">${l.tenure_months} months</span></div>
          <div class="kv"><span class="k">EMIs paid</span><span class="v">${l.emis_paid} / ${l.tenure_months} (${l.paid_percent}%)</span></div>
          <div class="kv"><span class="k">Next payment</span><span class="v">${l.next_due_date ? fmtDate(l.next_due_date) : '—'}</span></div>
        </div>
        <div style="height:8px;background:#eef0f7;border-radius:99px;margin:12px 2px;overflow:hidden">
          <div style="height:100%;width:${l.paid_percent}%;background:linear-gradient(90deg,var(--brand),#f7a24a);border-radius:99px"></div>
        </div>
        ${res.schedule.length ? `
          <div class="section">
            <div class="section-head"><h2>Upcoming EMIs</h2></div>
            <div class="card list">
              ${res.schedule.map((s) => `
                <div class="list-row" style="cursor:default">
                  <span class="lr-ico green">${icon('calendar', 18)}</span>
                  <span class="lr-main"><span class="lr-title">EMI #${s.n} · ${fmtDate(s.date)}</span>
                    <span class="lr-sub">Principal ${money(s.principal)} + interest ${money(s.interest)}</span></span>
                  <span class="lr-end"><span class="lr-amount">${money(s.emi)}</span></span>
                </div>`).join('')}
            </div>
          </div>` : ''}
        <div class="card card-pad xsmall faint center" style="margin-top:12px">${esc(res.note)}</div>`;
    },
    skeletonKind: 'hero',
    view: document.querySelector('#loan-detail'),
  });
});

route('/loans/apply', () => {
  setTopbar({ title: 'Apply for Loan', sub: ' application', back: true });
  setContent(`
    <div class="card card-pad">
      <div class="segmented" id="kind">
        <button data-k="PERSONAL" class="active">Personal</button>
        <button data-k="HOME">Home</button>
        <button data-k="CAR">Car</button>
      </div>
      <div id="err" class="err-text hidden" style="margin-top:10px"></div>
      <div class="field" style="margin-top:12px"><label class="label">Loan amount (₹)</label>
        <div class="input-group"><span class="ig-prefix">₹</span>
          <input class="input" id="amt" inputmode="decimal" placeholder="25,000 – 50,00,000" /></div></div>
      <div class="field"><label class="label">Tenure (months)</label>
        <select class="select" id="ten">
          <option value="12">12 months</option><option value="24">24 months</option>
          <option value="36" selected>36 months</option><option value="60">60 months</option>
          <option value="120">120 months</option><option value="240">240 months</option>
        </select></div>
      <div class="card" style="border-style:dashed;background:#f9faff">
        <div class="setting-row"><div class="grow"><div class="sr-title">Indicative interest</div>
          <div class="sr-sub">Personal 11.5% · Car 9.2% · Home 8.6%</div></div>${icon('info', 18)}</div>
        <div class="setting-row"><div class="grow"><div class="sr-title">Indicative EMI</div>
          <div class="sr-sub" id="emi">Enter an amount to preview</div></div></div>
      </div>
      <button class="btn block" id="go" style="margin-top:14px">${icon('bank', 17)} Submit application</button>
    </div>
    <div class="card card-pad xsmall faint center" style="margin-top:12px">
      Applications are reviewed and updated here.
    </div>`);
  markActiveNav('more');
  const b = bind();
  let kind = 'PERSONAL';
  const rateOf = () => (kind === 'HOME' ? 8.6 : kind === 'CAR' ? 9.2 : 11.5);
  function preview() {
    const amount = Number(String(b.val('#amt')).replace(/[^0-9.]/g, ''));
    const months = Number(b.val('#ten'));
    if (!(amount > 0)) { b.text('#emi', 'Enter an amount to preview'); return; }
    const r = rateOf() / 1200;
    const emi = amount * r * Math.pow(1 + r, months) / (Math.pow(1 + r, months) - 1);
    b.text('#emi', `${money(Math.round(emi))} × ${months} months @ ${rateOf()}%`);
  }
  b.on('#kind button', 'click', (e) => {
    kind = e.currentTarget.dataset.k;
    e.currentTarget.parentElement.querySelectorAll('button').forEach((x) => x.classList.remove('active'));
    e.currentTarget.classList.add('active');
    preview();
  });
  b.on('#amt', 'input', preview);
  b.on('#ten', 'change', preview);

  b.one('#go', 'click', async () => {
    const err = b.node('#err');
    const amount = Number(String(b.val('#amt')).replace(/[^0-9.]/g, ''));
    const tenure = Number(b.val('#ten'));
    if (!(amount >= 25000 && amount <= 5000000)) { err.textContent = 'Amount must be ₹25,000 – ₹50,00,000.'; err.classList.remove('hidden'); return; }
    const ok = await confirmDialog({
      title: 'Submit application?',
      body: `<div class="kv"><span class="k">Type</span><span class="v">${kind} loan</span></div>
             <div class="kv"><span class="k">Amount</span><span class="v">${money(amount)}</span></div>
             <div class="kv"><span class="k">Tenure</span><span class="v">${tenure} months</span></div>`,
      confirmText: 'Submit application',
    });
    if (!ok) return;
    busy(true);
    try {
      const res = await api.post('/api/customer/loans/apply', { kind, amount, tenure_months: tenure });
      const m = document.querySelector('#modal-host');
      m.classList.remove('hidden');
      m.innerHTML = `<div class="modal"><div class="center">
        <div style="width:64px;height:64px;border-radius:50%;background:var(--brand-soft);color:var(--brand);display:flex;align-items:center;justify-content:center;margin:0 auto 10px">${icon('check', 30)}</div>
        <h3 style="margin:0">Application submitted</h3>
        <div class="m-body" style="margin-top:6px">${esc(res.message)}</div>
        <div class="kv" style="text-align:left;margin-top:12px"><span class="k">Application no.</span><span class="v mono">${esc(res.application_no)}</span></div>
        <div class="kv" style="text-align:left"><span class="k">Indicative EMI</span><span class="v">${money(res.emi)}</span></div></div>
        <div class="m-actions"><button class="btn" data-close>Track in My Loans</button></div></div>`;
      m.querySelector('[data-close]').onclick = () => { m.classList.add('hidden'); m.innerHTML = ''; navigate('/loans'); };
    } catch (e) { err.textContent = e.message; err.classList.remove('hidden'); } finally { busy(false); }
  });
});
