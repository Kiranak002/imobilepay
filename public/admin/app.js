/**
 * iMobile - Super Admin console bootstrap.
 * Own login, own navigation, own visual language (separate from the customer app).
 * Role gating happens on the server; the console also hides sections a role cannot use.
 */
import {
  session, api, route, renderRoute, navigate, currentPath, icon, esc, $, $$, toast, busy,
  showLogin, showShell, setAdmin, currentAdmin, can, crumb, content, setSection, activeSection,
} from './core.js';
import './screens/dashboard.js';
import './screens/users.js';
import './screens/ledger.js';
import './screens/products.js';
import './screens/content.js';
import './screens/system.js';

const NAV = [
  { group: 'Overview' },
  { key: 'dashboard', label: 'Dashboard', icon: 'grid', path: '/dashboard' },
  { group: 'Customers & Ledger' },
  { key: 'users', label: 'Users', icon: 'users', path: '/users' },
  { key: 'accounts', label: 'Accounts', icon: 'wallet', path: '/accounts' },
  { key: 'transactions', label: 'Transactions', icon: 'swap', path: '/transactions' },
  { key: 'payments', label: 'Payments', icon: 'pay', path: '/payments' },
  { key: 'upi', label: 'UPI', icon: 'qr', path: '/upi' },
  { key: 'beneficiaries', label: 'Beneficiaries', icon: 'users2', path: '/beneficiaries' },
  { group: 'Products' },
  { key: 'cards', label: 'Cards', icon: 'card', path: '/cards' },
  { key: 'loans', label: 'Loans', icon: 'bank', path: '/loans' },
  { key: 'deposits', label: 'Deposits', icon: 'coins', path: '/deposits' },
  { key: 'investments', label: 'Investments', icon: 'chart', path: '/investments' },
  { key: 'insurance', label: 'Insurance', icon: 'shield', path: '/insurance' },
  { key: 'rewards', label: 'Rewards', icon: 'gift', path: '/rewards' },
  { group: 'Content & Support' },
  { key: 'offers', label: 'Offers', icon: 'tag', path: '/offers', roles: ['SUPER_ADMIN', 'ADMIN'] },
  { key: 'notifications', label: 'Notifications', icon: 'bell', path: '/notifications', roles: ['SUPER_ADMIN', 'ADMIN'] },
  { key: 'tickets', label: 'Support Tickets', icon: 'msg', path: '/tickets' },
  { group: 'Governance' },
  { key: 'reports', label: 'Reports', icon: 'doc', path: '/reports' },
  { key: 'audit', label: 'Audit Logs', icon: 'list', path: '/audit' },
  { key: 'settings', label: 'System Settings', icon: 'cog', path: '/settings', roles: ['SUPER_ADMIN', 'ADMIN'] },
  { key: 'admins', label: 'Admin Users', icon: 'key', path: '/admins', roles: ['SUPER_ADMIN'] },
];

function renderNav() {
  const nav = $('#a-nav');
  nav.innerHTML = NAV.map((n) => {
    if (n.group) {
      if (n.roles && !can(...n.roles)) return '';
      return `<div class="a-nav-group-label">${esc(n.group)}</div>`;
    }
    if (n.roles && !can(...n.roles)) return '';
    return `<button class="a-nav-item" data-key="${n.key}" data-path="${n.path}" title="${esc(n.label)}">
      <span class="a-ico">${icon(n.icon, 17)}</span><span class="a-label">${esc(n.label)}</span>
    </button>`;
  }).join('');
  $$('.a-nav-item', nav).forEach((b) => b.addEventListener('click', () => {
    navigate(b.dataset.path);
    $('#sidebar').classList.remove('open');
  }));
  markNav();
}

function markNav() {
  const path = currentPath();
  const base = '/' + (path.split('/')[1] || 'dashboard');
  const item = NAV.find((n) => n.path === base);
  $$('.a-nav-item').forEach((b) => b.classList.toggle('active', item && b.dataset.key === item.key));
  if (item) { setSection(item.key); crumb(item.label); }
}

function renderAdminChip() {
  const a = currentAdmin;
  if (!a) return;
  const initials = a.name.split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  $('#admin-chip').innerHTML = `<span class="a-admin-avatar">${initials}</span>
    <span><span style="color:#fff;font-weight:650">${esc(a.name)}</span><br/>
    <span class="role">${esc(a.role.replace('_', ' '))}</span></span>`;
}

/* ---------------- login ---------------- */
function wireLogin() {
  const form = $('#admin-login-form');
  const err = $('#al-err');
  form.onsubmit = async (e) => {
    e.preventDefault();
    const email = $('#al-email').value.trim();
    const password = $('#al-pass').value;
    const btn = $('#al-submit');
    err.classList.add('hidden');
    if (!email || !password) { err.textContent = 'Enter your admin email and password.'; err.classList.remove('hidden'); return; }
    btn.disabled = true; btn.textContent = 'Signing in…';
    try {
      const res = await api.post('/api/auth/admin/login', { email, password });
      session.set(res.token);
      setAdmin(res.admin);
      bootSession();
    } catch (ex) {
      err.textContent = ex.message;
      err.classList.remove('hidden');
    } finally {
      btn.disabled = false; btn.textContent = 'Sign in to console';
    }
  };
  $('#to-customer').onclick = (e) => { e.preventDefault(); window.open('/', '_blank'); };
}

async function logout() {
  try { await api.post('/api/auth/logout', {}); } catch { /* ignore */ }
  session.clear();
  setAdmin(null);
  toast('Signed out of the admin console');
  showLogin();
}

/* ---------------- boot ---------------- */
async function bootSession() {
  if (!session.has()) { showLogin(); return; }
  try {
    const me = await api.get('/api/auth/me');
    if (me.role === 'CUSTOMER') {
      // A customer session must never open the admin console.
      session.clear();
      showLogin();
      $('#al-err').textContent = 'Customer sessions cannot access the Super Admin console. Sign in with an admin account.';
      $('#al-err').classList.remove('hidden');
      return;
    }
    setAdmin(me.admin);
    showShell();
    renderAdminChip();
    renderNav();
    const path = currentPath();
    if (!path || path === '/' || path === '/login') navigate('/dashboard');
    markNav();
    renderRoute();
  } catch {
    session.clear();
    showLogin();
  }
}

function boot() {
  wireLogin();
  $('#admin-logout').onclick = logout;
  $('#collapse').onclick = () => $('#sidebar').classList.toggle('collapsed');
  $('#hamburger').onclick = () => $('#sidebar').classList.toggle('open');
  window.addEventListener('hashchange', () => {
    if (session.has() && currentAdmin) { markNav(); renderRoute(); }
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#sidebar').classList.remove('open'); });
  bootSession();
}

boot();
