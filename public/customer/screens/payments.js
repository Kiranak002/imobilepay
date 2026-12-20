/** iMobile - payments: hub, money transfer, bill payments, recharge, scan & pay. */
import {
  route, navigate, api, setContent, setTopbar, markActiveNav, bind, icon, money, esc,
  loadScreen, toast, busy, confirmDialog, txnRow, emptyState, qs, onLeave,
  PENDING_REMARK, pendingReceipt,
} from '../core.js';
import { parseUpi } from '../qr.js';

/**
 * The bank a payee's account is held at, read off the IFSC's first four letters — the only
 * thing a transfer actually carries about the other bank. Unknown prefixes say nothing
 * rather than guess.
 */
function bankFromIfsc(ifsc) {
  const code = String(ifsc || '').toUpperCase().slice(0, 4);
  return { ICIC: 'ICICI Bank', SBIN: 'State Bank of India', HDFC: 'HDFC Bank', UTIB: 'Axis Bank',
    KKBK: 'Kotak Mahindra Bank', PUNB: 'Punjab National Bank', IDIB: 'Indian Bank',
    IOBA: 'Indian Overseas Bank', UBIN: 'Union Bank of India', CNRB: 'Canara Bank',
    BARB: 'Bank of Baroda', YESB: 'YES Bank', IDFB: 'IDFC FIRST Bank' }[code] || null;
}

/* ================================ hub ================================ */
route('/payments', () => {
  setTopbar({ title: 'Payments', sub: 'Transfers · Bills · Recharge', back: false });
  setContent(`
    <div class="grid-3" style="margin-bottom:14px">
      <button class="product" data-go="/transfer" style="padding:16px 8px">
        <span class="pico ico-blue">${icon('send', 20)}</span>
        <div class="plabel">Transfer</div><div class="pvalue">Bank · UPI · Mobile</div>
      </button>
      <button class="product" data-go="/bills" style="padding:16px 8px">
        <span class="pico ico-green">${icon('receipt', 20)}</span>
        <div class="plabel">Pay Bills</div><div class="pvalue">8 billers</div>
      </button>
      <button class="product" data-go="/recharge" style="padding:16px 8px">
        <span class="pico ico-amber">${icon('phone', 20)}</span>
        <div class="plabel">Recharge</div><div class="pvalue">Mobile · DTH · FASTag</div>
      </button>
      <button class="product" data-go="/scan" style="padding:16px 8px">
        <span class="pico ico-violet">${icon('qr', 20)}</span>
        <div class="plabel">Scan &amp; Pay</div><div class="pvalue">QR</div>
      </button>
      <button class="product" data-go="/beneficiaries" style="padding:16px 8px">
        <span class="pico ico-blue">${icon('users', 20)}</span>
        <div class="plabel">Beneficiaries</div><div class="pvalue">Manage payees</div>
      </button>
      <button class="product" data-go="/upi" style="padding:16px 8px">
        <span class="pico ico-green">${icon('wallet', 20)}</span>
        <div class="plabel">UPI Center</div><div class="pvalue">Send · Request</div>
      </button>
    </div>

    <div class="section">
      <div class="section-head"><h2>Recent Payments</h2>
        <button class="link" data-go="/transactions">All transactions</button></div>
      <div class="card list" id="recent"></div>
    </div>
  `);
  markActiveNav('payments');
  const b = bind();
  b.on('[data-go]', 'click', (e) => navigate(e.currentTarget.dataset.go));

  api.get('/api/customer/transactions?filter=debit&size=6')
    .then((res) => {
      const host = b.node('#recent');
      if (!host) return;
      host.innerHTML = res.items.length
        ? res.items.map((t) => txnRow(t)).join('')
        : emptyState({ ico: 'send', title: 'No payments yet', sub: 'Try a transfer to get started.' });
      host.querySelectorAll('[data-txn]').forEach((n) =>
        n.addEventListener('click', () => navigate(`/txn/${encodeURIComponent(n.dataset.txn)}`)));
    })
    .catch(() => { /* keep section empty */ });
});

/* ============================== transfer ============================== */
route('/transfer', (params, query) => {
  const mode = (query && query.mode) || 'BENEFICIARY';
  setTopbar({ title: 'Send Money', sub: 'Bank transfer', back: true });

  const modeTabs = `
    <div class="segmented" id="modes">
      ${[['BENEFICIARY', 'Beneficiary'], ['BANK', 'Bank A/c'], ['UPI', 'UPI ID'], ['MOBILE', 'Mobile']]
        .map(([k, l]) => `<button data-mode="${k}" class="${k === mode ? 'active' : ''}">${l}</button>`).join('')}
    </div>`;

  setContent(`
    <div class="card card-pad" style="margin-bottom:12px">
      <div class="small muted" style="margin-bottom:8px">Choose how to pay</div>
      ${modeTabs}
      <div id="fields" style="margin-top:14px"></div>
      <div id="rail-box" class="hidden"></div>
      <div class="field" style="margin-top:4px">
        <label class="label">Amount (₹)</label>
        <div class="input-group"><span class="ig-prefix">₹</span>
          <input class="input" id="amount" inputmode="decimal" placeholder="0.00" /></div>
        <div class="hint" id="limit-hint">Per-transaction limit ₹50,000 · daily ₹2,00,000</div>
      </div>
      <div class="field">
        <label class="label">Note (optional)</label>
        <input class="input" id="note" maxlength="60" placeholder="What's it for?" />
      </div>
      <div id="form-err" class="err-text hidden"></div>
      <button class="btn block" id="review" style="margin-top:6px">${icon('send', 17)} Review &amp; Send</button>
    </div>
  `);
  markActiveNav('payments');

  const b = bind();
  let currentMode = mode;
  let beneficiaries = [];
  let rails = [];
  let rail = 'IMPS';           // the inter-bank rail a bank transfer leaves on
  let limits = { per_txn: 50000, daily: 200000, upi_per_txn: 25000 };
  /* Used until the rails endpoint answers (and if it never does): a bank transfer must
     still be possible, on the one rail every bank account has. */
  const DEFAULT_RAILS = [{
    key: 'IMPS', name: 'IMPS', full: 'Immediate Payment Service', min: 1, max: 500000,
    hint: 'Instant, 24x7 · Minimum ₹1 · up to ₹5,00,000 per transaction',
  }];
  const railSource = () => (rails.length ? rails : DEFAULT_RAILS);
  const railInfo = (key) => railSource().find((r) => r.key === key) || null;
  const inr = (n) => '₹' + Number(n).toLocaleString('en-IN');
  /* Say exactly what the server says when an amount breaks a rail's limits. */
  function railProblem(r, amount) {
    if (!r) return '';
    if (r.min > 0 && amount < r.min) return `${r.name} requires a minimum of ${inr(r.min)}`;
    if (r.max > 0 && amount > r.max) return `${r.name} transfers are limited to ${inr(r.max)} per transaction`;
    return '';
  }
  /* IMPS / NEFT / RTGS apply to a bank transfer only — a UPI or mobile payment is not sent
     on one of those rails. */
  const usesRail = () => currentMode === 'BENEFICIARY' || currentMode === 'BANK';

  const fieldsHost = b.node('#fields');
  function renderFields() {
    const errBox = `<div id="form-err" class="err-text hidden"></div>`;
    if (currentMode === 'BENEFICIARY') {
      fieldsHost.innerHTML = beneficiaries.length
        ? `<div class="field"><label class="label">Saved Beneficiary</label>
             <select class="select" id="ben">
               ${beneficiaries.map((x) => `<option value="${x.id}">${esc(x.name)} · ${x.account_masked} · ${esc(x.bank_name)}</option>`).join('')}
             </select>
             <div class="hint">Choose a saved beneficiary to fill their details.</div></div>${errBox}`
        : `<div class="small muted" style="margin-bottom:10px">No beneficiaries yet.</div>
           <button class="btn soft block" id="add-ben">${icon('userplus', 16)} Add a beneficiary first</button>${errBox}`;
    } else if (currentMode === 'BANK') {
      fieldsHost.innerHTML = `
        <div class="field"><label class="label">Beneficiary Name</label>
          <input class="input" id="bname" placeholder="e.g. Rahul Kumar" /></div>
        <div class="field"><label class="label">Account Number</label>
          <input class="input" id="bacct" inputmode="numeric" placeholder="Account number" /></div>
        <div class="field"><label class="label">IFSC</label>
          <input class="input" id="bifsc" value="ICIC0001234" placeholder="ICIC0001234" /></div>${errBox}`;
    } else if (currentMode === 'UPI') {
      fieldsHost.innerHTML = `
        <div class="field"><label class="label">UPI ID</label>
          <input class="input" id="upid" placeholder="name@icici" />
          <div class="hint">Try rahul@icici.</div></div>${errBox}`;
    } else {
      fieldsHost.innerHTML = `
        <div class="field"><label class="label">Mobile Number</label>
          <input class="input" id="bmobile" inputmode="numeric" maxlength="10" placeholder="10-digit mobile number" />             <div class="hint">Sends to the account linked to this mobile number.</div></div>${errBox}`;
    }
    const add = b.node('#add-ben');
    if (add) add.addEventListener('click', () => navigate('/beneficiaries?add=1'));
    renderRail();
  }

  function renderRail() {
    const host = b.node('#rail-box');
    if (!host) return;
    host.classList.toggle('hidden', !usesRail());
    if (!usesRail()) { updateLimitHint(); return; }
    const chosen = railInfo(rail) || railSource()[0] || null;
    host.innerHTML = `
      <div class="field">
        <label class="label">Transfer mode</label>
        <div class="segmented" id="rails">
          ${railSource().map((r) => `<button data-rail="${r.key}" class="${chosen && r.key === chosen.key ? 'active' : ''}">${esc(r.name)}</button>`).join('')}
        </div>
        <div class="hint" id="rail-hint">${esc(chosen ? chosen.hint : '')}</div>
      </div>`;
    host.querySelectorAll('#rails button').forEach((btn) => btn.addEventListener('click', () => {
      rail = btn.dataset.rail;
      host.querySelectorAll('#rails button').forEach((x) => x.classList.remove('active'));
      btn.classList.add('active');
      const r = railInfo(rail);
      const hint = host.querySelector('#rail-hint');
      if (hint) hint.textContent = r ? r.hint : '';
      updateLimitHint();
    }));
    updateLimitHint();
  }

  function updateLimitHint() {
    const node = b.node('#limit-hint');
    if (!node) return;
    const r = usesRail() ? railInfo(rail) : null;
    if (r) { node.textContent = `${r.name} · ${r.hint}`; return; }
    const cap = currentMode === 'UPI' ? limits.upi_per_txn : limits.per_txn;
    node.textContent = `Per-transaction limit ${inr(cap)} · daily ${inr(limits.daily)}`;
  }

  function showErr(msg) {
    const n = b.node('#form-err');
    if (!n) return;
    n.textContent = msg; n.classList.remove('hidden');
  }

  b.on('#modes button', 'click', (e) => {
    currentMode = e.currentTarget.dataset.mode;
    b.on; // noop
    e.currentTarget.parentElement.querySelectorAll('button').forEach((x) => x.classList.remove('active'));
    e.currentTarget.classList.add('active');
    renderFields();
  });

  loadScreen({
    // The rails and the limit settings are niceties: if either call fails the screen must
    // still open with the saved beneficiaries and a sane IMPS-only fallback.
    fetcher: () => Promise.all([
      api.get('/api/customer/beneficiaries'),
      api.get('/api/customer/transfers/rails').catch(() => null),
      api.get('/api/customer/security/limits').catch(() => null),
    ]),
    render: ([ben, railRes, limitRes]) => {
      beneficiaries = ben.items || [];
      rails = (railRes && railRes.rails) || [];
      if (!rails.length) rails = DEFAULT_RAILS;
      if (limitRes && limitRes.limits) limits = limitRes.limits;
      if (!railInfo(rail)) rail = rails[0].key;
      renderFields();
    },
    skeletonKind: 'form',
    view: fieldsHost,
  });

  b.one('#review', 'click', async () => {
    const amount = Number(String(b.val('#amount')).replace(/[^0-9.]/g, ''));
    const note = b.val('#note');
    if (!(amount > 0)) return showErr('Enter a valid amount.');
    const chosenRail = usesRail() ? railInfo(rail) : null;
    const problem = railProblem(chosenRail, amount);
    if (problem) return showErr(problem);
    const payload = { mode: currentMode, amount, description: note || undefined };
    let label = '';
    /* What the receipt prints about the payee. The server resolves the name for every mode
     * and returns it as the row's counterparty, so that is the name of record; the bank and
     * account come from whatever the screen was given. */
    const to = { name: null, bank: null, account: null, upi: null };
    if (currentMode === 'BENEFICIARY') {
      const sel = b.node('#ben');
      if (!sel) { showErr('Add a beneficiary first.'); return null; }
      payload.beneficiary_id = Number(sel.value);
      label = `to ${sel.options[sel.selectedIndex].text.split(' · ')[0]}`;
      const ben = beneficiaries.find((x) => String(x.id) === String(sel.value));
      if (ben) { to.name = ben.name; to.account = ben.account_no; to.bank = ben.bank_name || bankFromIfsc(ben.ifsc); }
    } else if (currentMode === 'BANK') {
      payload.beneficiary_name = b.val('#bname') || 'Beneficiary';
      payload.account_no = b.val('#bacct');
      payload.ifsc = b.val('#bifsc');
      if (payload.account_no.length < 8) return showErr('Enter a valid account number.');
      if (!payload.beneficiary_name) return showErr('Enter the beneficiary name.');
      label = `to ${payload.beneficiary_name}`;
      to.name = payload.beneficiary_name;
      to.account = payload.account_no;
      to.bank = bankFromIfsc(payload.ifsc);
    } else if (currentMode === 'UPI') {
      payload.upi_id = b.val('#upid');
      if (!payload.upi_id) return showErr('Enter a UPI ID.');
      label = `to ${payload.upi_id}`;
      to.upi = payload.upi_id;
    } else {
      payload.mobile = b.val('#bmobile');
      if (!/^[6-9]\d{9}$/.test(payload.mobile)) return showErr('Enter a valid 10-digit mobile number.');
      label = `to +91 ${payload.mobile}`;
    }

    const ok = await confirmDialog({
      title: 'Confirm transfer',
      body: `<div class="kv"><span class="k">Amount</span><span class="v">${money(amount)}</span></div>
             ${chosenRail ? `<div class="kv"><span class="k">Transfer mode</span><span class="v">${esc(chosenRail.name)} · ${esc(chosenRail.full)}</span></div>` : ''}
             <div class="kv"><span class="k">Paying</span><span class="v">${esc(label)}</span></div>
             <div class="kv"><span class="k">Note</span><span class="v">${esc(note || '—')}</span></div>
             <div class="xsmall faint" style="margin-top:10px">${esc(PENDING_REMARK)}.</div>`,
      confirmText: `Send ${money(amount)}`,
    });
    if (!ok) return null;
    if (chosenRail) payload.rail = chosenRail.key;

    busy(true);
    try {
      const res = await api.post('/api/customer/transfers', payload);
      pendingReceipt({
        txn: res.debit,
        to: { ...to, name: res.debit.counterparty || to.name },
        type: res.debit.type,
        headline: chosenRail ? `${chosenRail.name} transfer is under processing` : 'Transfer is under processing',
        onView: () => navigate(`/txn/${encodeURIComponent(res.debit.ref)}`),
      });
      b.node('#amount').value = '';
      b.node('#note').value = '';
    } catch (e) { showErr(e.message); } finally { busy(false); }
  });
});

/* =============================== bills =============================== */
route('/bills', () => {
  setTopbar({ title: 'Bill Payments', sub: 'Billers', back: true });
  setContent(`<div id="biller-grid" class="grid-2">${''}</div><div id="bill-form"></div>`);
  markActiveNav('payments');

  loadScreen({
    fetcher: () => api.get('/api/customer/billers'),
    render: (res) => {
      const grid = document.querySelector('#biller-grid');
      const ico = { ELECTRICITY: 'bolt', WATER: 'drop', GAS: 'flame', BROADBAND: 'wifi', LANDLINE: 'phone', CREDIT_CARD: 'card', INSURANCE: 'shield', MUNICIPAL: 'building' };
      grid.innerHTML = res.billers.map((bl, i) => `
        <button class="product" data-biller="${i}" style="padding:16px 8px">
          <span class="pico ${i % 3 === 0 ? 'ico-blue' : i % 3 === 1 ? 'ico-green' : 'ico-amber'}">${icon(ico[bl.key] || 'receipt', 20)}</span>
          <div class="plabel">${esc(bl.name)}</div>
          <div class="pvalue">Pay bill</div>
        </button>`).join('');
      if (!res.enabled) {
        grid.insertAdjacentHTML('afterbegin',
          `<div class="form-error" style="grid-column:1/-1">Bill payments are disabled in system settings.</div>`);
      }
      grid.querySelectorAll('[data-biller]').forEach((btn) => btn.addEventListener('click', () => {
        const bl = res.billers[Number(btn.dataset.biller)];
        showBillForm(bl);
      }));
    },
    skeletonKind: 'list',
    view: document.querySelector('#biller-grid'),
  });

  function showBillForm(biller) {
    const host = document.querySelector('#bill-form');
    host.innerHTML = `
      <div class="card card-pad" style="margin-top:14px">
        <div class="row between" style="margin-bottom:12px">
          <div class="bold">${esc(biller.name)} · ${esc(biller.party)}</div>
          <button class="iconbtn ghost" id="close-bill">${icon('x', 18)}</button>
        </div>
        <div id="bill-err" class="err-text hidden"></div>
        <div class="field"><label class="label">${esc(biller.sample)}</label>
          <input class="input" id="consumer" placeholder="${esc(biller.sample)}" /></div>
        <div class="field"><label class="label">Amount (₹)</label>
          <div class="input-group"><span class="ig-prefix">₹</span>
            <input class="input" id="amt" inputmode="decimal" placeholder="${biller.min} – ${biller.max}" /></div>
          <div class="hint">Range ₹${biller.min} – ₹${biller.max.toLocaleString('en-IN')}</div></div>
        <button class="btn block" id="pay-bill">${icon('check', 17)} Pay Bill</button>
      </div>`;
    host.scrollIntoView({ behavior: 'smooth', block: 'start' });
    host.querySelector('#close-bill').onclick = () => { host.innerHTML = ''; };
    host.querySelector('#pay-bill').onclick = async () => {
      const consumer = host.querySelector('#consumer').value.trim();
      const amount = Number(String(host.querySelector('#amt').value).replace(/[^0-9.]/g, ''));
      const err = host.querySelector('#bill-err');
      const fail = (m) => { err.textContent = m; err.classList.remove('hidden'); };
      if (!consumer) return fail('Enter a consumer number.');
      if (!(amount >= biller.min && amount <= biller.max)) return fail(`Amount must be between ₹${biller.min} and ₹${biller.max}.`);
      const ok = await confirmDialog({
        title: `Pay ${biller.name} bill?`,
        body: `<div class="kv"><span class="k">Biller</span><span class="v">${esc(biller.party)}</span></div>
               <div class="kv"><span class="k">Consumer</span><span class="v mono">${esc(consumer)}</span></div>
               <div class="kv"><span class="k">Amount</span><span class="v">${money(amount)}</span></div>`,
        confirmText: `Pay ${money(amount)}`,
      });
      if (!ok) return;
      busy(true);
      try {
        const res = await api.post('/api/customer/bills/pay', { biller: biller.key, consumer_no: consumer, amount });
        pendingReceipt({
          txn: res.transaction,
          to: { name: biller.party, account: consumer },
          type: `${biller.name} Bill`,
          headline: 'Bill payment is under processing',
          onView: () => navigate(`/txn/${encodeURIComponent(res.transaction.ref)}`),
        });
        host.innerHTML = '';
      } catch (e) { fail(e.message); } finally { busy(false); }
    };
  }
});

/* ============================== recharge ============================== */
route('/recharge', () => {
  setTopbar({ title: 'Recharge', sub: 'Mobile · DTH · FASTag ', back: true });
  setContent(`
    <div class="card card-pad">
      <div class="segmented" id="kinds">
        <button data-kind="MOBILE" class="active">Mobile</button>
        <button data-kind="DTH">DTH</button>
        <button data-kind="FASTAG">FASTag</button>
      </div>
      <div id="rc-fields" style="margin-top:14px"></div>
    </div>`);
  markActiveNav('payments');

  const b = bind();
  let opts = null;
  let kind = 'MOBILE';

  function renderFields() {
    const k = opts.kinds.find((x) => x.key === kind);
    b.html('#rc-fields', `
      <div id="rc-err" class="err-text hidden"></div>
      <div class="field"><label class="label">${esc(k.sample)}</label>
        <input class="input" id="rc-num" placeholder="${esc(k.sample)}" /></div>
      <div class="field"><label class="label">Operator</label>
        <select class="select" id="rc-op">${k.operators.map((o) => `<option>${esc(o)}</option>`).join('')}</select></div>
      <div class="field"><label class="label">Amount (₹)</label>
        <div class="pill-tabs" style="justify-content:flex-start;margin-bottom:8px">
          ${k.presets.map((p) => `<button class="chip" data-preset="${p}">₹${p}</button>`).join('')}
        </div>
        <div class="input-group"><span class="ig-prefix">₹</span>
          <input class="input" id="rc-amt" inputmode="decimal" placeholder="Custom amount" /></div></div>
      <button class="btn block" id="rc-go">${icon('refresh', 17)} Recharge Now</button>`);
    b.on('[data-preset]', 'click', (e) => { b.node('#rc-amt').value = e.currentTarget.dataset.preset; });
    b.one('#rc-go', 'click', doRecharge);
  }

  async function doRecharge() {
    const err = b.node('#rc-err');
    const fail = (m) => { err.textContent = m; err.classList.remove('hidden'); };
    const number = b.val('#rc-num');
    const amount = Number(String(b.val('#rc-amt')).replace(/[^0-9.]/g, ''));
    const operator = b.val('#rc-op');
    if (!number || number.length < 6) return fail('Enter a valid number.');
    if (!(amount > 0)) return fail('Enter or pick an amount.');
    const ok = await confirmDialog({
      title: 'Confirm recharge',
      body: `<div class="kv"><span class="k">Type</span><span class="v">${esc(kind)}</span></div>
             <div class="kv"><span class="k">Number</span><span class="v mono">${esc(number)}</span></div>
             <div class="kv"><span class="k">Operator</span><span class="v">${esc(operator)}</span></div>
             <div class="kv"><span class="k">Amount</span><span class="v">${money(amount)}</span></div>`,
      confirmText: `Recharge ${money(amount)}`,
    });
    if (!ok) return;
    busy(true);
    try {
      const res = await api.post('/api/customer/recharge', { kind, number, amount, operator });
      const kindName = kind === 'MOBILE' ? 'Mobile' : kind === 'DTH' ? 'DTH' : 'FASTag';
      pendingReceipt({
        txn: res.transaction,
        to: { name: operator || 'Mobile Operator', account: number },
        type: `${kindName} Recharge`,
        headline: `${kindName} recharge is under processing`,
        onView: () => navigate(`/txn/${encodeURIComponent(res.transaction.ref)}`),
      });
      b.node('#rc-num').value = '';
    } catch (e) { fail(e.message); } finally { busy(false); }
  }

  b.on('#kinds button', 'click', (e) => {
    kind = e.currentTarget.dataset.kind;
    e.currentTarget.parentElement.querySelectorAll('button').forEach((x) => x.classList.remove('active'));
    e.currentTarget.classList.add('active');
    renderFields();
  });

  loadScreen({
    fetcher: () => api.get('/api/customer/recharge/options'),
    render: (res) => {
      if (!res.enabled) {
        setContent(`<div class="errbox">Recharge is disabled in system settings.</div>`);
        return;
      }
      opts = res;
      renderFields();
    },
    skeletonKind: 'form',
    view: b.node('#rc-fields'),
  });
});

/* ============================== scan & pay ============================== */
/* A real camera scanner. Chrome on Android reads QR codes natively through
 * BarcodeDetector; where that is missing (desktop Chrome, Firefox, Safari) the camera
 * still opens and we say so plainly rather than pretending to have scanned something. */
route('/scan', () => {
  setTopbar({ title: 'Scan & Pay', sub: 'Point at a UPI QR code', back: true });
  setContent(`
    <div class="card card-pad">
      <div class="scan-stage" id="stage">
        <video id="cam" class="off" playsinline muted autoplay></video>
        <div class="scan-idle" id="scan-idle">
          <div class="si-ico">${icon('qr', 28)}</div>
          <div class="bold" style="font-size:15px" id="idle-title">Starting the camera…</div>
          <div class="xsmall" style="opacity:.75;max-width:240px" id="idle-body">Allow camera access to scan a UPI QR code</div>
          <button class="btn" id="enable" style="width:auto;padding:11px 18px" hidden>${icon('qr', 16)} Open camera</button>
        </div>
        <div class="qr-frame hidden" id="frame">
          <span class="corner c1"></span><span class="corner c2"></span>
          <span class="corner c3"></span><span class="corner c4"></span>
          <span class="scanline"></span>
        </div>
        <div class="scan-mask hidden" id="mask"></div>
      </div>
      <div class="scan-status" id="scan-status">Point the camera at a UPI QR code</div>
      <div class="stack" style="margin-top:14px">
        <button class="btn secondary" id="torch" hidden>${icon('bolt', 16)} Turn on light</button>
        <button class="btn secondary" id="manual">Enter UPI ID manually</button>
      </div>
    </div>`);
  markActiveNav('payments');

  const video = document.querySelector('#cam');
  const frame = document.querySelector('#frame');
  const maskEl = document.querySelector('#mask');
  const idle = document.querySelector('#scan-idle');
  const idleTitle = document.querySelector('#idle-title');
  const idleBody = document.querySelector('#idle-body');
  const enableBtn = document.querySelector('#enable');
  const statusEl = document.querySelector('#scan-status');
  const torchBtn = document.querySelector('#torch');

  let stream = null;
  let timer = null;
  let stopped = false;
  let torchOn = false;
  const canDecode = 'BarcodeDetector' in window;

  const say = (text, isError = false) => {
    statusEl.textContent = text;
    statusEl.classList.toggle('err', !!isError);
  };

  const stopCamera = () => {
    stopped = true;
    clearInterval(timer);
    timer = null;
    if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
    video.srcObject = null;
    video.classList.add('off');
    torchOn = false;
  };
  onLeave(stopCamera); // never leave the camera running behind another screen

  const idleView = (title, body, retry) => {
    idleTitle.textContent = title;
    idleBody.textContent = body;
    enableBtn.hidden = !retry;
    idle.classList.remove('hidden');
    frame.classList.add('hidden');
    maskEl.classList.add('hidden');
    video.classList.add('off');
  };

  /* ---------------- the pay sheet shown once a code is read ---------------- */
  const paySheet = (pay) => {
    const m = document.querySelector('#modal-host');
    m.classList.remove('hidden');
    m.innerHTML = `<div class="modal">
      <div class="center">
        <span class="lr-ico" style="margin:0 auto 10px;width:52px;height:52px">${icon('qr', 24)}</span>
        <h3 style="margin:0">QR code read</h3>
        <div class="m-body" style="margin-top:5px">Paying <b>${esc(pay.pn || pay.pa)}</b><br/>
          <span class="mono xsmall">${esc(pay.pa)}</span></div>
      </div>
      <div class="field" style="margin-top:14px">
        <label class="label" for="scan-amt">Amount (₹)</label>
        <div class="input-group"><span class="ig-prefix">₹</span>
          <input class="input" id="scan-amt" inputmode="decimal" placeholder="0.00"
            value="${pay.am ? pay.am.toFixed(2) : ''}" ${pay.am ? 'readonly' : ''} /></div>
        ${pay.am ? '<div class="hint">The QR code fixes this amount.</div>' : ''}
      </div>
      <div class="field">
        <label class="label" for="scan-note">Note (optional)</label>
        <input class="input" id="scan-note" maxlength="48" value="${esc(pay.tn || '')}" />
      </div>
      <div id="scan-err" class="err-text hidden"></div>
      <div class="m-actions">
        <button class="btn secondary" data-back>Scan again</button>
        <button class="btn" data-pay>Pay</button>
      </div></div>`;

    const close = () => { m.classList.add('hidden'); m.innerHTML = ''; };
    const fail = (text) => {
      const e = m.querySelector('#scan-err');
      if (e) { e.textContent = text; e.classList.remove('hidden'); }
    };

    m.querySelector('[data-back]').onclick = () => { close(); startCamera(); };
    m.querySelector('[data-pay]').onclick = async () => {
      const amount = Number(String(m.querySelector('#scan-amt').value).replace(/[^0-9.]/g, ''));
      if (!(amount > 0)) return fail('Enter an amount.');
      busy(true);
      try {
        const res = await api.post('/api/customer/upi/send', {
          to: pay.pa, amount, note: m.querySelector('#scan-note').value.trim() || 'Scan & pay',
        });
        close();
        pendingReceipt({
          txn: res.transaction,
          to: { name: res.transaction.counterparty || pay.pn, upi: pay.pa },
          type: 'UPI Transfer',
          headline: 'UPI payment is under processing',
          onView: () => navigate(`/txn/${encodeURIComponent(res.transaction.ref)}`),
        });
      } catch (err) {
        fail(err.message || 'Payment failed');
      } finally { busy(false); }
    };
  };

  const onCode = (text) => {
    const pay = parseUpi(text);
    if (!pay) {
      say('That is not a UPI payment code — try another', true);
      return; // keep the camera running; a wrong QR should not stop scanning
    }
    stopCamera();
    paySheet(pay);
  };

  /* ------------------------------- the camera ------------------------------- */
  const startCamera = async () => {
    stopCamera();
    stopped = false;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      idleView('Camera scanning is not available here',
        'This browser cannot open a camera from a page. Enter the UPI ID instead.', false);
      say('Enter a UPI ID to pay', true);
      return;
    }
    idleView('Starting the camera…', 'Allow camera access to scan a UPI QR code', false);
    say('Opening the camera…');
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
    } catch (err) {
      const denied = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
      idleView(denied ? 'Camera access is blocked' : 'No camera is available',
        denied ? 'Allow camera access for this site, then open the camera again.'
          : 'This device did not hand a camera to the page.', true);
      say(denied ? 'Camera permission is needed to scan' : 'No camera available', true);
      return;
    }

    video.srcObject = stream;
    video.classList.remove('off');
    idle.classList.add('hidden');
    frame.classList.remove('hidden');
    maskEl.classList.remove('hidden');
    // Not awaited: on some devices play() does not settle until frames arrive, and the
    // status line behind it must not wait for the picture to start moving.
    video.play().catch(() => { /* muted + playsinline: nothing to recover from */ });

    const track = stream.getVideoTracks()[0];
    const caps = (track && track.getCapabilities) ? track.getCapabilities() : {};
    torchBtn.hidden = !caps.torch;

    if (!canDecode) {
      // The camera is useful here only as a viewfinder, so say what is missing.
      say('This browser cannot read QR codes — enter the UPI ID instead', true);
      return;
    }
    const detector = new BarcodeDetector({ formats: ['qr_code'] });
    say('Looking for a QR code…');
    timer = setInterval(async () => {
      if (stopped || video.readyState < 2) return;
      try {
        const found = await detector.detect(video);
        if (found && found.length && found[0].rawValue) onCode(found[0].rawValue);
      } catch { /* a dropped frame is not worth interrupting the scan for */ }
    }, 250);
  };

  torchBtn.addEventListener('click', async () => {
    const track = stream && stream.getVideoTracks()[0];
    if (!track) return;
    torchOn = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: torchOn }] });
      torchBtn.innerHTML = `${icon('bolt', 16)} ${torchOn ? 'Turn off light' : 'Turn on light'}`;
    } catch {
      toast('This camera has no light control', 'error');
    }
  });

  enableBtn.addEventListener('click', () => startCamera());
  document.querySelector('#manual').addEventListener('click', () => navigate('/upi/send'));

  startCamera();
});
