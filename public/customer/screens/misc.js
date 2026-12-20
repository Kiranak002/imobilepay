/** iMobile - more menu, profile, security center. */
import {
  route, navigate, api, setContent, setTopbar, markActiveNav, bind, icon, money, esc,
  loadScreen, toast, busy, confirmDialog, emptyState, fmtDateTime, session, renderRoute,
  savedLogin,
} from '../core.js';

function initials(name) {
  return String(name || '?').split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase();
}

/* ================================ more ================================ */
route('/more', () => {
  setTopbar({ title: 'More', sub: 'Services & preferences', back: false });
  setContent(`<div id="more-wrap"></div>`);
  markActiveNav('more');
  loadScreen({
    fetcher: async () => {
      const [profile, notifs] = await Promise.all([
        api.get('/api/customer/profile'),
        api.get('/api/customer/notifications'),
      ]);
      return { profile, unread: notifs.unread };
    },
    render: ({ profile, unread }) => {
      const u = profile.user;
      // Grouped like a banking menu: banking products, payments, offers,
      // preferences and support — each under a proper section caption.
      const groups = [
        { cap: 'Banking', items: [
          { ico: 'card', cls: 'blue', title: 'Cards', sub: 'Debit & credit card services', path: '/cards' },
          { ico: 'bank', cls: 'amber', title: 'Loans', sub: 'Apply & track loans', path: '/loans' },
          { ico: 'shield', cls: 'green', title: 'Insurance', sub: 'Policies & premiums', path: '/insurance' },
          { ico: 'doc', cls: 'blue', title: 'Statements', sub: 'View & download statements', path: '/statement' },
        ]},
        { cap: 'Payments', items: [
          { ico: 'users', cls: 'blue', title: 'Beneficiaries', sub: 'Manage saved payees', path: '/beneficiaries' },
          { ico: 'qr', cls: 'green', title: 'UPI Center', sub: 'UPI ID, QR code & limits', path: '/upi' },
        ]},
        { cap: 'Offers & Rewards', items: [
          { ico: 'tag', cls: 'violet', title: 'Offers', sub: 'Offers made for you', path: '/offers' },
          { ico: 'gift', cls: 'amber', title: 'Rewards', sub: 'Points & redemption', path: '/rewards' },
        ]},
        { cap: 'Preferences', items: [
          { ico: 'user', cls: 'blue', title: 'My Profile', sub: 'Update email & address', path: '/profile' },
          { ico: 'bell', cls: 'amber', title: 'Notifications', sub: unread ? `${unread} unread alerts` : 'Alerts & preferences', path: '/notifications', badge: unread },
          { ico: 'lock', cls: 'red', title: 'Security', sub: 'PIN, devices & login history', path: '/security' },
        ]},
        { cap: 'Support', items: [
          { ico: 'help', cls: 'green', title: 'Help & Support', sub: 'FAQ, complaints & contact', path: '/support' },
        ]},
      ];
      document.querySelector('#more-wrap').innerHTML = `
        <div class="card card-pad card-click" data-go="/profile" style="margin-bottom:4px">
          <div class="row" style="gap:14px">
            <div style="width:56px;height:56px;border-radius:50%;background:${esc(u.photo_color)};color:#fff;
              display:flex;align-items:center;justify-content:center;font-weight:750;font-size:19px;flex:none">
              ${initials(u.full_name)}</div>
            <div class="grow">
              <div class="bold" style="font-size:16.5px">${esc(u.full_name)}</div>
              <div class="small muted">${esc(u.mobile)}${u.upi_id ? ' · ' + esc(u.upi_id) : ''}</div>
            </div>
            ${icon('chev', 18)}
          </div>
        </div>

        ${groups.map((g) => `
          <div class="sec-cap">${g.cap}</div>
          <div class="card list">
            ${g.items.map((m) => `
              <button class="list-row" data-go="${m.path}">
                <span class="lr-ico ${m.cls}">${icon(m.ico, 19)}</span>
                <span class="lr-main"><span class="lr-title">${m.title}</span><span class="lr-sub">${m.sub}</span></span>
                ${m.badge ? `<span class="badge red">${m.badge}</span>` : ''}
                ${icon('chev', 17)}
              </button>`).join('')}
          </div>`).join('')}

        <div class="card card-pad center" style="margin-top:18px">
          <div class="xsmall faint">Digital Banking · Version 1.0</div>
          <button class="btn danger block" id="logout" style="margin-top:12px">${icon('logout', 17)} Log out</button>
        </div>`;

      const b = bind();
      b.on('[data-go]', 'click', (e) => navigate(e.currentTarget.dataset.go));
      b.one('#logout', 'click', async () => {
        const ok = await confirmDialog({ title: 'Log out?', body: 'You can sign in again with your mobile number and 4-digit PIN, or with fingerprint unlock on this device.', confirmText: 'Log out', danger: true });
        if (!ok) return;
        busy(true);
        try { await api.post('/api/auth/logout', {}); } catch { /* ignore */ }
        session.clear();
        busy(false);
        navigate('/login');
      });
    },
    skeletonKind: 'list',
    view: document.querySelector('#more-wrap'),
  });
});

/* ================================ profile ================================ */
route('/profile', () => {
  setTopbar({ title: 'My Profile', sub: 'Email & address', back: true });
  setContent(`<div id="prof-wrap"></div>`);
  markActiveNav('more');
  loadScreen({
    fetcher: () => api.get('/api/customer/profile'),
    render: (res) => {
      const u = res.user;
      document.querySelector('#prof-wrap').innerHTML = `
        <div class="prof-hero">
          <div class="ph-top">
            <div class="prof-avatar">${initials(u.full_name)}</div>
            <div class="ph-id">
              <p class="prof-name">${esc(u.full_name)}</p>
              <div class="prof-meta">${esc(u.mobile)}${u.upi_id ? ' · ' + esc(u.upi_id) : ''}</div>
              <span class="prof-status">${icon('check', 12)} ${esc(u.status || 'ACTIVE')}</span>
            </div>
          </div>
        </div>

        <div class="sec-cap">Contact details</div>
        <div class="card card-pad">
          <div id="prof-err" class="err-text hidden"></div>
          <div class="field"><label class="label" for="p-email">Email address</label>
            <input class="input" id="p-email" type="email" value="${esc(u.email || '')}" placeholder="name@example.com" /></div>
          <div class="field"><label class="label" for="p-addr">Address</label>
            <textarea class="textarea" id="p-addr" style="min-height:76px" placeholder="House no., street, area">${esc(u.address || '')}</textarea></div>
          <div class="field"><label class="label" for="p-city">City</label>
            <input class="input" id="p-city" value="${esc(u.city || '')}" placeholder="City" /></div>
          <button class="btn block" id="save-prof">Save changes</button>
          <div class="hint" style="text-align:center;margin-top:9px">Your email and address are updated securely.</div>
        </div>`;

      const b = bind();
      b.one('#save-prof', 'click', async () => {
        const err = b.node('#prof-err');
        busy(true);
        try {
          const out = await api.put('/api/customer/profile', {
            email: b.val('#p-email') || null,
            address: b.val('#p-addr') || null,
            city: b.val('#p-city') || null,
          });
          toast(out.message, 'success');
          renderRoute();
        } catch (e) { err.textContent = e.message; err.classList.remove('hidden'); } finally { busy(false); }
      });
    },
    skeletonKind: 'form',
    view: document.querySelector('#prof-wrap'),
  });
});

/* ================================ security ================================ */
route('/security', () => {
  setTopbar({ title: 'Security', sub: 'Security centre', back: true });
  setContent(`<div id="sec-wrap"></div>`);
  markActiveNav('more');
  loadScreen({
    fetcher: () => Promise.all([
      api.get('/api/customer/profile'),
      api.get('/api/customer/security/devices'),
      api.get('/api/customer/security/login-history'),
      api.get('/api/customer/security/limits'),
    ]),
    render: ([profile, devices, history, limits]) => {
      const prefs = profile.preferences || {};
      document.querySelector('#sec-wrap').innerHTML = `
        <div class="card list">
          <button class="list-row" id="change-pin"><span class="lr-ico">${icon('lock', 19)}</span>              <span class="lr-main"><span class="lr-title">Change Login PIN</span>
              <span class="lr-sub">Update your 4-digit login PIN</span></span>${icon('chev', 17)}</button>
          <div class="list-row" style="cursor:default">
            <span class="lr-ico green">${icon('fingerprint', 19)}</span>              <span class="lr-main"><span class="lr-title">Biometric Login</span>
              <span class="lr-sub">Fingerprint or face unlock</span></span>
            <label class="switch"><input type="checkbox" id="tg-bio" ${(prefs.biometric_login || savedLogin.has()) ? 'checked' : ''}><span class="slider"></span></label>
          </div>
          <button class="list-row" id="logout-all"><span class="lr-ico red">${icon('logout', 19)}</span>
            <span class="lr-main"><span class="lr-title">Logout All Devices</span>
              <span class="lr-sub">Ends every session</span></span>${icon('chev', 17)}</button>
        </div>

        <div class="section">
          <div class="section-head"><h2>Transaction Limits</h2><span class="xsmall faint">from settings</span></div>
          <div class="card">
            <div class="setting-row"><div class="grow"><div class="sr-title">Per transaction</div></div><div class="bold">${money(limits.limits.per_txn)}</div></div>
            <div class="setting-row"><div class="grow"><div class="sr-title">Per day</div></div><div class="bold">${money(limits.limits.daily)}</div></div>
            <div class="setting-row"><div class="grow"><div class="sr-title">UPI per transaction</div></div><div class="bold">${money(limits.limits.upi_per_txn)}</div></div>
            <div class="setting-row"><div class="grow"><div class="sr-title">Minimum balance</div></div><div class="bold">${money(limits.limits.min_balance)}</div></div>
          </div>
        </div>

        <div class="section" id="prefs">
          <div class="section-head"><h2>Notification Preferences</h2></div>
          <div class="card">
            <div class="setting-row"><div class="grow"><div class="sr-title">Login alerts</div>
              <div class="sr-sub">Notify on new sign-in</div></div>
              <label class="switch"><input type="checkbox" data-pref="login_alerts" ${prefs.login_alerts ? 'checked' : ''}><span class="slider"></span></label></div>
            <div class="setting-row"><div class="grow"><div class="sr-title">Statement alerts</div>
              <div class="sr-sub">Monthly statement notice</div></div>
              <label class="switch"><input type="checkbox" data-pref="statement_alerts" ${prefs.statement_alerts ? 'checked' : ''}><span class="slider"></span></label></div>
            <div class="setting-row"><div class="grow"><div class="sr-title">Push notifications</div></div>
              <label class="switch"><input type="checkbox" data-pref="notify_push" ${prefs.notify_push ? 'checked' : ''}><span class="slider"></span></label></div>
            <div class="setting-row"><div class="grow"><div class="sr-title">Email notifications</div></div>
              <label class="switch"><input type="checkbox" data-pref="notify_email" ${prefs.notify_email ? 'checked' : ''}><span class="slider"></span></label></div>
            <div class="setting-row"><div class="grow"><div class="sr-title">SMS notifications</div></div>
              <label class="switch"><input type="checkbox" data-pref="notify_sms" ${prefs.notify_sms ? 'checked' : ''}><span class="slider"></span></label></div>
          </div>
        </div>

        <div class="section" id="privacy">
          <div class="section-head"><h2>Privacy</h2></div>
          <div class="card">
            <div class="setting-row"><div class="grow"><div class="sr-title">Share analytics</div>
              <div class="sr-sub">Share anonymous usage analytics to help improve the app</div></div>
              <label class="switch"><input type="checkbox" data-pref="privacy_share" ${prefs.privacy_share ? 'checked' : ''}><span class="slider"></span></label></div>
          </div>
        </div>

        <div class="section">
          <div class="section-head"><h2>Device Management</h2></div>
          <div class="card list">
            ${devices.items.length ? devices.items.map((d) => `
              <div class="list-row" style="cursor:default">
                <span class="lr-ico ${d.is_current ? 'green' : ''}">${icon('phone', 18)}</span>
                <span class="lr-main"><span class="lr-title">${esc(d.device_name)} ${d.is_current ? '<span class="badge green">This device</span>' : ''}</span>
                  <span class="lr-sub">${esc(d.platform)} · last active ${fmtDateTime(d.last_active)}</span></span>
                ${d.is_current ? '' : `<button class="iconbtn ghost" data-rm="${d.id}">${icon('trash', 16)}</button>`}
              </div>`).join('') : emptyState({ ico: 'phone', title: 'No devices recorded' })}
          </div>
        </div>

        <div class="section">
          <div class="section-head"><h2>Login History</h2></div>
          <div class="card list">
            ${history.items.length ? history.items.map((h) => `
              <div class="list-row" style="cursor:default">
                <span class="lr-ico ${h.status === 'SUCCESS' ? 'green' : 'red'}">${icon(h.status === 'SUCCESS' ? 'check' : 'alert', 17)}</span>
                <span class="lr-main"><span class="lr-title">${esc(h.device)}</span>
                  <span class="lr-sub">${esc(h.ip)} · ${fmtDateTime(h.created_at)}</span></span>
                <span class="badge ${h.status === 'SUCCESS' ? 'green' : 'red'}">${h.status.replace('_', ' ')}</span>
              </div>`).join('') : emptyState({ ico: 'clock', title: 'No login history' })}
          </div>
        </div>`;

      const b = bind();
      b.one('#change-pin', 'click', () => {
        const m = document.querySelector('#modal-host');
        m.classList.remove('hidden');
        m.innerHTML = `<div class="modal">
          <h3>Change login PIN</h3>
          <div class="m-body">All sessions will be logged out after a PIN change.</div>
          <div id="cp-err" class="err-text hidden" style="margin-top:8px"></div>
          <div class="field" style="margin-top:10px"><label class="label">Current PIN</label>
            <input class="input" id="cp-old" type="password" inputmode="numeric" maxlength="4" placeholder="1234" /></div>
          <div class="field"><label class="label">New 4-digit PIN</label>
            <input class="input" id="cp-new" type="password" inputmode="numeric" maxlength="4" placeholder="••••" /></div>
          <div class="m-actions"><button class="btn secondary" data-close>Cancel</button>
            <button class="btn" data-save>Update PIN</button></div></div>`;
        m.querySelector('[data-close]').onclick = () => { m.classList.add('hidden'); m.innerHTML = ''; };
        m.querySelector('[data-save]').onclick = async () => {
          busy(true);
          try {
            const out = await api.post('/api/customer/security/change-pin', {
              old_pin: m.querySelector('#cp-old').value, new_pin: m.querySelector('#cp-new').value,
            });
            m.classList.add('hidden'); m.innerHTML = '';
            toast(out.message, 'success', 4200);
            session.clear();
            savedLogin.clear(); // the PIN changed — the saved fingerprint login is stale
            navigate('/login');
          } catch (e) {
            const err = m.querySelector('#cp-err');
            err.textContent = e.message; err.classList.remove('hidden');
          } finally { busy(false); }
        };
      });

      b.one('#tg-bio', 'change', async (e) => {
        busy(true);
        try {
          await api.post('/api/customer/security/biometric', { enabled: e.target.checked });
          if (e.target.checked) {
            toast(savedLogin.has()
              ? 'Fingerprint unlock is on for this device'
              : 'Sign in again with your PIN to store fingerprint unlock on this device', 'success', 4200);
          } else {
            savedLogin.clear();
            toast('Fingerprint unlock turned off on this device', 'success');
          }
        } catch (err) { e.target.checked = !e.target.checked; toast(err.message, 'error'); } finally { busy(false); }
      });

      b.on('[data-pref]', 'change', async (e) => {
        busy(true);
        try {
          const payload = {};
          payload[e.target.dataset.pref] = e.target.checked;
          await api.put('/api/customer/preferences', payload);
          toast('Preference saved', 'success', 1800);
        } catch (err) { toast(err.message, 'error'); } finally { busy(false); }
      });

      b.one('#logout-all', 'click', async () => {
        const ok = await confirmDialog({
          title: 'Logout all devices?',
          body: 'Every session including this one will end. You will need to sign in again.',
          confirmText: 'Logout everywhere', danger: true,
        });
        if (!ok) return;
        busy(true);
        try {
          const out = await api.post('/api/customer/security/logout-all', {});
          toast(out.message, 'success');
          session.clear();
          navigate('/login');
        } catch (e) { toast(e.message, 'error'); } finally { busy(false); }
      });

      b.on('[data-rm]', 'click', async (e) => {
        const id = e.currentTarget.dataset.rm;
        const ok = await confirmDialog({ title: 'Remove device?', body: 'The device will lose access.', confirmText: 'Remove', danger: true });
        if (!ok) return;
        busy(true);
        try {
          const out = await api.del(`/api/customer/security/devices/${id}`);
          toast(out.message, 'success');
          renderRoute();
        } catch (err) { toast(err.message, 'error'); } finally { busy(false); }
      });
    },
    skeletonKind: 'form',
    view: document.querySelector('#sec-wrap'),
  });
});
