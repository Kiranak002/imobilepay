/** iMobile - extras: notifications, offers, rewards, beneficiaries, support. */
import {
  route, navigate, api, setContent, setTopbar, markActiveNav, bind, icon, money, esc,
  loadScreen, toast, busy, confirmDialog, emptyState, fmtDate, fmtDateTime, relTime, qs, renderRoute,
  PENDING_REMARK, pendingReceipt,
} from '../core.js';

/* ============================== notifications ============================== */
route('/notifications', () => {
  setTopbar({
    title: 'Notifications', sub: 'Account · Security · Offers',
    actions: [{ icon: 'check', label: 'Mark all read', onClick: markAll }],
    back: true,
  });
  setContent(`<div id="notif-wrap"></div>`);
  markActiveNav('more');

  const typeIco = { TRANSACTION: 'pay', SECURITY: 'shield', OFFERS: 'tag', ACCOUNT: 'wallet', PAYMENTS: 'receipt' };

  async function markAll() {
    busy(true);
    try {
      await api.post('/api/customer/notifications/read-all', {});
      toast('All notifications marked as read', 'success');
      renderRoute();
    } catch (e) { toast(e.message, 'error'); } finally { busy(false); }
  }

  loadScreen({
    fetcher: () => api.get('/api/customer/notifications'),
    render: (res) => {
      const host = document.querySelector('#notif-wrap');
      host.innerHTML = `
        ${res.unread ? `<div class="row between small muted" style="margin-bottom:8px">
          <span>${res.unread} unread</span><button class="link" id="read-all">Mark all as read</button></div>` : ''}
        <div class="card list">
          ${res.items.length ? res.items.map((n) => `
            <div class="list-row" data-read="${n.id}" style="cursor:${n.is_read ? 'default' : 'pointer'};${n.is_read ? 'opacity:.72' : ''}">
              <span class="lr-ico ${n.type === 'SECURITY' ? 'red' : n.type === 'OFFERS' ? 'violet' : n.type === 'PAYMENTS' ? 'amber' : 'blue'}">
                ${icon(typeIco[n.type] || 'bell', 19)}</span>
              <span class="lr-main">
                <span class="lr-title">${esc(n.title)} ${n.is_read ? '' : '<span style="color:var(--brand)">•</span>'}</span>
                <span class="lr-sub">${esc(n.body)}</span>
                <span class="lr-sub faint">${relTime(n.created_at)}${n.scope === 'BROADCAST' ? ' · broadcast' : ''}</span>
              </span>
              <span class="lr-end">
                <button class="iconbtn ghost" data-del="${n.id}" aria-label="Delete">${icon('trash', 16)}</button>
              </span>
            </div>`).join('') : emptyState({ ico: 'bell', title: 'No notifications', sub: 'Alerts land here.' })}
        </div>`;

      host.querySelectorAll('[data-read]').forEach((n) => n.addEventListener('click', async (e) => {
        if (e.target.closest('[data-del]')) return;
        const id = n.dataset.read;
        const item = res.items.find((x) => String(x.id) === id);
        if (!item || item.is_read) return;
        try { await api.post(`/api/customer/notifications/${id}/read`, {}); renderRoute(); } catch (err) { toast(err.message, 'error'); }
      }));
      host.querySelectorAll('[data-del]').forEach((n) => n.addEventListener('click', async (e) => {
        e.stopPropagation();
        const ok = await confirmDialog({ title: 'Delete notification?', body: 'It will be removed from your list.', confirmText: 'Delete', danger: true });
        if (!ok) return;
        busy(true);
        try {
          await api.del(`/api/customer/notifications/${n.dataset.del}`);
          toast('Notification deleted', 'success');
          renderRoute();
        } catch (err) { toast(err.message, 'error'); } finally { busy(false); }
      }));
      const ra = host.querySelector('#read-all');
      if (ra) ra.addEventListener('click', markAll);
    },
    skeletonKind: 'list',
    view: document.querySelector('#notif-wrap'),
  });
});

/* ================================ offers ================================ */
const OFFER_BANDS = {
  SHOPPING: 'linear-gradient(135deg,#e2620f,#ff9a4d)',
  TRAVEL: 'linear-gradient(135deg,#0b5f55,#18c9b4)',
  DINING: 'linear-gradient(135deg,#b45309,#f0a94a)',
  ELECTRONICS: 'linear-gradient(135deg,#3b1470,#8f74ff)',
  ENTERTAINMENT: 'linear-gradient(135deg,#9f1239,#f0687f)',
};
route('/offers', (params, query) => {
  const cat = (query && query.cat) || 'ALL';
  setTopbar({ title: 'Offers', sub: 'Offers for you', back: true });
  setContent(`
    <div class="chip-row" id="offer-cats" style="margin-bottom:12px">
      ${['ALL', 'SHOPPING', 'TRAVEL', 'DINING', 'ELECTRONICS', 'ENTERTAINMENT']
        .map((c) => `<button class="chip ${c === cat ? 'active' : ''}" data-c="${c}">${c === 'ALL' ? 'All' : c[0] + c.slice(1).toLowerCase()}</button>`).join('')}
    </div>
    <div id="offers-wrap" class="stack"></div>`);
  markActiveNav('more');
  const b = bind();

  loadScreen({
    fetcher: () => api.get('/api/customer/offers'),
    render: (res) => {
      function paint(active) {
        const items = res.items.filter((o) => active === 'ALL' || o.category === active);
        const host = b.node('#offers-wrap');
        host.innerHTML = res.enabled === false
          ? `<div class="form-error">Offers are disabled in system settings.</div>`
          : (items.length ? items.map((o) => `
            <div class="offer-card">
              <div class="oc-band" style="background:${OFFER_BANDS[o.category] || OFFER_BANDS.SHOPPING}">
                <div><div class="bold" style="font-size:16px">${esc(o.title)}</div>
                  <div class="xsmall" style="opacity:.85">${esc(o.category)} · valid till ${fmtDate(o.end_date)}</div></div>
                <span style="font-size:30px">${o.icon === 'plane' ? '✈️' : o.icon === 'coffee' ? '☕' : o.icon === 'film' ? '🎬' : o.icon === 'phone' ? '📱' : o.icon === 'bag' ? '🛍️' : o.icon === 'cart' ? '🛒' : o.icon === 'bed' ? '🏨' : o.icon === 'headphones' ? '🎧' : o.icon === 'shirt' ? '👕' : '🎁'}</span>
              </div>
              <div class="oc-body">
                <div class="oc-desc">${esc(o.description)}</div>
                ${o.code ? `<span class="oc-code">${esc(o.code)}</span>` : ''}
                <div class="xsmall faint" style="margin-top:10px">${esc(o.terms || '')}</div>
              </div>
            </div>`).join('')
            : emptyState({ ico: 'tag', title: 'No offers in this category', sub: 'Try another category.' }));
      }
      paint(cat);
      b.on('#offer-cats .chip', 'click', (e) => {
        e.currentTarget.parentElement.querySelectorAll('.chip').forEach((x) => x.classList.remove('active'));
        e.currentTarget.classList.add('active');
        paint(e.currentTarget.dataset.c);
      });
    },
    skeletonKind: 'list',
    view: b.node('#offers-wrap'),
  });
});

/* ================================ rewards ================================ */
route('/rewards', () => {
  setTopbar({ title: 'Rewards', sub: 'Reward points', back: true });
  setContent(`<div id="rew-wrap"></div>`);
  markActiveNav('more');
  loadScreen({
    fetcher: () => api.get('/api/customer/rewards'),
    render: (res) => {
      document.querySelector('#rew-wrap').innerHTML = `
        <div class="hero" style="background:linear-gradient(135deg,#7a4b00,#c98a1b 70%,#f0b955)">
          <div class="row between">
            <div>
              <p class="hero-label" style="margin-top:0">Reward Points</p>
              <p class="hero-amount">${Number(res.points).toLocaleString('en-IN')}</p>
              <p class="small" style="opacity:.9;margin:6px 0 0">redeemable value ${money(res.cashback_value)}</p>
            </div>
            <span class="hero-chip">${icon('gift', 13)} REWARD POINTS</span>
          </div>
        </div>

        <div class="section">
          <div class="section-head"><h2>Redeem</h2></div>
          <div class="card list">
            ${res.catalog.map((c) => `
              <button class="list-row" data-redeem="${c.points}">
                <span class="lr-ico amber">${icon('gift', 19)}</span>
                <span class="lr-main"><span class="lr-title">${esc(c.name)}</span>
                  <span class="lr-sub">${c.points} points</span></span>
                <span class="lr-end">${res.points >= c.points ? '<span class="badge green">Redeem</span>' : '<span class="badge grey">Locked</span>'}</span>
              </button>`).join('')}
          </div>
          <div class="xsmall faint" style="margin:8px 2px">Point redemption credits your current account at ₹0.40 per point.</div>
        </div>

        <div class="section">
          <div class="section-head"><h2>History</h2></div>
          <div class="card list">
            ${res.history.length ? res.history.map((h) => `
              <div class="list-row" style="cursor:default">
                <span class="lr-ico ${h.delta > 0 ? 'green' : 'amber'}">${icon(h.delta > 0 ? 'plus' : 'send', 17)}</span>
                <span class="lr-main"><span class="lr-title">${esc(h.note)}</span>
                  <span class="lr-sub">${esc(h.created_fmt)}</span></span>
                <span class="lr-end"><span class="lr-amount ${h.delta > 0 ? 'pos' : ''}">${h.delta > 0 ? '+' : ''}${h.delta}</span></span>
              </div>`).join('') : emptyState({ ico: 'gift', title: 'No point activity yet' })}
          </div>
        </div>
        <div class="card card-pad xsmall faint center">${esc(res.note || '')}</div>`;

      const b = bind();
      b.on('[data-redeem]', 'click', async (e) => {
        const pts = Number(e.currentTarget.dataset.redeem);
        if (pts > res.points) { toast('Not enough points', 'error'); return; }
        const ok = await confirmDialog({
          title: 'Redeem points?',
          body: `<div class="kv"><span class="k">Points</span><span class="v">${pts}</span></div>
                 <div class="kv"><span class="k">Cash value</span><span class="v">${money(pts * 0.4)}</span></div>
                 <div class="xsmall faint" style="margin-top:8px">${PENDING_REMARK}. The cash reaches your account once the redemption is cleared.</div>`,
          confirmText: `Redeem ${pts} points`,
        });
        if (!ok) return;
        busy(true);
        try {
          const out = await api.post('/api/customer/rewards/redeem', { points: pts });
          pendingReceipt({
            txn: out.transaction,
            to: { name: 'Your current account' },
            type: 'Reward Redemption',
            headline: 'Reward redemption is under processing',
            onDone: renderRoute,
          });
        } catch (err2) { toast(err2.message, 'error'); } finally { busy(false); }
      });
    },
    skeletonKind: 'hero',
    view: document.querySelector('#rew-wrap'),
  });
});

/* ============================== beneficiaries ============================== */
route('/beneficiaries', (params, query) => {
  const openAdd = query && query.add;
  setTopbar({
    title: 'Beneficiaries', sub: 'Manage payees',
    actions: [{ icon: 'userplus', label: 'Add', onClick: () => showForm() }],
    back: true,
  });
  setContent(`
    <div id="ben-form" class="card card-pad ${openAdd ? '' : 'hidden'}" style="margin-bottom:12px"></div>
    <div id="ben-wrap"></div>`);
  markActiveNav('payments');

  function showForm(existing) {
    const host = document.querySelector('#ben-form');
    host.classList.remove('hidden');
    host.innerHTML = `
      <div class="row between" style="margin-bottom:10px">
        <div class="bold">${existing ? 'Edit beneficiary' : 'Add beneficiary'}</div>
        <button class="iconbtn ghost" id="close-form">${icon('x', 17)}</button>
      </div>
      <div id="ben-err" class="err-text hidden"></div>
      <div class="field"><label class="label">Name</label>
        <input class="input" id="b-name" value="${esc(existing ? existing.name : '')}" placeholder="e.g. Rahul Kumar" /></div>
      <div class="field"><label class="label">Account number</label>
        <input class="input" id="b-acct" inputmode="numeric" value="${esc(existing ? existing.account_no : '')}" placeholder="Account number" /></div>
      <div class="grid-2">
        <div class="field"><label class="label">IFSC</label>
          <input class="input" id="b-ifsc" value="${esc(existing ? existing.ifsc : 'ICIC0001234')}" /></div>
        <div class="field"><label class="label">Nickname</label>
          <input class="input" id="b-nick" value="${esc(existing && existing.nickname ? existing.nickname : '')}" placeholder="Optional" /></div>
      </div>
      <div class="field"><label class="label">UPI ID (optional)</label>
        <input class="input" id="b-upi" value="${esc(existing && existing.upi_id ? existing.upi_id : '')}" placeholder="name@icici" /></div>
      <button class="btn block" id="save-ben">${existing ? 'Save changes' : 'Add beneficiary'}</button>`;
    host.scrollIntoView({ behavior: 'smooth', block: 'start' });
    host.querySelector('#close-form').onclick = () => { host.classList.add('hidden'); host.innerHTML = ''; };
    host.querySelector('#save-ben').onclick = async () => {
      const err = host.querySelector('#ben-err');
      const payload = {
        name: host.querySelector('#b-name').value.trim(),
        account_no: host.querySelector('#b-acct').value.trim(),
        ifsc: host.querySelector('#b-ifsc').value.trim(),
        nickname: host.querySelector('#b-nick').value.trim() || null,
        upi_id: host.querySelector('#b-upi').value.trim() || null,
      };
      const fail = (m) => { err.textContent = m; err.classList.remove('hidden'); };
      if (payload.name.length < 2) return fail('Enter the beneficiary name.');
      if (payload.account_no.length < 8) return fail('Enter a valid account number.');
      busy(true);
      try {
        const out = existing
          ? await api.put(`/api/customer/beneficiaries/${existing.id}`, payload)
          : await api.post('/api/customer/beneficiaries', payload);
        toast(out.message, 'success');
        host.classList.add('hidden'); host.innerHTML = '';
        renderRoute();
      } catch (e) { fail(e.message); } finally { busy(false); }
    };
    if (openAdd && !existing) host.scrollIntoView({ behavior: 'smooth' });
  }

  loadScreen({
    fetcher: () => api.get('/api/customer/beneficiaries'),
    render: (res) => {
      const host = document.querySelector('#ben-wrap');
      host.innerHTML = `
        <div class="row between small muted" style="margin-bottom:8px">
          <span>${res.items.length} saved · limit ${res.limit}</span>
          <button class="link" id="add-link">+ Add beneficiary</button>
        </div>
        <div class="card list">
          ${res.items.length ? res.items.map((x) => `
            <div class="list-row" style="cursor:default">
              <span class="lr-ico">${icon('user', 19)}</span>
              <span class="lr-main">
                <span class="lr-title">${esc(x.name)}${x.nickname ? ` <span class="faint">(${esc(x.nickname)})</span>` : ''}</span>
                <span class="lr-sub mono">${esc(x.account_masked)} · ${esc(x.ifsc)}</span>
                <span class="lr-sub faint">${esc(x.bank_name)}${x.upi_id ? ' · ' + esc(x.upi_id) : ''}</span>
              </span>
              <span class="lr-end row" style="gap:4px">
                <button class="iconbtn ghost" data-send="${x.id}" title="Transfer">${icon('send', 16)}</button>
                <button class="iconbtn ghost" data-edit="${x.id}" title="Edit">${icon('edit', 16)}</button>
                <button class="iconbtn ghost" data-del="${x.id}" title="Delete">${icon('trash', 16)}</button>
              </span>
            </div>`).join('') : emptyState({ ico: 'users', title: 'No beneficiaries yet', sub: 'Add a payee to transfer faster.', action: 'Add a beneficiary' })}
        </div>
        <div class="card card-pad xsmall faint center" style="margin-top:12px">
          beneficiary: <b>Rahul Kumar</b> · XXXX XXXX 7890 · IFSC ICIC0001234
        </div>`;

      host.querySelector('#add-link')?.addEventListener('click', () => showForm());
      host.querySelector('[data-empty-action]')?.addEventListener('click', () => showForm());
      host.querySelectorAll('[data-send]').forEach((n) => n.addEventListener('click', () => {
        navigate('/transfer?mode=BENEFICIARY');
        setTimeout(() => {
          const sel = document.querySelector('#ben');
          if (sel) sel.value = n.dataset.send;
        }, 350);
      }));
      host.querySelectorAll('[data-edit]').forEach((n) => n.addEventListener('click', () => {
        const x = res.items.find((i) => String(i.id) === n.dataset.edit);
        showForm(x);
      }));
      host.querySelectorAll('[data-del]').forEach((n) => n.addEventListener('click', async () => {
        const x = res.items.find((i) => String(i.id) === n.dataset.del);
        const ok = await confirmDialog({
          title: `Delete ${x.name}?`, body: 'This removes the payee from your list.',
          confirmText: 'Delete', danger: true,
        });
        if (!ok) return;
        busy(true);
        try {
          const out = await api.del(`/api/customer/beneficiaries/${x.id}`);
          toast(out.message, 'success');
          renderRoute();
        } catch (e) { toast(e.message, 'error'); } finally { busy(false); }
      }));
      if (openAdd) showForm();
    },
    skeletonKind: 'list',
    view: document.querySelector('#ben-wrap'),
  });
});

/* ================================ support ================================ */
route('/support', () => {
  setTopbar({ title: 'Help & Support', back: true });
  setContent(`<div id="sup-wrap"></div>`);
  markActiveNav('more');
  loadScreen({
    fetcher: () => Promise.all([api.get('/api/customer/support'), api.get('/api/customer/tickets')]),
    render: ([sup, tickets]) => {
      document.querySelector('#sup-wrap').innerHTML = `
        <div class="grid-2">
          <button class="product" id="call-btn" style="padding:16px 8px"><span class="pico ico-green">${icon('phone', 20)}</span>
            <div class="plabel">Call Support</div><div class="pvalue">CALL</div></button>
          <button class="product" id="chat-btn" style="padding:16px 8px"><span class="pico ico-blue">${icon('msg', 20)}</span>
            <div class="plabel">Chat Support</div><div class="pvalue">CHAT</div></button>
          <button class="product" id="raise-btn" style="padding:16px 8px"><span class="pico ico-amber">${icon('alert', 20)}</span>
            <div class="plabel">Raise Complaint</div><div class="pvalue">Creates ticket</div></button>
          <button class="product" id="track-btn" style="padding:16px 8px"><span class="pico ico-violet">${icon('clock', 20)}</span>
            <div class="plabel">Track Complaint</div><div class="pvalue">${tickets.items.length} tickets</div></button>
        </div>

        <div class="card card-pad" style="margin-top:14px">
          <div class="bold" style="margin-bottom:8px">Contact </div>
          <div class="kv"><span class="k">Support phone</span><span class="v">${esc(sup.phone || '—')}</span></div>
          <div class="kv"><span class="k">Support email</span><span class="v">${esc(sup.email || '—')}</span></div>
          <div class="xsmall faint" style="margin-top:6px">${esc(sup.note)}</div>
        </div>

        <div class="section" id="faq-sec">
          <div class="section-head"><h2>FAQ</h2></div>
          <div class="card list">
            ${sup.faq.map((f, i) => `
              <button class="list-row" data-faq="${i}" style="align-items:flex-start">
                <span class="lr-ico">${icon('help', 18)}</span>
                <span class="lr-main"><span class="lr-title">${esc(f.q)}</span>
                  <span class="lr-sub hidden" id="faq-a-${i}" style="white-space:normal">${esc(f.a)}</span></span>
                ${icon('chev', 16)}
              </button>`).join('')}
          </div>
        </div>

        <div class="section">
          <div class="section-head"><h2>My Complaints</h2>
            <button class="link" id="raise-link">Raise new</button></div>
          <div class="card list">
            ${tickets.items.length ? tickets.items.slice(0, 6).map((t) => `
              <button class="list-row" data-tkt="${esc(t.code)}">
                <span class="lr-ico ${t.status === 'OPEN' ? 'amber' : t.status === 'RESOLVED' || t.status === 'CLOSED' ? 'green' : 'blue'}">${icon('msg', 18)}</span>
                <span class="lr-main"><span class="lr-title truncate">${esc(t.subject)}</span>
                  <span class="lr-sub mono">${esc(t.code)} · ${esc(t.category)} · ${fmtDate(t.created_at)}</span></span>
                <span class="lr-end">${badge(t.status)}</span>
              </button>`).join('') : emptyState({ ico: 'msg', title: 'No complaints raised', sub: 'Raise one to see the ticket workflow.' })}
          </div>
        </div>`;

      const b = bind();
      b.on('[data-faq]', 'click', (e) => {
        const i = e.currentTarget.dataset.faq;
        const a = document.querySelector(`#faq-a-${i}`);
        a.classList.toggle('hidden');
      });
      b.on('#call-btn, #chat-btn', 'click', () => toast('Only — this does not place real calls or open real chats.', 'default', 4200));
      b.on('#raise-btn, #raise-link', 'click', () => showRaise());
      b.on('#track-btn', 'click', () => navigate('/tickets'));
      b.on('[data-tkt]', 'click', (e) => navigate(`/ticket/${e.currentTarget.dataset.tkt}`));

      function showRaise() {
        const m = document.querySelector('#modal-host');
        m.classList.remove('hidden');
        m.innerHTML = `<div class="modal">
          <h3>Raise a complaint</h3>
          <div id="tkt-err" class="err-text hidden" style="margin-top:8px"></div>
          <div class="field" style="margin-top:10px"><label class="label">Category</label>
            <select class="select" id="tkt-cat">
              <option value="ACCOUNT">Account</option><option value="PAYMENTS">Payments</option>
              <option value="CARDS">Cards</option><option value="LOANS">Loans</option>
              <option value="UPI">UPI</option><option value="APP_ISSUE">App issue</option>
              <option value="OTHER">Other</option></select></div>
          <div class="field"><label class="label">Priority</label>
            <select class="select" id="tkt-pri"><option>LOW</option><option selected>MEDIUM</option><option>HIGH</option></select></div>
          <div class="field"><label class="label">Subject</label>
            <input class="input" id="tkt-sub" placeholder="Brief summary" /></div>
          <div class="field"><label class="label">Description</label>
            <textarea class="textarea" id="tkt-desc" placeholder="Describe the issue"></textarea></div>
          <div class="m-actions"><button class="btn secondary" data-close>Cancel</button>
            <button class="btn" data-submit>Submit</button></div></div>`;
        m.querySelector('[data-close]').onclick = () => { m.classList.add('hidden'); m.innerHTML = ''; };
        m.querySelector('[data-submit]').onclick = async () => {
          busy(true);
          try {
            const out = await api.post('/api/customer/tickets', {
              category: m.querySelector('#tkt-cat').value,
              priority: m.querySelector('#tkt-pri').value,
              subject: m.querySelector('#tkt-sub').value,
              description: m.querySelector('#tkt-desc').value,
            });
            m.classList.add('hidden'); m.innerHTML = '';
            const done = document.querySelector('#modal-host');
            done.classList.remove('hidden');
            done.innerHTML = `<div class="modal"><div class="center">
              <div style="width:64px;height:64px;border-radius:50%;background:var(--mint-soft);color:var(--mint);display:flex;align-items:center;justify-content:center;margin:0 auto 10px">${icon('check', 30)}</div>
              <h3 style="margin:0">Complaint raised</h3>
              <div class="m-body" style="margin-top:6px">${esc(out.message)}</div></div>
              <div class="m-actions"><button class="btn" data-close2>Track it</button></div></div>`;
            done.querySelector('[data-close2]').onclick = () => { done.classList.add('hidden'); done.innerHTML = ''; renderRoute(); };
          } catch (e) {
            const err = m.querySelector('#tkt-err');
            err.textContent = e.message; err.classList.remove('hidden');
          } finally { busy(false); }
        };
      }
    },
    skeletonKind: 'list',
    view: document.querySelector('#sup-wrap'),
  });
});

function badge(status) {
  const cls = { OPEN: 'amber', IN_PROGRESS: 'blue', RESOLVED: 'green', CLOSED: 'grey' }[status] || 'grey';
  return `<span class="badge ${cls}">${String(status).replace('_', ' ')}</span>`;
}

route('/tickets', () => {
  setTopbar({ title: 'Track Complaints', back: true });
  setContent(`<div id="tkt-wrap"></div>`);
  markActiveNav('more');
  loadScreen({
    fetcher: () => api.get('/api/customer/tickets'),
    render: (res) => {
      document.querySelector('#tkt-wrap').innerHTML = `
        <div class="card list">
          ${res.items.length ? res.items.map((t) => `
            <button class="list-row" data-tkt="${esc(t.code)}">
              <span class="lr-ico ${t.status === 'OPEN' ? 'amber' : t.status === 'RESOLVED' || t.status === 'CLOSED' ? 'green' : 'blue'}">${icon('msg', 18)}</span>
              <span class="lr-main"><span class="lr-title truncate">${esc(t.subject)}</span>
                <span class="lr-sub mono">${esc(t.code)} · ${esc(t.category)} · ${esc(t.priority)}</span>
                <span class="lr-sub faint">${fmtDateTime(t.created_at)}</span></span>
              <span class="lr-end">${badge(t.status)}</span>
            </button>`).join('') : emptyState({ ico: 'msg', title: 'No complaints yet', sub: 'Raise one from Help & Support.' })}
        </div>`;
      document.querySelectorAll('[data-tkt]').forEach((n) =>
        n.addEventListener('click', () => navigate(`/ticket/${n.dataset.tkt}`)));
    },
    skeletonKind: 'list',
    view: document.querySelector('#tkt-wrap'),
  });
});

route('/ticket/:code', ({ code }) => {
  setTopbar({ title: 'Complaint ' + code, back: true });
  setContent(`<div id="tkt-detail"></div>`);
  markActiveNav('more');
  loadScreen({
    fetcher: () => api.get(`/api/customer/tickets/${encodeURIComponent(code)}`),
    render: (res) => {
      const t = res.ticket;
      document.querySelector('#tkt-detail').innerHTML = `
        <div class="card card-pad">
          <div class="row between"><div class="bold">${esc(t.subject)}</div>${badge(t.status)}</div>
          <div class="xsmall faint" style="margin-top:4px">${esc(t.code)} · ${esc(t.category)} · ${esc(t.priority)} · raised ${fmtDateTime(t.created_at)}</div>
        </div>
        <div class="section">
          <div class="section-head"><h2>Conversation</h2></div>
          <div class="timeline">
            ${res.replies.map((r) => `
              <div class="tl-item ${r.author_kind === 'ADMIN' ? 'admin' : ''}">
                <div class="tl-title">${esc(r.author_name)}</div>
                <div class="tl-meta">${r.author_kind === 'ADMIN' ? 'Support team' : 'You'} · ${fmtDateTime(r.created_at)}</div>
                <div class="tl-body">${esc(r.message)}</div>
              </div>`).join('')}
          </div>
        </div>
        ${t.status !== 'CLOSED' ? `
          <div class="card card-pad">
            <div class="bold" style="margin-bottom:8px">Reply</div>
            <div id="rep-err" class="err-text hidden"></div>
            <textarea class="textarea" id="rep-msg" placeholder="Add a message "></textarea>
            <button class="btn block" id="rep-go" style="margin-top:10px">${icon('send', 16)} Send reply</button>
          </div>` : '<div class="card card-pad center small muted">This ticket is closed.</div>'}`;

      const b = bind();
      b.one('#rep-go', 'click', async () => {
        const err = b.node('#rep-err');
        const msg = b.val('#rep-msg');
        if (!msg) { err.textContent = 'Write a message first.'; err.classList.remove('hidden'); return; }
        busy(true);
        try {
          const out = await api.post(`/api/customer/tickets/${encodeURIComponent(code)}/reply`, { message: msg });
          toast(out.message, 'success');
          renderRoute();
        } catch (e) { err.textContent = e.message; err.classList.remove('hidden'); } finally { busy(false); }
      });
    },
    skeletonKind: 'hero',
    view: document.querySelector('#tkt-detail'),
  });
});
