/**
 * iMobile - Super Admin console core.
 * Separate session storage from the customer app, hash router, table helpers.
 */
export const ROLES = ['SUPER_ADMIN', 'ADMIN', 'SUPPORT_ADMIN'];

/* ================= session ================= */
const TOKEN_KEY = 'imadmin_token';
export const session = {
  get token() { return localStorage.getItem(TOKEN_KEY); },
  set(token) { localStorage.setItem(TOKEN_KEY, token); },
  clear() { localStorage.removeItem(TOKEN_KEY); },
  has() { return !!localStorage.getItem(TOKEN_KEY); },
};

export let currentAdmin = null;
export function setAdmin(a) { currentAdmin = a; }

export function can(...roles) {
  return !!(currentAdmin && roles.includes(currentAdmin.role));
}

/* ================= api ================= */
export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

async function request(method, path, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (session.token) headers.Authorization = `Bearer ${session.token}`;
  let res;
  try {
    res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError('Cannot reach the local server.', 0);
  }
  let data = null;
  try { data = await res.json(); } catch { /* ignore */ }
  if (res.status === 401 && session.has()) {
    session.clear();
    toast('Session expired — sign in again', 'error');
    showLogin();
  }
  if (!res.ok) throw new ApiError((data && data.error) || `Request failed (${res.status})`, res.status);
  return data;
}

export const api = {
  get: (p) => request('GET', p),
  post: (p, b) => request('POST', p, b ?? {}),
  put: (p, b) => request('PUT', p, b ?? {}),
  patch: (p, b) => request('PATCH', p, b ?? {}),
  del: (p, b) => request('DELETE', p, b ?? {}),
  async download(path, fallbackName) {
    const headers = {};
    if (session.token) headers.Authorization = `Bearer ${session.token}`;
    const res = await fetch(path, { headers });
    if (!res.ok) {
      let msg = `Export failed (${res.status})`;
      try { msg = (await res.json()).error || msg; } catch { /* ignore */ }
      throw new ApiError(msg, res.status);
    }
    const blob = await res.blob();
    const cd = res.headers.get('Content-Disposition') || '';
    const m = cd.match(/filename="?([^"]+)"?/);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = (m && m[1]) || fallbackName || 'export.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  },
};

/* ================= formatting ================= */
export function money(n, decimals = 2) {
  const v = Number(n || 0);
  const neg = v < 0;
  const [i, d] = Math.abs(v).toFixed(decimals).split('.');
  let last3 = i.slice(-3);
  let rest = i.slice(0, -3);
  if (rest) last3 = ',' + last3;
  rest = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return (neg ? '-' : '') + '₹' + rest + last3 + (decimals ? '.' + d : '');
}
export function num(n) { return Number(n || 0).toLocaleString('en-IN'); }
export function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}
export function fmtDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true });
}
export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
export function qs(search) {
  return Object.fromEntries(new URLSearchParams(search || ''));
}

/* ================= icons (minimal set for the console) ================= */
const P = {
  grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.6"/>',
  users: '<circle cx="9" cy="8.5" r="3.2"/><path d="M3.5 19.5c.5-3.2 2.7-5.2 5.5-5.2s5 2 5.5 5.2"/><circle cx="17" cy="9.5" r="2.6"/><path d="M16 14.6c2.4.1 4.1 1.9 4.5 4.4"/>',
  wallet: '<rect x="3" y="6" width="18" height="13" rx="3"/><path d="M3 10h18"/><circle cx="17" cy="14.5" r="1.3"/>',
  swap: '<path d="M7 8h13m0 0-3-3m3 3-3 3"/><path d="M17 16H4m0 0 3-3m-3 3 3 3"/>',
  pay: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 9.5h18M7 15h4"/>',
  qr: '<rect x="3.5" y="3.5" width="6.5" height="6.5" rx="1.5"/><rect x="14" y="3.5" width="6.5" height="6.5" rx="1.5"/><rect x="3.5" y="14" width="6.5" height="6.5" rx="1.5"/><path d="M14 14h3v3h-3zM19.5 14H21v3M14 19.5v1.5M18 21h3v-3"/>',
  users2: '<circle cx="8" cy="9" r="3"/><circle cx="16" cy="9" r="3"/><path d="M2.5 19c.5-3 2.5-5 5.5-5s5 2 5.5 5M13 19c.5-3 2.5-5 5.5-5 1.4 0 2.6.5 3.5 1.3"/>',
  card: '<rect x="3" y="5.5" width="18" height="13" rx="3"/><path d="M3 10h18M6.5 14.5h4"/>',
  bank: '<path d="M4 10h16M5.5 10v8m4-8v8m5-8v8m4-8v8M3.5 20.5h17M12 3.5 3.5 8h17z"/>',
  coins: '<ellipse cx="12" cy="6.5" rx="7" ry="3"/><path d="M5 6.5v5c0 1.7 3.1 3 7 3s7-1.3 7-3v-5"/><path d="M5 11.5v5c0 1.7 3.1 3 7 3s7-1.3 7-3v-5"/>',
  chart: '<path d="M4 19V5"/><path d="M4 19h16"/><path d="m7.5 15 3.5-4 3 2.5L20 7"/>',
  shield: '<path d="M12 3.5 5 6.2v5.1c0 4.3 3 7.6 7 9.2 4-1.6 7-4.9 7-9.2V6.2z"/><path d="m9 12 2 2 4-4.5"/>',
  gift: '<rect x="3.5" y="8.5" width="17" height="4" rx="1.4"/><path d="M5 12.5V20h14v-7.5M12 8.5V20"/><path d="M12 8.5c-1.5-4-6.5-3.5-5.5 0M12 8.5c1.5-4 6.5-3.5 5.5 0"/>',
  tag: '<path d="M4 11.5V5a1 1 0 0 1 1-1h6.5l8.5 8.5-7.5 7.5z"/><circle cx="8.4" cy="8.4" r="1.4"/>',
  bell: '<path d="M6 9a6 6 0 1 1 12 0c0 4 1.5 5.5 1.5 5.5h-15S6 13 6 9Z"/><path d="M10 18.5a2 2 0 0 0 4 0"/>',
  msg: '<path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H9l-4 4v-4H6.5A2.5 2.5 0 0 1 4 13.5z"/>',
  doc: '<path d="M6.5 3.5h7L18.5 8v12.5h-12z"/><path d="M13 3.5V8.5h5"/><path d="M9 13h6M9 16.5h6"/>',
  list: '<path d="M8 6h12M8 12h12M8 18h12"/><circle cx="4.2" cy="6" r="1.1" fill="currentColor"/><circle cx="4.2" cy="12" r="1.1" fill="currentColor"/><circle cx="4.2" cy="18" r="1.1" fill="currentColor"/>',
  cog: '<circle cx="12" cy="12" r="3"/><path d="M19 12a7 7 0 0 0-.1-1.1l2-1.5-2-3.4-2.3.9a7 7 0 0 0-1.9-1.1L14.3 3H9.7l-.4 2.8a7 7 0 0 0-1.9 1.1l-2.3-.9-2 3.4 2 1.5a7 7 0 0 0 0 2.2l-2 1.5 2 3.4 2.3-.9a7 7 0 0 0 1.9 1.1l.4 2.8h4.6l.4-2.8a7 7 0 0 0 1.9-1.1l2.3.9 2-3.4-2-1.5c.06-.36.1-.73.1-1.1Z"/>',
  key: '<circle cx="8" cy="14" r="4"/><path d="m11 11 8-8m-2 2 2 2m-4 0 2 2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  down: '<path d="M12 4v11m0 0 4-4m-4 4-4-4"/><path d="M5 19h14"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/>',
  edit: '<path d="M4.5 19.5h4L19 9a2.1 2.1 0 0 0-3-3L5.5 16.5z"/><path d="m14.5 7.5 2 2"/>',
  ban: '<circle cx="12" cy="12" r="8.5"/><path d="m6 6 12 12"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
};
export function icon(name, size = 16) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || P.grid}</svg>`;
}

/* ================= router ================= */
const routes = [];
export function route(pattern, handler) {
  const keys = [];
  const rx = new RegExp('^' + pattern.replace(/:([A-Za-z0-9_]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ rx, keys, handler });
}
export function navigate(path) {
  if ('#' + path === location.hash) renderRoute();
  else location.hash = path;
}
export function currentPath() { return location.hash.replace(/^#/, '') || '/'; }
function match(path) {
  for (const r of routes) {
    const m = r.rx.exec(path);
    if (!m) continue;
    const params = {};
    r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
    return { handler: r.handler, params };
  }
  return null;
}

export let activeSection = '';
export function setSection(key) { activeSection = key; }

export async function renderRoute() {
  const path = currentPath();
  const m = match(path);
  if (!m) { navigate('/dashboard'); return; }
  try {
    await m.handler(m.params, qs(location.hash.split('?')[1]));
  } catch (err) {
    content().innerHTML = `<div class="a-card a-card-pad center">
      <div class="a-notice err">${esc(err.message || 'Screen failed to load')}</div>
      <button class="a-btn secondary" data-retry>Retry</button></div>`;
    const b = content().querySelector('[data-retry]');
    if (b) b.onclick = () => renderRoute();
  }
}

/* ================= DOM ================= */
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
export function content() { return $('#a-content'); }
export function crumb(text) { const c = $('#crumb'); if (c) c.textContent = text; }

export function setContent(html) {
  content().innerHTML = html;
  content().scrollTop = 0;
  window.scrollTo(0, 0);
}
export function bind(root = content()) {
  return {
    on(sel, ev, fn) { $$(sel, root).forEach((n) => n.addEventListener(ev, fn)); return this; },
    one(sel, ev, fn) { const n = $(sel, root); if (n) n.addEventListener(ev, fn); return this; },
    val(sel) { const n = $(sel, root); return n ? String(n.value).trim() : ''; },
    node(sel) { return $(sel, root); },
    html(sel, v) { const n = $(sel, root); if (n) n.innerHTML = v; return this; },
  };
}

/* ================= states ================= */
export function toast(message, type = 'default', ms = 3200) {
  const host = $('#a-toast-host');
  const el = document.createElement('div');
  el.className = `a-toast ${type}`;
  el.innerHTML = `<span>${type === 'success' ? icon('check', 16) : type === 'error' ? icon('ban', 16) : icon('bell', 16)}</span><div>${esc(message)}</div>`;
  host.appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .3s'; }, ms - 300);
  setTimeout(() => el.remove(), ms);
}

let busyN = 0;
export function busy(on = true) {
  busyN = Math.max(0, busyN + (on ? 1 : -1));
  $('#a-busy').classList.toggle('hidden', busyN === 0);
}

export function skeleton(rows = 6) {
  return `<div class="a-card">${Array.from({ length: rows }, () => '<div class="a-skel"></div>').join('')}</div>`;
}
export function empty(title, sub) {
  return `<div class="a-empty"><div class="e-title">${esc(title)}</div>${sub ? `<div class="e-sub">${esc(sub)}</div>` : ''}</div>`;
}
export function errBox(message) {
  return `<div class="a-notice err">${esc(message)}</div>`;
}

/* ================= modal ================= */
export function closeModal() {
  const host = $('#a-modal-host');
  host.classList.add('hidden');
  host.innerHTML = '';
}
export function openModal({ title, body, foot = '', wide = false, onClose = null }) {
  const host = $('#a-modal-host');
  host.classList.remove('hidden');
  host.innerHTML = `<div class="a-modal${wide ? ' wide' : ''}" role="dialog" aria-modal="true">
    <div class="a-modal-head"><h3>${esc(title)}</h3><button class="a-close" data-x aria-label="Close">×</button></div>
    <div class="a-modal-body">${body}</div>
    ${foot ? `<div class="a-modal-foot">${foot}</div>` : ''}
  </div>`;
  host.querySelector('[data-x]').onclick = () => { closeModal(); if (onClose) onClose(); };
  host.onclick = (e) => { if (e.target === host) { closeModal(); if (onClose) onClose(); } };
  return host.querySelector('.a-modal');
}
export function confirmDialog({ title, body = '', confirmText = 'Confirm', cancelText = 'Cancel', danger = false }) {
  return new Promise((resolve) => {
    const m = openModal({
      title,
      body: `<div class="muted">${body}</div>`,
      foot: `<button class="a-btn secondary" data-no>${esc(cancelText)}</button>
             <button class="a-btn ${danger ? 'danger' : ''}" data-yes>${esc(confirmText)}</button>`,
      onClose: () => resolve(false),
    });
    m.querySelector('[data-no]').onclick = () => { closeModal(); resolve(false); };
    m.querySelector('[data-yes]').onclick = () => { closeModal(); resolve(true); };
  });
}

/* ================= tables ================= */
/**
 * Render a standard paged table.
 * cols: [{ key, label, num?, render?(row), hideBelow? }]
 */
export function tableHtml(cols, rows, rowActions) {
  if (!rows.length) return empty('No records found', 'Adjust the filters and try again.');
  return `<div class="a-table-wrap"><table class="a-table">
    <thead><tr>${cols.map((c) => `<th class="${c.num ? 'num' : ''}">${esc(c.label)}</th>`).join('')}
      ${rowActions ? '<th class="num">Actions</th>' : ''}</tr></thead>
    <tbody>${rows.map((r, i) => `<tr>${cols.map((c) =>
      `<td class="${c.num ? 'num' : ''}">${c.render ? c.render(r, i) : esc(r[c.key] ?? '—')}</td>`).join('')}
      ${rowActions ? `<td><div class="row-actions">${rowActions(r, i)}</div></td>` : ''}</tr>`).join('')}
    </tbody></table></div>`;
}

export function pagerHtml({ total, page, size }) {
  const pages = Math.max(1, Math.ceil(total / size));
  const from = total === 0 ? 0 : (page - 1) * size + 1;
  const to = Math.min(total, page * size);
  return `<div class="a-pager">
    <div class="info">Showing <b>${from}–${to}</b> of <b>${num(total)}</b> records</div>
    <div class="btns">
      <button class="a-btn sm secondary" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>← Prev</button>
      <span class="a-btn sm secondary" style="pointer-events:none">Page ${page} / ${pages}</span>
      <button class="a-btn sm secondary" data-page="${page + 1}" ${page >= pages ? 'disabled' : ''}>Next →</button>
    </div>
  </div>`;
}

export function bindPager(onPage) {
  $$('.a-pager [data-page]').forEach((b) => b.addEventListener('click', () => {
    const p = Number(b.dataset.page);
    if (p >= 1) onPage(p);
  }));
}

export function badge(status) {
  const s = String(status || '').toUpperCase();
  const map = {
    ACTIVE: 'green', SUCCESSFUL: 'green', RESOLVED: 'green', ACCEPTED: 'green', APPROVED: 'green',
    SENT: 'green', CREDIT: 'green', OPEN: 'amber', PENDING: 'amber', IN_PROGRESS: 'amber',
    SCHEDULED: 'amber', LOCKED: 'amber', REVERSED: 'grey', MATURED: 'blue',
    FAILED: 'red', BLOCKED: 'red', SUSPENDED: 'red', REJECTED: 'red', DISABLED: 'red', DECLINED: 'red',
    CLOSED: 'grey', DRAFT: 'grey', EXPIRED: 'grey', PAID_OFF: 'blue',
  };
  return `<span class="a-badge ${map[s] || 'grey'}">${esc(String(status || '').replace(/_/g, ' '))}</span>`;
}

/* ================= login screen swap ================= */
export function showLogin() {
  $('#admin-shell').classList.add('hidden');
  $('#admin-login').classList.remove('hidden');
}
export function showShell() {
  $('#admin-login').classList.add('hidden');
  $('#admin-shell').classList.remove('hidden');
}

/** Run with busy spinner + toast feedback. */
export async function run(fn, successMsg) {
  busy(true);
  try {
    const res = await fn();
    if (successMsg || (res && res.message)) toast(successMsg || res.message, 'success');
    return res;
  } catch (e) {
    toast(e.message || 'Action failed', 'error');
    return null;
  } finally {
    busy(false);
  }
}
