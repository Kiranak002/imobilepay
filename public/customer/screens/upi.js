/** iMobile - UPI module (local only). */
import {
  route, navigate, api, setContent, setTopbar, markActiveNav, bind, icon, money, esc,
  loadScreen, toast, busy, confirmDialog, txnRow, emptyState, fmtDateTime, badgeFor, qs, renderRoute,
  pendingReceipt, PENDING_REMARK,
} from '../core.js';
import { qrSvg, qrPngDataUrl, upiLink } from '../qr.js';

/**
 * A UPI payment is initiated, not settled: the row stays pending for clearance, so the
 * receipt says exactly that and nothing more (see pendingReceipt in core.js).
 */
function upiReceipt(res, { to = null, headline, onDone = null } = {}) {
  return pendingReceipt({
    txn: res.transaction,
    to: to || { name: res.transaction.counterparty, upi: res.transaction.upi_id || null },
    type: res.transaction.type || 'UPI Transfer',
    headline: headline || 'UPI payment is under processing',
    onView: () => navigate(`/txn/${encodeURIComponent(res.transaction.ref)}`),
    onDone,
  });
}

/* ================================ hub ================================ */
route('/upi', () => {
  setTopbar({ title: 'UPI', sub: 'UPI center', back: true });
  setContent('<div id="upi-wrap"></div>');
  markActiveNav('payments');

  loadScreen({
    fetcher: async () => {
      const [profile, requests] = await Promise.all([
        api.get('/api/customer/upi/profile'),
        api.get('/api/customer/upi/requests'),
      ]);
      return { profile, requests };
    },
    render: ({ profile, requests }) => {
      const pending = (requests.incoming || []).filter((r) => r.status === 'PENDING').length;
      const seed = (profile.upi_id || 'upi').split('').reduce((s, c) => s + c.charCodeAt(0), 0);
      let cells = '';
      for (let i = 0; i < 81; i++) {
        const on = ((i * seed + i * i * 7) % 5) < 2;
        const corner = (i % 9 < 3 && i < 27) || (i % 9 > 5 && i < 27) || (i % 9 < 3 && i > 53);
        cells += '<span style="width:12px;height:12px;background:' + (corner || on ? '#10142b' : 'transparent') + ';border-radius:2px"></span>';
      }
      document.querySelector('#upi-wrap').innerHTML = [
        '<div class="hero" style="background:linear-gradient(135deg,#8a3305,#e2620f 70%,#f79240)">',
        '  <div class="row between">',
        '    <div>',
        ' <p class="hero-label" style="margin-top:0">UPI ID</p>',
        '      <p class="hero-amount" style="font-size:23px">' + esc(profile.upi_id || 'Not set') + '</p>',
        '      <p class="small" style="opacity:.9;margin:6px 0 0">' + esc(profile.name) + '</p>',
        '    </div>',
        '    <span class="hero-chip">' + icon('shield', 13) + ' UPI</span>',
        '  </div>',
        '  <div class="hero-acct" style="margin-top:14px">',
        '    <span class="small">Linked account<br/><b class="mono">' + esc(profile.account_masked || '—') + '</b></span>',
        '    <span class="badge" style="background:rgba(255,255,255,.2);color:#fff">' + (profile.pin_set ? 'PIN SET' : 'PIN NOT SET') + '</span>',
        '  </div>',
        '</div>',
        '<div class="grid-2" style="margin-top:14px">',
        '  <button class="product" data-go="/upi/send" style="padding:16px 8px"><span class="pico ico-blue">' + icon('send', 20) + '</span><div class="plabel">Send Money</div><div class="pvalue">Pay a UPI ID</div></button>',
        '  <button class="product" data-go="/upi/request" style="padding:16px 8px"><span class="pico ico-green">' + icon('pay', 20) + '</span><div class="plabel">Request Money</div><div class="pvalue">Ask for payment</div></button>',
        ' <button class="product" data-go="/scan" style="padding:16px 8px"><span class="pico ico-amber">' + icon('qr', 20) + '</span><div class="plabel">Scan &amp; Pay</div><div class="pvalue">Scanner</div></button>',
        '  <button class="product" data-go="/upi/requests" style="padding:16px 8px"><span class="pico ico-violet">' + icon('bell', 20) + '</span><div class="plabel">Requests</div><div class="pvalue">' + (pending ? pending + ' pending' : 'All clear') + '</div></button>',
        '</div>',
        '<div class="section">',
        ' <div class="section-head"><h2>Your QR</h2><button class="link" data-go="/upi/qr">Full screen</button></div>',
        '  <div class="card card-pad center" data-go="/upi/qr" style="cursor:pointer">',
        '    <div style="display:grid;grid-template-columns:repeat(9,12px);gap:2px;justify-content:center;margin:4px 0 8px">' + cells + '</div>',
        '    <div class="small bold">' + esc(profile.upi_id) + '</div>',
        ' <div class="xsmall faint">QR — scanning never initiates a real payment</div>',
        '  </div>',
        '</div>',
        '<div class="section">',
        '  <div class="section-head"><h2>UPI Menu</h2></div>',
        '  <div class="card list">',
        '    <button class="list-row" data-go="/upi/history"><span class="lr-ico">' + icon('clock', 19) + '</span>',
        ' <span class="lr-main"><span class="lr-title">UPI History</span><span class="lr-sub">All UPI transactions</span></span>' + icon('chev', 17) + '</button>',
        '    <button class="list-row" data-go="/upi/settings"><span class="lr-ico violet">' + icon('settings', 19) + '</span>',
        '      <span class="lr-main"><span class="lr-title">Manage UPI ID &amp; Settings</span><span class="lr-sub">Alias, PIN, limits</span></span>' + icon('chev', 17) + '</button>',
        '  </div>',
        '</div>',
      ].join('\n');
      const b = bind();
      b.on('[data-go]', 'click', (e) => navigate(e.currentTarget.dataset.go));
    },
    skeletonKind: 'hero',
    view: document.querySelector('#upi-wrap'),
  });
});

/* ============================== send money ============================== */
route('/upi/send', (params, query) => {
  setTopbar({ title: 'Send via UPI', sub: 'UPI payment', back: true });
  setContent(`
    <div class="card card-pad">
      <div id="err" class="err-text hidden"></div>
      <div class="field"><label class="label">UPI ID / Mobile</label>
        <input class="input" id="to" placeholder="name@icici" value="${esc(query.to || '')}" />
        <div class="hint">Try kiran@icici · rahul@icici</div></div>
      <div class="field"><label class="label">Amount (₹)</label>
        <div class="input-group"><span class="ig-prefix">₹</span>
          <input class="input" id="amt" inputmode="decimal" placeholder="0.00" /></div>
        <div class="hint">UPI limit ₹25,000 per transaction</div></div>
      <div class="field"><label class="label">Note</label>
        <input class="input" id="note" maxlength="50" placeholder="Optional message" /></div>
      <button class="btn block" id="go">${icon('send', 17)} Pay now</button>
    </div>`);
  markActiveNav('payments');
  const b = bind();
  b.one('#go', 'click', async () => {
    const err = b.node('#err');
    const fail = (m) => { err.textContent = m; err.classList.remove('hidden'); };
    const to = b.val('#to');
    const amount = Number(String(b.val('#amt')).replace(/[^0-9.]/g, ''));
    if (!to) return fail('Enter a UPI ID.');
    if (!(amount > 0)) return fail('Enter a valid amount.');
    const ok = await confirmDialog({
      title: 'Confirm UPI payment',
      body: `<div class="kv"><span class="k">To</span><span class="v">${esc(to)}</span></div>
             <div class="kv"><span class="k">Amount</span><span class="v">${money(amount)}</span></div>
             <div class="kv"><span class="k">Note</span><span class="v">${esc(b.val('#note') || '—')}</span></div>`,
      confirmText: `Pay ${money(amount)}`,
    });
    if (!ok) return;
    busy(true);
    try {
      const res = await api.post('/api/customer/upi/send', { to, amount, note: b.val('#note') });
      b.node('#to').value = ''; b.node('#amt').value = '';
      upiReceipt(res, { to: { name: res.transaction.counterparty, upi: to } });
    } catch (e) { fail(e.message); } finally { busy(false); }
  });
});

/* ============================ request money ============================ */
route('/upi/request', () => {
  setTopbar({ title: 'Request Money', sub: 'Ask a contact to pay', back: true });
  setContent(`
    <div class="card card-pad">
      <div id="err" class="err-text hidden"></div>
      <div class="field"><label class="label">From (UPI ID / Mobile)</label>
        <input class="input" id="to" placeholder="name@icici" />
        <div class="hint">Try rahul@icici</div></div>
      <div class="field"><label class="label">Amount (₹)</label>
        <div class="input-group"><span class="ig-prefix">₹</span><input class="input" id="amt" inputmode="decimal" placeholder="0.00" /></div></div>
      <div class="field"><label class="label">Note</label><input class="input" id="note" maxlength="50" placeholder="Why are you requesting?" /></div>
      <button class="btn block" id="go">${icon('pay', 17)} Send request</button>
      <button class="btn ghost block" data-go="/upi/requests" style="margin-top:8px">View my requests</button>
    </div>`);
  markActiveNav('payments');
  const b = bind();
  b.on('[data-go]', 'click', (e) => navigate(e.currentTarget.dataset.go));
  b.one('#go', 'click', async () => {
    const err = b.node('#err');
    const fail = (m) => { err.textContent = m; err.classList.remove('hidden'); };
    const to = b.val('#to');
    const amount = Number(String(b.val('#amt')).replace(/[^0-9.]/g, ''));
    if (!to) return fail('Enter a UPI ID.');
    if (!(amount > 0)) return fail('Enter a valid amount.');
    busy(true);
    try {
      const res = await api.post('/api/customer/upi/request', { to, amount, note: b.val('#note') });
      toast(res.message, 'success');
      b.node('#to').value = ''; b.node('#amt').value = ''; b.node('#note').value = '';
    } catch (e) { fail(e.message); } finally { busy(false); }
  });
});

/* ============================== requests inbox ============================== */
route('/upi/requests', () => {
  setTopbar({ title: 'Money Requests', sub: 'Incoming & outgoing', back: true });
  setContent(`<div id="req-list">${''}</div>`);
  markActiveNav('payments');
  loadScreen({
    fetcher: () => api.get('/api/customer/upi/requests'),
    render: (res) => {
      const incoming = res.incoming || [];
      const outgoing = res.outgoing || [];
      const host = document.querySelector('#req-list');
      host.innerHTML = `
        <div class="section" style="margin-top:0">
          <div class="section-head"><h2>Incoming</h2></div>
          <div class="card list">
            ${incoming.length ? incoming.map((r) => `
              <div class="list-row" style="cursor:default">
                <span class="lr-ico amber">${icon('pay', 19)}</span>
                <span class="lr-main">
                  <span class="lr-title">${esc(r.other_name)} requested</span>
                  <span class="lr-sub">${esc(r.note || 'Money request')} · ${fmtDateTime(r.created_at)}</span>
                </span>
                <span class="lr-end">
                  <span class="lr-amount">${money(r.amount)}</span>
                  <span style="display:flex;gap:6px;justify-content:flex-end;margin-top:5px">
                    ${r.status === 'PENDING'
                      ? `<button class="btn sm" data-accept="${r.id}">Pay</button>
                         <button class="btn sm secondary" data-decline="${r.id}">Decline</button>`
                      : badgeFor(r.status)}
                  </span>
                </span>
              </div>`).join('') : emptyState({ ico: 'pay', title: 'No incoming requests', sub: 'Requests others send you appear here.' })}
          </div>
        </div>
        <div class="section">
          <div class="section-head"><h2>Outgoing</h2></div>
          <div class="card list">
            ${outgoing.length ? outgoing.map((r) => `
              <div class="list-row" style="cursor:default">
                <span class="lr-ico">${icon('send', 19)}</span>
                <span class="lr-main">
                  <span class="lr-title">To ${esc(r.other_name)}</span>
                  <span class="lr-sub">${esc(r.note || 'Money request')} · ${fmtDateTime(r.created_at)}</span>
                </span>
                <span class="lr-end"><span class="lr-amount">${money(r.amount)}</span>
                  <span style="display:flex;justify-content:flex-end;margin-top:5px">${badgeFor(r.status)}</span></span>
              </div>`).join('') : emptyState({ ico: 'send', title: 'No outgoing requests', sub: 'Requests you send appear here.' })}
          </div>
        </div>`;

      host.querySelectorAll('[data-accept]').forEach((btn) => btn.addEventListener('click', async () => {
        const ok = await confirmDialog({
          title: 'Pay this request?',
          body: `${PENDING_REMARK}. The amount leaves your account once the payment is cleared.`,
          confirmText: 'Pay now',
        });
        if (!ok) return;
        busy(true);
        try {
          const out = await api.post(`/api/customer/upi/requests/${btn.dataset.accept}/accept`, {});
          upiReceipt(out, { headline: 'UPI request payment is under processing', onDone: renderRoute });
        } catch (e) { toast(e.message, 'error'); } finally { busy(false); }
      }));
      host.querySelectorAll('[data-decline]').forEach((btn) => btn.addEventListener('click', async () => {
        busy(true);
        try {
          const out = await api.post(`/api/customer/upi/requests/${btn.dataset.decline}/decline`, {});
          toast(out.message || 'Request declined', 'success');
          renderRoute();
        } catch (e) { toast(e.message, 'error'); } finally { busy(false); }
      }));
    },
    skeletonKind: 'list',
    view: document.querySelector('#req-list'),
  });
});

/* ============================== UPI history ============================== */
route('/upi/history', () => {
  setTopbar({ title: 'UPI History', sub: 'UPI transactions', back: true });
  setContent(`<div class="card list" id="hist"></div>`);
  markActiveNav('payments');
  loadScreen({
    fetcher: () => api.get('/api/customer/upi/history'),
    render: (res) => {
      const host = document.querySelector('#hist');
      host.innerHTML = res.items.length
        ? res.items.map((t) => txnRow(t)).join('')
        : emptyState({ ico: 'send', title: 'No UPI transactions yet', sub: 'Make a UPI payment to see it here.' });
      host.querySelectorAll('[data-txn]').forEach((n) =>
        n.addEventListener('click', () => navigate(`/txn/${encodeURIComponent(n.dataset.txn)}`)));
    },
    skeletonKind: 'list',
    view: document.querySelector('#hist'),
  });
});

/* ============================== QR screen ============================== */
/* A real payment QR: a UPI link (`upi://pay?...`) encoded into an actual QR code, with
 * the amount and note folded into the link so the payer's app fills them in. */
route('/upi/qr', () => {
  setTopbar({ title: 'My QR', sub: 'Scan to pay me', back: true });
  setContent(`<div id="qrwrap"></div>`);
  markActiveNav('payments');
  loadScreen({
    fetcher: () => api.get('/api/customer/upi/profile'),
    render: (p) => {
      const wrap = document.querySelector('#qrwrap');
      let amount = 0;
      let note = '';
      const link = () => upiLink({ pa: p.upi_id, pn: p.name, am: amount, tn: note });

      wrap.innerHTML = `
        <div class="qr-shell">
          <div class="qr-brand">
            <img src="./icons/logo.png" alt="" />
            <div style="flex:1;min-width:0">
              <div class="qr-bank">${esc(p.name)}</div>
              <div class="qr-sub">${esc(p.account_masked || 'UPI account')} · ${esc(p.upi_id)}</div>
            </div>
            ${p.pin_set ? `<span class="badge green">UPI active</span>` : `<span class="badge amber">PIN not set</span>`}
          </div>

          <div class="qr-canvas" id="qr-canvas"></div>

          <div class="qr-amount-line" id="qr-amount-line">Scan with any UPI app to pay</div>
          <div class="qr-hint" id="qr-hint">No amount set — the payer can enter any amount</div>

          <div class="qr-form">
            <div class="field" style="margin-bottom:9px">
              <label class="label" for="qr-amt">Amount (optional)</label>
              <div class="input-group">
                <span class="ig-prefix">₹</span>
                <input class="input" id="qr-amt" inputmode="decimal" placeholder="Any amount" autocomplete="off" />
              </div>
            </div>
            <div class="field" style="margin-bottom:0">
              <label class="label" for="qr-note">Note (optional)</label>
              <input class="input" id="qr-note" maxlength="48" placeholder="What is this for?" autocomplete="off" />
            </div>
          </div>

          <div class="qr-actions">
            <button class="btn secondary" id="qr-save">${icon('download', 17)}Download</button>
            <button class="btn secondary" id="qr-share">${icon('send', 17)}Share</button>
            <button class="btn soft" id="qr-copy">${icon('doc', 17)}Copy UPI ID</button>
          </div>
        </div>

        <div class="qr-foot">
          This QR carries your UPI ID. Anyone who scans it pays you directly — money never
          leaves your account from this screen.
        </div>`;

      const canvas = wrap.querySelector('#qr-canvas');
      const amountLine = wrap.querySelector('#qr-amount-line');
      const hintLine = wrap.querySelector('#qr-hint');

      const paint = () => {
        canvas.innerHTML = qrSvg(link(), { scale: 8, quiet: 4, dark: '#10142b', light: '#ffffff' });
        if (amount > 0) {
          amountLine.textContent = `Paying ${money(amount)}`;
          hintLine.textContent = note ? `Note: ${note}` : 'The amount is already filled in when they scan';
        } else {
          amountLine.textContent = 'Scan with any UPI app to pay';
          hintLine.textContent = note ? `Note: ${note}` : 'No amount set — the payer can enter any amount';
        }
      };
      paint();

      let debounce = null;
      const repaintSoon = () => {
        clearTimeout(debounce);
        debounce = setTimeout(paint, 260); // wait for the figure to settle before redrawing
      };
      wrap.querySelector('#qr-amt').addEventListener('input', (e) => {
        const cleaned = String(e.target.value).replace(/[^0-9.]/g, '');
        if (cleaned !== e.target.value) e.target.value = cleaned;
        amount = Number(cleaned) > 0 ? Number(cleaned) : 0;
        repaintSoon();
      });
      wrap.querySelector('#qr-note').addEventListener('input', (e) => {
        note = e.target.value.trim();
        repaintSoon();
      });

      const fileName = () => `imobile-upi-qr${amount > 0 ? `-${amount}` : ''}.png`;
      const pngUrl = () => qrPngDataUrl(link(), { size: 1024, quiet: 4, dark: '#10142b', light: '#ffffff' });

      wrap.querySelector('#qr-save').addEventListener('click', () => {
        const a = document.createElement('a');
        a.href = pngUrl();
        a.download = fileName();
        document.body.appendChild(a);
        a.click();
        a.remove();
        toast('QR saved to your downloads', 'success');
      });

      wrap.querySelector('#qr-share').addEventListener('click', async () => {
        try {
          const blob = await (await fetch(pngUrl())).blob();
          const file = new File([blob], fileName(), { type: 'image/png' });
          if (navigator.canShare && navigator.canShare({ files: [file] })) {
            await navigator.share({ files: [file], title: 'Pay me on UPI', text: `${p.name} · ${p.upi_id}` });
            return;
          }
          await navigator.clipboard.writeText(link());
          toast('Payment link copied — paste it in any chat', 'success');
        } catch (err) {
          if (err && err.name === 'AbortError') return; // the share sheet was dismissed
          toast('Sharing is not available in this browser', 'error');
        }
      });

      wrap.querySelector('#qr-copy').addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(p.upi_id);
          toast('UPI ID copied', 'success');
        } catch {
          toast('Copy is not available in this browser', 'error');
        }
      });
    },
    skeletonKind: 'form',
    view: document.querySelector('#qrwrap'),
  });
});

/* ============================ UPI settings ============================ */
route('/upi/settings', () => {
  setTopbar({ title: 'UPI Settings', sub: 'Manage UPI profile', back: true });
  setContent(`<div id="set-wrap"></div>`);
  markActiveNav('payments');
  loadScreen({
    fetcher: () => Promise.all([api.get('/api/customer/upi/profile'), api.get('/api/customer/security/limits')]),
    render: ([profile, lim]) => {
      document.querySelector('#set-wrap').innerHTML = `
        <div class="card card-pad">
          <div class="bold" style="margin-bottom:10px">UPI ID</div>
          <div id="err1" class="err-text hidden"></div>
          <div class="field">
            <input class="input" id="alias" value="${esc(profile.upi_id)}" />
            <div class="hint">Only @icici aliases exist in this.</div>
          </div>
          <button class="btn secondary block" id="save-alias">Update UPI ID</button>
        </div>
        <div class="card card-pad" style="margin-top:12px">
          <div class="bold" style="margin-bottom:10px">Change UPI PIN </div>
          <div id="err2" class="err-text hidden"></div>
          <div class="field"><label class="label">New 4-6 digit PIN</label>
            <input class="input" id="upin" inputmode="numeric" maxlength="6" placeholder="PIN" /></div>
          <button class="btn secondary block" id="save-pin">Update UPI PIN</button>
        </div>
        <div class="card" style="margin-top:12px">
          <div class="setting-row"><div class="grow"><div class="sr-title">Per-transaction limit</div>
            <div class="sr-sub">From system settings</div></div><div class="bold">${money(lim.limits.upi_per_txn)}</div></div>
          <div class="setting-row"><div class="grow"><div class="sr-title">Daily limit</div>
            <div class="sr-sub">Across all debits</div></div><div class="bold">${money(lim.limits.daily)}</div></div>
          <div class="setting-row"><div class="grow"><div class="sr-title">Linked account</div>
            <div class="sr-sub">${esc(profile.account_masked || '')}</div></div>${badgeFor('ACTIVE')}</div>
        </div>
        <div class="card card-pad xsmall faint center" style="margin-top:12px">${esc(profile.note || '')}</div>`;

      document.querySelector('#save-alias').onclick = async () => {
        const err = document.querySelector('#err1');
        busy(true);
        try {
          const out = await api.put('/api/customer/upi/settings', { upi_id: document.querySelector('#alias').value });
          toast(out.message, 'success');
        } catch (e) { err.textContent = e.message; err.classList.remove('hidden'); } finally { busy(false); }
      };
      document.querySelector('#save-pin').onclick = async () => {
        const err = document.querySelector('#err2');
        busy(true);
        try {
          const out = await api.put('/api/customer/upi/settings', { pin: document.querySelector('#upin').value });
          toast(out.message, 'success');
          document.querySelector('#upin').value = '';
        } catch (e) { err.textContent = e.message; err.classList.remove('hidden'); } finally { busy(false); }
      };
    },
    skeletonKind: 'form',
    view: document.querySelector('#set-wrap'),
  });
});
