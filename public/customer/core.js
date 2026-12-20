/**
 * iMobile - customer app core.
 * API client + session + hash router + shared UI primitives.
 * All requests go to the local server; nothing external is contacted.
 */

/* ================= session ================= */
const TOKEN_KEY = 'imdemo_token';
const ROLE_KEY = 'imdemo_role';

export const session = {
  get token() { return localStorage.getItem(TOKEN_KEY); },
  get role() { return localStorage.getItem(ROLE_KEY); },
  set(token, role) { localStorage.setItem(TOKEN_KEY, token); localStorage.setItem(ROLE_KEY, role); },
  clear() { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(ROLE_KEY); },
  has() { return !!localStorage.getItem(TOKEN_KEY); },
};

/* ================= saved login (device fingerprint unlock) ================= */
/* The device remembers the last customer who signed in, so their own details can
 * re-enter the login on the next visit (fingerprint / one-tap unlock). It is never
 * shared between users — whoever signs in last owns the saved slot. */
const SAVED_LOGIN_KEY = 'imobile_saved_login';

export const savedLogin = {
  get() {
    try {
      const raw = localStorage.getItem(SAVED_LOGIN_KEY);
      if (!raw) return null;
      const v = JSON.parse(raw);
      return v && v.mobile && v.pin ? { mobile: String(v.mobile), pin: String(v.pin), name: String(v.name || '') } : null;
    } catch { return null; }
  },
  set({ mobile, pin, name } = {}) {
    if (!mobile || !pin) return;
    try {
      localStorage.setItem(SAVED_LOGIN_KEY, JSON.stringify({ mobile: String(mobile), pin: String(pin), name: String(name || '') }));
    } catch { /* storage unavailable — fingerprint unlock simply stays off */ }
  },
  clear() { try { localStorage.removeItem(SAVED_LOGIN_KEY); } catch { /* noop */ } },
  has() { return !!savedLogin.get(); },
};

/* ================= api ================= */
export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

async function request(method, path, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (session.token) headers.Authorization = `Bearer ${session.token}`;
  let res;
  try {
    res = await fetch(path, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(
      navigator.onLine === false
        ? 'You are offline — this needs a connection.'
        : 'Cannot reach the server. Please try again.',
      0,
    );
  }
  // The service worker flags any response it served from the offline cache rather
  // than the network, so the UI can be honest about showing saved data.
  if (res.headers.get('X-IMobile-Offline')) noteOfflineData();
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (res.status === 401 && session.has()) {
    session.clear();
    toast('Session expired — please sign in again', 'error');
    navigate('/login');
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
  /** authenticated file download (CSV / PDF) */
  async download(path, filename) {
    const headers = {};
    if (session.token) headers.Authorization = `Bearer ${session.token}`;
    const res = await fetch(path, { headers });
    if (!res.ok) {
      let msg = `Download failed (${res.status})`;
      try { msg = (await res.json()).error || msg; } catch { /* noop */ }
      throw new ApiError(msg, res.status);
    }
    const blob = await res.blob();
    const cd = res.headers.get('Content-Disposition') || '';
    const match = cd.match(/filename="?([^"]+)"?/);
    const name = filename || (match ? match[1] : 'download');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  },
};

/* ================= connection state ================= */
/* Offline support: the service worker keeps the last successful read of each API
 * response, so the app still opens and shows balances with no signal. This tracks
 * that state and keeps the user told about it. */
export const net = { offline: false, saved: false };

function paintConnection() {
  const bar = document.getElementById('offline-banner');
  if (!bar) return;
  if (!net.offline) {
    bar.classList.add('hidden');
    bar.textContent = '';
    return;
  }
  bar.textContent = net.saved
    ? "Offline — showing your last saved data"
    : "Offline — some things won't work until you reconnect";
  bar.classList.remove('hidden');
}

/** Called when a response came from the offline cache instead of the network. */
export function noteOfflineData() {
  net.saved = true;
  paintConnection();
}

/** Follow the device's connection for the rest of the session. */
export function watchConnection() {
  const sync = () => {
    net.offline = navigator.onLine === false;
    if (!net.offline) net.saved = false; // back online: whatever loads now is fresh
    paintConnection();
  };
  window.addEventListener('online', sync);
  window.addEventListener('offline', sync);
  sync();
}

/* ================= formatting ================= */
export function money(n, opts = {}) {
  const v = Number(n || 0);
  const neg = v < 0;
  const [i, d] = Math.abs(v).toFixed(opts.decimals ?? 2).split('.');
  let last3 = i.slice(-3);
  let rest = i.slice(0, -3);
  if (rest) last3 = ',' + last3;
  rest = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return (neg ? '-' : '') + '₹' + rest + last3 + (opts.decimals === 0 ? '' : '.' + d);
}
export function compactMoney(n) {
  const v = Number(n || 0);
  if (Math.abs(v) >= 1e7) return '₹' + (v / 1e7).toFixed(2) + ' Cr';
  if (Math.abs(v) >= 1e5) return '₹' + (v / 1e5).toFixed(2) + ' L';
  return money(v);
}
/**
 * The bank's clock is IST (Asia/Kolkata) — every date and time the app shows is that
 * clock, never the handset's and never the host's. A statement, the console and this app
 * then always agree on when a transaction happened, whatever the phone is set to (and a
 * date-only value like a maturity date can no longer land on the previous day for a
 * device west of UTC). The server pins the same zone in src/format.js + src/tz.js.
 */
const IST = 'Asia/Kolkata';
export function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: IST });
}
export function fmtDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true, timeZone: IST });
}
/**
 * What the customer is told about a payment that has not been cleared yet. The row's own
 * `remark` from the API wins; this is the wording used before it arrives (and offline).
 * It names the bank's own office — never the panel that clears the payment.
 */
export const PENDING_REMARK = 'Approval pending with the Regional Head Office';
export function pendingRemark(t) {
  return t && t.status === 'PENDING' ? (t.remark || PENDING_REMARK) : '';
}
/** Clock time on its own. Deliberately not `fmtDateTime(iso).split(',')…`: the separator
 *  in the locale's date+time pattern varies with the ICU build (some emit
 *  "08 Oct 2026 at 01:35 am"), and a split there drops nothing — the whole date lands in
 *  the Time field. */
export function fmtTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: IST });
}
export function relTime(iso) {
  const d = new Date(iso);
  const diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 60) return 'just now';
  if (diff < 3600) return Math.floor(diff / 60) + 'm ago';
  if (diff < 86400) return Math.floor(diff / 3600) + 'h ago';
  if (diff < 7 * 86400) return Math.floor(diff / 86400) + 'd ago';
  return fmtDate(iso);
}
export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
export function qs(search) { return Object.fromEntries(new URLSearchParams(search || '')); }

/* ================= icons ================= */
const PATHS = {
  home: '<path d="M4 11.5 12 4l8 7.5"/><path d="M6 10.5V20h12v-9.5"/><path d="M10 20v-5h4v5"/>',
  pay: '<path d="M7 7h10M7 12h10M7 17h6"/><rect x="3" y="3" width="18" height="18" rx="4"/>',
  wallet: '<rect x="3" y="6" width="18" height="13" rx="3"/><path d="M3 10h18"/><circle cx="17" cy="14.5" r="1.3"/>',
  chart: '<path d="M4 19V5"/><path d="M4 19h16"/><path d="m7.5 15 3.5-4 3 2.5L20 7"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  back: '<path d="m14.5 5-7 7 7 7"/>',
  chev: '<path d="m9.5 5 7 7-7 7"/>',
  bell: '<path d="M6 9a6 6 0 1 1 12 0c0 4 1.5 5.5 1.5 5.5h-15S6 13 6 9Z"/><path d="M10 18.5a2 2 0 0 0 4 0"/>',
  send: '<path d="M20 4 4 10.5l6.5 2.8L13.5 20 20 4Z"/><path d="m10.5 13.3 4.5-4.5"/>',
  qr: '<rect x="3.5" y="3.5" width="6.5" height="6.5" rx="1.5"/><rect x="14" y="3.5" width="6.5" height="6.5" rx="1.5"/><rect x="3.5" y="14" width="6.5" height="6.5" rx="1.5"/><path d="M14 14h3v3h-3zM19.5 14H21v3M14 19.5v1.5M18 21h3v-3"/>',
  receipt: '<path d="M6 3.5h12v17l-3-1.6-3 1.6-3-1.6-3 1.6z"/><path d="M9 8h6M9 12h6"/>',
  phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.6"/><path d="M11 18.5h2"/>',
  tv: '<rect x="3" y="5" width="18" height="12" rx="2.4"/><path d="M8 21h8"/>',
  car: '<path d="M5 16.5h14M6.5 16.5V19a1 1 0 0 1-1 1h-1M17.5 16.5V19a1 1 0 0 0 1 1h1"/><path d="M4.5 16.5v-4l2-5h11l2 5v4z"/><circle cx="7.8" cy="13.5" r="1"/><circle cx="16.2" cy="13.5" r="1"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  userplus: '<circle cx="9" cy="8" r="3.5"/><path d="M3.5 20c.6-3.4 2.9-5.5 5.5-5.5s4.9 2.1 5.5 5.5"/><path d="M18 8v6M15 11h6"/>',
  users: '<circle cx="9" cy="8.5" r="3.2"/><path d="M3.5 19.5c.5-3.2 2.7-5.2 5.5-5.2s5 2 5.5 5.2"/><circle cx="17" cy="9.5" r="2.6"/><path d="M16 14.6c2.4.1 4.1 1.9 4.5 4.4"/>',
  card: '<rect x="3" y="5.5" width="18" height="13" rx="3"/><path d="M3 10h18M6.5 14.5h4"/>',
  coins: '<ellipse cx="12" cy="6.5" rx="7" ry="3"/><path d="M5 6.5v5c0 1.7 3.1 3 7 3s7-1.3 7-3v-5"/><path d="M5 11.5v5c0 1.7 3.1 3 7 3s7-1.3 7-3v-5"/>',
  shield: '<path d="M12 3.5 5 6.2v5.1c0 4.3 3 7.6 7 9.2 4-1.6 7-4.9 7-9.2V6.2z"/><path d="m9 12 2 2 4-4.5"/>',
  gift: '<rect x="3.5" y="8.5" width="17" height="4" rx="1.4"/><path d="M5 12.5V20h14v-7.5M12 8.5V20"/><path d="M12 8.5c-1.5-4-6.5-3.5-5.5 0M12 8.5c1.5-4 6.5-3.5 5.5 0"/>',
  tag: '<path d="M4 11.5V5a1 1 0 0 1 1-1h6.5l8.5 8.5-7.5 7.5z"/><circle cx="8.4" cy="8.4" r="1.4"/>',
  help: '<circle cx="12" cy="12" r="8.5"/><path d="M9.8 9.5A2.3 2.3 0 0 1 14 10.7c0 1.6-2 1.9-2 3.3"/><circle cx="12" cy="17" r="1"/>',
  user: '<circle cx="12" cy="8.2" r="3.8"/><path d="M4.5 20.5c.8-4 3.7-6.3 7.5-6.3s6.7 2.3 7.5 6.3"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 14a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.9 2.9l-.1-.1a1.7 1.7 0 0 0-2.9 1.2v.2a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-3-1.2l-.1.1a2 2 0 1 1-2.9-2.9l.1-.1a1.7 1.7 0 0 0-1.2-2.9H2.7a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-3l-.1-.1a2 2 0 1 1 2.9-2.9l.1.1a1.7 1.7 0 0 0 2.9-1.2V2.7a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 3 1.2l.1-.1a2 2 0 1 1 2.9 2.9l-.1.1a1.7 1.7 0 0 0 1.2 2.9h.2a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.6 1.2Z"/>',
  logout: '<path d="M14.5 8.5V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h6.5a2 2 0 0 0 2-2v-2.5"/><path d="M10 12h10m0 0-3-3m3 3-3 3"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  filter: '<path d="M4 6h16M7 12h10M10 18h4"/>',
  download: '<path d="M12 4v11m0 0 4-4m-4 4-4-4"/><path d="M5 19h14"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  trash: '<path d="M4.5 6.5h15M9 6.5V5a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 5v1.5"/><path d="M6.5 6.5 7.4 19a1.6 1.6 0 0 0 1.6 1.5h6a1.6 1.6 0 0 0 1.6-1.5l.9-12.5"/>',
  edit: '<path d="M4.5 19.5h4L19 9a2.1 2.1 0 0 0-3-3L5.5 16.5z"/><path d="m14.5 7.5 2 2"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
  mail: '<rect x="3" y="5.5" width="18" height="13" rx="2.6"/><path d="m4 7.5 8 5.5 8-5.5"/>',
  msg: '<path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H9l-4 4v-4H6.5A2.5 2.5 0 0 1 4 13.5z"/>',
  alert: '<path d="M12 4.5 3 19.5h18z"/><path d="M12 10v4"/><circle cx="12" cy="17" r="0.8" fill="currentColor"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5"/><circle cx="12" cy="8" r="0.9" fill="currentColor"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 4v5h-5"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 9.5h17M8 3.5V6M16 3.5V6"/>',
  bank: '<path d="M4 10h16M5.5 10v8m4-8v8m5-8v8m4-8v8M3.5 20.5h17M12 3.5 3.5 8h17z"/>',
  bolt: '<path d="M13.5 3 5.5 13.5H11l-1 7.5 8.5-11H13z"/>',
  drop: '<path d="M12 3.5c3.5 4.2 6 7.2 6 10.2a6 6 0 1 1-12 0c0-3 2.5-6 6-10.2Z"/>',
  flame: '<path d="M12 3.5c.5 3-2.5 4.5-2.5 7.5 0 1.6 1 2.7 1 2.7S9 12 9 10c0-3.5 3-4 3-6.5Z"/><path d="M12 20.5a5 5 0 0 0 5-5c0-3.5-5-7-5-7s-5 3.5-5 7a5 5 0 0 0 5 5Z"/>',
  wifi: '<path d="M4.5 9.5a12 12 0 0 1 15 0M7.5 13a7.5 7.5 0 0 1 9 0"/><circle cx="12" cy="17" r="1.4" fill="currentColor"/>',
  building: '<rect x="5" y="3.5" width="14" height="17" rx="1.8"/><path d="M9 7.5h2M13 7.5h2M9 11.5h2M13 11.5h2M9 15.5h2M13 15.5h2"/>',
  plane: '<path d="M10 3.5 13 12l7 2.5-1 2-6.5-1.5L10 20.5l-2 .5 1-6-5.5-2.5 1-1.5L9 12l1-8.5Z"/>',
  coffee: '<path d="M5 8h11v6a5 5 0 0 1-10 0z"/><path d="M16 9.5h1.8a2.2 2.2 0 0 1 0 4.4H16"/><path d="M4 20.5h13"/>',
  film: '<rect x="3.5" y="5" width="17" height="14" rx="2.4"/><path d="M8 5v14M16 5v14M3.5 9.5h4.5M3.5 14.5h4.5M16 9.5h4.5M16 14.5h4.5"/>',
  bag: '<path d="M5.5 8h13l-1 12.5h-11z"/><path d="M9 8V6.5a3 3 0 0 1 6 0V8"/>',
  cart: '<circle cx="9.5" cy="19.5" r="1.4"/><circle cx="17" cy="19.5" r="1.4"/><path d="M3.5 4.5h2l2.2 10.5h10l1.8-7.5H7"/>',
  headphones: '<path d="M4.5 15v-3a7.5 7.5 0 0 1 15 0v3"/><rect x="3" y="14" width="4" height="6" rx="1.6"/><rect x="17" y="14" width="4" height="6" rx="1.6"/>',
  bed: '<path d="M3.5 18.5v-11M3.5 12.5h17v6M20.5 18.5v-6a3 3 0 0 0-3-3h-7v3"/><circle cx="7.5" cy="9.5" r="1.8"/>',
  shirt: '<path d="M8.5 3.5 12 6l3.5-2.5L20 6.5l-2.5 4-2-1V20.5h-7V9.5l-2 1L4 6.5z"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/>',
  doc: '<path d="M6.5 3.5h7L18.5 8v12.5h-12z"/><path d="M13 3.5V8.5h5"/><path d="M9 13h6M9 16.5h6"/>',
  pie: '<path d="M12 3.5a8.5 8.5 0 1 0 8.5 8.5H12z"/><path d="M14.5 3.9A8.5 8.5 0 0 1 20.1 9.5H14.5z"/>',
  gold: '<path d="M8 4.5h8l3 6H5z"/><rect x="4" y="10.5" width="16" height="5" rx="1.4"/><rect x="6" y="15.5" width="12" height="4" rx="1.3"/>',
  sunrise: '<path d="M12 4v4M5.5 9.5 8 12M18.5 9.5 16 12M3.5 17.5h17M7 17.5a5 5 0 0 1 10 0"/>',
  fingerprint: '<path d="M6 11a6 6 0 0 1 12 0c0 4-1 6.5-1 6.5"/><path d="M8.5 11a3.5 3.5 0 0 1 7 0c0 3-.8 5.5-.8 5.5"/><path d="M11 11a1 1 0 0 1 2 0c0 3-.5 6-.5 6"/>',
};

export function icon(name, size = 22, extra = '') {
  const p = PATHS[name] || PATHS.info;
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" ${extra} aria-hidden="true">${p}</svg>`;
}

/* ================= router ================= */
const routes = [];
export function route(pattern, handler) {
  const keys = [];
  const rx = new RegExp('^' + pattern.replace(/:([A-Za-z0-9_]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ rx, keys, handler, pattern });
}
export function navigate(path) {
  if (('#' + path) === location.hash) renderRoute();
  else location.hash = path;
}
export function currentPath() {
  const h = location.hash.replace(/^#/, '');
  return h || '/';
}
function matchRoute(path) {
  for (const r of routes) {
    const m = r.rx.exec(path);
    if (!m) continue;
    const params = {};
    r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
    return { handler: r.handler, params };
  }
  return null;
}

/* ================= DOM helpers ================= */
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export const el = {
  get view() { return $('#view'); },
  get topbar() { return $('#topbar'); },
  get nav() { return $('#bottomnav'); },
};

let navVisible = true;
export function setNavVisible(v, activeKey) {
  navVisible = v;
  const nav = el.nav;
  nav.classList.toggle('hidden', !v);
  if (v && activeKey) {
    $$('.navitem', nav).forEach((b) => b.classList.toggle('active', b.dataset.key === activeKey));
  }
}

/** Mark a bottom-nav destination active (keeps nav visible). */
export function markActiveNav(key) {
  setNavVisible(true, key);
}

/** Configure the top bar for a screen. */
/**
 * The built-in mark is the app icon; an admin-configured topbar logo replaces it. The receipt
 * needs to tell the two apart: a bank's receipt carries the bank's *wordmark*, so when the logo
 * is still the built-in icon the head is drawn as the lockup (mark + name) instead of blowing a
 * 46px app icon up into the space a wordmark belongs in.
 */
export const DEFAULT_LOGO = './icons/logo.png';

/**
 * iMobile-style logo mark — original artwork drawn for this (orange gradient
 * tile, dotted "i", balance swoosh). Used by the topbar, login and register screens.
 */
export function MARK(size = 32) {
  return `<svg viewBox="0 0 96 96" width="${size}" height="${size}" aria-hidden="true" focusable="false">
    <defs><linearGradient id="img-mark-g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#f0821e"/><stop offset="1" stop-color="#ffb35c"/>
    </linearGradient></defs>
    <rect width="96" height="96" rx="26" fill="url(#img-mark-g)"/>
    <circle cx="35" cy="25" r="6.5" fill="#fff"/>
    <rect x="29.5" y="38" width="12" height="34" rx="6" fill="#fff"/>
    <path d="M20 80c16 8 40 8 56 0" stroke="#ffc46b" stroke-width="5" fill="none" stroke-linecap="round"/>
  </svg>`;
}

/**
 * Branding supplied by the admin console (public settings). The built-in mark is the
 * default rather than an empty string, so the top bar still shows the logo when the
 * settings read cannot happen — an installed app opened with no signal, or the very
 * first launch, before the service worker is in place to answer from its cache.
 */
export const branding = { name: '', logo: './icons/logo.png' };

export function setTopbar({ title, sub, back, actions = [], hidden = false, brand = false } = {}) {
  const bar = el.topbar;
  bar.classList.toggle('hidden', hidden);
  if (hidden) return;
  // brand: { name, logo } renders admin-configured branding; true keeps the built-in mark
  const brandHtml = brand && typeof brand === 'object'
    ? `${brand.logo ? `<img class="tb-logo" src="${esc(brand.logo)}" alt="">` : ''}${brand.name ? `<span class="tb-name">${esc(brand.name)}</span>` : ''}`
    : brand ? MARK(28) : '';
  bar.innerHTML = `
    ${back ? `<button class="iconbtn ghost" data-top="back" aria-label="Back">${icon('back', 22)}</button>` : ''}
    <div class="grow">
      <div class="tb-title">${brandHtml}${esc(title || '')}</div>
      ${sub ? `<div class="tb-sub">${esc(sub)}</div>` : ''}
    </div>
    ${actions.map((a, i) => `
      <button class="iconbtn${a.ghost ? ' ghost' : ''}" data-top-act="${i}" aria-label="${esc(a.label || 'action')}">
        ${icon(a.icon, 20)}${a.badge ? `<span class="dot">${a.badge > 9 ? '9+' : a.badge}</span>` : ''}
      </button>`).join('')}`;
  const backBtn = $('[data-top="back"]', bar);
  if (backBtn) backBtn.onclick = () => (history.length > 1 ? history.back() : navigate('/home'));
  actions.forEach((a, i) => {
    const btn = $(`[data-top-act="${i}"]`, bar);
    if (btn) btn.onclick = a.onClick;
  });
}

export function setContent(html) {
  el.view.innerHTML = html;
  el.view.scrollTop = 0;
  window.scrollTo(0, 0);
}
export function setContentEl(node) {
  el.view.innerHTML = '';
  el.view.appendChild(node);
  el.view.scrollTop = 0;
}

export function bind(root = el.view) {
  return {
    on(sel, ev, fn) { $$(sel, root).forEach((n) => n.addEventListener(ev, fn)); return this; },
    one(sel, ev, fn) { const n = $(sel, root); if (n) n.addEventListener(ev, fn); return this; },
    html(sel, value) { const n = $(sel, root); if (n) n.innerHTML = value; return this; },
    text(sel, value) { const n = $(sel, root); if (n) n.textContent = value; return this; },
    show(sel) { const n = $(sel, root); if (n) n.classList.remove('hidden'); return this; },
    hide(sel) { const n = $(sel, root); if (n) n.classList.add('hidden'); return this; },
    val(sel) { const n = $(sel, root); return n ? n.value.trim() : ''; },
    node(sel) { return $(sel, root); },
  };
}

/* ================= states ================= */
export function toast(message, type = 'default', ms = 3200) {
  const host = $('#toast-host');
  const node = document.createElement('div');
  node.className = `toast ${type}`;
  const ico = type === 'success' ? 'check' : type === 'error' ? 'alert' : 'info';
  node.innerHTML = `<span class="t-ico">${icon(ico, 17)}</span><div>${esc(message)}</div>`;
  host.appendChild(node);
  setTimeout(() => { node.style.opacity = '0'; node.style.transition = 'opacity .3s'; }, ms - 320);
  setTimeout(() => node.remove(), ms);
}

let busyCount = 0;
export function busy(on = true) {
  busyCount = Math.max(0, busyCount + (on ? 1 : -1));
  $('#busy').classList.toggle('hidden', busyCount === 0);
}

export function skeleton(kind = 'list') {
  if (kind === 'hero') {
    return `<div class="skeleton sk-card"></div><div class="skeleton sk-card" style="height:64px"></div>
      <div class="skeleton sk-row"></div><div class="skeleton sk-row"></div><div class="skeleton sk-row"></div>`;
  }
  if (kind === 'form') {
    return `<div class="skeleton sk-line" style="width:40%"></div><div class="skeleton" style="height:48px;border-radius:13px;margin-bottom:14px"></div>
      <div class="skeleton sk-line" style="width:35%"></div><div class="skeleton" style="height:48px;border-radius:13px;margin-bottom:14px"></div>
      <div class="skeleton" style="height:50px;border-radius:14px"></div>`;
  }
  return `<div class="skeleton sk-row"></div><div class="skeleton sk-row"></div><div class="skeleton sk-row"></div>
    <div class="skeleton sk-row"></div><div class="skeleton sk-row"></div>`;
}

export function emptyState({ ico = 'doc', title, sub, action } = {}) {
  return `<div class="empty">
    <div class="e-ico">${icon(ico, 26)}</div>
    <div class="e-title">${esc(title)}</div>
    ${sub ? `<div class="e-sub">${esc(sub)}</div>` : ''}
    ${action ? `<button class="btn soft" data-empty-action>${esc(action)}</button>` : ''}
  </div>`;
}

export function errorState(message, retry) {
  return `<div class="errbox">
    <div class="bold">${icon('alert', 18)} Something went wrong</div>
    <div class="small" style="margin-top:6px">${esc(message)}</div>
    <button class="btn soft sm" data-retry>${icon('refresh', 15)} Try again</button>
  </div>`;
}

/** Wire a retry button rendered by errorState. */
export function onRetry(fn) {
  const b = $('[data-retry]');
  if (b) b.addEventListener('click', fn);
}

/* ================= modals ================= */
let modalOnClose = null;
export function closeModal() {
  const host = $('#modal-host');
  host.classList.add('hidden');
  host.innerHTML = '';
  if (modalOnClose) { const f = modalOnClose; modalOnClose = null; f(); }
}
export function showModal(html, { sheet = false, onClose = null, dismissable = true } = {}) {
  const host = $('#modal-host');
  host.classList.toggle('sheet', sheet);
  host.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
  host.classList.remove('hidden');
  modalOnClose = onClose;
  host.onclick = (e) => { if (e.target === host && dismissable) closeModal(); };
  return host.querySelector('.modal');
}
export function confirmDialog({ title, body, confirmText = 'Confirm', cancelText = 'Cancel', danger = false }) {
  return new Promise((resolve) => {
    const m = showModal(`
      <h3>${esc(title)}</h3>
      <div class="m-body">${body || ''}</div>
      <div class="m-actions">
        <button class="btn secondary" data-cancel>${esc(cancelText)}</button>
        <button class="btn ${danger ? 'danger' : ''}" data-ok>${esc(confirmText)}</button>
      </div>`, {
      onClose: () => resolve(false),
    });
    m.querySelector('[data-cancel]').onclick = () => { modalOnClose = null; closeModal(); resolve(false); };
    m.querySelector('[data-ok]').onclick = () => { modalOnClose = null; closeModal(); resolve(true); };
  });
}

/* ================= screen capture protection =================
 * Best-effort on the web and enforceable on Android.
 *
 * A browser page cannot stop a screenshot: the capture is taken by the OS or by the
 * browser's own chrome, outside the page's reach, and no amount of JavaScript changes that.
 * What a page *can* do is refuse every route it controls — the print-to-PDF path, the
 * right-click "save image as" menu, text and image selection, and staying legible while it
 * is not the visible, focused window (which is what capture tools and the app switcher see).
 * The Android shell sets FLAG_SECURE, and *that* one really does refuse the shot, blanks the
 * app in the recents thumbnail and defeats screen recorders — see MainActivity.java.
 */
export function installScreenGuard() {
  if (typeof document === 'undefined' || installScreenGuard.done) return;
  installScreenGuard.done = true;

  // 1. No right-click / long-press "save image" or "inspect" menu.
  document.addEventListener('contextmenu', (e) => e.preventDefault());

  // 2. No printing. A PDF is a screenshot with extra steps; the @media print rule in
  //    styles.css blanks the page for anything that gets past this.
  const blockPrints = (e) => { e.preventDefault(); e.stopPropagation(); return false; };
  window.addEventListener('beforeprint', blockPrints);
  document.addEventListener('keydown', (e) => {
    const k = String(e.key || '').toLowerCase();
    const cmd = e.ctrlKey || e.metaKey;
    // Ctrl/Cmd+P (print), +S (save page), and the macOS capture chords.
    if (cmd && (k === 'p' || k === 's')) return blockPrints(e);
    if (cdmCapture(e)) return blockPrints(e);
    // PrintScreen itself cannot be swallowed, but the shot usually lands on the clipboard —
    // clear it so what was copied is nothing.
    if (k === 'printscreen') {
      try { navigator.clipboard && navigator.clipboard.writeText(''); } catch { /* clipboard blocked */ }
      document.body.classList.add('shot-guarded');
      setTimeout(() => document.body.classList.remove('shot-guarded'), 1200);
    }
  }, true);

  // 3. Not the visible, focused window → not legible. This is what a capture tool that
  //    needs the page on screen, and the app switcher, actually see.
  const hide = () => document.body.classList.add('shot-guarded');
  const show = () => { if (!document.hidden) document.body.classList.remove('shot-guarded'); };
  document.addEventListener('visibilitychange', () => (document.hidden ? hide() : show()));
  window.addEventListener('blur', () => { setTimeout(() => { if (!document.hasFocus()) hide(); }, 60); });
  window.addEventListener('focus', show);

  // 4. Nothing in the shell is selectable or draggable as an image.
  document.body.classList.add('no-copy');
  document.addEventListener('dragstart', (e) => e.preventDefault());
}

/** macOS screenshot chords use Shift + Cmd + 3/4/5; they never carry a letter key. */
function cdmCapture(e) {
  const k = String(e.key || '');
  return (e.metaKey && e.shiftKey && ['3', '4', '5', '6'].includes(k))
    // Chrome's "capture area" is DevTools-only; nothing to intercept there.
    || (e.ctrlKey && e.shiftKey && ['s'].includes(String(k).toLowerCase()));
}

/* ================= the transaction receipt ================= */
/** The signed-in customer, cached by the app boot (see app.js). Used for the "From"
 *  line on a receipt; when it is not known the receipt simply omits the name. */
export const currentUser = { user: null };

/**
 * Groups a long account number the way a passbook prints it: 4365 4020 401. Anything that
 * is not a plain long number — an FD/RD reference like `FD-2002`, a policy number, a
 * mobile — is printed as it is, because grouping would only mangle it.
 */
function groupAccount(no) {
  const s = String(no || '').replace(/\s+/g, '');
  if (!s) return '';
  if (!/^\d{8,}$/.test(s)) return s;
  return s.replace(/(.{4})/g, '$1 ').trim();
}

/** The payee's bank, shown with a small mark — its initials, not a copied logo. */
function bankChip(name) {
  if (!name) return '';
  const initials = String(name).replace(/[^A-Za-z ]/g, '').split(/\s+/).filter(Boolean)
    .slice(0, 2).map((w) => w[0].toUpperCase()).join('');
  return `<div class="rc-bank"><span class="rc-bank-mark">${esc(initials || 'B')}</span>${esc(name)}</div>`;
}

/**
 * The bank's lockup at the head of a receipt: the configured wordmark image when the bank has
 * uploaded one, otherwise the built-in mark with the bank's name beside it.
 */
function brandHead() {
  const logo = branding.logo || DEFAULT_LOGO;
  if (logo !== DEFAULT_LOGO) return `<img class="rc-logo" src="${esc(logo)}" alt="">`;
  return `<div class="rc-brand">${MARK(30)}<span class="rc-wordmark">${esc(branding.name || 'ICICI Bank')}</span></div>`;
}

/**
 * The receipt a customer sees the moment a payment is queued.
 *
 * It is deliberately the bank's own receipt — logo, amount, payee, payee bank, account,
 * the from-account, the timestamp and the reference — carrying the state the payment is
 * really in. A queued payment says it is **under processing**, with the bank's own wording
 * for a held payment underneath; it never says "successful" before the money has settled.
 *
 * @param {object}  o
 * @param {object}  o.txn       the transaction view from the API (ref, amount, type, status,
 *                              remark, created_at, time, account_masked, rail)
 * @param {object} [o.to]       payee — { name, bank, account, upi }
 * @param {string} [o.type]     the label to print as "Type" (defaults to txn.type)
 * @param {string} [o.headline] replaces the "under processing" line
 * @param {string} [o.fromName] defaults to the cached signed-in customer
 * @param {Function} [o.onView]
 * @param {Function} [o.onDone]
 */
export function pendingReceipt({
  txn, to = null, type = null, headline = null, fromName = null, onView = null, onDone = null,
} = {}) {
  const t = txn || {};
  const amount = t.amount !== undefined && t.amount !== null ? money(t.amount) : '';
  const pending = (t.status || 'PENDING') === 'PENDING';
  const ref = t.ref || '';
  const from = fromName || (currentUser.user && currentUser.user.full_name) || '';
  // "XXXX XXXX 4521" and "•••• 4521" both mean the same account; print only its tail the way
  // a card and a passbook line do.
  const rawMasked = t.account_masked || (currentUser.user && currentUser.user.account_no_masked) || '';
  const tail = String(rawMasked).replace(/[^0-9]/g, '').slice(-4);
  const fromMasked = tail ? `•••• ${tail}` : '';
  const when = t.time || (t.created_at ? fmtDateTime(t.created_at) : '');
  const kindLabel = type || t.type || '';
  const rail = t.rail || null;

  const iconName = pending ? 'clock' : 'check';
  const title = headline || (pending ? 'Payment is under processing' : 'Payment completed');

  const html = `
    <div class="receipt-modal">
      <div class="receipt-bg"></div>
      <div class="receipt-stage">
        <div class="receipt-pill ${pending ? 'pending' : 'done'}">${icon(iconName, 30)}</div>
        <div class="receipt">
          <div class="rc-header-banner">
            <div class="rc-banner-logo">${MARK(22)}</div>
            <div class="rc-banner-text">
              <div class="rc-banner-bank">ICICI Bank</div>
              <div class="rc-banner-product">${esc(branding.name || 'Wealth Select')}</div>
            </div>
          </div>
          <div class="rc-head">
            <h3 class="rc-title ${pending ? 'pending' : ''}">${esc(title)}</h3>
            <div class="rc-amount">${amount}</div>
          </div>
          ${to && (to.name || to.upi) ? `<div class="rc-to">To <b>${esc(to.name || to.upi)}</b>${to.upi && to.name ? `<div class="rc-upi mono">${esc(to.upi)}</div>` : ''}</div>` : ''}
          ${bankChip(to && to.bank)}
          ${to && to.account ? `<div class="rc-acct">${esc(groupAccount(to.account))}</div>` : ''}
          <div class="rc-cut"><span></span></div>
          <div class="rc-from">
            <div class="rc-from-n">From <b>${esc(from || 'Your Account')}</b></div>
            <div class="rc-from-b"><span class="rc-bank-mark">i</span> ICICI BANK LTD${fromMasked ? ` <span class="mono">${esc(fromMasked)}</span>` : ''}</div>
          </div>
          <div class="rc-meta">
            ${when ? `<div class="rc-meta-row"><span class="rc-meta-k">${pending ? 'Initiated' : 'Paid'} at</span><span class="rc-meta-v">${esc(when)} IST</span></div>` : ''}
            ${ref ? `<div class="rc-meta-row"><span class="rc-meta-k">Tr. ID</span><span class="rc-meta-v mono">${esc(ref)}</span></div>` : ''}
          </div>
          <div class="rc-rows">
            ${kindLabel ? `<div class="rc-row"><span>Type</span><span>${esc(kindLabel)}</span></div>` : ''}
            ${rail ? `<div class="rc-row"><span>Mode</span><span>${esc(rail)} rail</span></div>` : ''}
            ${pending ? `<div class="rc-row"><span>Status</span><span class="rc-pend">${esc(t.remark || PENDING_REMARK)}</span></div>` : ''}
          </div>
        </div>
      </div>
      <div class="m-actions">
        <button class="btn secondary" data-receipt-done data-close>Done</button>
        ${onView ? '<button class="btn" data-receipt-view>View details</button>' : ''}
      </div>
    </div>`;

  const m = showModal(html, { onClose: onDone || null });
  m.classList.add('modal-receipt');
  m.querySelector('[data-receipt-done]').onclick = () => { modalOnClose = null; closeModal(); if (onDone) onDone(); };
  const v = m.querySelector('[data-receipt-view]');
  if (v) v.onclick = () => { modalOnClose = null; closeModal(); if (onView) onView(); };
  return m;
}

/* ================= shared fragments ================= */
export function txnRow(t, opts = {}) {
  const credit = t.direction === 'CREDIT';
  const statusBadge = t.status && t.status !== 'SUCCESSFUL'
    ? `<span class="badge ${t.status === 'FAILED' ? 'red' : t.status === 'PENDING' ? 'amber' : 'grey'}">${t.status}</span>` : '';
  const catIcon = {
    UPI: 'send', BILL: 'receipt', RECHARGE: 'phone', ATM: 'wallet', CARD: 'card',
    BANK_TRANSFER: 'bank', DEPOSIT: 'coins', REWARD: 'gift', ADJUSTMENT: 'refresh',
  }[t.category] || 'pay';
  return `<button class="list-row" data-txn="${esc(t.ref)}">
    <span class="lr-ico ${credit ? 'green' : ''}">${icon(catIcon, 19)}</span>
    <span class="lr-main">
      <span class="lr-title truncate">${esc(t.counterparty || t.type)}</span>
      <span class="lr-sub truncate">${esc(t.type)}${t.ref ? ' · ' + esc(t.ref.slice(-8)) : ''}</span>
    </span>
    <span class="lr-end">
      <span class="lr-amount ${credit ? 'pos' : ''}">${credit ? '+' : '−'}${money(t.amount)}</span>
      <span class="lr-time">${esc(opts.time || fmtDate(t.created_at))} ${statusBadge}</span>
    </span>
  </button>`;
}

export function badgeFor(status) {
  const s = String(status || '').toUpperCase();
  const map = {
    ACTIVE: 'green', SUCCESSFUL: 'green', RESOLVED: 'green', ACCEPTED: 'green', CREDIT: 'green',
    PENDING: 'amber', IN_PROGRESS: 'amber', OPEN: 'amber', LOCKED: 'amber', SCHEDULED: 'amber',
    FAILED: 'red', BLOCKED: 'red', SUSPENDED: 'red', REJECTED: 'red', DECLINED: 'red', CLOSED: 'grey',
    REVERSED: 'grey', MATURED: 'blue', DRAFT: 'grey', EXPIRED: 'grey',
  };
  return `<span class="badge ${map[s] || 'grey'}">${esc(String(status || '').replace('_', ' '))}</span>`;
}

/** Bumped by every loadScreen call, so a superseded screen can tell it lost the race. */
let screenLoadToken = 0;

/** Load a screen with a skeleton while awaiting data. */
export async function loadScreen({ fetcher, render, skeletonKind = 'list', view = el.view }) {
  // Only the newest screen may paint. A route starts its loader without awaiting it, so
  // data can land for a screen the user has already left: its host element is gone by then
  // (writing to it throws) and its error path would repaint the screen that replaced it.
  // Dropping a superseded result is what keeps tapping quickly through the app quiet.
  const token = ++screenLoadToken;
  view.innerHTML = skeleton(skeletonKind);
  try {
    const data = await fetcher();
    if (token !== screenLoadToken) return data;
    render(data);
    return data;
  } catch (err) {
    if (token !== screenLoadToken) return null; // superseded — nobody is waiting for this
    view.innerHTML = errorState(err.message || 'Failed to load');
    onRetry(() => loadScreen({ fetcher, render, skeletonKind, view }));
    throw err;
  }
}

/* Screens that own something the browser will not tidy up by itself — a camera stream, a
 * timer — register teardown here, and the router runs it before drawing the next screen. */
let leaveHooks = [];
export function onLeave(fn) { if (typeof fn === 'function') leaveHooks.push(fn); }
function runLeaveHooks() {
  const hooks = leaveHooks;
  leaveHooks = [];
  for (const fn of hooks) {
    try { fn(); } catch { /* a failing teardown must never block the next screen */ }
  }
}

export async function renderRoute() {
  const path = currentPath();
  const m = matchRoute(path);
  if (!m) { navigate('/home'); return; }
  runLeaveHooks();
  try {
    await m.handler(m.params, qs(location.hash.split('?')[1]));
  } catch (err) {
    if (err && err.status === 401) return; // handled by api client
    setContent(errorState(err.message || 'Screen failed to load'));
    onRetry(() => renderRoute());
  }
}

/** Run an action with busy state + toast feedback. */
export async function action(fn, { success } = {}) {
  busy(true);
  try {
    const res = await fn();
    if (success || (res && res.message)) toast(success || res.message, 'success');
    return res;
  } catch (err) {
    toast(err.message || 'Action failed', 'error');
    return null;
  } finally {
    busy(false);
  }
}
