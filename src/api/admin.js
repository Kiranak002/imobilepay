/**
 * iMobile - Super Admin API.
 * Route-level role gates:
 *   SUPER_ADMIN_ONLY  - only SUPER_ADMIN (admin users, destructive actions)
 *   MANAGER           - SUPER_ADMIN + ADMIN
 *   SUPPORT           - SUPER_ADMIN + ADMIN + SUPPORT_ADMIN
 * Every mutating action writes an audit log entry.
 */
import fs from 'node:fs';
import path from 'node:path';
import { db, nowISO, round2, makeRef, tx, BRANDING_DIR, localDayRange, nextCustomerSeq } from '../db.js';
import { HttpError, hashSecret, destroyAllSessions } from '../auth.js';
import {
  BizError, audit, notify, addRewardPoints, getAccount,
  DEPOSIT_ACTIVE, DEPOSIT_REJECTED,
} from '../ledger.js';
import { maskAccount, maskCard, fmtDate, fmtDateTime, toCSV, nextMonthDate } from '../format.js';
import { PENDING_REMARK, RAIL_SETTING_KEYS, RAIL_DEFAULTS } from '../rails.js';

const SUPER_ADMIN_ONLY = { roles: ['SUPER_ADMIN'] };
const MANAGER = { roles: ['SUPER_ADMIN', 'ADMIN'] };
const SUPPORT = { roles: ['SUPER_ADMIN', 'ADMIN', 'SUPPORT_ADMIN'] };

function admin(ctx) { return ctx.principal.admin; }
function log(ctx, entry) {
  const a = admin(ctx);
  audit({ adminId: a.id, adminName: a.name, ip: ctx.ip, ...entry });
}
function pageParams(q) {
  const page = Math.max(1, Number(q.page || 1));
  const size = Math.min(100, Math.max(5, Number(q.size || 20)));
  return { page, size, offset: (page - 1) * size };
}

/* ---------------------------------------------------------------------------
 * The product record a held payment is funding.
 *
 * A customer can book a fixed/recurring deposit, pay an insurance premium or redeem reward
 * points before the money has cleared. The record is created straight away, so the customer's
 * reference exists, but it is left unfunded — a deposit carries status PENDING and the deposit
 * lists and totals read ACTIVE only — until the clearance step settles it. Every product
 * carries its own reference inside the ledger row's description, so that row is the only link
 * the clearance step needs.
 * ------------------------------------------------------------------------- */
function depositNoOf(t) {
  const m = /deposit ([A-Z]{2}-\d+)/.exec(t.description || '');
  return m ? m[1] : null;
}
function policyNoOf(t) {
  const m = /policy ([A-Z]+-\d+)/.exec(t.description || '');
  return m ? m[1] : null;
}
function rewardPointsOf(t) {
  const m = /Redeemed (\d+) reward points/.exec(t.description || '');
  return m ? Number(m[1]) : null;
}
function settleProduct(t, approve) {
  if (t.category === 'DEPOSIT' && (t.type === 'FD Booked' || t.type === 'RD Installment')) {
    const depNo = depositNoOf(t);
    if (!depNo) return;
    if (approve) {
      db.prepare('UPDATE deposits SET status = ?, paid_instalments = CASE WHEN kind = ? THEN 1 ELSE paid_instalments END WHERE dep_no = ?')
        .run(DEPOSIT_ACTIVE, 'RD', depNo);
    } else {
      db.prepare('UPDATE deposits SET status = ? WHERE dep_no = ?').run(DEPOSIT_REJECTED, depNo);
    }
    return;
  }
  if (t.type === 'Insurance Premium') {
    if (!approve) return; // the due date was never moved, so a refusal has nothing to undo
    const policyNo = policyNoOf(t);
    if (!policyNo) return;
    const policy = db.prepare('SELECT * FROM insurance WHERE policy_no = ?').get(policyNo);
    if (!policy) return;
    const next = nextMonthDate(new Date(policy.premium_due || nowISO()), 1);
    db.prepare('UPDATE insurance SET premium_due = ? WHERE id = ?').run(next.toISOString().slice(0, 10), policy.id);
    return;
  }
  if (t.type === 'Reward Redemption' && !approve) {
    /* The points were taken when the redemption was queued, so a refusal hands them back — the
     * customer must never pay points for cash that never arrived. */
    const points = rewardPointsOf(t);
    if (points) {
      addRewardPoints(t.user_id, points, 'EARN', `Redemption ${t.ref} could not be completed — points returned`);
    }
  }
}
function acctView(a, ownerName, customerId) {
  return {
    id: a.id, account_no: a.account_no, masked: maskAccount(a.account_no), type: a.type,
    balance: round2(a.balance), status: a.status, transaction_status: a.transaction_status || 'SUCCESSFUL',
    pending_deduct_balance: Number(a.pending_deduct_balance) === 1,
    ifsc: a.ifsc, branch: a.branch, swift_code: a.swift_code || 'ICICINBBXXX',
    opened_at: a.opened_at, user_id: a.user_id, owner: ownerName || null, customer_id: customerId || null,
  };
}
function txnAdminView(t) {
  return {
    id: t.id, ref: t.ref, amount: round2(t.amount), direction: t.direction, category: t.category,
    type: t.type, status: t.status, description: t.description, counterparty: t.counterparty,
    channel: t.channel, balance_after: t.balance_after, created_at: t.created_at,
    created_fmt: fmtDateTime(t.created_at),
    user_id: t.user_id, account_id: t.account_id, account_no: t.account_no || null,
    customer_name: t.customer_name || null, customer_id: t.customer_id || null,
    /* The wording the customer is shown for a payment still awaiting clearance (it names
     * the bank's own office, never this panel). */
    remark: t.status === 'PENDING' ? PENDING_REMARK : null,
  };
}

/* =======================================================================
   DASHBOARD
======================================================================= */
function dashboardStats() {
  // "Today" is the *local* calendar day. A UTC date here counted nothing for the
  // first hours of every local day, because rows seeded at a local hour either side of
  // midnight carry the neighbouring UTC date.
  const [dayFrom, dayTo] = localDayRange();
  const deposits = round2(
    db.prepare('SELECT COALESCE(SUM(balance),0) s FROM accounts WHERE status != ?').get('CLOSED').s
    /* ACTIVE only: a deposit whose funding payment is still awaiting clearance, or one that was
     * refused, is not part of the bank's book — the money is still sitting in the account. */
    + db.prepare("SELECT COALESCE(SUM(principal),0) s FROM deposits WHERE status = 'ACTIVE'").get().s
  );
  return {
    total_customers: db.prepare('SELECT COUNT(*) c FROM users').get().c,
    active_customers: db.prepare("SELECT COUNT(*) c FROM users WHERE status = 'ACTIVE'").get().c,
    total_demo_deposits: deposits,
    transactions_today: db.prepare('SELECT COUNT(*) c FROM transactions WHERE created_at >= ? AND created_at < ?').get(dayFrom, dayTo).c,
    pending_requests: db.prepare("SELECT COUNT(*) c FROM loans WHERE status = 'PENDING'").get().c,
    support_tickets: db.prepare("SELECT COUNT(*) c FROM support_tickets WHERE status IN ('OPEN','IN_PROGRESS')").get().c,
    total_accounts: db.prepare("SELECT COUNT(*) c FROM accounts WHERE status != 'CLOSED'").get().c,
    total_transactions: db.prepare('SELECT COUNT(*) c FROM transactions').get().c,
    pending_upi_requests: db.prepare("SELECT COUNT(*) c FROM upi_requests WHERE status = 'PENDING'").get().c,
    pending_approvals: db.prepare("SELECT COUNT(*) c FROM transactions WHERE status = 'PENDING'").get().c,
    blocked_cards: db.prepare("SELECT COUNT(*) c FROM cards WHERE status = 'BLOCKED'").get().c,
    new_customers_7d: db.prepare("SELECT COUNT(*) c FROM users WHERE created_at >= datetime('now','-7 days')").get().c,
    active_loans: db.prepare("SELECT COUNT(*) c FROM loans WHERE status = 'ACTIVE'").get().c,
    open_fds: db.prepare("SELECT COUNT(*) c FROM deposits WHERE status = 'ACTIVE'").get().c,
  };
}

function dashboardCharts() {
  // customer growth - last 12 months
  const growth = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(); d.setMonth(d.getMonth() - i);
    const ym = d.toISOString().slice(0, 7);
    const count = db.prepare("SELECT COUNT(*) c FROM users WHERE strftime('%Y-%m', created_at) = ?").get(ym).c;
    growth.push({ label: d.toLocaleString('en-IN', { month: 'short' }), value: count });
  }
  // transaction volume - last 14 days
  const volume = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(); d.setDate(d.getDate() - i);
    const [from, to] = localDayRange(d);
    const row = db.prepare(
      "SELECT COUNT(*) c, COALESCE(SUM(CASE WHEN status='SUCCESSFUL' THEN amount ELSE 0 END),0) s FROM transactions WHERE created_at >= ? AND created_at < ?"
    ).get(from, to);
    volume.push({ label: d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }), value: round2(row.s), count: row.c });
  }
  // payment activity by category (last 30 days)
  const activity = db.prepare(
    `SELECT category, COUNT(*) c FROM transactions
     WHERE created_at >= datetime('now','-30 days') GROUP BY category ORDER BY c DESC`
  ).all().map((r) => ({ label: r.category, value: r.c }));
  // account balance buckets
  const buckets = [
    ['< ₹50K', 0, 50000], ['₹50K–₹1L', 50000, 100000], ['₹1L–₹5L', 100000, 500000], ['₹5L+', 500000, 1e12],
  ].map(([label, lo, hi]) => ({
    label,
    value: db.prepare('SELECT COUNT(*) c FROM accounts WHERE balance >= ? AND balance < ?').get(lo, hi).c,
  }));
  // support activity - last 14 days + status split
  const support = db.prepare(
    `SELECT status, COUNT(*) c FROM support_tickets GROUP BY status ORDER BY c DESC`
  ).all().map((r) => ({ label: r.status, value: r.c }));
  const supportDaily = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(); d.setDate(d.getDate() - i);
    const [from, to] = localDayRange(d);
    supportDaily.push({
      label: d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }),
      value: db.prepare('SELECT COUNT(*) c FROM support_tickets WHERE created_at >= ? AND created_at < ?').get(from, to).c,
    });
  }
  return { growth, volume, activity, buckets, support, supportDaily };
}

/* =======================================================================
   ROUTES
======================================================================= */
export function registerAdminRoutes(router) {
  /* ---------------- dashboard ---------------- */
  router.get('/api/admin/dashboard', () => {
    const recent = db.prepare(
      `SELECT t.*, u.full_name AS customer_name FROM transactions t JOIN users u ON u.id = t.user_id
       ORDER BY t.created_at DESC, t.id DESC LIMIT 10`
    ).all();
    const audits = db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 8').all()
      .map((a) => ({ ...a, created_fmt: fmtDateTime(a.created_at) }));
    return {
      stats: dashboardStats(),
      charts: dashboardCharts(),
      recent_transactions: recent.map(txnAdminView),
      recent_audit: audits,
    };
  }, SUPPORT);

  /* ---------------- users ---------------- */
  router.get('/api/admin/users', (ctx) => {
    const q = ctx.query;
    const { page, size, offset } = pageParams(q);
    const where = [];
    const args = [];
    if (q.search) {
      where.push('(u.full_name LIKE ? OR u.mobile LIKE ? OR u.email LIKE ? OR u.customer_id LIKE ?)');
      const like = `%${q.search}%`; args.push(like, like, like, like);
    }
    if (q.status && q.status !== 'ALL') { where.push('u.status = ?'); args.push(q.status); }
    if (q.created_from) { where.push('u.created_at >= ?'); args.push(q.created_from); }
    const sql = `FROM users u ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`;
    const total = db.prepare(`SELECT COUNT(*) c ${sql}`).get(...args).c;
    const rows = db.prepare(
      `SELECT u.*,
        (SELECT account_no FROM accounts a WHERE a.user_id = u.id AND a.status != 'CLOSED' ORDER BY a.id LIMIT 1) AS primary_account,
        (SELECT balance FROM accounts a WHERE a.user_id = u.id AND a.status != 'CLOSED' ORDER BY a.id LIMIT 1) AS primary_balance,
        (SELECT COUNT(*) FROM accounts a WHERE a.user_id = u.id) AS account_count,
        (SELECT points FROM rewards r WHERE r.user_id = u.id) AS reward_points
       ${sql} ORDER BY u.id LIMIT ? OFFSET ?`
    ).all(...args, size, offset);
    const statusCounts = Object.fromEntries(
      db.prepare('SELECT status, COUNT(*) c FROM users GROUP BY status').all().map((r) => [r.status, r.c])
    );
    return {
      total, page, size,
      status_counts: statusCounts,
      items: rows.map((u) => ({
        id: u.id, customer_id: u.customer_id, full_name: u.full_name, mobile: u.mobile, email: u.email,
        status: u.status, upi_id: u.upi_id, created_at: u.created_at, created_fmt: fmtDate(u.created_at),
        last_login_at: u.last_login_at, city: u.city,
        primary_account: u.primary_account ? maskAccount(u.primary_account) : null,
        primary_account_full: u.primary_account,
        balance: round2(u.primary_balance || 0), account_count: u.account_count,
        reward_points: u.reward_points || 0,
      })),
    };
  }, SUPPORT);

  router.post('/api/admin/users', (ctx) => {
    const b = ctx.body || {};
    if (!b.full_name || !b.mobile || !b.pin) throw new HttpError(400, 'Name, mobile and PIN are required');
    if (!/^[6-9]\d{9}$/.test(String(b.mobile))) throw new HttpError(400, 'Enter a valid 10-digit mobile number');
    if (!/^\d{4}$/.test(String(b.pin))) throw new HttpError(400, 'PIN must be 4 digits');
    if (db.prepare('SELECT 1 FROM users WHERE mobile = ?').get(String(b.mobile))) throw new HttpError(409, 'Mobile number already exists');
    const seq = nextCustomerSeq();
    const customerId = `CUS-${seq}`;
    const { hash, salt } = hashSecret(b.pin);
    const upiSalt = hashSecret('1234');
    const userId = Number(db.prepare(
      `INSERT INTO users (customer_id, full_name, mobile, email, pin_hash, salt, dob, address, city,
        photo_color, status, role, upi_id, upi_pin_hash, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(customerId, String(b.full_name).trim(), String(b.mobile).trim(), b.email || null, hash, salt,
      b.dob || null, b.address || null, b.city || null, b.photo_color || '#2f6df6',
      'ACTIVE', 'CUSTOMER', `user${seq}@icici`, upiSalt.hash, nowISO()).lastInsertRowid);

    const acctNo = `5001${String(1000000000 + userId).slice(-10)}`;
    const opening = round2(Number(b.initial_balance || 0));
    const acctId = Number(db.prepare(
      `INSERT INTO accounts (user_id, account_no, type, ifsc, branch, balance, status, opened_at, nominee)
       VALUES (?,?,?,?,?,?,?,?,?)`
    ).run(userId, acctNo, b.account_type === 'CURRENT' ? 'CURRENT' : 'SAVINGS', 'ICIC0001234',
      b.branch || 'ICICI Main Branch', opening, 'ACTIVE', nowISO(), null).lastInsertRowid);
    db.prepare('INSERT INTO rewards (user_id, points) VALUES (?,?)').run(userId, 100);
    if (opening > 0) {
      db.prepare(`INSERT INTO transactions (ref, user_id, account_id, direction, category, type, amount, status,
        description, counterparty, channel, balance_after, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(makeRef('OPEN'), userId, acctId, 'CREDIT', 'ADJUSTMENT', 'Opening Balance', opening,
          'SUCCESSFUL', 'Initial balance credited by the bank', 'iMobile Operations', 'ADMIN_PORTAL', opening, nowISO());
    }
    notify({ user_id: userId, type: 'ACCOUNT', title: 'Welcome to iMobile', body: 'Your iMobile profile is ready. You can start using the app right away.' });
    log(ctx, {
      action: 'Created customer', entity: 'USER', entityId: userId, customerRef: customerId,
      details: `Created customer ${b.full_name} with ${b.account_type || 'SAVINGS'} account, opening balance ₹${opening.toLocaleString('en-IN')}`,
    });
    return { ok: true, message: `Customer ${customerId} created with account`, customer_id: customerId, user_id: userId, account_no: acctNo };
  }, MANAGER);

  router.get('/api/admin/users/:id', (ctx) => {
    const id = Number(ctx.params.id);
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (!u) throw new HttpError(404, 'User not found');
    const accounts = db.prepare('SELECT * FROM accounts WHERE user_id = ? ORDER BY id').all(id);
    return {
      user: {
        id: u.id, customer_id: u.customer_id, full_name: u.full_name, mobile: u.mobile, email: u.email,
        dob: u.dob, address: u.address, city: u.city, status: u.status, upi_id: u.upi_id,
        photo_color: u.photo_color, created_at: u.created_at, created_fmt: fmtDate(u.created_at),
        last_login_at: u.last_login_at,
      },
      accounts: accounts.map((a) => acctView(a, u.full_name, u.customer_id)),
      cards: db.prepare('SELECT * FROM cards WHERE user_id = ? ORDER BY kind, id').all(id).map((c) => ({
        id: c.id, kind: c.kind, brand: c.brand, masked: maskCard(c.last4), status: c.status,
        per_txn_limit: c.per_txn_limit, daily_limit: c.daily_limit, credit_limit: c.credit_limit,
        outstanding: round2(c.outstanding), expiry: c.expiry, online_on: !!c.online_on,
        intl_on: !!c.intl_on, contactless_on: !!c.contactless_on,
      })),
      loans: db.prepare('SELECT * FROM loans WHERE user_id = ? ORDER BY id DESC').all(id),
      deposits: db.prepare('SELECT * FROM deposits WHERE user_id = ? ORDER BY id DESC').all(id),
      investments: db.prepare('SELECT * FROM investments WHERE user_id = ?').all(id),
      insurance: db.prepare('SELECT * FROM insurance WHERE user_id = ?').all(id),
      beneficiaries: db.prepare('SELECT * FROM beneficiaries WHERE user_id = ?').all(id).map((b) => ({ ...b, account_masked: maskAccount(b.account_no) })),
      tickets: db.prepare('SELECT * FROM support_tickets WHERE user_id = ? ORDER BY id DESC').all(id),
      rewards: db.prepare('SELECT * FROM rewards WHERE user_id = ?').get(id) || { points: 0 },
      recent_transactions: db.prepare(
        `SELECT t.*, a.account_no FROM transactions t JOIN accounts a ON a.id=t.account_id
         WHERE t.user_id = ? ORDER BY t.created_at DESC, t.id DESC LIMIT 15`
      ).all(id).map(txnAdminView),
      login_history: db.prepare('SELECT * FROM login_history WHERE user_id = ? ORDER BY id DESC LIMIT 15').all(id)
        .map((l) => ({ ...l, created_fmt: fmtDateTime(l.created_at) })),
      totals: {
        balance: round2(accounts.reduce((s, a) => s + (a.status !== 'CLOSED' ? a.balance : 0), 0)),
        transactions: db.prepare('SELECT COUNT(*) c FROM transactions WHERE user_id = ?').get(id).c,
      },
    };
  }, SUPPORT);

  router.put('/api/admin/users/:id', (ctx) => {
    const id = Number(ctx.params.id);
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (!u) throw new HttpError(404, 'User not found');
    const b = ctx.body || {};
    db.prepare('UPDATE users SET full_name = ?, email = ?, dob = ?, address = ?, city = ? WHERE id = ?')
      .run(String(b.full_name || u.full_name), b.email ?? u.email, b.dob ?? u.dob,
        b.address ?? u.address, b.city ?? u.city, id);
    log(ctx, { action: 'Updated customer profile', entity: 'USER', entityId: id, customerRef: u.customer_id, details: 'Edited customer profile details' });
    return { ok: true, message: 'Customer updated' };
  }, MANAGER);

  router.post('/api/admin/users/:id/status', (ctx) => {
    const id = Number(ctx.params.id);
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (!u) throw new HttpError(404, 'User not found');
    const status = ['ACTIVE', 'SUSPENDED', 'LOCKED'].includes(ctx.body?.status) ? ctx.body.status : null;
    if (!status) throw new HttpError(400, 'Invalid status');
    const reason = String(ctx.body?.reason || 'No reason provided');
    db.prepare('UPDATE users SET status = ? WHERE id = ?').run(status, id);
    if (status !== 'ACTIVE') destroyAllSessions('CUSTOMER', id);
    notify({ user_id: id, type: 'SECURITY', title: `Account ${status.toLowerCase()}`, body: `Your account status changed to ${status}. Reason: ${reason}` });
    log(ctx, {
      action: `Customer status changed to ${status}`, entity: 'USER', entityId: id, customerRef: u.customer_id,
      details: `Reason: ${reason}`, result: 'SUCCESS',
    });
    return { ok: true, message: `Customer marked ${status}`, status };
  }, MANAGER);

  router.post('/api/admin/users/:id/reset-pin', (ctx) => {
    const id = Number(ctx.params.id);
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (!u) throw new HttpError(404, 'User not found');
    const pin = String(ctx.body?.pin || '1234');
    if (!/^\d{4}$/.test(pin)) throw new HttpError(400, 'PIN must be 4 digits');
    const { hash, salt } = hashSecret(pin);
    db.prepare('UPDATE users SET pin_hash = ?, salt = ? WHERE id = ?').run(hash, salt, id);
    destroyAllSessions('CUSTOMER', id);
    notify({ user_id: id, type: 'SECURITY', title: 'PIN reset by admin', body: 'Your login PIN was reset. Please sign in again.' });
    log(ctx, { action: 'Reset PIN', entity: 'USER', entityId: id, customerRef: u.customer_id, details: 'PIN reset from Super Admin panel' });
    return { ok: true, message: 'PIN reset and sessions revoked' };
  }, MANAGER);

  router.get('/api/admin/users/:id/logins', (ctx) => {
    const id = Number(ctx.params.id);
    return {
      items: db.prepare('SELECT * FROM login_history WHERE user_id = ? ORDER BY id DESC LIMIT 50').all(id)
        .map((l) => ({ ...l, created_fmt: fmtDateTime(l.created_at) })),
    };
  }, SUPPORT);

  /* ---------------- accounts ---------------- */
  router.get('/api/admin/accounts', (ctx) => {
    const q = ctx.query;
    const { page, size, offset } = pageParams(q);
    const where = [];
    const args = [];
    if (q.search) {
      where.push('(a.account_no LIKE ? OR u.full_name LIKE ? OR u.customer_id LIKE ? OR a.ifsc LIKE ?)');
      const like = `%${q.search}%`; args.push(like, like, like, like);
    }
    if (q.status && q.status !== 'ALL') { where.push('a.status = ?'); args.push(q.status); }
    if (q.type && q.type !== 'ALL') { where.push('a.type = ?'); args.push(q.type); }
    const sql = `FROM accounts a JOIN users u ON u.id = a.user_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`;
    const total = db.prepare(`SELECT COUNT(*) c ${sql}`).get(...args).c;
    const rows = db.prepare(`SELECT a.*, u.full_name AS owner, u.customer_id ${sql} ORDER BY a.id LIMIT ? OFFSET ?`)
      .all(...args, size, offset);
    const sums = db.prepare(
      `SELECT COALESCE(SUM(a.balance),0) s, COUNT(*) c ${sql}`
    ).get(...args);
    return {
      total, page, size, total_balance: round2(sums.s),
      items: rows.map((a) => acctView(a, a.owner, a.customer_id)),
    };
  }, SUPPORT);

  router.post('/api/admin/accounts', (ctx) => {
    const b = ctx.body || {};
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(b.user_id));
    if (!u) throw new HttpError(404, 'Customer not found');
    const balance = round2(Number(b.balance || 0));
    if (balance < 0) throw new HttpError(400, 'Opening balance cannot be negative');
    const acctNo = `5001${String(1000000000 + db.prepare('SELECT COALESCE(MAX(id),0)+1 n FROM accounts').get().n).slice(-10)}`;
    const acctId = Number(db.prepare(
      `INSERT INTO accounts (user_id, account_no, type, ifsc, branch, balance, status, opened_at, nominee)
       VALUES (?,?,?,?,?,?,?,?,?)`
    ).run(u.id, acctNo, b.type === 'CURRENT' ? 'CURRENT' : 'SAVINGS', 'ICIC0001234',
      b.branch || 'ICICI Main Branch', balance, 'ACTIVE', nowISO(), null).lastInsertRowid);
    if (balance > 0) {
      db.prepare(`INSERT INTO transactions (ref, user_id, account_id, direction, category, type, amount, status,
        description, counterparty, channel, balance_after, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(makeRef('OPEN'), u.id, acctId, 'CREDIT', 'ADJUSTMENT', 'Opening Balance', balance,
          'SUCCESSFUL', 'Opening balance credited by the bank', 'iMobile Operations', 'ADMIN_PORTAL', balance, nowISO());
    }
    log(ctx, { action: 'Created account', entity: 'ACCOUNT', entityId: acctId, customerRef: u.customer_id, details: `Opened ${b.type || 'SAVINGS'} account ${acctNo} with balance ₹${balance}` });
    return { ok: true, message: 'Account created', account_no: acctId };
  }, MANAGER);

  router.post('/api/admin/accounts/:id/status', (ctx) => {
    const a = getAccount(Number(ctx.params.id));
    if (!a) throw new HttpError(404, 'Account not found');
    const status = ['ACTIVE', 'SUSPENDED', 'CLOSED'].includes(ctx.body?.status) ? ctx.body.status : null;
    if (!status) throw new HttpError(400, 'Invalid status');
    const u = db.prepare('SELECT customer_id FROM users WHERE id = ?').get(a.user_id);
    db.prepare('UPDATE accounts SET status = ? WHERE id = ?').run(status, a.id);
    log(ctx, { action: `Account status changed to ${status}`, entity: 'ACCOUNT', entityId: a.id, customerRef: u?.customer_id, details: `Account ${a.account_no}` });
    return { ok: true, message: `Account marked ${status}`, status };
  }, MANAGER);

  router.post('/api/admin/accounts/:id/transaction-status', (ctx) => {
    const a = getAccount(Number(ctx.params.id));
    if (!a) throw new HttpError(404, 'Account not found');
    const status = ctx.body?.status;
    if (!['SUCCESSFUL', 'PENDING'].includes(status)) throw new HttpError(400, 'Transaction status must be SUCCESSFUL or PENDING');
    const deductPending = ctx.body?.deduct_pending === true ? 1 : 0;
    db.prepare('UPDATE accounts SET transaction_status = ?, pending_deduct_balance = ? WHERE id = ?').run(status, deductPending, a.id);
    const u = db.prepare('SELECT customer_id FROM users WHERE id = ?').get(a.user_id);
    log(ctx, {
      action: `Account transaction status changed to ${status}`,
      entity: 'ACCOUNT', entityId: a.id, customerRef: u?.customer_id,
      details: `Account ${a.account_no} customer transactions will be ${status === 'PENDING' ? 'pending at the Regional Head Office' : 'successful'}${status === 'PENDING' && deductPending ? '; pending debits deduct balance immediately' : ''}`,
    });
    return { ok: true, message: `Transactions for account ${a.account_no} set to ${status}`, status, deduct_pending: !!deductPending };
  }, MANAGER);

  router.patch('/api/admin/accounts/:id/details', (ctx) => {
    const a = getAccount(Number(ctx.params.id));
    if (!a) throw new HttpError(404, 'Account not found');
    const accountNo = String(ctx.body?.account_no || '').replace(/\s+/g, '');
    const ifsc = String(ctx.body?.ifsc || '').trim().toUpperCase();
    const branch = String(ctx.body?.branch || '').trim();
    const swiftCode = String(ctx.body?.swift_code || '').trim().toUpperCase();
    if (!accountNo) throw new HttpError(400, 'Account number is required');
    if (!/^[0-9]{8,18}$/.test(accountNo)) throw new HttpError(400, 'Account number must contain 8 to 18 digits');
    if (!ifsc) throw new HttpError(400, 'IFSC is required');
    if (!branch) throw new HttpError(400, 'Branch address is required');
    if (!swiftCode) throw new HttpError(400, 'SWIFT code is required');
    const duplicate = db.prepare('SELECT id FROM accounts WHERE account_no = ? AND id != ?').get(accountNo, a.id);
    if (duplicate) throw new HttpError(409, 'Account number is already in use');
    db.prepare('UPDATE accounts SET account_no = ?, ifsc = ?, branch = ?, swift_code = ? WHERE id = ?')
      .run(accountNo, ifsc, branch, swiftCode, a.id);
    const u = db.prepare('SELECT customer_id FROM users WHERE id = ?').get(a.user_id);
    log(ctx, {
      action: 'Updated account details',
      entity: 'ACCOUNT',
      entityId: a.id,
      customerRef: u?.customer_id,
      details: `Account ${a.account_no} changed to ${accountNo}; IFSC ${ifsc}; branch ${branch}; SWIFT ${swiftCode}`,
    });
    return {
      ok: true,
      message: 'Account details updated',
      account: acctView({ ...a, account_no: accountNo, ifsc, branch, swift_code: swiftCode }),
    };
  }, MANAGER);

  router.post('/api/admin/accounts/:id/balance', (ctx) => {
    const a = getAccount(Number(ctx.params.id));
    if (!a) throw new HttpError(404, 'Account not found');
    const delta = round2(Number(ctx.body?.amount));
    const reason = String(ctx.body?.reason || '').trim();
    if (!delta || Number.isNaN(delta)) throw new HttpError(400, 'Enter a non-zero amount');
    if (!reason) throw new HttpError(400, 'A reason is required for balance adjustments (audit)');
    if (a.balance + delta < 0) throw new HttpError(400, 'Adjustment would make the balance negative');
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(a.user_id);
    const after = round2(a.balance + delta);
    db.prepare('UPDATE accounts SET balance = ? WHERE id = ?').run(after, a.id);
    const ref = makeRef('ADJ');
    db.prepare(`INSERT INTO transactions (ref, user_id, account_id, direction, category, type, amount, status,
      description, counterparty, channel, balance_after, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(ref, a.user_id, a.id, delta > 0 ? 'CREDIT' : 'DEBIT', 'ADJUSTMENT',
        delta > 0 ? 'Balance Adjustment' : 'Balance Adjustment (Debit)', Math.abs(delta), 'SUCCESSFUL',
        `Balance adjustment: ${reason}`, 'iMobile Operations', 'ADMIN_PORTAL', after, nowISO());
    notify({ user_id: a.user_id, type: 'ACCOUNT', title: 'Balance updated', body: `Account ${a.account_no.slice(-4)} adjusted by ₹${Math.abs(delta).toLocaleString('en-IN')} — ${reason}` });
    log(ctx, {
      action: 'Updated customer account', entity: 'ACCOUNT', entityId: a.id, customerRef: u?.customer_id,
      details: `Balance ${delta > 0 ? 'credited' : 'debited'} by ₹${Math.abs(delta).toLocaleString('en-IN')}. Reason: ${reason}. Ref ${ref}`,
    });
    return { ok: true, message: 'Balance updated (audit logged)', new_balance: after, ref };
  }, MANAGER);

  router.get('/api/admin/accounts/:id/statement', (ctx) => {
    const a = getAccount(Number(ctx.params.id));
    if (!a) throw new HttpError(404, 'Account not found');
    const rows = db.prepare('SELECT * FROM transactions WHERE account_id = ? ORDER BY created_at DESC LIMIT 200').all(a.id);
    return { account: acctView(a), rows: rows.map(txnAdminView), title: 'Account Statement' };
  }, SUPPORT);

  /* ---------------- transactions ---------------- */
  router.get('/api/admin/transactions', (ctx) => {
    const q = ctx.query;
    const { page, size, offset } = pageParams(q);
    const where = [];
    const args = [];
    if (q.search) {
      where.push('(t.ref LIKE ? OR t.description LIKE ? OR t.counterparty LIKE ? OR u.full_name LIKE ? OR u.customer_id LIKE ? OR CAST(t.amount AS TEXT) LIKE ?)');
      const like = `%${q.search}%`; args.push(like, like, like, like, like, like);
    }
    if (q.user_id) { where.push('t.user_id = ?'); args.push(Number(q.user_id)); }
    if (q.category && q.category !== 'ALL') { where.push('t.category = ?'); args.push(q.category); }
    if (q.status && q.status !== 'ALL') { where.push('t.status = ?'); args.push(q.status); }
    if (q.direction && q.direction !== 'ALL') { where.push('t.direction = ?'); args.push(q.direction); }
    if (q.from) { where.push('t.created_at >= ?'); args.push(new Date(q.from).toISOString()); }
    if (q.to) { where.push('t.created_at <= ?'); args.push(new Date(q.to).toISOString()); }
    const joins = 'FROM transactions t JOIN users u ON u.id = t.user_id JOIN accounts a ON a.id = t.account_id';
    const sql = `${joins} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`;
    const total = db.prepare(`SELECT COUNT(*) c ${sql}`).get(...args).c;
    const rows = db.prepare(
      `SELECT t.*, a.account_no, u.full_name AS customer_name, u.customer_id ${sql}
       ORDER BY t.created_at DESC, t.id DESC LIMIT ? OFFSET ?`
    ).all(...args, size, offset);
    const summary = db.prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN t.status='SUCCESSFUL' AND t.direction='DEBIT' THEN t.amount END),0) debits,
        COALESCE(SUM(CASE WHEN t.status='SUCCESSFUL' AND t.direction='CREDIT' THEN t.amount END),0) credits,
        SUM(CASE WHEN t.status='PENDING' THEN 1 ELSE 0 END) pending,
        SUM(CASE WHEN t.status='FAILED' THEN 1 ELSE 0 END) failed,
        SUM(CASE WHEN t.status='REVERSED' THEN 1 ELSE 0 END) reversed
       ${sql}`
    ).get(...args);
    const statusCounts = Object.fromEntries(
      db.prepare('SELECT status, COUNT(*) c FROM transactions GROUP BY status').all().map((r) => [r.status, r.c])
    );
    return {
      total, page, size, summary: {
        debits: round2(summary.debits), credits: round2(summary.credits),
        pending: summary.pending || 0, failed: summary.failed || 0, reversed: summary.reversed || 0,
      },
      status_counts: statusCounts,
      items: rows.map(txnAdminView),
    };
  }, SUPPORT);

  router.get('/api/admin/transactions/:ref', (ctx) => {
    const t = db.prepare(
      `SELECT t.*, a.account_no, u.full_name AS customer_name, u.customer_id
       FROM transactions t JOIN users u ON u.id = t.user_id JOIN accounts a ON a.id = t.account_id
       WHERE t.ref = ?`
    ).get(ctx.params.ref);
    if (!t) throw new HttpError(404, 'Transaction not found');
    return {
      transaction: txnAdminView(t),
      account: (() => {
        const a = getAccount(t.account_id);
        return a ? { id: a.id, masked: maskAccount(a.account_no), balance: round2(a.balance), status: a.status } : null;
      })(),
    };
  }, SUPPORT);

  router.patch('/api/admin/transactions/:ref/status', (ctx) => {
    const ref = ctx.params.ref;
    const t = db.prepare('SELECT * FROM transactions WHERE ref = ?').get(ref);
    if (!t) throw new HttpError(404, 'Transaction not found');
    const next = ['SUCCESSFUL', 'PENDING', 'FAILED', 'REVERSED'].includes(ctx.body?.status) ? ctx.body.status : null;
    if (!next) throw new HttpError(400, 'Invalid status');
    const wasPending = t.status === 'PENDING';
    const approving = wasPending && next === 'SUCCESSFUL';
    /* The office that clears a payment is named in the audit trail, not in front of the
     * customer: a pending payment is simply awaiting clearance by the Regional Head Office. */
    const reason = String(ctx.body?.reason || (approving ? 'Approval — Regional Head Office'
      : (wasPending && next === 'FAILED' ? 'Rejected at Regional Head Office' : 'Admin status change')));
    const u = db.prepare('SELECT customer_id FROM users WHERE id = ?').get(t.user_id);

    const result = tx(() => {
      let refundRef = null;
      let creditRef = null;
      if (approving) {
        // A pending row has moved no money yet, so approving it is the moment the funds
        // actually leave (or arrive). Only a SUCCESSFUL row moves money anywhere in this
        // platform, which is why the release happens here and not at initiation.
        const acc = getAccount(t.account_id);
        if (!acc) throw new HttpError(400, 'Account missing for this transaction');
        if (t.direction === 'DEBIT') {
          if (acc.status !== 'ACTIVE') throw new HttpError(400, 'That account is not active');
          if (round2(acc.balance) < round2(t.amount)) {
            throw new HttpError(400, `Insufficient balance to approve ${t.ref}`);
          }
          db.prepare('UPDATE accounts SET balance = ? WHERE id = ?').run(round2(acc.balance - t.amount), acc.id);
        } else {
          db.prepare('UPDATE accounts SET balance = ? WHERE id = ?').run(round2(acc.balance + t.amount), acc.id);
        }
        reconcileStatement(acc.id);
        /* An internal transfer records its recipient leg as `<ref>-RECV` (see src/ledger.js),
         * so clearing the debit clears the payee's credit with it. */
        const pair = db.prepare("SELECT * FROM transactions WHERE ref = ? AND status = 'PENDING'").get(`${t.ref}-RECV`);
        if (pair) {
          const pacc = getAccount(pair.account_id);
          if (pacc) {
            db.prepare('UPDATE accounts SET balance = ? WHERE id = ?').run(round2(pacc.balance + pair.amount), pacc.id);
            reconcileStatement(pacc.id);
            db.prepare("UPDATE transactions SET status = 'SUCCESSFUL' WHERE ref = ?").run(pair.ref);
            creditRef = pair.ref;
          }
        }
        settleProduct(t, true);
      } else if (wasPending) {
        /* A held payment that is being refused: release the product record it was booking.
         * No money moved, so there is nothing to put back in the account. */
        settleProduct(t, false);
      }
      if (t.status === 'SUCCESSFUL' && (next === 'FAILED' || next === 'REVERSED')) {
        const acc = getAccount(t.account_id);
        if (!acc) throw new HttpError(400, 'Account missing for this transaction');
        if (t.direction === 'DEBIT') {
          const after = round2(acc.balance + t.amount);
          db.prepare('UPDATE accounts SET balance = ? WHERE id = ?').run(after, acc.id);
          refundRef = makeRef('RFD');
          db.prepare(`INSERT INTO transactions (ref, user_id, account_id, direction, category, type, amount, status,
            description, counterparty, channel, balance_after, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
            .run(refundRef, t.user_id, acc.id, 'CREDIT', 'ADJUSTMENT', 'Reversal Credit', t.amount, 'SUCCESSFUL',
              `Reversal of ${t.ref} — ${reason}`, 'iMobile Operations', 'ADMIN_PORTAL', after, nowISO());
        } else {
          // reverse a credit: debit back, never below zero
          const amt = Math.min(t.amount, acc.balance);
          const after = round2(acc.balance - amt);
          db.prepare('UPDATE accounts SET balance = ? WHERE id = ?').run(after, acc.id);
          refundRef = makeRef('RFD');
          db.prepare(`INSERT INTO transactions (ref, user_id, account_id, direction, category, type, amount, status,
            description, counterparty, channel, balance_after, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
            .run(refundRef, t.user_id, acc.id, 'DEBIT', 'ADJUSTMENT', 'Reversal Debit', amt, 'SUCCESSFUL',
              `Reversal of ${t.ref} — ${reason}`, 'iMobile Operations', 'ADMIN_PORTAL', after, nowISO());
        }
      }
      db.prepare('UPDATE transactions SET status = ? WHERE ref = ?').run(next, ref);
      return { refundRef, creditRef };
    });

    /* Customer-facing notices never name this panel: a cleared payment completes, a refused
     * one could not be completed, and nothing in between is the customer's business. */
    const paidTo = t.counterparty || t.type;
    const amountText = `₹${t.amount.toLocaleString('en-IN')}`;
    if (approving) {
      notify({
        user_id: t.user_id, type: 'TRANSACTION',
        title: `${t.type} complete`,
        body: `${amountText} to ${paidTo} — reference ${t.ref} is complete.`,
      });
      if (result.creditRef) {
        const pair = db.prepare('SELECT * FROM transactions WHERE ref = ?').get(result.creditRef);
        if (pair) {
          notify({
            user_id: pair.user_id, type: 'TRANSACTION',
            title: `₹${pair.amount.toLocaleString('en-IN')} received`,
            body: `Credit from ${pair.counterparty || 'the payer'} — reference ${pair.ref}.`,
          });
        }
      }
    } else if (wasPending && next === 'FAILED') {
      notify({
        user_id: t.user_id, type: 'TRANSACTION',
        title: `${t.type} could not be completed`,
        body: `${amountText} to ${paidTo} could not be completed — reference ${t.ref}. No funds have left your account.`,
      });
    } else {
      notify({
        user_id: t.user_id, type: 'TRANSACTION',
        title: `Transaction ${next.toLowerCase()}`,
        body: `${t.ref} (${amountText}) is now ${next}. ${result.refundRef ? 'A linked reversal entry was created.' : ''}`,
      });
    }
    log(ctx, {
      action: approving ? 'Approved transaction' : `Transaction marked ${next}`,
      entity: 'TRANSACTION', entityId: ref, customerRef: u?.customer_id,
      details: `Amount ${amountText}, ${t.direction}.${approving ? ' Approved for release — Regional Head Office clearance.' : ''} ${reason}`
        + `${result.refundRef ? ` Linked reversal ${result.refundRef}.` : ''}${result.creditRef ? ` Linked credit ${result.creditRef}.` : ''}`,
    });
    return {
      ok: true,
      message: approving ? 'Transaction approved' : `Transaction marked ${next}`,
      status: next, reversal_ref: result.refundRef, linked_credit_ref: result.creditRef,
    };
  }, MANAGER);

  /* ---------------- transaction management: add / edit / rename / delete ---------------- */
  /* Only a SUCCESSFUL row moves money, so that is the figure an edit has to respect. Every
   * change therefore moves the account by the same amount and then rewrites the account's
   * running balances, so the statement still ends on the balance the customer app shows.
   * Without that step the two drift apart the moment a figure is changed by hand. */

  /** The money a single row is responsible for. */
  const signedAmount = (t) => {
    if (t.status !== 'SUCCESSFUL') return 0;
    return t.direction === 'DEBIT' ? -round2(t.amount) : round2(t.amount);
  };

  /** Rewrite one account's running balances so the chain ends exactly on its balance. */
  const reconcileStatement = (accountId) => {
    const rows = db.prepare(
      'SELECT id, direction, amount, status FROM transactions WHERE account_id = ? ORDER BY created_at ASC, id ASC'
    ).all(accountId);
    const acct = db.prepare('SELECT balance FROM accounts WHERE id = ?').get(accountId);
    if (!acct) return;
    const net = round2(rows.reduce((sum, r) => sum + signedAmount(r), 0));
    let running = round2(round2(acct.balance) - net); // the opening figure this ledger implies
    const upd = db.prepare('UPDATE transactions SET balance_after = ? WHERE id = ?');
    for (const r of rows) {
      running = round2(running + signedAmount(r));
      upd.run(running, r.id);
    }
  };

  const TXN_STATUSES = ['SUCCESSFUL', 'PENDING', 'FAILED', 'REVERSED'];
  const accountForTxn = (accountId) => db.prepare(
    `SELECT a.*, u.full_name AS customer_name, u.customer_id
     FROM accounts a JOIN users u ON u.id = a.user_id WHERE a.id = ?`
  ).get(accountId);

  router.post('/api/admin/transactions', (ctx) => {
    const b = ctx.body || {};
    const acct = accountForTxn(Number(b.account_id));
    if (!acct) throw new HttpError(404, 'Account not found');
    if (acct.status === 'CLOSED') throw new HttpError(400, 'That account is closed');

    const direction = String(b.direction || '').toUpperCase();
    if (!['CREDIT', 'DEBIT'].includes(direction)) throw new HttpError(400, 'Direction must be CREDIT or DEBIT');
    const amount = round2(b.amount);
    if (!(amount > 0)) throw new HttpError(400, 'Amount must be greater than zero');
    const status = ['SUCCESSFUL', 'PENDING'].includes(String(b.status || '').toUpperCase())
      ? String(b.status).toUpperCase()
      : (acct.transaction_status || 'SUCCESSFUL');
    if (!TXN_STATUSES.includes(status)) throw new HttpError(400, 'Invalid status');
    const category = String(b.category || 'ADJUSTMENT').toUpperCase().slice(0, 24);
    const type = String(b.type || (direction === 'CREDIT' ? 'Credit' : 'Debit')).slice(0, 40);
    const description = String(b.description || `${type} posted by iMobile Operations`).slice(0, 200).trim();
    const counterparty = String(b.counterparty || 'iMobile Operations').slice(0, 80).trim();
    if (!description) throw new HttpError(400, 'A description is required');
    if (!counterparty) throw new HttpError(400, 'A counterparty (name) is required');
    const createdAt = b.created_at ? new Date(b.created_at) : new Date();
    if (Number.isNaN(createdAt.getTime())) throw new HttpError(400, 'Invalid date');

    const created = tx(() => {
      const after = round2(round2(acct.balance) + signedAmount({ status, direction, amount }));
      if (after < 0) throw new HttpError(400, 'That debit would overdraw the account');
      const ref = makeRef('ADM');
      db.prepare(
        `INSERT INTO transactions (ref, user_id, account_id, direction, category, type, amount, status,
           description, counterparty, channel, balance_after, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
      ).run(ref, acct.user_id, acct.id, direction, category, type, amount, status, description, counterparty,
        'ADMIN_PORTAL', after, createdAt.toISOString());
      db.prepare('UPDATE accounts SET balance = ? WHERE id = ?').run(after, acct.id);
      reconcileStatement(acct.id);
      return { ref, after };
    });

    notify({
      user_id: acct.user_id, type: 'TRANSACTION',
      title: `${direction === 'CREDIT' ? 'Credit' : 'Debit'} of ₹${amount.toLocaleString('en-IN')} posted`,
      body: `${type} — ${created.ref}. ${description}`,
    });
    log(ctx, {
      action: 'Created transaction', entity: 'TRANSACTION', entityId: created.ref, customerRef: acct.customer_id,
      details: `${direction} ₹${amount.toLocaleString('en-IN')} on ${acct.account_no} (${status}) — ${description}`,
    });
    const row = db.prepare(
      `SELECT t.*, a.account_no, u.full_name AS customer_name, u.customer_id
       FROM transactions t JOIN accounts a ON a.id = t.account_id JOIN users u ON u.id = t.user_id
       WHERE t.ref = ?`
    ).get(created.ref);
    return { ok: true, message: `Transaction ${created.ref} created`, transaction: txnAdminView(row), new_balance: created.after };
  }, MANAGER);

  router.post('/api/admin/transactions/bulk', (ctx) => {
    const b = ctx.body || {};
    const acct = accountForTxn(Number(b.account_id));
    if (!acct) throw new HttpError(404, 'Account not found');
    if (acct.status === 'CLOSED') throw new HttpError(400, 'That account is closed');
    const entries = Array.isArray(b.transactions) ? b.transactions : [];
    if (!entries.length) throw new HttpError(400, 'Add at least one transaction');
    if (entries.length > 50) throw new HttpError(400, 'A maximum of 50 transactions can be posted at once');

    const status = acct.transaction_status || 'SUCCESSFUL';

    const created = tx(() => {
      let balance = round2(acct.balance);
      const refs = [];
      for (const entry of entries) {
        const direction = String(entry.direction || '').toUpperCase();
        if (!['CREDIT', 'DEBIT'].includes(direction)) throw new HttpError(400, 'Every transaction needs CREDIT or DEBIT direction');
        const amount = round2(entry.amount);
        if (!(amount > 0)) throw new HttpError(400, 'Every transaction amount must be greater than zero');
        const type = String(entry.type || 'Admin Transaction').slice(0, 40).trim();
        const description = String(entry.description || 'Posted by iMobile Operations').slice(0, 200).trim();
        const counterparty = String(entry.counterparty || 'iMobile Operations').slice(0, 80).trim();
        if (!type || !description || !counterparty) throw new HttpError(400, 'Transaction type, description and counterparty are required');
        const category = String(entry.category || 'BANK_TRANSFER').toUpperCase().slice(0, 24);
        balance = round2(balance + (status === 'SUCCESSFUL' ? (direction === 'DEBIT' ? -amount : amount) : 0));
        if (balance < 0) throw new HttpError(400, 'A debit would overdraw the account');
        const ref = makeRef('ADM');
        db.prepare(
          `INSERT INTO transactions (ref, user_id, account_id, direction, category, type, amount, status,
             description, counterparty, channel, balance_after, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
        ).run(ref, acct.user_id, acct.id, direction, category, type, amount, status, description, counterparty,
          'ADMIN_PORTAL', balance, nowISO());
        refs.push(ref);
        notify({
          user_id: acct.user_id, type: 'TRANSACTION',
          title: `${direction === 'CREDIT' ? 'Credit' : 'Debit'} of ₹${amount.toLocaleString('en-IN')} posted`,
          body: `${type} — ${ref}. ${description}`,
        });
      }
      db.prepare('UPDATE accounts SET balance = ? WHERE id = ?').run(balance, acct.id);
      reconcileStatement(acct.id);
      return { refs, balance };
    });
    log(ctx, {
      action: 'Created bulk transactions', entity: 'TRANSACTION', entityId: `${created.refs.length} entries`,
      customerRef: acct.customer_id,
      details: `${created.refs.length} transactions posted to account ${acct.account_no}: ${created.refs.join(', ')}`,
    });
    return { ok: true, message: `${created.refs.length} transactions posted`, refs: created.refs, new_balance: created.balance };
  }, MANAGER);

  router.patch('/api/admin/transactions/:ref', (ctx) => {
    const ref = ctx.params.ref;
    const t = db.prepare('SELECT * FROM transactions WHERE ref = ?').get(ref);
    if (!t) throw new HttpError(404, 'Transaction not found');
    const acct = accountForTxn(t.account_id);
    if (!acct) throw new HttpError(400, 'Account missing for this transaction');
    const b = ctx.body || {};
    const nextRef = b.ref === undefined ? ref : String(b.ref).trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{2,79}$/.test(nextRef)) {
      throw new HttpError(400, 'Transaction ID must be 3 to 80 characters and use letters, numbers, hyphen or underscore');
    }
    if (nextRef !== ref && db.prepare('SELECT ref FROM transactions WHERE ref = ?').get(nextRef)) {
      throw new HttpError(409, 'Transaction ID is already in use');
    }

    const next = {
      amount: b.amount === undefined ? round2(t.amount) : round2(b.amount),
      direction: b.direction === undefined ? t.direction : String(b.direction).toUpperCase(),
      status: b.status === undefined ? t.status : String(b.status).toUpperCase(),
      category: b.category === undefined ? t.category : String(b.category).toUpperCase().slice(0, 24),
      type: b.type === undefined ? t.type : String(b.type).slice(0, 40).trim(),
      description: b.description === undefined ? t.description : String(b.description).slice(0, 200).trim(),
      counterparty: b.counterparty === undefined ? t.counterparty : String(b.counterparty).slice(0, 80).trim(),
      created_at: b.created_at === undefined ? t.created_at : new Date(b.created_at).toISOString(),
    };
    if (!(next.amount > 0)) throw new HttpError(400, 'Amount must be greater than zero');
    if (!['CREDIT', 'DEBIT'].includes(next.direction)) throw new HttpError(400, 'Direction must be CREDIT or DEBIT');
    if (!TXN_STATUSES.includes(next.status)) throw new HttpError(400, 'Invalid status');
    if (Number.isNaN(Date.parse(next.created_at))) throw new HttpError(400, 'Invalid date');
    if (!next.description) throw new HttpError(400, 'A description is required');
    if (!next.counterparty) throw new HttpError(400, 'A counterparty (name) is required');

    const delta = round2(signedAmount(next) - signedAmount(t));
    const after = round2(round2(acct.balance) + delta);
    if (after < 0) throw new HttpError(400, 'That change would overdraw the account');
    const changes = [];
    for (const k of ['amount', 'direction', 'status', 'category', 'type', 'description', 'counterparty', 'created_at']) {
      if (String(t[k]) !== String(next[k])) changes.push(k);
    }
    if (nextRef !== ref) changes.push('ref');

    tx(() => {
      db.prepare(
        `UPDATE transactions SET ref = ?, amount = ?, direction = ?, status = ?, category = ?, type = ?,
           description = ?, counterparty = ?, created_at = ? WHERE ref = ?`
      ).run(nextRef, next.amount, next.direction, next.status, next.category, next.type,
        next.description, next.counterparty, next.created_at, ref);
      if (delta) db.prepare('UPDATE accounts SET balance = ? WHERE id = ?').run(after, acct.id);
      reconcileStatement(acct.id);
    });

    log(ctx, {
      action: 'Updated transaction', entity: 'TRANSACTION', entityId: nextRef, customerRef: acct.customer_id,
      details: `${changes.length ? changes.join(', ') : 'no field change'} on ${acct.account_no}. `
        + `Now ${next.direction} ₹${next.amount.toLocaleString('en-IN')} (${next.status}) — ${next.description}`,
    });
    const row = db.prepare(
      `SELECT t.*, a.account_no, u.full_name AS customer_name, u.customer_id
       FROM transactions t JOIN accounts a ON a.id = t.account_id JOIN users u ON u.id = t.user_id
       WHERE t.ref = ?`
    ).get(nextRef);
    return {
      ok: true, message: `Transaction ${nextRef} updated`, changed: changes,
      transaction: txnAdminView(row), new_balance: after,
    };
  }, MANAGER);

  router.del('/api/admin/transactions/:ref', (ctx) => {
    const ref = ctx.params.ref;
    const t = db.prepare('SELECT * FROM transactions WHERE ref = ?').get(ref);
    if (!t) throw new HttpError(404, 'Transaction not found');
    const acct = accountForTxn(t.account_id);
    const reason = String(ctx.body?.reason || 'Deleted in the admin console').slice(0, 200);
    const after = acct ? round2(round2(acct.balance) - signedAmount(t)) : null;
    if (acct && after < 0) throw new HttpError(400, 'Deleting this row would overdraw the account');

    tx(() => {
      db.prepare('DELETE FROM transactions WHERE ref = ?').run(ref);
      if (acct) {
        if (signedAmount(t)) db.prepare('UPDATE accounts SET balance = ? WHERE id = ?').run(after, acct.id);
        reconcileStatement(acct.id);
      }
    });

    if (acct) {
      notify({
        user_id: t.user_id, type: 'TRANSACTION',
        title: 'A transaction was removed from your statement',
        body: `${t.direction === 'DEBIT' ? 'Debit' : 'Credit'} of ₹${round2(t.amount).toLocaleString('en-IN')} (${ref}) was removed by the bank.`,
      });
      log(ctx, {
        action: 'Deleted transaction', entity: 'TRANSACTION', entityId: ref, customerRef: acct.customer_id,
        details: `Removed ${t.direction} ₹${round2(t.amount).toLocaleString('en-IN')} on ${acct.account_no} — ${t.description}. ${reason}`,
      });
    }
    return { ok: true, message: `Transaction ${ref} deleted`, new_balance: after };
  }, SUPER_ADMIN_ONLY);


  /* ---------------- payments (bills / recharge / UPI / transfers) ---------------- */
  router.get('/api/admin/payments', (ctx) => {
    const q = ctx.query;
    const { page, size, offset } = pageParams(q);
    const kindMap = { bill: ['BILL'], recharge: ['RECHARGE'], transfer: ['BANK_TRANSFER'], card: ['CARD'], atm: ['ATM'], deposit: ['DEPOSIT'] };
    const where = [];
    const args = [];
    if (q.kind && kindMap[q.kind]) {
      where.push(`t.category IN (${kindMap[q.kind].map(() => '?').join(',')})`);
      args.push(...kindMap[q.kind]);
    }
    if (q.search) {
      where.push('(t.ref LIKE ? OR t.description LIKE ? OR u.full_name LIKE ? OR u.mobile LIKE ?)');
      const like = `%${q.search}%`; args.push(like, like, like, like);
    }
    if (q.status && q.status !== 'ALL') { where.push('t.status = ?'); args.push(q.status); }
    const sql = `FROM transactions t JOIN users u ON u.id = t.user_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`;
    const total = db.prepare(`SELECT COUNT(*) c ${sql}`).get(...args).c;
    const rows = db.prepare(
      `SELECT t.*, u.full_name AS customer_name, u.customer_id, u.mobile, '' AS account_no
       ${sql} ORDER BY t.created_at DESC, t.id DESC LIMIT ? OFFSET ?`
    ).all(...args, size, offset);
    const byCategory = db.prepare(
      `SELECT t.category, COUNT(*) c, COALESCE(SUM(CASE WHEN t.status='SUCCESSFUL' THEN t.amount ELSE 0 END),0) s
       FROM transactions t WHERE t.category IN ('BILL','RECHARGE','UPI','BANK_TRANSFER')
       GROUP BY t.category`
    ).all().map((r) => ({ category: r.category, count: r.c, amount: round2(r.s) }));
    return { total, page, size, by_category: byCategory, items: rows.map(txnAdminView) };
  }, SUPPORT);

  /* ---------------- UPI ---------------- */
  router.get('/api/admin/upi', (ctx) => {
    const q = ctx.query;
    const { page, size, offset } = pageParams(q);
    const where = ["t.category = 'UPI'"];
    const args = [];
    if (q.search) {
      where.push('(t.ref LIKE ? OR t.description LIKE ? OR t.counterparty LIKE ? OR u.full_name LIKE ?)');
      const like = `%${q.search}%`; args.push(like, like, like, like);
    }
    if (q.status && q.status !== 'ALL') { where.push('t.status = ?'); args.push(q.status); }
    const sql = `FROM transactions t JOIN users u ON u.id = t.user_id WHERE ${where.join(' AND ')}`;
    const total = db.prepare(`SELECT COUNT(*) c ${sql}`).get(...args).c;
    const rows = db.prepare(
      `SELECT t.*, u.full_name AS customer_name, u.customer_id, '' AS account_no ${sql}
       ORDER BY t.created_at DESC, t.id DESC LIMIT ? OFFSET ?`
    ).all(...args, size, offset);
    const pendingRequests = db.prepare(
      `SELECT r.*, ru.full_name AS requester_name, pu.full_name AS payer_name FROM upi_requests r
       JOIN users ru ON ru.id = r.requester_id JOIN users pu ON pu.id = r.payer_id
       ORDER BY r.created_at DESC LIMIT 50`
    ).all();
    return {
      total, page, size,
      summary: {
        registered_users: db.prepare('SELECT COUNT(*) c FROM users WHERE upi_id IS NOT NULL').get().c,
        volume: round2(db.prepare("SELECT COALESCE(SUM(amount),0) s FROM transactions WHERE category='UPI' AND status='SUCCESSFUL'").get().s),
        pending_requests: db.prepare("SELECT COUNT(*) c FROM upi_requests WHERE status='PENDING'").get().c,
      },
      items: rows.map(txnAdminView),
      requests: pendingRequests.map((r) => ({ ...r, created_fmt: fmtDateTime(r.created_at) })),
    };
  }, SUPPORT);

  /* ---------------- beneficiaries ---------------- */
  router.get('/api/admin/beneficiaries', (ctx) => {
    const q = ctx.query;
    const { page, size, offset } = pageParams(q);
    const where = [];
    const args = [];
    if (q.search) {
      where.push('(b.name LIKE ? OR b.account_no LIKE ? OR b.ifsc LIKE ? OR u.full_name LIKE ? OR u.mobile LIKE ?)');
      const like = `%${q.search}%`; args.push(like, like, like, like, like);
    }
    const sql = `FROM beneficiaries b JOIN users u ON u.id = b.user_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`;
    const total = db.prepare(`SELECT COUNT(*) c ${sql}`).get(...args).c;
    const rows = db.prepare(
      `SELECT b.*, u.full_name AS owner, u.customer_id, u.mobile ${sql} ORDER BY b.id DESC LIMIT ? OFFSET ?`
    ).all(...args, size, offset);
    return {
      total, page, size,
      items: rows.map((b) => ({
        id: b.id, name: b.name, account_masked: maskAccount(b.account_no), ifsc: b.ifsc,
        bank_name: b.bank_name, upi_id: b.upi_id, created_fmt: fmtDate(b.created_at),
        owner: b.owner, customer_id: b.customer_id, mobile: b.mobile,
      })),
    };
  }, SUPPORT);

  /* ---------------- cards ---------------- */
  router.get('/api/admin/cards', (ctx) => {
    const q = ctx.query;
    const { page, size, offset } = pageParams(q);
    const where = [];
    const args = [];
    if (q.search) {
      where.push('(c.last4 LIKE ? OR u.full_name LIKE ? OR u.customer_id LIKE ? OR u.mobile LIKE ?)');
      const like = `%${q.search}%`; args.push(like, like, like, like);
    }
    if (q.kind && q.kind !== 'ALL') { where.push('c.kind = ?'); args.push(q.kind); }
    if (q.status && q.status !== 'ALL') { where.push('c.status = ?'); args.push(q.status); }
    const sql = `FROM cards c JOIN users u ON u.id = c.user_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`;
    const total = db.prepare(`SELECT COUNT(*) c ${sql}`).get(...args).c;
    const rows = db.prepare(`SELECT c.*, u.full_name AS owner, u.customer_id, u.mobile ${sql} ORDER BY c.id LIMIT ? OFFSET ?`)
      .all(...args, size, offset);
    return {
      total, page, size,
      items: rows.map((c) => ({
        id: c.id, kind: c.kind, brand: c.brand, masked: maskCard(c.last4), last4: c.last4, status: c.status,
        expiry: c.expiry, per_txn_limit: c.per_txn_limit, daily_limit: c.daily_limit,
        credit_limit: c.credit_limit, outstanding: round2(c.outstanding),
        online_on: !!c.online_on, intl_on: !!c.intl_on, contactless_on: !!c.contactless_on,
        owner: c.owner, customer_id: c.customer_id, mobile: c.mobile, user_id: c.user_id,
      })),
    };
  }, SUPPORT);

  router.post('/api/admin/cards', (ctx) => {
    const b = ctx.body || {};
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(b.user_id));
    if (!u) throw new HttpError(404, 'Customer not found');
    const kind = b.kind === 'CREDIT' ? 'CREDIT' : 'DEBIT';
    const last4 = String(1000 + Math.floor(Math.random() * 8999));
    const { hash, salt } = hashSecret('0000');
    const creditLimit = kind === 'CREDIT' ? round2(Number(b.credit_limit || 100000)) : 0;
    const cardId = Number(db.prepare(
      `INSERT INTO cards (user_id, kind, brand, last4, expiry, status, pin_hash, salt, per_txn_limit, daily_limit,
        online_on, intl_on, contactless_on, credit_limit, outstanding, min_due, due_date, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(u.id, kind, kind === 'CREDIT' ? 'ICICI Rewards' : 'ICICI Platinum', last4,
      b.expiry || '12/30', 'ACTIVE', hash, salt, 25000, 50000, 1, 0, 1, creditLimit, 0, 0, null, nowISO()).lastInsertRowid);
    notify({ user_id: u.id, type: 'ACCOUNT', title: 'New card issued', body: `A ${kind.toLowerCase()} card ending ${last4} was added to your profile.` });
    log(ctx, { action: 'Created card', entity: 'CARD', entityId: cardId, customerRef: u.customer_id, details: `${kind} card ending ${last4} issued ` });
    return { ok: true, message: 'Card created', card_id: cardId, last4 };
  }, MANAGER);

  router.post('/api/admin/cards/:id/block', (ctx) => adminCardStatus(ctx, 'BLOCKED'), MANAGER);
  router.post('/api/admin/cards/:id/unblock', (ctx) => adminCardStatus(ctx, 'ACTIVE'), MANAGER);

  function adminCardStatus(ctx, status) {
    const card = db.prepare('SELECT * FROM cards WHERE id = ?').get(Number(ctx.params.id));
    if (!card) throw new HttpError(404, 'Card not found');
    const u = db.prepare('SELECT customer_id FROM users WHERE id = ?').get(card.user_id);
    db.prepare('UPDATE cards SET status = ? WHERE id = ?').run(status, card.id);
    notify({ user_id: card.user_id, type: 'SECURITY', title: `Card ${status === 'BLOCKED' ? 'blocked' : 'unblocked'}`, body: `Your ${card.kind.toLowerCase()} card ending ${card.last4} is now ${status} (action).` });
    log(ctx, { action: status === 'BLOCKED' ? 'Blocked card' : 'Unblocked card', entity: 'CARD', entityId: card.id, customerRef: u?.customer_id, details: `${card.kind} card ending ${card.last4}` });
    return { ok: true, message: `Card ${status.toLowerCase()}`, status };
  }

  router.put('/api/admin/cards/:id/limits', (ctx) => {
    const card = db.prepare('SELECT * FROM cards WHERE id = ?').get(Number(ctx.params.id));
    if (!card) throw new HttpError(404, 'Card not found');
    const b = ctx.body || {};
    const per = Number(b.per_txn_limit ?? card.per_txn_limit);
    const daily = Number(b.daily_limit ?? card.daily_limit);
    if (!(per > 0) || !(daily > 0) || per > daily) throw new HttpError(400, 'Invalid limits (per-transaction must not exceed daily)');
    db.prepare('UPDATE cards SET per_txn_limit = ?, daily_limit = ?, online_on = ?, intl_on = ?, contactless_on = ? WHERE id = ?')
      .run(round2(per), round2(daily), b.online_on === undefined ? card.online_on : (b.online_on ? 1 : 0),
        b.intl_on === undefined ? card.intl_on : (b.intl_on ? 1 : 0),
        b.contactless_on === undefined ? card.contactless_on : (b.contactless_on ? 1 : 0), card.id);
    const u = db.prepare('SELECT customer_id FROM users WHERE id = ?').get(card.user_id);
    log(ctx, { action: 'Updated card limits', entity: 'CARD', entityId: card.id, customerRef: u?.customer_id, details: `Per-txn ₹${per}, daily ₹${daily}` });
    return { ok: true, message: 'Card limits updated' };
  }, MANAGER);

  router.get('/api/admin/cards/:id/transactions', (ctx) => {
    const card = db.prepare('SELECT * FROM cards WHERE id = ?').get(Number(ctx.params.id));
    if (!card) throw new HttpError(404, 'Card not found');
    const rows = db.prepare('SELECT * FROM card_transactions WHERE card_id = ? ORDER BY created_at DESC LIMIT 100').all(card.id);
    return {
      card: { id: card.id, kind: card.kind, masked: maskCard(card.last4), status: card.status },
      items: rows.map((r) => ({ ...r, created_fmt: fmtDateTime(r.created_at) })),
    };
  }, SUPPORT);

  /* ---------------- loans ---------------- */
  router.get('/api/admin/loans', (ctx) => {
    const q = ctx.query;
    const { page, size, offset } = pageParams(q);
    const where = [];
    const args = [];
    if (q.status && q.status !== 'ALL') { where.push('l.status = ?'); args.push(q.status); }
    if (q.kind && q.kind !== 'ALL') { where.push('l.kind = ?'); args.push(q.kind); }
    if (q.search) {
      where.push('(l.application_no LIKE ? OR u.full_name LIKE ? OR u.customer_id LIKE ? OR u.mobile LIKE ?)');
      const like = `%${q.search}%`; args.push(like, like, like, like);
    }
    const sql = `FROM loans l JOIN users u ON u.id = l.user_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`;
    const total = db.prepare(`SELECT COUNT(*) c ${sql}`).get(...args).c;
    const rows = db.prepare(
      `SELECT l.*, u.full_name AS owner, u.customer_id, u.mobile ${sql} ORDER BY l.id DESC LIMIT ? OFFSET ?`
    ).all(...args, size, offset);
    const statusCounts = Object.fromEntries(
      db.prepare('SELECT status, COUNT(*) c FROM loans GROUP BY status').all().map((r) => [r.status, r.c])
    );
    return {
      total, page, size, status_counts: statusCounts,
      summary: {
        outstanding: round2(db.prepare("SELECT COALESCE(SUM(outstanding),0) s FROM loans WHERE status='ACTIVE'").get().s),
        disbursed: round2(db.prepare("SELECT COALESCE(SUM(principal),0) s FROM loans WHERE status='ACTIVE'").get().s),
        emi_this_month: round2(db.prepare("SELECT COALESCE(SUM(emi),0) s FROM loans WHERE status='ACTIVE'").get().s),
      },
      items: rows.map((l) => ({
        ...l, owner: l.owner, customer_id: l.customer_id, mobile: l.mobile,
        outstanding: round2(l.outstanding), principal: round2(l.principal), emi: round2(l.emi),
        applied_fmt: fmtDate(l.applied_at),
      })),
    };
  }, SUPPORT);

  router.get('/api/admin/loans/:id', (ctx) => {
    const l = db.prepare('SELECT * FROM loans WHERE id = ?').get(Number(ctx.params.id));
    if (!l) throw new HttpError(404, 'Loan not found');
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(l.user_id);
    return {
      loan: { ...l, outstanding: round2(l.outstanding), principal: round2(l.principal), emi: round2(l.emi) },
      customer: { id: u.id, full_name: u.full_name, customer_id: u.customer_id, mobile: u.mobile },
      emi_history: db.prepare(
        `SELECT * FROM transactions WHERE user_id = ? AND type LIKE '%EMI%' ORDER BY created_at DESC LIMIT 24`
      ).all(l.user_id).map((t) => ({ ref: t.ref, amount: round2(t.amount), created_fmt: fmtDateTime(t.created_at), status: t.status })),
      note: 'Loan approved and pushed to the customer app.',
    };
  }, SUPPORT);

  router.post('/api/admin/loans', (ctx) => {
    const b = ctx.body || {};
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(b.user_id));
    if (!u) throw new HttpError(404, 'Customer not found');
    const kind = ['PERSONAL', 'HOME', 'CAR'].includes(b.kind) ? b.kind : null;
    const principal = round2(Number(b.principal));
    const months = Number(b.tenure_months || 60);
    if (!kind || !(principal > 0)) throw new HttpError(400, 'Valid kind and principal required');
    const rate = kind === 'HOME' ? 8.6 : kind === 'CAR' ? 9.2 : 11.5;
    const emi = Math.round(principal * (rate / 1200) * Math.pow(1 + rate / 1200, months) / (Math.pow(1 + rate / 1200, months) - 1));
    const status = b.status === 'ACTIVE' ? 'ACTIVE' : 'PENDING';
    const appNo = `${status === 'ACTIVE' ? 'LN' : 'AP'}-${9000 + db.prepare('SELECT COUNT(*) c FROM loans').get().c}`;
    const nextDue = status === 'ACTIVE' ? new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10) : null;
    const loanId = Number(db.prepare(
      `INSERT INTO loans (user_id, kind, application_no, principal, outstanding, rate, emi, tenure_months,
        emis_paid, next_due_date, status, tenure_left, applied_at, decided_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(u.id, kind, appNo, principal, principal, rate, emi, months, 0, nextDue, status,
      status === 'ACTIVE' ? months : null, nowISO(), status === 'ACTIVE' ? nowISO() : null).lastInsertRowid);
    notify({ user_id: u.id, type: 'ACCOUNT', title: `Loan application ${status === 'ACTIVE' ? 'approved' : 'received'}`, body: `${kind} loan ${appNo}  — EMI ₹${emi.toLocaleString('en-IN')}.` });
    log(ctx, { action: 'Created loan', entity: 'LOAN', entityId: loanId, customerRef: u.customer_id, details: `${kind} ${appNo}, principal ₹${principal.toLocaleString('en-IN')}` });
    return { ok: true, message: 'Loan created', application_no: appNo, emi };
  }, MANAGER);

  router.patch('/api/admin/loans/:id', (ctx) => {
    const l = db.prepare('SELECT * FROM loans WHERE id = ?').get(Number(ctx.params.id));
    if (!l) throw new HttpError(404, 'Loan not found');
    const b = ctx.body || {};
    const u = db.prepare('SELECT customer_id FROM users WHERE id = ?').get(l.user_id);
    let status = l.status;
    let details = '';
    if (b.decision === 'APPROVE' || b.status === 'ACTIVE') {
      status = 'ACTIVE';
      db.prepare(`UPDATE loans SET status='ACTIVE', decided_at=?, next_due_date=?, tenure_left=? WHERE id=?`)
        .run(nowISO(), new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10), l.tenure_months, l.id);
      details = `Approved ${l.application_no} ( disbursement of ₹${l.principal.toLocaleString('en-IN')})`;
    } else if (b.decision === 'REJECT' || b.status === 'REJECTED') {
      status = 'REJECTED';
      db.prepare("UPDATE loans SET status='REJECTED', decided_at=? WHERE id=?").run(nowISO(), l.id);
      details = `Rejected ${l.application_no}`;
    } else if (b.status && ['PENDING', 'PAID_OFF'].includes(b.status)) {
      status = b.status;
      db.prepare('UPDATE loans SET status = ? WHERE id = ?').run(status, l.id);
      details = `${l.application_no} marked ${status}`;
    }
    if (b.outstanding !== undefined && Number(b.outstanding) >= 0) {
      db.prepare('UPDATE loans SET outstanding = ? WHERE id = ?').run(round2(Number(b.outstanding)), l.id);
      details += ` Outstanding set to ₹${round2(Number(b.outstanding)).toLocaleString('en-IN')}.`;
    }
    notify({ user_id: l.user_id, type: 'ACCOUNT', title: `Loan ${status.toLowerCase()}`, body: `Your ${l.kind.toLowerCase()} loan ${l.application_no} is now ${status} .` });
    log(ctx, { action: `Loan ${status.toLowerCase()}`, entity: 'LOAN', entityId: l.id, customerRef: u?.customer_id, details });
    return { ok: true, message: `Loan ${status.toLowerCase()} ()`, status };
  }, MANAGER);

  /* ---------------- deposits ---------------- */
  router.get('/api/admin/deposits', (ctx) => {
    const q = ctx.query;
    const { page, size, offset } = pageParams(q);
    const where = [];
    const args = [];
    if (q.kind && q.kind !== 'ALL') { where.push('d.kind = ?'); args.push(q.kind); }
    if (q.status && q.status !== 'ALL') { where.push('d.status = ?'); args.push(q.status); }
    if (q.search) {
      where.push('(d.dep_no LIKE ? OR u.full_name LIKE ? OR u.customer_id LIKE ? OR u.mobile LIKE ?)');
      const like = `%${q.search}%`; args.push(like, like, like, like);
    }
    const sql = `FROM deposits d JOIN users u ON u.id = d.user_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`;
    const total = db.prepare(`SELECT COUNT(*) c ${sql}`).get(...args).c;
    const rows = db.prepare(`SELECT d.*, u.full_name AS owner, u.customer_id, u.mobile ${sql} ORDER BY d.id DESC LIMIT ? OFFSET ?`)
      .all(...args, size, offset);
    return {
      total, page, size,
      summary: {
        fd_principal: round2(db.prepare("SELECT COALESCE(SUM(principal),0) s FROM deposits WHERE kind='FD' AND status='ACTIVE'").get().s),
        rd_principal: round2(db.prepare("SELECT COALESCE(SUM(principal),0) s FROM deposits WHERE kind='RD' AND status='ACTIVE'").get().s),
        maturity_value: round2(db.prepare("SELECT COALESCE(SUM(maturity_amount),0) s FROM deposits WHERE status='ACTIVE'").get().s),
        rates: db.prepare('SELECT DISTINCT rate FROM deposits ORDER BY rate DESC').all().map((r) => r.rate),
      },
      items: rows.map((d) => ({
        ...d, owner: d.owner, customer_id: d.customer_id, mobile: d.mobile,
        principal: round2(d.principal), maturity_amount: round2(d.maturity_amount),
        days_to_maturity: Math.round((new Date(d.maturity_date) - new Date()) / 86400000),
      })),
    };
  }, SUPPORT);

  router.patch('/api/admin/deposits/:id', (ctx) => {
    const d = db.prepare('SELECT * FROM deposits WHERE id = ?').get(Number(ctx.params.id));
    if (!d) throw new HttpError(404, 'Deposit not found');
    const b = ctx.body || {};
    const u = db.prepare('SELECT customer_id FROM users WHERE id = ?').get(d.user_id);
    const rate = b.rate !== undefined ? Number(b.rate) : d.rate;
    const months = b.tenure_months !== undefined ? Number(b.tenure_months) : d.tenure_months;
    const status = b.status && ['ACTIVE', 'MATURED', 'CLOSED'].includes(b.status) ? b.status : d.status;
    if (!(rate > 0) || !(months > 0)) throw new HttpError(400, 'Rate and tenure must be positive');
    const maturity = round2(d.principal * Math.pow(1 + rate / 400, Math.floor(months / 3)));
    db.prepare('UPDATE deposits SET rate = ?, tenure_months = ?, maturity_amount = ?, status = ? WHERE id = ?')
      .run(rate, months, maturity, status, d.id);
    log(ctx, {
      action: 'Updated deposit', entity: 'DEPOSIT', entityId: d.id, customerRef: u?.customer_id,
      details: `${d.dep_no}: rate ${rate}%, tenure ${months}m, maturity ₹${maturity.toLocaleString('en-IN')}, status ${status}`,
    });
    return { ok: true, message: 'Deposit updated ', maturity_amount: maturity, status };
  }, MANAGER);

  router.post('/api/admin/deposits', (ctx) => {
    const b = ctx.body || {};
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(b.user_id));
    if (!u) throw new HttpError(404, 'Customer not found');
    const kind = b.kind === 'RD' ? 'RD' : 'FD';
    const principal = round2(Number(b.principal));
    const months = Number(b.tenure_months || 12);
    const rate = Number(b.rate || (kind === 'FD' ? 7.1 : 6.75));
    if (!(principal > 0) || !(months > 0)) throw new HttpError(400, 'Principal and tenure required');
    const start = new Date();
    const mat = new Date(start); mat.setMonth(mat.getMonth() + months);
    const depNo = `${kind}-${5000 + db.prepare('SELECT COUNT(*) c FROM deposits').get().c}`;
    const id = Number(db.prepare(
      `INSERT INTO deposits (user_id, kind, dep_no, principal, installment, rate, tenure_months, start_date,
        maturity_date, maturity_amount, frequency, status, paid_instalments) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(u.id, kind, depNo, principal, kind === 'RD' ? round2(principal / months) : 0, rate, months,
      start.toISOString().slice(0, 10), mat.toISOString().slice(0, 10),
      round2(principal * Math.pow(1 + rate / 400, Math.floor(months / 3))), kind === 'RD' ? 'MONTHLY' : 'N/A', 'ACTIVE', 0).lastInsertRowid);
    notify({ user_id: u.id, type: 'ACCOUNT', title: `${kind} created`, body: `Deposit ${depNo} for ₹${principal.toLocaleString('en-IN')} at ${rate}% .` });
    log(ctx, { action: 'Created deposit', entity: 'DEPOSIT', entityId: id, customerRef: u.customer_id, details: `${kind} ${depNo}, ₹${principal.toLocaleString('en-IN')} at ${rate}% for ${months}m` });
    return { ok: true, message: 'Deposit created', dep_no: depNo };
  }, MANAGER);

  /* ---------------- investments / insurance ---------------- */
  router.get('/api/admin/investments', (ctx) => {
    const { page, size, offset } = pageParams(ctx.query);
    const where = [];
    const args = [];
    if (ctx.query.search) {
      where.push('(i.name LIKE ? OR i.category LIKE ? OR u.full_name LIKE ? OR u.customer_id LIKE ?)');
      const like = `%${ctx.query.search}%`; args.push(like, like, like, like);
    }
    const sql = `FROM investments i JOIN users u ON u.id = i.user_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`;
    const total = db.prepare(`SELECT COUNT(*) c ${sql}`).get(...args).c;
    const rows = db.prepare(
      `SELECT i.*, u.full_name AS owner, u.customer_id ${sql} ORDER BY i.id LIMIT ? OFFSET ?`
    ).all(...args, size, offset);
    const totals = db.prepare(
      'SELECT COALESCE(SUM(invested),0) inv, COALESCE(SUM(current_value),0) val FROM investments'
    ).get();
    return {
      total, page, size, portfolio: { invested: round2(totals.inv), value: round2(totals.val) },
      items: rows.map((i) => ({
        ...i, owner: i.owner, customer_id: i.customer_id,
        invested: round2(i.invested), current_value: round2(i.current_value),
        gain: round2(i.current_value - i.invested),
      })),
    };
  }, SUPPORT);

  router.get('/api/admin/insurance', (ctx) => {
    const { page, size, offset } = pageParams(ctx.query);
    const where = [];
    const args = [];
    if (ctx.query.search) {
      where.push('(x.policy_no LIKE ? OR x.kind LIKE ? OR u.full_name LIKE ? OR u.customer_id LIKE ?)');
      const like = `%${ctx.query.search}%`; args.push(like, like, like, like);
    }
    const sql = `FROM insurance x JOIN users u ON u.id = x.user_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`;
    const total = db.prepare(`SELECT COUNT(*) c ${sql}`).get(...args).c;
    const rows = db.prepare(`SELECT x.*, u.full_name AS owner, u.customer_id ${sql} ORDER BY x.id LIMIT ? OFFSET ?`)
      .all(...args, size, offset);
    return {
      total, page, size,
      summary: {
        policies: total,
        coverage: round2(db.prepare('SELECT COALESCE(SUM(coverage),0) s FROM insurance').get().s),
        premium_due: round2(db.prepare("SELECT COALESCE(SUM(premium),0) s FROM insurance WHERE status='ACTIVE' AND premium_due <= date('now','+30 days')").get().s),
      },
      items: rows.map((x) => ({
        ...x, owner: x.owner, customer_id: x.customer_id,
        coverage: round2(x.coverage), premium: round2(x.premium),
        premium_due_fmt: fmtDate(x.premium_due),
      })),
    };
  }, SUPPORT);

  /* ---------------- rewards ---------------- */
  router.get('/api/admin/rewards', (ctx) => {
    const { page, size, offset } = pageParams(ctx.query);
    const where = [];
    const args = [];
    if (ctx.query.search) {
      where.push('(u.full_name LIKE ? OR u.customer_id LIKE ? OR u.mobile LIKE ?)');
      const like = `%${ctx.query.search}%`; args.push(like, like, like);
    }
    const sql = `FROM rewards r JOIN users u ON u.id = r.user_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`;
    const total = db.prepare(`SELECT COUNT(*) c ${sql}`).get(...args).c;
    const rows = db.prepare(`SELECT r.points, u.id, u.full_name, u.customer_id, u.mobile ${sql} ORDER BY r.points DESC LIMIT ? OFFSET ?`)
      .all(...args, size, offset);
    const ledger = db.prepare(
      `SELECT l.*, u.full_name FROM reward_ledger l JOIN users u ON u.id = l.user_id
       ORDER BY l.id DESC LIMIT 30`
    ).all().map((l) => ({ ...l, created_fmt: fmtDateTime(l.created_at) }));
    return {
      total, page, size,
      summary: { total_points: db.prepare('SELECT COALESCE(SUM(points),0) s FROM rewards').get().s },
      items: rows, ledger,
    };
  }, SUPPORT);

  router.post('/api/admin/rewards/adjust', (ctx) => {
    const b = ctx.body || {};
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(b.user_id));
    if (!u) throw new HttpError(404, 'Customer not found');
    const delta = Math.round(Number(b.points));
    if (!delta || Number.isNaN(delta)) throw new HttpError(400, 'Enter a non-zero points value');
    const reason = String(b.reason || 'Admin adjustment');
    addRewardPoints(u.id, delta, delta > 0 ? 'EARN' : 'REDEEM', reason);
    notify({ user_id: u.id, type: 'ACCOUNT', title: 'Reward points updated', body: `${delta > 0 ? '+' : ''}${delta} points — ${reason}` });
    log(ctx, { action: 'Adjusted reward points', entity: 'REWARD', entityId: u.id, customerRef: u.customer_id, details: `${delta > 0 ? '+' : ''}${delta} points. ${reason}` });
    return { ok: true, message: 'Reward points adjusted', new_balance: db.prepare('SELECT points FROM rewards WHERE user_id=?').get(u.id).points };
  }, MANAGER);

  /* ---------------- offers ---------------- */
  router.get('/api/admin/offers', (ctx) => {
    const rows = db.prepare('SELECT * FROM offers ORDER BY id DESC').all();
    return {
      total: rows.length,
      items: rows.map((o) => ({ ...o, start_fmt: fmtDate(o.start_date), end_fmt: fmtDate(o.end_date) })),
      categories: ['SHOPPING', 'TRAVEL', 'DINING', 'ELECTRONICS', 'ENTERTAINMENT'],
    };
  }, SUPPORT);

  router.post('/api/admin/offers', (ctx) => {
    const b = ctx.body || {};
    if (!b.title || !b.description) throw new HttpError(400, 'Title and description are required');
    const category = ['SHOPPING', 'TRAVEL', 'DINING', 'ELECTRONICS', 'ENTERTAINMENT'].includes(b.category) ? b.category : 'SHOPPING';
    const status = ['ACTIVE', 'DRAFT', 'EXPIRED'].includes(b.status) ? b.status : 'ACTIVE';
    const id = Number(db.prepare(
      'INSERT INTO offers (title, description, category, icon, code, start_date, end_date, status, terms, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)'
    ).run(String(b.title).slice(0, 120), String(b.description).slice(0, 500), category, b.icon || 'gift',
      b.code || null, b.start_date || nowISO().slice(0, 10), b.end_date || null, status,
      b.terms || 'Standard offer terms.', nowISO()).lastInsertRowid);
    log(ctx, { action: 'Created offer', entity: 'OFFER', entityId: id, details: `"${b.title}" (${category}, ${status})` });
    return { ok: true, message: 'Offer created — visible in the customer app immediately', id };
  }, MANAGER);

  router.put('/api/admin/offers/:id', (ctx) => {
    const o = db.prepare('SELECT * FROM offers WHERE id = ?').get(Number(ctx.params.id));
    if (!o) throw new HttpError(404, 'Offer not found');
    const b = ctx.body || {};
    const category = ['SHOPPING', 'TRAVEL', 'DINING', 'ELECTRONICS', 'ENTERTAINMENT'].includes(b.category) ? b.category : o.category;
    const status = ['ACTIVE', 'DRAFT', 'EXPIRED'].includes(b.status) ? b.status : o.status;
    db.prepare('UPDATE offers SET title=?, description=?, category=?, icon=?, code=?, start_date=?, end_date=?, status=?, terms=? WHERE id=?')
      .run(String(b.title || o.title), String(b.description || o.description), category, b.icon || o.icon,
        b.code ?? o.code, b.start_date || o.start_date, b.end_date ?? o.end_date, status, b.terms || o.terms, o.id);
    log(ctx, { action: 'Updated offer', entity: 'OFFER', entityId: o.id, details: `"${b.title || o.title}" → ${status}` });
    return { ok: true, message: 'Offer updated — customer app reflects it immediately' };
  }, MANAGER);

  router.del('/api/admin/offers/:id', (ctx) => {
    const o = db.prepare('SELECT * FROM offers WHERE id = ?').get(Number(ctx.params.id));
    if (!o) throw new HttpError(404, 'Offer not found');
    db.prepare('DELETE FROM offers WHERE id = ?').run(o.id);
    log(ctx, { action: 'Deleted offer', entity: 'OFFER', entityId: o.id, details: `"${o.title}" removed` });
    return { ok: true, message: 'Offer deleted' };
  }, MANAGER);

  /* ---------------- notifications ---------------- */
  router.get('/api/admin/notifications', (ctx) => {
    const { page, size, offset } = pageParams(ctx.query);
    const total = db.prepare('SELECT COUNT(*) c FROM notifications').get().c;
    const rows = db.prepare(
      `SELECT n.*, u.full_name AS target_name, u.customer_id AS target_customer
       FROM notifications n LEFT JOIN users u ON u.id = n.user_id
       ORDER BY n.id DESC LIMIT ? OFFSET ?`
    ).all(size, offset);
    return {
      total, page, size,
      items: rows.map((n) => ({
        ...n, created_fmt: fmtDateTime(n.created_at),
        scope: n.user_id === null ? 'ALL CUSTOMERS' : (n.target_name || 'Unknown'),
        customer_id: n.target_customer,
      })),
      stats: {
        broadcast: db.prepare('SELECT COUNT(*) c FROM notifications WHERE user_id IS NULL').get().c,
        scheduled: db.prepare("SELECT COUNT(*) c FROM notifications WHERE status='SCHEDULED'").get().c,
        personal: db.prepare('SELECT COUNT(*) c FROM notifications WHERE user_id IS NOT NULL').get().c,
      },
    };
  }, MANAGER);

  router.post('/api/admin/notifications', (ctx) => {
    const b = ctx.body || {};
    if (!b.title || !b.body) throw new HttpError(400, 'Title and message are required');
    const type = ['TRANSACTION', 'SECURITY', 'OFFERS', 'ACCOUNT', 'PAYMENTS'].includes(b.type) ? b.type : 'ACCOUNT';
    const scheduled = b.scheduled_at ? new Date(b.scheduled_at) : null;
    if (scheduled && Number.isNaN(scheduled.getTime())) throw new HttpError(400, 'Invalid schedule time');
    const status = scheduled && scheduled > new Date() ? 'SCHEDULED' : 'SENT';
    let count = 0;
    if (b.scope === 'user') {
      const u = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(b.user_id));
      if (!u) throw new HttpError(404, 'Target customer not found');
      db.prepare('INSERT INTO notifications (user_id, type, title, body, is_read, status, scheduled_at, created_at) VALUES (?,?,?,?,?,?,?,?)')
        .run(u.id, type, String(b.title).slice(0, 120), String(b.body).slice(0, 500), 0, status, scheduled ? scheduled.toISOString() : null, nowISO());
      log(ctx, { action: 'Sent notification to customer', entity: 'NOTIFICATION', entityId: u.id, customerRef: u.customer_id, details: `"${b.title}" (${status})` });
      count = 1;
    } else if (b.scope === 'all' || !b.scope) {
      // broadcast row (user_id NULL) - customer API fans it out to everyone
      db.prepare('INSERT INTO notifications (user_id, type, title, body, is_read, status, scheduled_at, created_at) VALUES (?,?,?,?,?,?,?,?)')
        .run(null, type, String(b.title).slice(0, 120), String(b.body).slice(0, 500), 0, status, scheduled ? scheduled.toISOString() : null, nowISO());
      log(ctx, { action: 'Sent broadcast notification', entity: 'NOTIFICATION', entityId: 'broadcast', details: `"${b.title}" to all customers (${status})` });
      count = db.prepare('SELECT COUNT(*) c FROM users').get().c;
    } else {
      throw new HttpError(400, 'scope must be "all" or "user"');
    }
    return { ok: true, message: status === 'SCHEDULED' ? 'Notification scheduled ' : `Notification sent to ${count} target(s)` };
  }, MANAGER);

  router.del('/api/admin/notifications/:id', (ctx) => {
    const n = db.prepare('SELECT * FROM notifications WHERE id = ?').get(Number(ctx.params.id));
    if (!n) throw new HttpError(404, 'Notification not found');
    db.prepare('DELETE FROM notifications WHERE id = ?').run(n.id);
    log(ctx, { action: 'Deleted notification', entity: 'NOTIFICATION', entityId: n.id, details: `"${n.title}" removed` });
    return { ok: true, message: 'Notification deleted' };
  }, MANAGER);

  /* ---------------- support tickets ---------------- */
  router.get('/api/admin/tickets', (ctx) => {
    const q = ctx.query;
    const { page, size, offset } = pageParams(q);
    const where = [];
    const args = [];
    if (q.status && q.status !== 'ALL') { where.push('t.status = ?'); args.push(q.status); }
    if (q.category && q.category !== 'ALL') { where.push('t.category = ?'); args.push(q.category); }
    if (q.priority && q.priority !== 'ALL') { where.push('t.priority = ?'); args.push(q.priority); }
    if (q.search) {
      where.push('(t.code LIKE ? OR t.subject LIKE ? OR u.full_name LIKE ? OR u.customer_id LIKE ? OR u.mobile LIKE ?)');
      const like = `%${q.search}%`; args.push(like, like, like, like, like);
    }
    const sql = `FROM support_tickets t JOIN users u ON u.id = t.user_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`;
    const total = db.prepare(`SELECT COUNT(*) c ${sql}`).get(...args).c;
    const rows = db.prepare(
      `SELECT t.*, u.full_name AS customer_name, u.customer_id, u.mobile ${sql}
       ORDER BY CASE t.status WHEN 'OPEN' THEN 0 WHEN 'IN_PROGRESS' THEN 1 WHEN 'RESOLVED' THEN 2 ELSE 3 END, t.id DESC
       LIMIT ? OFFSET ?`
    ).all(...args, size, offset);
    const statusCounts = Object.fromEntries(
      db.prepare('SELECT status, COUNT(*) c FROM support_tickets GROUP BY status').all().map((r) => [r.status, r.c])
    );
    return {
      total, page, size, status_counts: statusCounts,
      items: rows.map((t) => ({
        ...t, customer_name: t.customer_name,
        created_fmt: fmtDateTime(t.created_at), updated_fmt: fmtDateTime(t.updated_at),
      })),
      admins: db.prepare("SELECT id, name, role FROM admin_users WHERE status='ACTIVE'").all(),
    };
  }, SUPPORT);

  router.get('/api/admin/tickets/:code', (ctx) => {
    const t = db.prepare(
      `SELECT t.*, u.full_name AS customer_name, u.customer_id, u.mobile, u.email
       FROM support_tickets t JOIN users u ON u.id = t.user_id WHERE t.code = ?`
    ).get(ctx.params.code);
    if (!t) throw new HttpError(404, 'Ticket not found');
    const replies = db.prepare('SELECT * FROM ticket_replies WHERE ticket_id = ? ORDER BY id').all(t.id);
    return {
      ticket: { ...t, created_fmt: fmtDateTime(t.created_at), updated_fmt: fmtDateTime(t.updated_at) },
      replies: replies.map((r) => ({ ...r, created_fmt: fmtDateTime(r.created_at) })),
    };
  }, SUPPORT);

  router.post('/api/admin/tickets/:code/reply', (ctx) => {
    const t = db.prepare('SELECT * FROM support_tickets WHERE code = ?').get(ctx.params.code);
    if (!t) throw new HttpError(404, 'Ticket not found');
    const message = String(ctx.body?.message || '').trim();
    if (!message) throw new HttpError(400, 'Reply message is required');
    const a = admin(ctx);
    db.prepare('INSERT INTO ticket_replies (ticket_id, author_kind, author_name, message, created_at) VALUES (?,?,?,?,?)')
      .run(t.id, 'ADMIN', a.name, message, nowISO());
    if (t.status === 'OPEN') db.prepare("UPDATE support_tickets SET status='IN_PROGRESS', updated_at=? WHERE id=?").run(nowISO(), t.id);
    else db.prepare('UPDATE support_tickets SET updated_at=? WHERE id=?').run(nowISO(), t.id);
    notify({ user_id: t.user_id, type: 'ACCOUNT', title: `Support replied on ${t.code}`, body: message.slice(0, 160) });
    log(ctx, { action: 'Replied to support ticket', entity: 'TICKET', entityId: t.code, customerRef: null, details: `Reply added to ${t.code}` });
    const status = db.prepare('SELECT status FROM support_tickets WHERE id=?').get(t.id).status;
    return { ok: true, message: 'Reply sent to customer ', status };
  }, SUPPORT);

  router.patch('/api/admin/tickets/:code/status', (ctx) => {
    const t = db.prepare('SELECT * FROM support_tickets WHERE code = ?').get(ctx.params.code);
    if (!t) throw new HttpError(404, 'Ticket not found');
    const status = ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'].includes(ctx.body?.status) ? ctx.body.status : null;
    if (!status) throw new HttpError(400, 'Invalid status');
    const assignId = ctx.body?.assigned_admin_id;
    if (assignId !== undefined) {
      const a = db.prepare('SELECT * FROM admin_users WHERE id = ?').get(Number(assignId));
      db.prepare('UPDATE support_tickets SET assigned_admin_id=?, assigned_admin_name=? WHERE id=?')
        .run(a ? a.id : null, a ? a.name : null, t.id);
    }
    db.prepare('UPDATE support_tickets SET status = ?, updated_at = ? WHERE id = ?').run(status, nowISO(), t.id);
    notify({ user_id: t.user_id, type: 'ACCOUNT', title: `Complaint ${t.code} ${status.toLowerCase().replace('_', ' ')}`, body: `Your complaint status is now ${status.replace('_', ' ').toLowerCase()} .` });
    log(ctx, { action: `Support ticket ${status}`, entity: 'TICKET', entityId: t.code, details: `Status → ${status}` });
    return { ok: true, message: `Ticket ${status}`, status };
  }, SUPPORT);

  /* ---------------- reports ---------------- */
  const REPORTS = {
    customer: {
      title: 'Customer Report',
      build: (args, where) => db.prepare(
        `SELECT u.customer_id, u.full_name, u.mobile, COALESCE(u.email,'') email, u.status, u.created_at,
           COALESCE((SELECT SUM(balance) FROM accounts a WHERE a.user_id=u.id),0) balance,
           (SELECT COUNT(*) FROM accounts a WHERE a.user_id=u.id) accounts
         FROM users u ${where} ORDER BY u.id`
      ).all(...args).map((r) => [r.customer_id, r.full_name, r.mobile, r.email, r.status, fmtDate(r.created_at), round2(r.balance), r.accounts]),
      headers: ['Customer ID', 'Name', 'Mobile', 'Email', 'Status', 'Created', 'Total Balance (INR)', 'Accounts'],
      from: 'FROM users u',
    },
    account: {
      title: 'Account Report',
      headers: ['Account No', 'Type', 'Customer ID', 'Owner', 'IFSC', 'Branch', 'Balance (INR)', 'Status', 'Opened'],
      from: 'FROM accounts a JOIN users u ON u.id = a.user_id',
      build: (args, where) => db.prepare(
        `SELECT a.account_no, a.type, u.customer_id, u.full_name, a.ifsc, a.branch, a.balance, a.status, a.opened_at
         FROM accounts a JOIN users u ON u.id = a.user_id ${where} ORDER BY a.id`
      ).all(...args).map((r) => [r.account_no, r.type, r.customer_id, r.full_name, r.ifsc, r.branch, round2(r.balance), r.status, fmtDate(r.opened_at)]),
    },
    transaction: {
      title: 'Transaction Report',
      headers: ['Reference', 'Date', 'Customer ID', 'Customer', 'Type', 'Category', 'Direction', 'Amount (INR)', 'Status', 'Description'],
      from: 'FROM transactions t JOIN users u ON u.id = t.user_id',
      build: (args, where) => db.prepare(
        `SELECT t.ref, t.created_at, u.customer_id, u.full_name, t.type, t.category, t.direction, t.amount, t.status, t.description
         FROM transactions t JOIN users u ON u.id = t.user_id ${where} ORDER BY t.created_at DESC`
      ).all(...args).map((r) => [r.ref, fmtDateTime(r.created_at), r.customer_id, r.full_name, r.type, r.category, r.direction, round2(r.amount), r.status, r.description]),
    },
    payment: {
      title: 'Payment Report',
      headers: ['Reference', 'Date', 'Customer', 'Category', 'Type', 'Amount (INR)', 'Status', 'Counterparty'],
      from: "FROM transactions t JOIN users u ON u.id = t.user_id",
      baseWhere: "t.category IN ('BILL','RECHARGE','BANK_TRANSFER')",
      build: (args, where) => db.prepare(
        `SELECT t.ref, t.created_at, u.full_name, t.category, t.type, t.amount, t.status, COALESCE(t.counterparty,'')
         FROM transactions t JOIN users u ON u.id = t.user_id ${where} ORDER BY t.created_at DESC`
      ).all(...args).map((r) => [r.ref, fmtDateTime(r.created_at), r.full_name, r.category, r.type, round2(r.amount), r.status, r.counterparty]),
    },
    upi: {
      title: 'UPI Report',
      headers: ['Reference', 'Date', 'Customer', 'Direction', 'Amount (INR)', 'Status', 'Description'],
      from: "FROM transactions t JOIN users u ON u.id = t.user_id",
      baseWhere: "t.category = 'UPI'",
      build: (args, where) => db.prepare(
        `SELECT t.ref, t.created_at, u.full_name, t.direction, t.amount, t.status, t.description
         FROM transactions t JOIN users u ON u.id = t.user_id ${where} ORDER BY t.created_at DESC`
      ).all(...args).map((r) => [r.ref, fmtDateTime(r.created_at), r.full_name, r.direction, round2(r.amount), r.status, r.description]),
    },
    card: {
      title: 'Card Report',
      headers: ['Customer ID', 'Owner', 'Kind', 'Last 4', 'Status', 'Per-Txn Limit (INR)', 'Daily Limit (INR)', 'Credit Limit (INR)', 'Outstanding (INR)'],
      from: 'FROM cards c JOIN users u ON u.id = c.user_id',
      build: (args, where) => db.prepare(
        `SELECT u.customer_id, u.full_name, c.kind, c.last4, c.status, c.per_txn_limit, c.daily_limit, c.credit_limit, c.outstanding
         FROM cards c JOIN users u ON u.id = c.user_id ${where} ORDER BY c.id`
      ).all(...args).map((r) => [r.customer_id, r.full_name, r.kind, r.last4, r.status, round2(r.per_txn_limit), round2(r.daily_limit), round2(r.credit_limit), round2(r.outstanding)]),
    },
    loan: {
      title: 'Loan Report',
      headers: ['Application No', 'Customer ID', 'Owner', 'Kind', 'Principal (INR)', 'Outstanding (INR)', 'EMI (INR)', 'Rate %', 'Status', 'Applied'],
      from: 'FROM loans l JOIN users u ON u.id = l.user_id',
      build: (args, where) => db.prepare(
        `SELECT l.application_no, u.customer_id, u.full_name, l.kind, l.principal, l.outstanding, l.emi, l.rate, l.status, l.applied_at
         FROM loans l JOIN users u ON u.id = l.user_id ${where} ORDER BY l.id`
      ).all(...args).map((r) => [r.application_no, r.customer_id, r.full_name, r.kind, round2(r.principal), round2(r.outstanding), round2(r.emi), r.rate, r.status, fmtDate(r.applied_at)]),
    },
    deposit: {
      title: 'Deposit Report',
      headers: ['Deposit No', 'Customer ID', 'Owner', 'Kind', 'Principal (INR)', 'Rate %', 'Tenure (months)', 'Maturity', 'Maturity Amount (INR)', 'Status'],
      from: 'FROM deposits d JOIN users u ON u.id = d.user_id',
      build: (args, where) => db.prepare(
        `SELECT d.dep_no, u.customer_id, u.full_name, d.kind, d.principal, d.rate, d.tenure_months, d.maturity_date, d.maturity_amount, d.status
         FROM deposits d JOIN users u ON u.id = d.user_id ${where} ORDER BY d.id`
      ).all(...args).map((r) => [r.dep_no, r.customer_id, r.full_name, r.kind, round2(r.principal), r.rate, r.tenure_months, r.maturity_date, round2(r.maturity_amount), r.status]),
    },
    support: {
      title: 'Support Report',
      headers: ['Ticket', 'Customer ID', 'Customer', 'Category', 'Priority', 'Status', 'Subject', 'Assigned', 'Created'],
      from: 'FROM support_tickets t JOIN users u ON u.id = t.user_id',
      build: (args, where) => db.prepare(
        `SELECT t.code, u.customer_id, u.full_name, t.category, t.priority, t.status, t.subject, COALESCE(t.assigned_admin_name,'') AS assigned, t.created_at
         FROM support_tickets t JOIN users u ON u.id = t.user_id ${where} ORDER BY t.id`
      ).all(...args).map((r) => [r.code, r.customer_id, r.full_name, r.category, r.priority, r.status, r.subject, r.assigned, fmtDate(r.created_at)]),
    },
  };

  router.get('/api/admin/reports', () => ({
    reports: Object.entries(REPORTS).map(([key, r]) => ({
      key, title: r.title, columns: r.headers.length, description: `${r.title} for the selected period.`,
    })),
  }), SUPPORT);

  router.get('/api/admin/reports/:kind', (ctx) => {
    const kind = ctx.params.kind;
    const report = REPORTS[kind];
    if (!report) throw new HttpError(404, 'Unknown report');
    const q = ctx.query;
    const where = [];
    const args = [];
    if (report.baseWhere) where.push(report.baseWhere);
    if (q.search) {
      const like = `%${q.search}%`;
      const fields = kind === 'customer' ? ['u.full_name', 'u.mobile', 'u.email', 'u.customer_id']
        : kind === 'transaction' || kind === 'payment' || kind === 'upi' ? ['t.ref', 'u.full_name', 'u.customer_id']
        : ['u.full_name', 'u.customer_id'];
      where.push(`(${fields.map((f) => `${f} LIKE ?`).join(' OR ')})`);
      fields.forEach(() => args.push(like));
    }
    if (q.status && q.status !== 'ALL') {
      const col = ['customer'].includes(kind) ? 'u.status' : kind === 'account' ? 'a.status'
        : kind === 'transaction' || kind === 'payment' || kind === 'upi' ? 't.status'
        : kind === 'card' ? 'c.status' : kind === 'loan' ? 'l.status' : kind === 'deposit' ? 'd.status'
        : kind === 'support' ? 't.status' : null;
      if (col) { where.push(`${col} = ?`); args.push(q.status); }
    }
    if (q.from && ['transaction', 'payment', 'upi'].includes(kind)) {
      where.push('t.created_at >= ?'); args.push(new Date(q.from).toISOString());
    }
    if (q.to && ['transaction', 'payment', 'upi'].includes(kind)) {
      where.push('t.created_at <= ?'); args.push(new Date(q.to).toISOString());
    }
    const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const rows = report.build(args, whereSql);

    if ((q.format || '').toLowerCase() === 'csv') {
      const csv = toCSV(report.headers, rows);
      return {
        __download: {
          content: csv, contentType: 'text/csv; charset=utf-8',
          filename: `iMobile-${report.title.replace(/\s+/g, '-')}-${new Date().toISOString().slice(0, 10)}.csv`,
        },
      };
    }
    log(ctx, { action: `Generated ${report.title}`, entity: 'REPORT', entityId: kind, details: `${rows.length} rows exported to view` });
    return { title: report.title, headers: report.headers, rows, count: rows.length, note: 'Report generated from live account data.' };
  }, SUPPORT);

  /* ---------------- audit logs ---------------- */
  router.get('/api/admin/audit', (ctx) => {
    const q = ctx.query;
    const { page, size, offset } = pageParams(q);
    const where = [];
    const args = [];
    if (q.search) {
      where.push('(admin_name LIKE ? OR action LIKE ? OR entity LIKE ? OR details LIKE ? OR customer_ref LIKE ?)');
      const like = `%${q.search}%`; args.push(like, like, like, like, like);
    }
    if (q.admin && q.admin !== 'ALL') { where.push('admin_name = ?'); args.push(q.admin); }
    if (q.result && q.result !== 'ALL') { where.push('result = ?'); args.push(q.result); }
    const sql = `FROM audit_logs ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`;
    const total = db.prepare(`SELECT COUNT(*) c ${sql}`).get(...args).c;
    const rows = db.prepare(`SELECT * ${sql} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...args, size, offset);
    return {
      total, page, size,
      admins: db.prepare('SELECT DISTINCT admin_name FROM audit_logs ORDER BY admin_name').all().map((r) => r.admin_name),
      items: rows.map((a) => ({ ...a, created_fmt: fmtDateTime(a.created_at) })),
      note: 'Audit logs are append-only in this UI — they cannot be deleted from the panel.',
    };
  }, SUPPORT);

  /* ---------------- system settings ---------------- */
  const SETTING_KEYS = [
    'app_name', 'app_subtitle', 'currency', 'currency_symbol', 'demo_banner', 'maintenance_mode',
    'splash_foot', 'topbar_name',
    'upi_enabled', 'billpay_enabled', 'recharge_enabled', 'loans_enabled', 'rewards_enabled', 'offers_enabled',
    'min_balance', 'per_txn_limit', 'daily_limit', 'upi_per_txn_limit', 'beneficiary_limit',
    ...RAIL_SETTING_KEYS,
    'support_phone', 'support_email',
  ];

  router.get('/api/admin/settings', () => {
    const rows = db.prepare('SELECT * FROM settings ORDER BY key').all();
    // A database seeded before the rails existed has no imps_min_limit row: show the
    // rail defaults the API already enforces rather than six empty boxes, and let the
    // first save write them for real.
    const have = new Set(rows.map((r) => r.key));
    for (const key of RAIL_SETTING_KEYS) {
      if (have.has(key)) continue;
      const rail = key.slice(0, 4).toUpperCase();
      rows.push({
        key, value: String(RAIL_DEFAULTS[rail][key.includes('_min_') ? 'min' : 'max']),
        updated_at: null, updated_by: null,
      });
    }
    rows.sort((a, b) => (a.key < b.key ? -1 : 1));
    return {
      items: rows.map((r) => ({ ...r, updated_fmt: r.updated_at ? fmtDateTime(r.updated_at) : 'default' })),
      keys: SETTING_KEYS,
      toggles: ['maintenance_mode', 'upi_enabled', 'billpay_enabled', 'recharge_enabled', 'loans_enabled', 'rewards_enabled', 'offers_enabled'],
    };
  }, { roles: ['SUPER_ADMIN', 'ADMIN'] });

  router.put('/api/admin/settings', (ctx) => {
    const b = ctx.body || {};
    const changed = [];
    for (const [key, value] of Object.entries(b)) {
      if (!SETTING_KEYS.includes(key)) throw new HttpError(400, `Unknown setting: ${key}`);
      const v = String(value);
      if (['per_txn_limit', 'daily_limit', 'upi_per_txn_limit', 'min_balance', 'beneficiary_limit', ...RAIL_SETTING_KEYS].includes(key)) {
        if (!(Number(v) >= 0)) throw new HttpError(400, `${key} must be a positive number`);
      }
      if (['maintenance_mode', 'upi_enabled', 'billpay_enabled', 'recharge_enabled', 'loans_enabled', 'rewards_enabled', 'offers_enabled'].includes(key)) {
        if (!['on', 'off'].includes(v)) throw new HttpError(400, `${key} must be on or off`);
      }
      db.prepare(
        `INSERT INTO settings (key, value, updated_at, updated_by) VALUES (?,?,?,?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
      ).run(key, v, nowISO(), admin(ctx).name);
      changed.push(`${key}=${v}`);
    }
    log(ctx, { action: 'Updated system settings', entity: 'SETTING', entityId: changed.length + ' keys', details: changed.join('; ') });
    return { ok: true, message: 'Settings saved — customer app picks them up immediately' };
  }, { roles: ['SUPER_ADMIN', 'ADMIN'] });

  /* ---------------- branding images (admin uploads, served from /branding) ---------------- */
  const IMG_SLOTS = ['splash_logo', 'splash_image', 'topbar_logo'];
  const IMG_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
  function sniffImage(buf, mime) {
    if (mime === 'image/png') return buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    if (mime === 'image/jpeg') return buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    if (mime === 'image/gif') return buf.slice(0, 6).toString('ascii').startsWith('GIF8');
    if (mime === 'image/webp') return buf.length > 12 && buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP';
    return false;
  }
  function setSetting(key, value, who) {
    db.prepare(
      `INSERT INTO settings (key, value, updated_at, updated_by) VALUES (?,?,?,?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
    ).run(key, value, nowISO(), who);
  }

  router.post('/api/admin/branding/image', (ctx) => {
    const b = ctx.body || {};
    const slot = String(b.slot || '');
    if (!IMG_SLOTS.includes(slot)) throw new HttpError(400, 'Unknown image slot');
    const who = admin(ctx).name;

    if (b.clear) {
      for (const ext of ['png', 'jpg', 'webp', 'gif']) {
        try { fs.rmSync(path.join(BRANDING_DIR, `${slot}.${ext}`), { force: true }); } catch { /* noop */ }
      }
      setSetting(slot, '', who);
      log(ctx, { action: 'Removed branding image', entity: 'SETTING', entityId: slot, details: `${slot} cleared` });
      return { ok: true, message: 'Image removed — live now', url: '' };
    }

    const mime = String(b.mime || '');
    if (!IMG_EXT[mime]) throw new HttpError(400, 'Only PNG, JPEG, WebP or GIF images are allowed');
    const data = String(b.data || '');
    if (!data || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new HttpError(400, 'Image data is not valid base64');
    const buf = Buffer.from(data, 'base64');
    if (!buf.length) throw new HttpError(400, 'Image is empty');
    if (buf.length > 2.5 * 1024 * 1024) throw new HttpError(400, 'Image must be 2.5 MB or smaller');
    if (!sniffImage(buf, mime)) throw new HttpError(400, 'File content does not match the declared image type');

    fs.mkdirSync(BRANDING_DIR, { recursive: true });
    const name = `${slot}.${IMG_EXT[mime]}`;
    fs.writeFileSync(path.join(BRANDING_DIR, name), buf);
    const url = `/branding/${name}?v=${Date.now()}`;
    setSetting(slot, url, who);
    log(ctx, {
      action: 'Uploaded branding image', entity: 'SETTING', entityId: slot,
      details: `${slot} <- ${buf.length} bytes (${mime})`,
    });
    return { ok: true, message: 'Image uploaded — live now', url };
  }, MANAGER);

  /* ---------------- admin users (SUPER_ADMIN only) ---------------- */
  router.get('/api/admin/admin-users', () => ({
    items: db.prepare('SELECT id, name, email, role, status, created_at, last_login_at FROM admin_users ORDER BY id').all()
      .map((a) => ({ ...a, created_fmt: fmtDate(a.created_at), last_login_fmt: a.last_login_at ? fmtDateTime(a.last_login_at) : 'Never' })),
    roles: ['SUPER_ADMIN', 'ADMIN', 'SUPPORT_ADMIN'],
  }), SUPER_ADMIN_ONLY);

  router.post('/api/admin/admin-users', (ctx) => {
    const b = ctx.body || {};
    if (!b.name || !b.email || !b.password) throw new HttpError(400, 'Name, email and password are required');
    if (!['SUPER_ADMIN', 'ADMIN', 'SUPPORT_ADMIN'].includes(b.role)) throw new HttpError(400, 'Invalid role');
    const email = String(b.email).trim().toLowerCase();
    if (db.prepare('SELECT 1 FROM admin_users WHERE email = ?').get(email)) throw new HttpError(409, 'Admin email already exists');
    const { hash, salt } = hashSecret(b.password);
    const id = Number(db.prepare(
      'INSERT INTO admin_users (name, email, password_hash, salt, role, status, created_at) VALUES (?,?,?,?,?,?,?)'
    ).run(String(b.name), email, hash, salt, b.role, 'ACTIVE', nowISO()).lastInsertRowid);
    log(ctx, { action: 'Created admin user', entity: 'ADMIN', entityId: id, details: `${email} as ${b.role}` });
    return { ok: true, message: 'Admin user created', id };
  }, SUPER_ADMIN_ONLY);

  router.patch('/api/admin/admin-users/:id', (ctx) => {
    const a = db.prepare('SELECT * FROM admin_users WHERE id = ?').get(Number(ctx.params.id));
    if (!a) throw new HttpError(404, 'Admin not found');
    const me2 = admin(ctx);
    const b = ctx.body || {};
    if (a.id === me2.id && (b.status === 'DISABLED' || (b.role && b.role !== 'SUPER_ADMIN'))) {
      throw new HttpError(400, 'You cannot demote or disable your own account');
    }
    const parts = [];
    if (b.role) {
      if (!['SUPER_ADMIN', 'ADMIN', 'SUPPORT_ADMIN'].includes(b.role)) throw new HttpError(400, 'Invalid role');
      db.prepare('UPDATE admin_users SET role = ? WHERE id = ?').run(b.role, a.id);
      destroyAllSessions('ADMIN', a.id);
      parts.push(`role → ${b.role}`);
    }
    if (b.status) {
      if (!['ACTIVE', 'DISABLED'].includes(b.status)) throw new HttpError(400, 'Invalid status');
      db.prepare('UPDATE admin_users SET status = ? WHERE id = ?').run(b.status, a.id);
      if (b.status === 'DISABLED') destroyAllSessions('ADMIN', a.id);
      parts.push(`status → ${b.status}`);
    }
    if (b.password) {
      if (String(b.password).length < 8) throw new HttpError(400, 'Password must be at least 8 characters');
      const { hash, salt } = hashSecret(b.password);
      db.prepare('UPDATE admin_users SET password_hash = ?, salt = ? WHERE id = ?').run(hash, salt, a.id);
      destroyAllSessions('ADMIN', a.id);
      parts.push('password reset');
    }
    if (!parts.length) throw new HttpError(400, 'Nothing to update');
    log(ctx, { action: 'Updated admin user', entity: 'ADMIN', entityId: a.id, details: `${a.email}: ${parts.join(', ')}` });
    return { ok: true, message: 'Admin user updated' };
  }, SUPER_ADMIN_ONLY);

  router.get('/api/admin/admin-users/:id/activity', (ctx) => {
    const a = db.prepare('SELECT * FROM admin_users WHERE id = ?').get(Number(ctx.params.id));
    if (!a) throw new HttpError(404, 'Admin not found');
    return {
      admin: { id: a.id, name: a.name, email: a.email, role: a.role, status: a.status },
      items: db.prepare('SELECT * FROM audit_logs WHERE admin_id = ? ORDER BY id DESC LIMIT 50').all(a.id)
        .map((l) => ({ ...l, created_fmt: fmtDateTime(l.created_at) })),
      sessions: db.prepare("SELECT COUNT(*) c FROM sessions WHERE subject_kind='ADMIN' AND subject_id=?").get(a.id).c,
    };
  }, SUPER_ADMIN_ONLY);
}
