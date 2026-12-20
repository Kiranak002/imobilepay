/** iMobile - splash-adjacent auth screens: login, forgot PIN. */
import {
  route, navigate, session, api, setContent, setTopbar, setNavVisible, bind, icon,
  toast, busy, esc, el, renderRoute, savedLogin, currentUser,
} from '../core.js';

/* First name for greetings. Skips a single-letter leading token so "N Venkatesh"
 * greets as "Venkatesh", not "N". */
function shortName(full) {
  const parts = String(full || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '';
  return parts[0].length === 1 && parts.length > 1 ? parts[parts.length - 1] : parts[0];
}

/* Top lockup — logo mark + wordmark (exactly one svg inside .brand). */
const BRAND = `
  <div class="brand">
    <img class="brand-logo" src="./icons/logo.png" alt="" width="46" height="46" />
    <div class="brand-txt">
      <h1>iMobile</h1>
      <p>by ICICI Bank</p>
    </div>
    <span class="app-ver">App Ver 8.0</span>
  </div>`;

/* Launch hero — greeting, illustration and headline (mirrors the iMobile Pay intro). */
const HERO = `
  <div class="auth-hero">
    <h2>Hi, there!</h2>
    <svg class="hero-illu" viewBox="0 0 240 158" fill="none" aria-hidden="true">
      <rect x="26" y="18" width="74" height="128" rx="14" fill="#16345f"/>
      <rect x="32" y="26" width="62" height="112" rx="9" fill="#fff"/>
      <text x="63" y="86" text-anchor="middle" font-size="40" font-weight="800" fill="#e2620f" font-family="Arial">₹</text>
      <rect x="47" y="120" width="32" height="5" rx="2.5" fill="#f3d9c4"/>
      <g transform="rotate(-12 150 64)">
        <rect x="118" y="40" width="94" height="58" rx="10" fill="#1d4d8f"/>
        <rect x="118" y="54" width="94" height="12" fill="#0f2f5c"/>
        <rect x="128" y="76" width="30" height="9" rx="4.5" fill="#ffd166"/>
        <circle cx="196" cy="82" r="8" fill="#f7a24a"/>
        <circle cx="186" cy="82" r="8" fill="#fff" opacity=".65"/>
      </g>
      <circle cx="132" cy="124" r="16" fill="#ffd166"/>
      <text x="132" y="131" text-anchor="middle" font-size="17" font-weight="800" fill="#8a4b00" font-family="Arial">₹</text>
      <circle cx="164" cy="134" r="12" fill="#fff" opacity=".9"/>
      <text x="164" y="139" text-anchor="middle" font-size="13" font-weight="800" fill="#e2620f" font-family="Arial">₹</text>
      <path d="M196 128l10-14 8 6 12-18" stroke="#fff" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="226" cy="102" r="5" fill="#ffd166"/>
      <circle cx="212" cy="36" r="18" fill="#fff" opacity=".16"/>
      <circle cx="14" cy="112" r="12" fill="#fff" opacity=".16"/>
    </svg>
    <p class="tagline">Unlock 250+ features of banking, shopping, travel and offers</p>
  </div>`;

/* Quick links strip (mirrors the launch screen footer). */
const STRIP = `
  <div class="auth-strip">
    <button class="as-item" data-q="call">${icon('phone', 20)}<span>Contact Us</span></button>
    <button class="as-item" data-q="locate">${icon('bank', 20)}<span>Locate Us</span></button>
    <button class="as-item" data-q="video">${icon('film', 20)}<span>Video Guide</span></button>
    <button class="as-item" data-q="support">${icon('help', 20)}<span>Support</span></button>
  </div>`;

const STRIP_REPLIES = {
  call: 'Call us anytime on 1800-000-1000',
  locate: 'Nearest branch: ICICI Bank, Fort Branch, Mumbai',
  video: 'Watch the quick-start guide after you sign in',
  support: 'Help & Support is available in the app after you sign in',
};

function authShell(inner) {
  setTopbar({ hidden: true });
  setNavVisible(false);
  setContent(`<div class="auth">${BRAND}${inner}</div>`);
}

/* ------------------------------ login ------------------------------ */
route('/login', () => {
  if (session.has()) { navigate('/home'); return; }
  const saved = savedLogin.get();
  const savedLabel = saved ? (shortName(saved.name) || saved.mobile) : '';
  authShell(`
    ${HERO}
    <div class="auth-card">
      <div class="unlock-head">
        <span class="uh-ico">${icon('fingerprint', 28)}</span>
        <div class="uh-txt">
          <span class="uh-line">${saved ? 'Fingerprint unlock is on' : 'Unlock with fingerprint'}</span>
          <span class="uh-or"><i></i>or<i></i></span>
          <b class="uh-b">Enter 4 Digit Login PIN</b>
        </div>
      </div>
      <div id="err" class="form-error hidden"></div>
      ${saved ? `
      <div class="saved-row">
        <span class="sr-ico">${icon('fingerprint', 19)}</span>
        <span class="sr-txt"><b>${esc(saved.name || 'Saved account')}</b><small>${esc(saved.mobile)}</small></span>
        <button class="link" id="bio-forget">Not you?</button>
      </div>` : ''}
      <form id="login-form" novalidate>
        <div class="field">
          <label class="label" for="mobile">Mobile Number</label>
          <input class="input" id="mobile" name="mobile" inputmode="numeric" autocomplete="tel"
            maxlength="10" placeholder="10-digit mobile number" value="${saved ? esc(saved.mobile) : ''}" />
        </div>
        <div class="field">
          <label class="label" for="pin">Login PIN</label>
          <input class="input" id="pin" name="pin" type="password" inputmode="numeric"
            autocomplete="current-password" maxlength="6" placeholder="4-digit PIN" />
        </div>
        <label class="remember-row">
          <input type="checkbox" id="remember" checked />
          <span>Save this device for fingerprint unlock</span>
        </label>
        <button class="btn block primary" id="login-btn" type="submit">Login</button>
      </form>
      <div class="center" style="margin-top:8px">
        <button class="link" id="forgot">Forgot PIN?</button>
      </div>
      <div class="divider">or</div>
      <button class="btn block outline" id="bio-btn">${icon('fingerprint', 18)} ${saved ? `Unlock as ${esc(savedLabel)}` : 'Unlock with fingerprint'}</button>
    </div>
    ${STRIP}`);

  const b = bind();
  const err = (msg) => { const n = b.node('#err'); n.textContent = msg; n.classList.remove('hidden'); };
  const welcome = (res) => {
    session.set(res.token, res.role);
    currentUser.user = res.user; // the receipt's "From" line, from the sign-in onwards
    toast(`Welcome back, ${shortName(res.user.full_name)}!`, 'success');
    navigate('/home');
  };

  b.on('.as-item', 'click', (e) => toast(STRIP_REPLIES[e.currentTarget.dataset.q] || STRIP_REPLIES.call));

  b.one('#login-form', 'submit', async (e) => {
    e.preventDefault();
    const mobile = b.val('#mobile'); const pin = b.val('#pin');
    if (!/^[6-9]\d{9}$/.test(mobile)) return err('Enter a valid 10-digit mobile number.');
    if (!pin) return err('Enter your PIN.');
    busy(true);
    try {
      const res = await api.post('/api/auth/customer/login', { mobile, pin });
      // Remember this sign-in on the device so the customer can unlock with their
      // own fingerprint next time (never a shared/default account).
      if (b.node('#remember')?.checked) savedLogin.set({ mobile, pin, name: res.user.full_name });
      else savedLogin.clear();
      welcome(res);
    } catch (e2) { err(e2.message); } finally { busy(false); }
  });

  b.one('#bio-btn', 'click', async () => {
    const s = savedLogin.get();
    if (!s) {
      err('Sign in once with your mobile number and PIN to set up fingerprint unlock on this device.');
      const m = b.node('#mobile'); if (m) m.focus();
      return;
    }
    busy(true);
    try {
      const res = await api.post('/api/auth/customer/login', { mobile: s.mobile, pin: s.pin });
      savedLogin.set({ mobile: s.mobile, pin: s.pin, name: res.user.full_name });
      welcome(res);
    } catch {
      savedLogin.clear();
      err('Saved fingerprint login is no longer valid. Enter your PIN to sign in again.');
    } finally { busy(false); }
  });

  b.one('#bio-forget', 'click', () => { savedLogin.clear(); renderRoute(); });
  b.one('#forgot', 'click', () => navigate('/forgot'));
});

/* ------------------------------ forgot PIN ------------------------------ */
route('/forgot', () => {
  authShell(`
    <div class="auth-card">
      <h3 style="margin:0 0 4px;font-size:18px">Forgot PIN</h3>
      <p class="small" style="opacity:.75;margin:0 0 14px">
        Verify your registered mobile number to reset your PIN.
      </p>
      <div id="msg" class="form-ok hidden"></div>
      <div id="err" class="form-error hidden"></div>
      <form id="otp-form" novalidate>
        <div class="field"><label class="label">Registered Mobile</label>
          <input class="input" id="mobile" inputmode="numeric" maxlength="10" placeholder="10-digit mobile number" /></div>
        <button class="btn secondary block" type="button" id="gen">Generate OTP</button>
      </form>
      <form id="reset-form" class="hidden" style="margin-top:14px" novalidate>
        <div class="field"><label class="label">OTP</label>
          <input class="input" id="otp" inputmode="numeric" maxlength="6" placeholder="6-digit OTP" /></div>
        <div class="field"><label class="label">New 4-digit PIN</label>
          <input class="input" id="pin" inputmode="numeric" maxlength="4" placeholder="New PIN" /></div>
        <button class="btn block primary" type="submit">Reset PIN</button>
      </form>
      <div class="center" style="margin-top:10px"><button class="link" id="back">← Back to login</button></div>
    </div>`);

  const b = bind();
  const err = (m) => { const n = b.node('#err'); n.textContent = m; n.classList.remove('hidden'); };
  const ok = (m) => { const n = b.node('#msg'); n.textContent = m; n.classList.remove('hidden'); };

  b.one('#gen', 'click', async () => {
    const mobile = b.val('#mobile');
    if (!/^[6-9]\d{9}$/.test(mobile)) return err('Enter a valid 10-digit mobile number.');
    busy(true);
    try {
      const res = await api.post('/api/auth/customer/forgot-pin', { mobile });
      ok(`${res.message} Your OTP is ${res.otp}`);
      b.node('#reset-form').classList.remove('hidden');
      b.node('#otp').value = res.otp;
      err('');
    } catch (e2) { err(e2.message); } finally { busy(false); }
  });

  b.one('#reset-form', 'submit', async (e) => {
    e.preventDefault();
    busy(true);
    try {
      const res = await api.post('/api/auth/customer/reset-pin', {
        mobile: b.val('#mobile'), otp: b.val('#otp'), pin: b.val('#pin'),
      });
      toast(res.message, 'success');
      session.clear();
      savedLogin.clear(); // the PIN changed — the saved fingerprint login is stale
      navigate('/login');
    } catch (e2) { err(e2.message); } finally { busy(false); }
  });
  b.one('#back', 'click', () => navigate('/login'));
});
