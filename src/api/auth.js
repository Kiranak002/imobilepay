/**
 * iMobile - authentication API (local auth only, never a real bank).
 */
import { db, nowISO, round2, nextCustomerSeq } from '../db.js';
import {
  hashSecret, verifySecret, createSession, destroySession, destroyAllSessions, HttpError,
} from '../auth.js';

const otpStore = new Map(); // mobile -> {otp, expires}

function getSetting(key, fallback = null) {
  const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return r ? r.value : fallback;
}

function publicSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const s = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    app_name: s.app_name || 'iMobile',
    app_subtitle: s.app_subtitle || 'Digital Banking',
    demo_banner: s.demo_banner || '',
    /* loading screen + top-bar branding (admin-editable; empty = no branding shown) */
    splash_foot: s.splash_foot ?? 'Secure mobile banking',
    splash_logo: s.splash_logo || '',
    splash_image: s.splash_image || '',
    topbar_name: s.topbar_name || '',
    topbar_logo: s.topbar_logo || '',
    maintenance_mode: s.maintenance_mode === 'on',
    currency: s.currency || 'INR',
    currency_symbol: s.currency_symbol || '₹',
    support_phone: s.support_phone || '',
    support_email: s.support_email || '',
    limits: {
      per_txn: Number(s.per_txn_limit || 50000),
      daily: Number(s.daily_limit || 200000),
      upi_per_txn: Number(s.upi_per_txn_limit || 25000),
      min_balance: Number(s.min_balance || 10000),
      beneficiary: Number(s.beneficiary_limit || 20),
    },
    features: {
      upi: s.upi_enabled === 'on',
      billpay: s.billpay_enabled === 'on',
      recharge: s.recharge_enabled === 'on',
      loans: s.loans_enabled === 'on',
      rewards: s.rewards_enabled === 'on',
      offers: s.offers_enabled === 'on',
    },
  };
}

export function registerAuthRoutes(router) {
  /* ---------- public ---------- */
  router.get('/api/public/settings', (ctx) => ({ settings: publicSettings() }));

  /* ---------- customer auth ---------- */
  router.post('/api/auth/customer/login', (ctx) => {
    const { mobile, pin } = ctx.body || {};
    if (!mobile || !pin) throw new HttpError(400, 'Mobile number and PIN are required');
    if (getSetting('maintenance_mode') === 'on') {
      throw new HttpError(503, 'Maintenance mode is enabled by the Super Admin. Customer login is paused.');
    }
    const user = db.prepare('SELECT * FROM users WHERE mobile = ?').get(String(mobile).trim());
    const genericFail = () => {
      // Only record the attempt when the user row exists: login_history.user_id is a
      // foreign key, so an unknown mobile cannot be logged (and must not 500).
      if (user) {
        db.prepare('INSERT INTO login_history (user_id, device, ip, status, created_at) VALUES (?,?,?,?,?)')
          .run(user.id, 'Unknown device', '103.21.52.44', 'FAILED_PIN', nowISO());
      }
      throw new HttpError(401, 'Invalid mobile number or PIN');
    };
    if (!user) genericFail();
    if (!verifySecret(pin, user.pin_hash, user.salt)) genericFail();
    if (user.status === 'SUSPENDED') throw new HttpError(403, 'This account is suspended. Contact support.');
    if (user.status === 'LOCKED') throw new HttpError(403, 'This account is locked. Contact support to unlock.');
    const session = createSession({ subjectKind: 'CUSTOMER', subjectId: user.id, role: 'CUSTOMER', ip: ctx.ip, userAgent: ctx.ua });
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowISO(), user.id);
    db.prepare('INSERT INTO login_history (user_id, device, ip, status, created_at) VALUES (?,?,?,?,?)')
      .run(user.id, ctx.device || 'Unknown device', ctx.ip, 'SUCCESS', nowISO());
    return { token: session.token, expiresAt: session.expiresAt, role: 'CUSTOMER', user: publicUser(user) };
  });

  router.post('/api/auth/customer/register', (ctx) => {
    const { full_name, mobile, email, pin, dob, address } = ctx.body || {};
    if (!full_name || !mobile || !pin) throw new HttpError(400, 'Name, mobile number and PIN are required');
    if (!/^[6-9]\d{9}$/.test(String(mobile))) throw new HttpError(400, 'Enter a valid 10-digit mobile number');
    if (!/^\d{4}$/.test(String(pin))) throw new HttpError(400, 'PIN must be 4 digits');
    if (db.prepare('SELECT 1 FROM users WHERE mobile = ?').get(String(mobile))) {
      throw new HttpError(409, 'A customer already exists with this mobile number');
    }
    const seq = nextCustomerSeq();
    const customerId = `CUS-${seq}`;
    const { hash, salt } = hashSecret(pin);
    const upiSalt = hashSecret('1234');
    const color = ['#2f6df6', '#0ea472', '#e8663d', '#7c4dbe', '#d43f77'][seq % 5];
    const userId = Number(db.prepare(
      `INSERT INTO users (customer_id, full_name, mobile, email, pin_hash, salt, dob, address, city,
         photo_color, status, role, upi_id, upi_pin_hash, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(customerId, String(full_name).trim(), String(mobile).trim(), email ? String(email).trim() : null,
      hash, salt, dob || null, address || null, null, color, 'ACTIVE', 'CUSTOMER',
      `user${seq}@icici`, upiSalt.hash, nowISO()).lastInsertRowid);

    const acctNo = `5001${String(1000000000 + userId).slice(-10)}`;
    db.prepare(`INSERT INTO accounts (user_id, account_no, type, ifsc, branch, balance, status, opened_at, nominee)
       VALUES (?,?,?,?,?,?,?,?,?)`)
      .run(userId, acctNo, 'SAVINGS', 'ICIC0001234', 'ICICI Main Branch', 0, 'ACTIVE', nowISO(), null);
    db.prepare('INSERT INTO rewards (user_id, points) VALUES (?,?)').run(userId, 100);
    db.prepare('INSERT INTO reward_ledger (user_id, delta, type, note, created_at) VALUES (?,?,?,?,?)')
      .run(userId, 100, 'EARN', 'Account opening bonus', nowISO());
    db.prepare('INSERT INTO notifications (user_id, type, title, body, is_read, status, created_at) VALUES (?,?,?,?,?,?,?)')
      .run(userId, 'ACCOUNT', 'Welcome to iMobile', 'Your account is ready. Welcome to iMobile Pay by ICICI Bank.', 0, 'SENT', nowISO());

    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    const session = createSession({ subjectKind: 'CUSTOMER', subjectId: userId, role: 'CUSTOMER', ip: ctx.ip, userAgent: ctx.ua });
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowISO(), userId);
    return { token: session.token, expiresAt: session.expiresAt, role: 'CUSTOMER', user: publicUser(user), created: true };
  });

  router.post('/api/auth/customer/forgot-pin', (ctx) => {
    const { mobile } = ctx.body || {};
    const user = db.prepare('SELECT * FROM users WHERE mobile = ?').get(String(mobile || '').trim());
    if (!user) throw new HttpError(404, 'No customer found with this mobile number');
    const otp = String(100000 + Math.floor(Math.random() * 900000));
    otpStore.set(user.mobile, { otp, expires: Date.now() + 10 * 60 * 1000 });
    // Local: there is no SMS gateway, the OTP is returned to the UI directly.
    return {
      local: true,
      otp,
      message: 'OTP generated locally. No SMS was sent.',
    };
  });

  router.post('/api/auth/customer/reset-pin', (ctx) => {
    const { mobile, otp, pin } = ctx.body || {};
    const user = db.prepare('SELECT * FROM users WHERE mobile = ?').get(String(mobile || '').trim());
    if (!user) throw new HttpError(404, 'No customer found');
    const rec = otpStore.get(user.mobile);
    if (!rec || rec.expires < Date.now()) throw new HttpError(400, 'OTP expired, request a new one');
    if (rec.otp !== String(otp)) throw new HttpError(400, 'Incorrect OTP');
    if (!/^\d{4}$/.test(String(pin))) throw new HttpError(400, 'PIN must be 4 digits');
    const { hash, salt } = hashSecret(pin);
    db.prepare('UPDATE users SET pin_hash = ?, salt = ? WHERE id = ?').run(hash, salt, user.id);
    otpStore.delete(user.mobile);
    destroyAllSessions('CUSTOMER', user.id);
    db.prepare('INSERT INTO notifications (user_id, type, title, body, is_read, status, created_at) VALUES (?,?,?,?,?,?,?)')
      .run(user.id, 'SECURITY', 'PIN changed', 'Your login PIN was reset from the Forgot PIN flow.', 0, 'SENT', nowISO());
    return { ok: true, message: 'PIN updated. Please sign in again.' };
  });

  /* ---------- admin auth ---------- */
  router.post('/api/auth/admin/login', (ctx) => {
    const { email, password } = ctx.body || {};
    if (!email || !password) throw new HttpError(400, 'Email and password are required');
    const admin = db.prepare('SELECT * FROM admin_users WHERE email = ?').get(String(email).trim().toLowerCase());
    const fail = () => {
      if (admin) {
        db.prepare(`INSERT INTO audit_logs (admin_id, admin_name, action, entity, entity_id, customer_ref, details, ip, result, created_at)
          VALUES (?,?,?,?,?,?,?,?,?,?)`)
          .run(admin.id, admin.name, 'Failed login attempt', 'ADMIN', String(admin.id), null,
            `Invalid password attempt for ${admin.email}`, ctx.ip, 'FAILED', nowISO());
      }
      throw new HttpError(401, 'Invalid admin credentials');
    };
    if (!admin) fail();
    if (!verifySecret(password, admin.password_hash, admin.salt)) fail();
    if (admin.status !== 'ACTIVE') throw new HttpError(403, 'This admin account is disabled');
    const session = createSession({ subjectKind: 'ADMIN', subjectId: admin.id, role: admin.role, ip: ctx.ip, userAgent: ctx.ua });
    db.prepare('UPDATE admin_users SET last_login_at = ? WHERE id = ?').run(nowISO(), admin.id);
    db.prepare(`INSERT INTO audit_logs (admin_id, admin_name, action, entity, entity_id, customer_ref, details, ip, result, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?)`)
      .run(admin.id, admin.name, 'Admin login', 'ADMIN', String(admin.id), null, `${admin.role} signed in to the Super Admin panel`,
        ctx.ip, 'SUCCESS', nowISO());
    return { token: session.token, expiresAt: session.expiresAt, role: admin.role, admin: publicAdmin(admin) };
  });

  /* ---------- session ---------- */
  router.get('/api/auth/me', (ctx) => {
    const p = ctx.principal;
    if (!p) throw new HttpError(401, 'Not signed in');
    if (p.kind === 'CUSTOMER') {
      return { role: 'CUSTOMER', user: publicUser(p.user), settings: publicSettings() };
    }
    return { role: p.role, admin: publicAdmin(p.admin), settings: publicSettings() };
  }, { optionalAuth: true });

  router.post('/api/auth/logout', (ctx) => {
    if (ctx.token) destroySession(ctx.token);
    return { ok: true };
  });
}

export function publicUser(u) {
  return {
    id: u.id, customer_id: u.customer_id, full_name: u.full_name, mobile: u.mobile, email: u.email,
    dob: u.dob, address: u.address, city: u.city, status: u.status, upi_id: u.upi_id,
    photo_color: u.photo_color, created_at: u.created_at, last_login_at: u.last_login_at,
  };
}

export function publicAdmin(a) {
  return { id: a.id, name: a.name, email: a.email, role: a.role, status: a.status, last_login_at: a.last_login_at, created_at: a.created_at };
}

export { publicSettings, getSetting, round2 };
