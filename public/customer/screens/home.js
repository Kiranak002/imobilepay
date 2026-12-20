/** iMobile - customer dashboard (home). */
import {
  route, navigate, api, setContent, setTopbar, markActiveNav, bind, icon, money,
  txnRow, esc, loadScreen, el, branding,
} from '../core.js';

function greeting() {
  const h = new Date().getHours();
  if (h < 12) return 'Good Morning';
  if (h < 17) return 'Good Afternoon';
  return 'Good Evening';
}

/* First name for the greeting — falls back to the surname when the name opens
   with an initial (e.g. "N Venkatesh" greets as "Venkatesh", not "N"). */
function displayName(fullName) {
  const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '';
  return parts[0].length > 1 ? parts[0] : parts[parts.length - 1];
}

function render(d) {
  const first = displayName(d.user.full_name);
  const unread = d.quick_stats.unread_notifications;
  const requests = d.quick_stats.pending_upi_requests;
  const acct = d.accounts[0] || {};

  // Top-bar branding is empty until the admin configures it in System settings.
  setTopbar({
    brand: { name: branding.name, logo: branding.logo },
    title: '',
    actions: [
      { icon: 'bell', label: 'Notifications', badge: unread, onClick: () => navigate('/notifications') },
      { icon: 'user', label: 'Profile', onClick: () => navigate('/profile') },
    ],
  });

  const svcTabs = {
    transact: [
      { ico: 'send', label: 'Send Money', path: '/transfer' },
      { ico: 'receipt', label: 'Pay Bills', path: '/payments' },
      { ico: 'phone', label: 'Recharge', path: '/recharge' },
      { ico: 'qr', label: 'Scan & Pay', path: '/scan' },
      { ico: 'bolt', label: 'UPI Payments', path: '/upi' },
      { ico: 'userplus', label: 'Add Beneficiary', path: '/beneficiaries' },
      { ico: 'coins', label: 'Deposits', path: '/deposits' },
      { ico: 'gift', label: 'Rewards', path: '/rewards' },
      { ico: 'doc', label: 'Statements', path: '/statement' },
    ],
    invest: [
      { ico: 'chart', label: 'Investments', path: '/investments' },
      { ico: 'gold', label: 'Fixed Deposit', path: '/deposits' },
      { ico: 'calendar', label: 'Recurring Deposit', path: '/deposits' },
      { ico: 'pie', label: 'Mutual Funds', path: '/investments' },
      { ico: 'shield', label: 'Insurance', path: '/insurance' },
      { ico: 'building', label: 'Wealth Hub', path: '/wealth' },
    ],
    loans: [
      { ico: 'bank', label: 'Loans', path: '/loans' },
      { ico: 'card', label: 'Cards & Forex', path: '/cards' },
      { ico: 'users', label: 'Beneficiaries', path: '/beneficiaries' },
      { ico: 'doc', label: 'Statements', path: '/statement' },
      { ico: 'help', label: 'Help & Support', path: '/support' },
      { ico: 'user', label: 'My Profile', path: '/profile' },
      { ico: 'lock', label: 'Security', path: '/security' },
      { ico: 'bell', label: 'Notifications', path: '/notifications' },
      { ico: 'settings', label: 'App Settings', path: '/more' },
    ],
  };
  const svcTiles = (list) => list.map((s, i) => `
    <button class="svc" data-go="${s.path}" style="--i:${i}">
      <span class="svc-ico">${icon(s.ico, 22)}</span><span class="svc-label">${s.label}</span>
    </button>`).join('');

  setContent(`
    <div class="hero">
      <button class="home-search" type="button" data-go="/more">
        <span class="hs-ico">${icon('search', 17)}</span>
        <span>Search payments, bills &amp; services</span>
      </button>
      <p class="greeting">${greeting()}, <b class="greet-name">${esc(first)}</b></p>
      <div class="hero-acct">
        <div class="ac-title">My Current Account</div>
        <div class="ac-no mono">${esc(acct.masked || '')}</div>
        <div class="ha-amt-row hidden">
          <span class="hero-amount amt" data-val="${money(acct.balance || 0)}">${money(acct.balance || 0)}</span>
        </div>
        <button class="ac-viewbal" id="view-bal" type="button" aria-expanded="false">
          ${icon('eye', 16)} <span class="vb-label">View Balance</span>
        </button>
        <div class="ac-upi">UPI ID · ${esc(d.user.upi_id || '—')}</div>
        <div class="ac-actions">
          <button type="button" data-go="/statement">${icon('doc', 15)} Statement</button>
          <button type="button" data-go="/cards">${icon('card', 15)} Debit Card</button>
          <button type="button" data-go="/more">${icon('menu', 15)} Services</button>
        </div>
      </div>
    </div>

    <button class="assist" type="button" data-go="/support">
      <span class="assist-ico">${icon('phone', 18)}</span>
      <span class="grow">
        <span class="assist-title">Help &amp; Support · Available 24×7</span>
        <span class="assist-sub">Call, chat or raise a request</span>
      </span>
      <span class="chev-wrap">${icon('chev', 16)}</span>
    </button>

    ${requests > 0 ? `
      <div class="card card-pad" style="margin-top:14px;border-color:#f3d9a8;background:#fffaf1">
        <div class="row between">
          <div class="row" style="gap:10px">
            <span class="lr-ico amber">${icon('pay', 19)}</span>
            <div>
              <div class="bold small">${requests} money request${requests > 1 ? 's' : ''} waiting</div>
              <div class="xsmall muted">Review and pay UPI requests</div>
            </div>
          </div>
          <button class="btn sm soft" data-go="/upi/requests">Review</button>
        </div>
      </div>` : ''}

    <div class="home-tabs">
      <span class="tab-ind" aria-hidden="true"></span>
      <button type="button" class="active" data-tab="transact">Transact</button>
      <button type="button" data-tab="invest">Invest</button>
      <button type="button" data-tab="loans">Loans &amp; More</button>
    </div>
    <div class="svc-grid" id="svc-host">${svcTiles(svcTabs.transact)}</div>
    <div class="last-seen" id="last-seen"></div>

    <div class="section">
      <div class="section-head"><h2>Recent Transactions</h2>
        <button class="link" data-go="/transactions">See all</button></div>
      <div class="card list" id="recent">
        ${d.recent_transactions.length
          ? d.recent_transactions.map((t) => txnRow(t)).join('')
          : `<div class="empty"><div class="e-ico">${icon('pay', 24)}</div>
             <div class="e-title">No transactions yet</div>
             <div class="e-sub">Your activity will appear here.</div></div>`}
      </div>
    </div>

  `);

  markActiveNav('home');
  const b = bind();
  b.on('[data-go]', 'click', (e) => navigate(e.currentTarget.dataset.go));
  b.on('[data-txn]', 'click', (e) => navigate(`/txn/${encodeURIComponent(e.currentTarget.dataset.txn)}`));

  // View Balance: the amount is revealed on demand and then hides itself after
  // five minutes — no Hide toggle and no countdown anywhere on screen.
  const BAL_AUTO_HIDE_MS = 5 * 60 * 1000;
  const viewBtn = b.node('#view-bal');
  const amtRow = document.querySelector('.hero-acct .ha-amt-row');
  let balOpen = false;
  let hideTimer = null;
  const paintBal = () => {
    if (!viewBtn || !amtRow) return;
    amtRow.classList.toggle('hidden', !balOpen);
    viewBtn.classList.toggle('hidden', balOpen);
    viewBtn.setAttribute('aria-expanded', String(balOpen));
  };
  if (viewBtn) {
    viewBtn.onclick = () => {
      if (balOpen) return;
      balOpen = true;
      paintBal();
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => { balOpen = false; paintBal(); }, BAL_AUTO_HIDE_MS);
    };
  }
  paintBal();

  // service tabs (Transact / Invest / Loans & More) — sliding pill + animated grid swap
  const svcHost = b.node('#svc-host');
  const tabWrap = b.node('.home-tabs');
  const ind = tabWrap ? tabWrap.querySelector('.tab-ind') : null;
  const activeTab = () => document.querySelector('.home-tabs [data-tab].active') || document.querySelector('.home-tabs [data-tab]');
  const placeInd = (btn) => {
    if (!ind || !btn) return;
    ind.style.width = `${btn.offsetWidth}px`;
    ind.style.height = `${btn.offsetHeight}px`;
    ind.style.transform = `translate(${btn.offsetLeft}px, ${btn.offsetTop}px)`;
  };
  // position the pill under the initial tab, then enable its slide transition;
  // setTimeout fallback covers hidden tabs where rAF is throttled
  const readyInd = () => {
    if (!tabWrap || !document.contains(tabWrap)) return;
    placeInd(activeTab());
    tabWrap.classList.add('ind-ready');
  };
  requestAnimationFrame(() => requestAnimationFrame(readyInd));
  setTimeout(readyInd, 150);
  // keep the pill aligned on rotation/resize (drops itself once home unmounts)
  const onResize = () => {
    if (!document.querySelector('.home-tabs')) { window.removeEventListener('resize', onResize); return; }
    placeInd(activeTab());
  };
  window.addEventListener('resize', onResize);

  let switchT = 0;
  b.on('.home-tabs [data-tab]', 'click', (e) => {
    const t = e.currentTarget.dataset.tab;
    document.querySelectorAll('.home-tabs [data-tab]').forEach((x) => x.classList.toggle('active', x === e.currentTarget));
    placeInd(e.currentTarget);
    if (svcHost) {
      svcHost.innerHTML = svcTiles(svcTabs[t] || svcTabs.transact);
      svcHost.classList.remove('switching');
      void svcHost.offsetWidth; // restart the enter animation
      svcHost.classList.add('switching');
      clearTimeout(switchT);
      switchT = setTimeout(() => svcHost.classList.remove('switching'), 600);
    }
  });
  if (svcHost) svcHost.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-go]');
    if (btn) navigate(btn.dataset.go);
  });

  // "Last visited" footer (reference-style) — refreshed once per browser session
  const seenEl = b.node('#last-seen');
  if (seenEl) {
    const stamp = (dt) => `${String(dt.getDate()).padStart(2, '0')} ${dt.toLocaleString('en-GB', { month: 'short' })} ${dt.getFullYear()}, ${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}:${String(dt.getSeconds()).padStart(2, '0')}`;
    let prev = '';
    try { prev = localStorage.getItem('imobile_last_seen') || ''; } catch { prev = ''; }
    try {
      if (!sessionStorage.getItem('imobile_seen_done')) {
        localStorage.setItem('imobile_last_seen', stamp(new Date()));
        sessionStorage.setItem('imobile_seen_done', '1');
      }
    } catch { /* ignore */ }
    seenEl.textContent = prev ? `Last visited ${prev} IST` : `First visit · ${stamp(new Date())} IST`;
  }

}

route('/home', () => loadScreen({
  fetcher: () => api.get('/api/customer/dashboard'),
  render,
  skeletonKind: 'hero',
}));
