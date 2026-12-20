/** iMobile - admin: reports, audit log, system settings, admin users. */
import {
  route, api, setContent, crumb, icon, num, esc, badge,
  tableHtml, pagerHtml, bindPager, skeleton, empty, can, bind, openModal, closeModal, run,
  toast, errBox,
} from '../core.js';

function sel(id, options, current, labels = null) {
  return `<select class="a-select" id="${id}">${options.map((o, i) =>
    `<option value="${esc(o)}" ${o === current ? 'selected' : ''}>${esc(labels ? labels[i] : o)}</option>`).join('')}</select>`;
}

/* ================================ reports ================================ */
const repState = { kind: null, search: '', status: 'ALL' };

route('/reports', () => {
  crumb('Reports');
  setContent(`
    <div class="a-page-head">
      <div><h1>Reports</h1><div class="sub">Preview on screen or download a CSV</div></div>
    </div>
    <div class="a-charts" id="rep-grid">${skeleton(3)}</div>
    <div id="rep-preview"></div>`);

  api.get('/api/admin/reports').then((res) => {
    const grid = document.querySelector('#rep-grid');
    if (!grid) return;
    grid.innerHTML = res.reports.map((r) => `
      <div class="a-card a-chart">
        <h4>${esc(r.title)}</h4>
        <div class="c-sub">${esc(r.description)}</div>
        <div class="a-hint">${r.columns} columns</div>
        <div style="display:flex;gap:8px;margin-top:10px">
          <button class="a-btn sm secondary" data-prev="${r.key}">Preview</button>
          <button class="a-btn sm secondary" data-csv="${r.key}">${icon('down', 13)} CSV</button>
        </div>
      </div>`).join('');
    grid.querySelectorAll('[data-prev]').forEach((b) => b.onclick = () => preview(b.dataset.prev));
    grid.querySelectorAll('[data-csv]').forEach((b) => b.onclick = () => run(
      () => api.download(`/api/admin/reports/${b.dataset.csv}?format=csv&search=${encodeURIComponent(repState.search)}&status=${repState.status}`, `imobile-${b.dataset.csv}.csv`),
      'Report exported (CSV)'
    ));
  }).catch((e) => {
    const grid = document.querySelector('#rep-grid');
    if (grid) grid.innerHTML = errBox(e.message);
  });

  async function preview(kind) {
    repState.kind = kind;
    const host = document.querySelector('#rep-preview');
    if (!host) return;
    host.innerHTML = `<div class="a-card" style="margin-top:14px">${skeleton(6)}</div>`;
    try {
      const res = await api.get(`/api/admin/reports/${kind}?search=${encodeURIComponent(repState.search)}&status=${repState.status}`);
      if (!document.querySelector('#rep-preview')) return;
      const cols = res.headers.map((h) => ({ key: h, label: h }));
      const MAX_PREVIEW = 500;
      const shown = res.rows.slice(0, MAX_PREVIEW);
      const rows = shown.map((arr) => Object.fromEntries(res.headers.map((h, i) => [h, arr[i]])));
      host.innerHTML = `
        <div class="a-card" style="margin-top:14px">
          <div class="a-card-head"><h3>${esc(res.title)}</h3>
            <button class="a-btn xs secondary" id="rep-csv">${icon('down', 13)} Download CSV</button></div>
          <div class="a-filterbar">
            <div class="a-field grow"><label class="a-label">Search within report</label>
              <input class="a-input" id="rp-search" placeholder="Customer name, ID, reference…" value="${esc(repState.search)}" /></div>
            <div class="a-field"><label class="a-label">Status</label>
              ${sel('rp-status', ['ALL', 'ACTIVE', 'SUSPENDED', 'SUCCESSFUL', 'PENDING', 'FAILED', 'BLOCKED', 'APPROVED', 'REJECTED', 'OPEN', 'RESOLVED'], repState.status)}</div>
            <button class="a-btn secondary" id="rp-go">Apply</button>
          </div>
          <div class="a-hint" style="padding:0 16px 10px">${esc(res.note)} — ${num(res.count)} row(s)${res.rows.length > MAX_PREVIEW ? `, preview shows the first ${MAX_PREVIEW}; download the CSV for all` : ''}.</div>
          <div class="a-table-wrap" style="max-height:460px;overflow:auto">
            <table class="a-table">
              <thead><tr>${res.headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
              <tbody>${rows.map((r) => `<tr>${res.headers.map((h) => `<td>${esc(r[h] ?? '—')}</td>`).join('')}</tr>`).join('') || ''}</tbody>
            </table>
          </div>
        </div>`;
      const b = bind(host);
      b.one('#rp-go', 'click', () => { repState.search = b.val('#rp-search'); repState.status = b.val('#rp-status'); preview(kind); });
      b.one('#rp-search', 'keydown', (e) => { if (e.key === 'Enter') { repState.search = b.val('#rp-search'); repState.status = b.val('#rp-status'); preview(kind); } });
      b.one('#rep-csv', 'click', () => run(
        () => api.download(`/api/admin/reports/${kind}?format=csv&search=${encodeURIComponent(repState.search)}&status=${repState.status}`, `imobile-${kind}.csv`),
        'Report exported (CSV)'
      ));
      host.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) {
      host.innerHTML = errBox(e.message);
    }
  }
});

/* ================================ audit logs ================================ */
const auditState = { search: '', admin: 'ALL', result: 'ALL', page: 1 };

route('/audit', () => {
  crumb('Audit Logs');
  setContent(`
    <div class="a-page-head">
      <div><h1>Audit logs</h1><div class="sub">Append-only trail of every admin action</div></div>
      <div class="a-actions"><button class="a-btn secondary" id="btn-export">${icon('down')} Export CSV</button></div>
    </div>
    <div class="a-filterbar">
      <div class="a-field grow"><label class="a-label">Search</label>
        <input class="a-input" id="f-search" placeholder="Action, admin, entity, details or customer ref" value="${esc(auditState.search)}" /></div>
      <div class="a-field"><label class="a-label">Admin</label>${sel('f-admin', ['ALL'], auditState.admin)}</div>
      <div class="a-field"><label class="a-label">Result</label>${sel('f-result', ['ALL', 'SUCCESS', 'FAILURE'], auditState.result)}</div>
      <button class="a-btn secondary" id="f-go">Apply</button>
    </div>
    <div class="a-card" id="table-card">${skeleton(8)}</div>`);

  const b = bind();
  const apply = () => {
    auditState.search = b.val('#f-search');
    auditState.admin = b.val('#f-admin');
    auditState.result = b.val('#f-result');
    auditState.page = 1;
    load();
  };
  b.one('#f-go', 'click', apply);
  b.one('#f-search', 'keydown', (e) => { if (e.key === 'Enter') apply(); });
  b.one('#btn-export', 'click', () => run(async () => {
    const res = await api.get(`/api/admin/audit?search=${encodeURIComponent(auditState.search)}&admin=${encodeURIComponent(auditState.admin)}&result=${auditState.result}&page=1&size=100`);
    const headers = ['When', 'Admin', 'Action', 'Entity', 'Entity ID', 'Customer', 'Details', 'Result', 'IP'];
    const csv = [headers.join(',')]
      .concat(res.items.map((a) => [a.created_fmt, a.admin_name, a.action, a.entity || '', a.entity_id || '', a.customer_ref || '', (a.details || '').replace(/"/g, '""'), a.result, a.ip]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')))
      .join('\r\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'imobile-audit.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return { message: 'Audit log exported (CSV)' };
  }, 'Audit log exported (CSV)'));

  async function load() {
    const card = document.querySelector('#table-card');
    if (!card) return;
    try {
      const res = await api.get(`/api/admin/audit?search=${encodeURIComponent(auditState.search)}&admin=${encodeURIComponent(auditState.admin)}&result=${auditState.result}&page=${auditState.page}&size=20`);
      if (!document.querySelector('#table-card')) return;
      const adminSel = document.querySelector('#f-admin');
      if (adminSel && adminSel.options.length === 1) {
        res.admins.forEach((name) => {
          const o = document.createElement('option');
          o.value = name; o.textContent = name;
          adminSel.appendChild(o);
        });
        adminSel.value = auditState.admin;
      }
      card.innerHTML = tableHtml([
        { key: 'created_fmt', label: 'When' },
        { key: 'admin_name', label: 'Admin', render: (r) => `<b>${esc(r.admin_name)}</b>` },
        { key: 'action', label: 'Action' },
        { key: 'entity', label: 'Entity', render: (r) => (r.entity ? `<span class="a-badge blue">${esc(r.entity)}</span>` : '—') },
        { key: 'customer_ref', label: 'Customer', render: (r) => (r.customer_ref ? `<span class="mono">${esc(r.customer_ref)}</span>` : '—') },
        { key: 'details', label: 'Details', render: (r) => (r.details ? `<span title="${esc(r.details)}">${esc(String(r.details).slice(0, 74))}${String(r.details).length > 74 ? '…' : ''}</span>` : '—') },
        { key: 'result', label: 'Result', render: (r) => badge(r.result === 'SUCCESS' ? 'SUCCESSFUL' : 'FAILED').replace('SUCCESSFUL', 'SUCCESS').replace('FAILED', r.result) },
        { key: 'ip', label: 'IP', render: (r) => `<span class="mono">${esc(r.ip)}</span>` },
      ], res.items) + pagerHtml(res) + `<div class="a-hint" style="padding:8px 16px 14px">${esc(res.note)}</div>`;
      bindPager((p) => { auditState.page = p; load(); });
    } catch (e) {
      card.innerHTML = errBox(e.message);
    }
  }
  load();
});

/* ================================ system settings ================================ */
const LIMIT_KEYS = ['min_balance', 'per_txn_limit', 'daily_limit', 'upi_per_txn_limit', 'beneficiary_limit'];
/* Inter-bank transfer rails. These are the floors and ceilings the customer's transfer
 * screen prints and the server enforces on a beneficiary transfer; a maximum of 0 means
 * "no upper limit". They save through the same data-set inputs as every other setting. */
const RAIL_LIMIT_KEYS = [
  'imps_min_limit', 'imps_max_limit',
  'neft_min_limit', 'neft_max_limit',
  'rtgs_min_limit', 'rtgs_max_limit',
];
const LIMIT_LABELS = {
  min_balance: 'Minimum balance',
  per_txn_limit: 'Per-transaction limit',
  daily_limit: 'Daily limit',
  upi_per_txn_limit: 'UPI per-transaction limit',
  beneficiary_limit: 'Beneficiary count',
  imps_min_limit: 'IMPS — minimum per transfer (₹)',
  imps_max_limit: 'IMPS — maximum per transfer (₹ · 0 = no limit)',
  neft_min_limit: 'NEFT — minimum per transfer (₹)',
  neft_max_limit: 'NEFT — maximum per transfer (₹ · 0 = no limit)',
  rtgs_min_limit: 'RTGS — minimum per transfer (₹)',
  rtgs_max_limit: 'RTGS — maximum per transfer (₹ · 0 = no limit)',
};
const TEXT_KEYS = ['app_name', 'app_subtitle', 'demo_banner', 'splash_foot', 'topbar_name', 'currency', 'currency_symbol', 'support_phone', 'support_email'];
const TOGGLE_LABELS = {
  maintenance_mode: 'Maintenance mode (blocks customer login)',
  upi_enabled: 'UPI enabled',
  billpay_enabled: 'Bill payments enabled',
  recharge_enabled: 'Mobile recharge enabled',
  loans_enabled: 'Loans enabled',
  rewards_enabled: 'Rewards enabled',
  offers_enabled: 'Offers enabled',
};

route('/settings', () => {
  crumb('System Settings');
  if (!can('SUPER_ADMIN', 'ADMIN')) {
    setContent(errBox('System settings require the SUPER_ADMIN or ADMIN role.'));
    return;
  }
  setContent(skeleton(6));

  api.get('/api/admin/settings').then((res) => {
    const map = Object.fromEntries(res.items.map((r) => [r.key, r]));
    const original = Object.fromEntries(res.items.map((r) => [r.key, r.value]));
    const toggles = res.toggles.filter((k) => k !== 'maintenance_mode');
    const value = (k) => (map[k] ? map[k].value : '');

    const toggleBox = (k) => `
      <div class="a-kv"><span class="k">${esc(TOGGLE_LABELS[k] || k)}</span>
        <span class="v"><label class="a-switch"><input type="checkbox" data-set="${k}" ${value(k) === 'on' ? 'checked' : ''} /><span class="sl"></span></label>
        <span class="xsmall faint" data-state="${k}">${value(k) === 'on' ? 'ON' : 'OFF'}</span></span></div>`;

    setContent(`
      <div class="a-page-head">
        <div><h1>System settings</h1><div class="sub">Feature flags, limits and branding — the customer app reads these live</div></div>
        <div class="a-actions"><button class="a-btn" id="btn-save">${icon('check', 14)} Save changes</button></div>
      </div>
      <div class="a-notice warn">Toggling a feature off hides it for every customer instantly. Limits are enforced server-side on transfers, UPI and withdrawals.</div>

      <div class="a-grid2">
        <div class="a-card a-card-pad">
          <h3 style="margin:0 0 4px">Branding &amp; loading screen</h3>
          <div class="a-hint" style="margin-bottom:10px">The customer app reads these live — reload the app to see changes.</div>
          <div class="a-field"><label class="a-label">App name (loading screen title)</label><input class="a-input" data-set="app_name" value="${esc(value('app_name'))}" /></div>
          <div class="a-field"><label class="a-label">Subtitle (loading screen)</label><input class="a-input" data-set="app_subtitle" value="${esc(value('app_subtitle'))}" /></div>
          <div class="a-field"><label class="a-label">Loading screen footer</label><input class="a-input" data-set="splash_foot" value="${esc(value('splash_foot'))}" /></div>
          <div class="a-field"><label class="a-label">Home top bar name (leave empty for none)</label><input class="a-input" data-set="topbar_name" value="${esc(value('topbar_name'))}" /></div>
          <div class="a-field"><label class="a-label">Top banner text</label><input class="a-input" data-set="demo_banner" value="${esc(value('demo_banner'))}" /></div>
          <div class="a-form-grid">
            <div class="a-field"><label class="a-label">Currency code</label><input class="a-input" data-set="currency" value="${esc(value('currency'))}" /></div>
            <div class="a-field"><label class="a-label">Currency symbol</label><input class="a-input" data-set="currency_symbol" value="${esc(value('currency_symbol'))}" /></div>
          </div>
        </div>

        <div class="a-card a-card-pad">
          <h3 style="margin:0 0 8px">Feature flags</h3>
          ${toggleBox('maintenance_mode')}
          ${toggles.map(toggleBox).join('')}
        </div>
      </div>

      <div class="a-card a-card-pad" style="margin-top:14px">
        <h3 style="margin:0 0 4px">Images</h3>
        <div class="a-hint" style="margin-bottom:12px">PNG, JPEG, WebP or GIF up to 2.5 MB. Uploads go live immediately for every visitor.</div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:16px">
          ${[['splash_logo', 'Loading screen logo', 'Replaces the built-in logo while the app loads.'],
             ['splash_image', 'Loading screen background', 'Shown behind a dark overlay while the app loads.'],
             ['topbar_logo', 'Home top bar logo', 'Appears on the customer home top bar. Empty = no logo.']]
            .map(([slot, label, hint]) => `
            <div class="a-field">
              <label class="a-label">${label}</label>
              <div style="display:flex;gap:10px;align-items:center">
                <div style="width:64px;height:64px;border-radius:10px;border:1px dashed #cbd5e1;background:#f8fafc;display:flex;align-items:center;justify-content:center;overflow:hidden;flex:none">
                  <img data-prev="${slot}" class="${value(slot) ? '' : 'hidden'}" src="${esc(value(slot))}"
                    alt="" style="max-width:100%;max-height:100%;object-fit:contain">
                  <span data-prevnone="${slot}" class="xsmall faint ${value(slot) ? 'hidden' : ''}">empty</span>
                </div>
                <div class="grow" style="display:flex;gap:6px;flex-wrap:wrap">
                  <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" data-file="${slot}" style="display:none">
                  <button class="a-btn sm" data-up="${slot}">Upload image</button>
                  <button class="a-btn sm ghost" data-rmimg="${slot}">Remove</button>
                </div>
              </div>
              <div class="xsmall faint" style="margin-top:5px">${hint}</div>
            </div>`).join('')}
        </div>
      </div>

      <div class="a-grid2" style="margin-top:14px">
        <div class="a-card a-card-pad">
          <h3 style="margin:0 0 8px">Limits (₹)</h3>
          <div class="a-form-grid">
            ${LIMIT_KEYS.map((k) => `
              <div class="a-field"><label class="a-label">${esc(LIMIT_LABELS[k] || k.replace(/_/g, ' '))}</label>
                <input class="a-input" type="number" min="0" data-set="${k}" value="${esc(value(k))}" /></div>`).join('')}
          </div>
          <div class="a-hint">Per-txn must not exceed daily; the server rejects invalid combinations.</div>

          <h3 style="margin:18px 0 4px">Transfer rails — IMPS / NEFT / RTGS</h3>
          <div class="a-hint" style="margin-bottom:10px">Applies to beneficiary transfers (the customer picks the rail). A maximum of 0 means no upper limit.</div>
          <div class="a-form-grid">
            ${RAIL_LIMIT_KEYS.map((k) => `
              <div class="a-field"><label class="a-label">${esc(LIMIT_LABELS[k] || k.replace(/_/g, ' '))}</label>
                <input class="a-input" type="number" min="0" data-set="${k}" value="${esc(value(k))}" /></div>`).join('')}
          </div>
        </div>

        <div class="a-card a-card-pad">
          <h3 style="margin:0 0 8px">Support contact</h3>
          <div class="a-field"><label class="a-label">Support phone</label><input class="a-input" data-set="support_phone" value="${esc(value('support_phone'))}" /></div>
          <div class="a-field"><label class="a-label">Support email</label><input class="a-input" data-set="support_email" value="${esc(value('support_email'))}" /></div>
          <div class="a-card-head" style="margin-top:10px"><h3>Last updated</h3></div>
          ${res.items.slice(0, 6).map((r) => `<div class="a-kv"><span class="k mono">${esc(r.key)}</span>
            <span class="v xsmall">${esc(r.updated_fmt)} · ${esc(r.updated_by || 'seed')}</span></div>`).join('')}
        </div>
      </div>`);

    const b = bind();
    b.on('input[data-set]', 'input', (e) => {
      const st = document.querySelector(`[data-state="${e.target.dataset.set}"]`);
      if (st) st.textContent = e.target.checked ? 'ON' : 'OFF';
    });
    b.on('.a-switch input', 'change', (e) => {
      const st = document.querySelector(`[data-state="${e.target.dataset.set}"]`);
      if (st) st.textContent = e.target.checked ? 'ON' : 'OFF';
    });
    b.one('#btn-save', 'click', async () => {
      const payload = {};
      document.querySelectorAll('#a-content [data-set]').forEach((n) => {
        const k = n.dataset.set;
        const v = n.type === 'checkbox' ? (n.checked ? 'on' : 'off') : String(n.value).trim();
        if (v !== original[k]) payload[k] = v;
      });
      if (!Object.keys(payload).length) { toast('No changes to save', 'error'); return; }
      const out = await run(() => api.put('/api/admin/settings', payload));
      if (out) {
        Object.assign(original, payload);
        toast(`${out.message} (${Object.keys(payload).length} key${Object.keys(payload).length > 1 ? 's' : ''})`, 'success', 4200);
      }
    });

    // ---- image uploads: read locally, POST base64; the server stores and publishes ----
    const showPrev = (slot, url) => {
      const img = document.querySelector(`[data-prev="${slot}"]`);
      const none = document.querySelector(`[data-prevnone="${slot}"]`);
      if (img) { img.src = url || ''; img.classList.toggle('hidden', !url); }
      if (none) none.classList.toggle('hidden', !!url);
    };
    document.querySelectorAll('[data-file]').forEach((inp) => {
      inp.addEventListener('change', async () => {
        const f = inp.files && inp.files[0];
        inp.value = '';
        if (!f) return;
        if (!/^image\/(png|jpeg|webp|gif)$/.test(f.type)) { toast('Use a PNG, JPEG, WebP or GIF image', 'error'); return; }
        if (f.size > 2.5 * 1024 * 1024) { toast('Image must be 2.5 MB or smaller', 'error'); return; }
        const dataUrl = await new Promise((res, rej) => {
          const fr = new FileReader();
          fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(f);
        });
        const out = await run(() => api.post('/api/admin/branding/image', {
          slot: inp.dataset.file, mime: f.type, data: String(dataUrl).split(',')[1],
        }));
        if (out) { showPrev(inp.dataset.file, out.url); toast(out.message, 'success'); }
      });
    });
    document.querySelectorAll('[data-up]').forEach((btn) => btn.addEventListener('click', () => {
      const inp = document.querySelector(`[data-file="${btn.dataset.up}"]`);
      if (inp) inp.click();
    }));
    document.querySelectorAll('[data-rmimg]').forEach((btn) => btn.addEventListener('click', async () => {
      const out = await run(() => api.post('/api/admin/branding/image', { slot: btn.dataset.rmimg, clear: true }));
      if (out) { showPrev(btn.dataset.rmimg, ''); toast(out.message, 'success'); }
    }));
  }).catch((e) => setContent(errBox(e.message)));
});

/* ================================ admin users (SUPER_ADMIN) ================================ */
route('/admins', () => {
  crumb('Admin Users');
  if (!can('SUPER_ADMIN')) {
    setContent(errBox('Admin user management is restricted to the SUPER_ADMIN role.'));
    return;
  }
  setContent(`
    <div class="a-page-head">
      <div><h1>Admin users</h1><div class="sub">Console accounts and roles — role changes sign the target out immediately</div></div>
      <div class="a-actions"><button class="a-btn" id="btn-create">${icon('plus')} New admin</button></div>
    </div>
    <div class="a-notice warn">Role gates are enforced on the server — a hidden button alone never protects an action.</div>
    <div class="a-card" id="table-card">${skeleton(5)}</div>`);

  const b = bind();
  b.one('#btn-create', 'click', () => openCreate(load));

  async function load() {
    const card = document.querySelector('#table-card');
    if (!card) return;
    try {
      const res = await api.get('/api/admin/admin-users');
      if (!document.querySelector('#table-card')) return;
      card.innerHTML = tableHtml([
        { key: 'name', label: 'Name', render: (r) => `<b>${esc(r.name)}</b>` },
        { key: 'email', label: 'Email', render: (r) => `<span class="mono">${esc(r.email)}</span>` },
        { key: 'role', label: 'Role', render: (r) => `<span class="a-badge ${r.role === 'SUPER_ADMIN' ? 'red' : r.role === 'ADMIN' ? 'blue' : 'amber'}">${esc(r.role)}</span>` },
        { key: 'status', label: 'Status', render: (r) => badge(r.status === 'ACTIVE' ? 'ACTIVE' : 'DISABLED') },
        { key: 'created_fmt', label: 'Created' },
        { key: 'last_login_fmt', label: 'Last sign-in' },
      ], res.items, (r) => `
        <button class="a-btn xs secondary" data-edit="${r.id}">${icon('edit', 13)} Edit</button>
        <button class="a-btn xs secondary" data-act="${r.id}">Activity</button>`);
      card.querySelectorAll('[data-edit]').forEach((n) => n.onclick = () => openEdit(res.items.find((a) => String(a.id) === n.dataset.edit), load));
      card.querySelectorAll('[data-act]').forEach((n) => n.onclick = () => showActivity(n.dataset.act));
    } catch (e) {
      card.innerHTML = errBox(e.message);
    }
  }
  load();
});

function openCreate(after) {
  const m = openModal({
    title: 'Create admin user',
    body: `<div class="a-notice info">New console account for the. Give it a password of at least 8 characters.</div>
      <div id="au-err" class="a-err-text hidden"></div>
      <div class="a-form-grid">
        <div class="a-field"><label class="a-label">Name *</label><input class="a-input" id="au-name" placeholder="Full name" /></div>
        <div class="a-field"><label class="a-label">Email *</label><input class="a-input" id="au-email" placeholder="name@imobile.local" /></div>
        <div class="a-field"><label class="a-label">Role *</label>${sel('au-role', ['SUPPORT_ADMIN', 'ADMIN', 'SUPER_ADMIN'], 'SUPPORT_ADMIN',
          ['SUPPORT_ADMIN (support desk only)', 'ADMIN (operations manager)', 'SUPER_ADMIN (full access)'])}</div>
        <div class="a-field"><label class="a-label">Password * (min 8)</label><input class="a-input" id="au-pass" type="password" value="Admin@12345" /></div>
      </div>`,
    foot: `<button class="a-btn secondary" data-cancel>Cancel</button><button class="a-btn" data-save>Create admin</button>`,
  });
  m.querySelector('[data-cancel]').onclick = closeModal;
  m.querySelector('[data-save]').onclick = async () => {
    const err = m.querySelector('#au-err');
    const payload = {
      name: m.querySelector('#au-name').value.trim(),
      email: m.querySelector('#au-email').value.trim(),
      role: m.querySelector('#au-role').value,
      password: m.querySelector('#au-pass').value,
    };
    if (!payload.name || !payload.email) { err.textContent = 'Name and email are required.'; err.classList.remove('hidden'); return; }
    if (payload.password.length < 8) { err.textContent = 'Password must be at least 8 characters.'; err.classList.remove('hidden'); return; }
    const out = await run(() => api.post('/api/admin/admin-users', payload));
    if (out) { closeModal(); toast(`${out.message} — ${payload.email} (${payload.role})`, 'success', 4200); if (after) after(); }
  };
}

function openEdit(a, after) {
  const m = openModal({
    title: `Edit admin — ${a.name}`,
    body: `<div id="ae-err" class="a-err-text hidden"></div>
      <div class="a-kv"><span class="k">Email</span><span class="v mono">${esc(a.email)}</span></div>
      <div class="a-form-grid">
        <div class="a-field"><label class="a-label">Role</label>${sel('ae-role', ['SUPPORT_ADMIN', 'ADMIN', 'SUPER_ADMIN'], a.role)}</div>
        <div class="a-field"><label class="a-label">Status</label>${sel('ae-status', ['ACTIVE', 'DISABLED'], a.status)}</div>
      </div>
      <div class="a-field"><label class="a-label">Reset password (optional, min 8)</label>
        <input class="a-input" id="ae-pass" type="password" placeholder="Leave empty to keep current password" /></div>
      <div class="a-hint">Role or password changes revoke every active session for this admin. You cannot demote or disable your own account.</div>`,
    foot: `<button class="a-btn secondary" data-cancel>Cancel</button><button class="a-btn" data-save>Save</button>`,
  });
  m.querySelector('[data-cancel]').onclick = closeModal;
  m.querySelector('[data-save]').onclick = async () => {
    const payload = {};
    const role = m.querySelector('#ae-role').value;
    const status = m.querySelector('#ae-status').value;
    const pass = m.querySelector('#ae-pass').value;
    if (role !== a.role) payload.role = role;
    if (status !== a.status) payload.status = status;
    if (pass) payload.password = pass;
    if (!Object.keys(payload).length) { toast('No changes to save', 'error'); return; }
    const out = await run(() => api.patch(`/api/admin/admin-users/${a.id}`, payload));
    if (out) { closeModal(); toast(out.message, 'success'); if (after) after(); }
  };
}

async function showActivity(id) {
  const res = await run(() => api.get(`/api/admin/admin-users/${id}/activity`));
  if (!res) return;
  const m = openModal({
    title: `Activity — ${res.admin.name}`,
    wide: true,
    body: `
      <div class="a-stats">
        <div class="a-stat"><div class="s-label">Role</div><div class="s-value" style="font-size:17px">${esc(res.admin.role)}</div><div class="s-sub">${esc(res.admin.email)}</div></div>
        <div class="a-stat a"><div class="s-label">Active sessions</div><div class="s-value">${num(res.sessions)}</div><div class="s-sub">console sign-ins</div></div>
        <div class="a-stat g"><div class="s-label">Audited actions</div><div class="s-value">${num(res.items.length)}</div><div class="s-sub">latest 50</div></div>
      </div>
      ${res.items.length ? tableHtml([
        { key: 'created_fmt', label: 'When' },
        { key: 'action', label: 'Action' },
        { key: 'entity', label: 'Entity' },
        { key: 'details', label: 'Details', render: (r) => esc(String(r.details || '—').slice(0, 70)) },
        { key: 'result', label: 'Result', render: (r) => badge(r.result === 'SUCCESS' ? 'SUCCESSFUL' : 'FAILED') },
      ], res.items) : empty('No activity yet', 'Actions performed by this admin appear here.')}`,
    foot: `<button class="a-btn secondary" data-close>Close</button>`,
  });
  m.querySelector('[data-close]').onclick = closeModal;
}
