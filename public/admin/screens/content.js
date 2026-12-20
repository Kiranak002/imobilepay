/** iMobile - admin: offers, notifications and the support desk. */
import {
  route, api, setContent, crumb, icon, num, esc, badge, navigate,
  tableHtml, pagerHtml, bindPager, skeleton, empty, can, bind, openModal, closeModal, run,
  confirmDialog, toast,
} from '../core.js';
import { resolveUser } from './products.js';

function sel(id, options, current, labels = null) {
  return `<select class="a-select" id="${id}">${options.map((o, i) =>
    `<option value="${esc(o)}" ${o === current ? 'selected' : ''}>${esc(labels ? labels[i] : o)}</option>`).join('')}</select>`;
}
const TICKET_CATEGORIES = ['ALL', 'ACCOUNT', 'PAYMENTS', 'CARDS', 'LOANS', 'UPI', 'APP_ISSUE', 'OTHER'];
const NOTIF_TYPES = ['ACCOUNT', 'TRANSACTION', 'PAYMENTS', 'SECURITY', 'OFFERS'];

/* ================================ offers ================================ */
let offersCache = null;

route('/offers', () => {
  crumb('Offers');
  setContent(`
    <div class="a-page-head">
      <div><h1>Offers</h1><div class="sub">Promotional cards shown on the customer home screen — edits appear instantly</div></div>
      <div class="a-actions">${can('SUPER_ADMIN', 'ADMIN') ? `<button class="a-btn" id="btn-create">${icon('plus')} New offer</button>` : ''}</div>
    </div>
    <div class="a-card" id="table-card">${skeleton(6)}</div>`);

  const b = bind();
  b.one('#btn-create', 'click', () => openOffer(null, load));

  async function load() {
    const card = document.querySelector('#table-card');
    if (!card) return;
    try {
      const res = await api.get('/api/admin/offers');
      offersCache = res;
      if (!document.querySelector('#table-card')) return;
      card.innerHTML = tableHtml([
        { key: 'title', label: 'Offer', render: (r) => `<b>${esc(r.title)}</b><div class="xsmall faint">${esc(String(r.description).slice(0, 70))}${String(r.description).length > 70 ? '…' : ''}</div>` },
        { key: 'category', label: 'Category', render: (r) => `<span class="a-badge blue">${esc(r.category)}</span>` },
        { key: 'code', label: 'Code', render: (r) => (r.code ? `<span class="mono">${esc(r.code)}</span>` : '—') },
        { key: 'window', label: 'Window', render: (r) => `${esc(r.start_fmt || '—')} → ${esc(r.end_fmt || 'open')}` },
        { key: 'status', label: 'Status', render: (r) => badge(r.status) },
      ], res.items, (r) => can('SUPER_ADMIN', 'ADMIN') ? `
        <button class="a-btn xs secondary" data-edit="${r.id}">${icon('edit', 13)} Edit</button>
        <button class="a-btn xs danger" data-del="${r.id}">Delete</button>` : '')
        || empty('No offers yet', 'Create one to populate the customer Offers tab.');
      card.querySelectorAll('[data-edit]').forEach((n) => n.onclick = () => openOffer(res.items.find((o) => String(o.id) === n.dataset.edit), load));
      card.querySelectorAll('[data-del]').forEach((n) => n.onclick = async () => {
        const o = res.items.find((x) => String(x.id) === n.dataset.del);
        const ok = await confirmDialog({
          title: 'Delete this offer?', body: `“${esc(o.title)}” disappears from every customer app immediately.`,
          confirmText: 'Delete', danger: true,
        });
        if (!ok) return;
        const out = await run(() => api.del(`/api/admin/offers/${n.dataset.del}`));
        if (out) load();
      });
    } catch (e) {
      card.innerHTML = `<div class="a-notice err">${esc(e.message)}</div>`;
    }
  }
  load();
});

function openOffer(o, after) {
  const cats = (offersCache && offersCache.categories) || ['SHOPPING', 'TRAVEL', 'DINING', 'ELECTRONICS', 'ENTERTAINMENT'];
  const m = openModal({
    title: o ? 'Edit offer' : 'Create offer',
    wide: true,
    body: `
      <div class="a-notice info">Offers are marketing content for the. No coupon is redeemable anywhere.</div>
      <div id="of-err" class="a-err-text hidden"></div>
      <div class="a-form-grid">
        <div class="a-field"><label class="a-label">Title *</label><input class="a-input" id="of-title" value="${esc(o ? o.title : '')}" placeholder="e.g. 10% cashback on bill payments" /></div>
        <div class="a-field"><label class="a-label">Category</label>${sel('of-cat', cats, o ? o.category : 'SHOPPING')}</div>
        <div class="a-field"><label class="a-label">Coupon code</label><input class="a-input" id="of-code" value="${esc(o && o.code ? o.code : '')}" placeholder="Optional" /></div>
        <div class="a-field"><label class="a-label">Status</label>${sel('of-status', ['ACTIVE', 'DRAFT', 'EXPIRED'], o ? o.status : 'ACTIVE')}</div>
        <div class="a-field"><label class="a-label">Start date</label><input class="a-input" id="of-start" type="date" value="${esc(o && o.start_date ? String(o.start_date).slice(0, 10) : '')}" /></div>
        <div class="a-field"><label class="a-label">End date</label><input class="a-input" id="of-end" type="date" value="${esc(o && o.end_date ? String(o.end_date).slice(0, 10) : '')}" /></div>
      </div>
      <div class="a-field"><label class="a-label">Description *</label><textarea class="a-textarea" id="of-desc" placeholder="One-liner shown on the customer offer card">${esc(o ? o.description : '')}</textarea></div>
      <div class="a-field"><label class="a-label">Terms</label><textarea class="a-textarea" id="of-terms">${esc(o && o.terms ? o.terms : 'Standard offer terms.')}</textarea></div>`,
    foot: `<button class="a-btn secondary" data-cancel>Cancel</button><button class="a-btn" data-save>${o ? 'Save offer' : 'Create offer'}</button>`,
  });
  m.querySelector('[data-cancel]').onclick = closeModal;
  m.querySelector('[data-save]').onclick = async () => {
    const err = m.querySelector('#of-err');
    const title = m.querySelector('#of-title').value.trim();
    const description = m.querySelector('#of-desc').value.trim();
    if (!title || !description) { err.textContent = 'Title and description are required.'; err.classList.remove('hidden'); return; }
    const payload = {
      title, description,
      category: m.querySelector('#of-cat').value,
      code: m.querySelector('#of-code').value.trim() || null,
      status: m.querySelector('#of-status').value,
      start_date: m.querySelector('#of-start').value || undefined,
      end_date: m.querySelector('#of-end').value || null,
      terms: m.querySelector('#of-terms').value.trim(),
    };
    const out = await run(() => (o ? api.put(`/api/admin/offers/${o.id}`, payload) : api.post('/api/admin/offers', payload)));
    if (out) { closeModal(); toast(out.message, 'success', 4000); if (after) after(); }
  };
}

/* ================================ notifications ================================ */
let notifState = { page: 1 };

route('/notifications', () => {
  crumb('Notifications');
  setContent(`
    <div class="a-page-head">
      <div><h1>Notifications</h1><div class="sub">In-app messages pushed to customers</div></div>
      <div class="a-actions">${can('SUPER_ADMIN', 'ADMIN') ? `<button class="a-btn" id="btn-create">${icon('bell')} New notification</button>` : ''}</div>
    </div>
    <div class="a-notice info">Notifications render inside the customer app bell tray. Scheduled items show as SCHEDULED until their time passes.</div>
    <div class="a-stats" id="notif-stats"></div>
    <div class="a-card" id="table-card">${skeleton(8)}</div>`);

  const b = bind();
  b.one('#btn-create', 'click', () => openNotif(load));

  async function load() {
    const card = document.querySelector('#table-card');
    if (!card) return;
    try {
      const res = await api.get(`/api/admin/notifications?page=${notifState.page}&size=20`);
      if (!document.querySelector('#table-card')) return;
      document.querySelector('#notif-stats').innerHTML = `
        <div class="a-stat"><div class="s-label">Broadcasts</div><div class="s-value">${num(res.stats.broadcast)}</div><div class="s-sub">sent to all customers</div></div>
        <div class="a-stat g"><div class="s-label">Personal</div><div class="s-value">${num(res.stats.personal)}</div><div class="s-sub">targeted messages</div></div>
        <div class="a-stat a"><div class="s-label">Scheduled</div><div class="s-value">${num(res.stats.scheduled)}</div><div class="s-sub">queued for later</div></div>
        <div class="a-stat"><div class="s-label">Total stored</div><div class="s-value">${num(res.total)}</div><div class="s-sub">in the database</div></div>`;

      card.innerHTML = tableHtml([
        { key: 'type', label: 'Type', render: (r) => `<span class="a-badge blue">${esc(r.type)}</span>` },
        { key: 'title', label: 'Title', render: (r) => `<b>${esc(r.title)}</b><div class="xsmall faint">${esc(String(r.body).slice(0, 72))}${String(r.body).length > 72 ? '…' : ''}</div>` },
        { key: 'scope', label: 'Audience', render: (r) => (r.user_id == null
          ? '<span class="a-badge amber">ALL CUSTOMERS</span>'
          : `<b>${esc(r.scope)}</b><div class="xsmall faint mono">${esc(r.customer_id || '')}</div>`) },
        { key: 'status', label: 'Status', render: (r) => badge(r.status) },
        { key: 'created_fmt', label: 'Created' },
      ], res.items, (r) => can('SUPER_ADMIN', 'ADMIN')
        ? `<button class="a-btn xs danger" data-del="${r.id}">Delete</button>` : '')
        + pagerHtml(res);
      bindPager((p) => { notifState.page = p; load(); });
      card.querySelectorAll('[data-del]').forEach((n) => n.onclick = async () => {
        const ok = await confirmDialog({ title: 'Delete notification?', body: 'Removes it from the database (audit-logged).', confirmText: 'Delete', danger: true });
        if (!ok) return;
        const out = await run(() => api.del(`/api/admin/notifications/${n.dataset.del}`));
        if (out) load();
      });
    } catch (e) {
      card.innerHTML = `<div class="a-notice err">${esc(e.message)}</div>`;
    }
  }
  load();
});

function openNotif(after) {
  const m = openModal({
    title: 'New notification',
    body: `
      <div id="nf-err" class="a-err-text hidden"></div>
      <div class="a-form-grid">
        <div class="a-field"><label class="a-label">Audience</label>
          ${sel('nf-scope', ['all', 'user'], 'all', ['All customers (broadcast)', 'One customer'])}</div>
        <div class="a-field"><label class="a-label">Type</label>${sel('nf-type', NOTIF_TYPES, 'ACCOUNT')}</div>
      </div>
      <div class="a-field" id="nf-user-wrap" style="display:none">
        <label class="a-label">Customer *</label>
        <input class="a-input" id="nf-user" placeholder="Mobile number, customer ID or name" />
      </div>
      <div class="a-field"><label class="a-label">Title *</label><input class="a-input" id="nf-title" maxlength="120" placeholder="Message title" /></div>
      <div class="a-field"><label class="a-label">Message *</label><textarea class="a-textarea" id="nf-body" maxlength="500" placeholder="Body shown in the customer bell tray"></textarea></div>
      <div class="a-field"><label class="a-label">Schedule (optional)</label>
        <input class="a-input" id="nf-when" type="datetime-local" />
        <div class="a-hint">Leave empty to send now; a future time stores it as SCHEDULED.</div></div>`,
    foot: `<button class="a-btn secondary" data-cancel>Cancel</button><button class="a-btn" data-save>Send</button>`,
  });
  const scopeSel = m.querySelector('#nf-scope');
  scopeSel.onchange = () => { m.querySelector('#nf-user-wrap').style.display = scopeSel.value === 'user' ? '' : 'none'; };
  m.querySelector('[data-cancel]').onclick = closeModal;
  m.querySelector('[data-save]').onclick = async () => {
    const err = m.querySelector('#nf-err');
    const fail = (msg) => { err.textContent = msg; err.classList.remove('hidden'); };
    const payload = {
      scope: scopeSel.value,
      type: m.querySelector('#nf-type').value,
      title: m.querySelector('#nf-title').value.trim(),
      body: m.querySelector('#nf-body').value.trim(),
      scheduled_at: m.querySelector('#nf-when').value ? new Date(m.querySelector('#nf-when').value).toISOString() : undefined,
    };
    if (!payload.title || !payload.body) return fail('Title and message are required.');
    if (payload.scope === 'user') {
      const term = m.querySelector('#nf-user').value.trim();
      if (!term) return fail('Enter a mobile number, customer ID or name to target one customer.');
      try { payload.user_id = (await resolveUser(term)).id; } catch (e) { return fail(e.message); }
    }
    const out = await run(() => api.post('/api/admin/notifications', payload));
    if (out) { closeModal(); toast(out.message, 'success', 4200); if (after) after(); }
  };
}

/* ================================ support tickets ================================ */
let tktState = { search: '', status: 'ALL', category: 'ALL', priority: 'ALL', page: 1 };

route('/tickets', () => {
  crumb('Support Tickets');
  setContent(`
    <div class="a-page-head">
      <div><h1>Support tickets</h1><div class="sub">Customer complaints and queries — reply, assign and resolve</div></div>
      <div class="a-actions"><button class="a-btn secondary" id="btn-export">${icon('down')} Export CSV</button></div>
    </div>
    <div class="a-filterbar">
      <div class="a-field grow"><label class="a-label">Search</label>
        <input class="a-input" id="f-search" placeholder="Ticket code, subject, customer or mobile" value="${esc(tktState.search)}" /></div>
      <div class="a-field"><label class="a-label">Status</label>${sel('f-status', ['ALL', 'OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'], tktState.status)}</div>
      <div class="a-field"><label class="a-label">Category</label>${sel('f-cat', TICKET_CATEGORIES, tktState.category)}</div>
      <div class="a-field"><label class="a-label">Priority</label>${sel('f-pri', ['ALL', 'HIGH', 'MEDIUM', 'LOW'], tktState.priority)}</div>
      <button class="a-btn secondary" id="f-go">Apply</button>
    </div>
    <div class="a-stats" id="tkt-stats"></div>
    <div class="a-card" id="table-card">${skeleton(8)}</div>`);

  const b = bind();
  const apply = () => {
    tktState.search = b.val('#f-search');
    tktState.status = b.val('#f-status');
    tktState.category = b.val('#f-cat');
    tktState.priority = b.val('#f-pri');
    tktState.page = 1;
    load();
  };
  b.one('#f-go', 'click', apply);
  b.one('#f-search', 'keydown', (e) => { if (e.key === 'Enter') apply(); });
  b.one('#btn-export', 'click', () => run(
    () => api.download(`/api/admin/reports/support?format=csv&search=${encodeURIComponent(tktState.search)}&status=${tktState.status}`, 'imobile-support.csv'),
    'Support report exported (CSV)'
  ));

  async function load() {
    const card = document.querySelector('#table-card');
    if (!card) return;
    try {
      const res = await api.get(`/api/admin/tickets?search=${encodeURIComponent(tktState.search)}&status=${tktState.status}&category=${tktState.category}&priority=${tktState.priority}&page=${tktState.page}&size=20`);
      if (!document.querySelector('#table-card')) return;
      const sc = res.status_counts;
      document.querySelector('#tkt-stats').innerHTML = `
        <div class="a-stat a"><div class="s-label">Open</div><div class="s-value">${num(sc.OPEN || 0)}</div><div class="s-sub">needs first response</div></div>
        <div class="a-stat"><div class="s-label">In progress</div><div class="s-value">${num(sc.IN_PROGRESS || 0)}</div><div class="s-sub">being handled</div></div>
        <div class="a-stat g"><div class="s-label">Resolved</div><div class="s-value">${num(sc.RESOLVED || 0)}</div><div class="s-sub">${num(sc.CLOSED || 0)} closed</div></div>
        <div class="a-stat"><div class="s-label">Matched</div><div class="s-value">${num(res.total)}</div><div class="s-sub">current filter</div></div>`;

      card.innerHTML = tableHtml([
        { key: 'code', label: 'Ticket', render: (r) => `<span class="mono">${esc(r.code)}</span>` },
        { key: 'subject', label: 'Subject', render: (r) => `<b>${esc(r.subject)}</b><div class="xsmall faint">${esc(r.description.slice(0, 64))}${r.description.length > 64 ? '…' : ''}</div>` },
        { key: 'customer_name', label: 'Customer', render: (r) => `<b>${esc(r.customer_name)}</b><div class="xsmall faint mono">${esc(r.customer_id)}</div>` },
        { key: 'category', label: 'Category' },
        { key: 'priority', label: 'Priority', render: (r) => `<span class="a-badge ${r.priority === 'HIGH' ? 'red' : r.priority === 'LOW' ? 'grey' : 'amber'}">${esc(r.priority)}</span>` },
        { key: 'assigned_admin_name', label: 'Assigned', render: (r) => esc(r.assigned_admin_name || '—') },
        { key: 'status', label: 'Status', render: (r) => badge(r.status) },
        { key: 'updated_fmt', label: 'Updated' },
      ], res.items, (r) => `<button class="a-btn xs secondary" data-open="${esc(r.code)}">Open</button>`)
        + pagerHtml(res);
      bindPager((p) => { tktState.page = p; load(); });
      card.querySelectorAll('[data-open]').forEach((n) => n.onclick = () => navigate(`/tickets/${n.dataset.open}`));
    } catch (e) {
      card.innerHTML = `<div class="a-notice err">${esc(e.message)}</div>`;
    }
  }
  load();
});

route('/tickets/:code', ({ code }) => {
  crumb('Support Tickets / Detail');
  setContent(skeleton(5));

  async function load() {
    const [d, list] = await Promise.all([
      api.get(`/api/admin/tickets/${encodeURIComponent(code)}`),
      api.get('/api/admin/tickets?size=1'),
    ]);
    d.admins = list.admins || [];
    const t = d.ticket;
    setContent(`
      <div class="a-page-head">
        <div>
          <button class="a-btn xs ghost" id="back">← Back to tickets</button>
          <h1 style="margin-top:6px">${esc(t.subject)} ${badge(t.status)}</h1>
          <div class="sub"><span class="mono">${esc(t.code)}</span> · ${esc(t.category)} · priority ${esc(t.priority)} · raised ${esc(t.created_fmt)}</div>
        </div>
        <div class="a-actions">
          <a class="a-app-link" href="#/users/${t.user_id}">Open customer →</a>
        </div>
      </div>

      <div class="a-grid2">
        <div class="a-card a-card-pad">
          <h3 style="margin:0 0 8px">Complaint</h3>
          <div class="a-kv"><span class="k">Customer</span><span class="v">${esc(t.customer_name)} <span class="mono">(${esc(t.customer_id)})</span></span></div>
          <div class="a-kv"><span class="k">Mobile</span><span class="v mono">${esc(t.mobile)}</span></div>
          <div class="a-kv"><span class="k">Email</span><span class="v">${esc(t.email || '—')}</span></div>
          <div class="a-kv"><span class="k">Category</span><span class="v">${esc(t.category)}</span></div>
          <div class="a-kv"><span class="k">Priority</span><span class="v">${esc(t.priority)}</span></div>
          <div class="a-kv"><span class="k">Assigned to</span><span class="v">${esc(t.assigned_admin_name || 'Unassigned')}</span></div>
          <div class="a-kv"><span class="k">Last updated</span><span class="v">${esc(t.updated_fmt)}</span></div>
          <div class="a-notice info" style="margin-top:8px">${esc(t.description)}</div>
        </div>

        <div class="a-card a-card-pad">
          <h3 style="margin:0 0 8px">Workflow</h3>
          <div class="a-field"><label class="a-label">Status</label>
            ${sel('w-status', ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'], t.status)}</div>
          <div class="a-field"><label class="a-label">Assign to</label>
            ${sel('w-assign', [''].concat((d.admins || []).map((a) => String(a.id))), String(t.assigned_admin_id || ''),
              ['Unassigned'].concat((d.admins || []).map((a) => `${a.name} (${a.role})`)))}
            <div class="a-hint">Changing status notifies the customer and is audit-logged.</div></div>
          <button class="a-btn" id="w-save">Save workflow</button>

          <div class="a-field" style="margin-top:14px"><label class="a-label">Reply to customer</label>
            <textarea class="a-textarea" id="w-reply" placeholder="Type a reply — it appears in the customer's ticket thread"></textarea></div>
          <button class="a-btn secondary" id="w-send">${icon('msg', 14)} Send reply</button>
        </div>
      </div>

      <div class="a-card" style="margin-top:14px">
        <div class="a-card-head"><h3>Conversation</h3></div>
        <div class="a-card-pad" style="padding-top:10px">
          <div class="a-timeline">
            <div class="a-tl cust">
              <div class="t">${esc(t.customer_name)} raised the complaint</div>
              <div class="m">${esc(t.created_fmt)}</div>
              <div class="b">${esc(t.description)}</div>
            </div>
            ${d.replies.map((r) => `<div class="a-tl ${r.author_kind === 'CUSTOMER' ? 'cust' : ''}">
              <div class="t">${esc(r.author_name)} ${r.author_kind === 'ADMIN' ? '(support)' : ''}</div>
              <div class="m">${esc(r.created_fmt)}</div>
              <div class="b">${esc(r.message)}</div>
            </div>`).join('')}
          </div>
        </div>
      </div>`);

    const b = bind();
    b.one('#back', 'click', () => navigate('/tickets'));
    b.one('#w-save', 'click', async () => {
      const payload = { status: b.val('#w-status') };
      const assign = b.val('#w-assign');
      if (assign !== '') payload.assigned_admin_id = Number(assign);
      const out = await run(() => api.patch(`/api/admin/tickets/${encodeURIComponent(code)}/status`, payload));
      if (out) load();
    });
    b.one('#w-send', 'click', async () => {
      const message = b.val('#w-reply');
      if (!message) { toast('Type a reply first', 'error'); return; }
      const out = await run(() => api.post(`/api/admin/tickets/${encodeURIComponent(code)}/reply`, { message }));
      if (out) { toast('Reply sent to the customer ', 'success'); load(); }
    });
  }

  load().catch((e) => setContent(`<div class="a-notice err">${esc(e.message)}</div>`));
});
