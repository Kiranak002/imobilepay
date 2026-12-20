/**
 * iMobile - customer app bootstrap.
 * Splash -> session check -> router. Also renders the bottom navigation.
 */
import {
  session, api, navigate, renderRoute, el, icon, setNavVisible, $, $$, esc, setTopbar, branding,
  watchConnection, installScreenGuard, currentUser,
} from './core.js';
import './screens/auth.js';
import './screens/home.js';
import './screens/payments.js';
import './screens/upi.js';
import './screens/accounts.js';
import './screens/wealth.js';
import './screens/products.js';
import './screens/extras.js';
import './screens/misc.js';

const NAV = [
  { key: 'home', label: 'Home', icon: 'home', path: '/home' },
  { key: 'payments', label: 'Payments', icon: 'send', path: '/payments' },
  { key: 'accounts', label: 'Accounts', icon: 'wallet', path: '/accounts' },
  { key: 'wealth', label: 'Wealth', icon: 'chart', path: '/wealth' },
  { key: 'more', label: 'More', icon: 'menu', path: '/more' },
];

const PUBLIC_PATHS = ['/', '/login', '/register', '/forgot'];

function renderNav() {
  el.nav.innerHTML = NAV.map((n) => `
    <button class="navitem" data-key="${n.key}" data-path="${n.path}">
      <span class="nav-ico">${icon(n.icon, 21)}</span>
      <span>${n.label}</span>
    </button>`).join('');
  $$('.navitem', el.nav).forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.path));
  });
}

export function markActiveNav(key) {
  setNavVisible(true, key);
}

/** Apply admin-configured branding to the loading screen + home top bar (live settings). */
function applyBranding(s) {
  const set = (sel, text) => { const n = document.querySelector(sel); if (n) n.textContent = text; };
  set('.splash-title', s.app_name || 'iMobile');
  set('.splash-sub', s.app_subtitle || '');
  if (s.splash_foot != null) set('.splash-foot', s.splash_foot);
  const logoBox = document.querySelector('.splash-logo');
  if (logoBox && s.splash_logo) {
    logoBox.innerHTML = `<img src="${s.splash_logo}" alt="" style="width:86px;height:86px;border-radius:24px;object-fit:cover;box-shadow:0 18px 30px rgba(0,0,0,.35)">`;
  }
  const splash = document.querySelector('#splash');
  if (splash && s.splash_image) {
    splash.style.backgroundImage = `linear-gradient(rgba(18,6,0,.6), rgba(18,6,0,.78)), url("${s.splash_image}")`;
    splash.style.backgroundSize = 'cover';
    splash.style.backgroundPosition = 'center';
  }
  document.title = `${s.app_name || 'iMobile'} — ${s.app_subtitle || 'Digital Banking'}`;
  branding.name = s.topbar_name || '';
  // Built-in brand logo by default; an admin-uploaded topbar logo wins over it.
  branding.logo = s.topbar_logo || './icons/logo.png';
}

async function loadBanner() {
  try {
    const { settings } = await api.get('/api/public/settings');
    applyBranding(settings);
    const banner = $('#demo-banner');
    const text = settings.demo_banner || '';
    if (text) {
      banner.textContent = text;
      banner.classList.remove('hidden');
    }
    return settings;
  } catch {
    return null;
  }
}

function guard() {
  const path = location.hash.replace(/^#/, '') || '/';
  if (!session.has() && !PUBLIC_PATHS.includes(path)) {
    navigate('/login');
    return false;
  }
  if (session.has() && path === '/login') {
    navigate('/home');
    return false;
  }
  return true;
}

async function boot() {
  renderNav();
  watchConnection();
  installScreenGuard();
  const settingsPromise = loadBanner();
  window.addEventListener('hashchange', () => { if (guard()) renderRoute(); });

  // splash dwell (professional, brief)
  await new Promise((r) => setTimeout(r, 1400));
  await settingsPromise;

  if (session.has()) {
    const want = location.hash.replace(/^#/, '');
    const dest = want && !PUBLIC_PATHS.includes(want) ? want : '/home';
    try {
      const me = await api.get('/api/auth/me');
      // Kept for the receipt's "From" line — the customer's own name, so a receipt reads
      // back the way a paper one does.
      if (me.role === 'CUSTOMER') currentUser.user = me.user;
      if (me.role !== 'CUSTOMER') { session.clear(); navigate('/login'); }
      else { setTopbar({ hidden: true }); navigate(dest); }
    } catch (err) {
      // A network failure is not an invalid session. Without this branch, opening the
      // installed app with no signal would sign the user out — and they could not sign
      // back in either, because logging in needs the network too. Only a real 401
      // (session genuinely gone) should end the session.
      if (err && err.status === 0) {
        setTopbar({ hidden: true });
        navigate(dest); // continue from the offline cache instead
      } else {
        session.clear();
        navigate('/login');
      }
    }
  } else {
    navigate('/login');
  }

  const splash = $('#splash');
  splash.style.transition = 'opacity .35s ease';
  splash.style.opacity = '0';
  setTimeout(() => splash.remove(), 380);
  $('#shell').classList.remove('hidden');

  if (guard()) renderRoute();
}

// PWA: register the service worker (network-first shell, offline fallback).
// Failures are silent — the app works fully without it.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => { /* unavailable */ });
  });
}

boot();
