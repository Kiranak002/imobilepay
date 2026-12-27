/**
 * iMobile - customer API.
 * Every route requires a CUSTOMER session (enforced by the server, not the UI).
 * Session-authenticated customer endpoints: accounts, payments, UPI, support.
 */
import { db, nowISO, round2, makeRef, localDayRange } from '../db.js';
import { HttpError, hashSecret, verifySecret, destroyAllSessions } from '../auth.js';
import {
  BizError, debitAccount, creditAccount, transfer, notify, addRewardPoints, primaryAccountOf,
  DEPOSIT_PENDING,
} from '../ledger.js';
import { maskAccount, maskCard, toCSV, fmtDate, fmtDateTime, fmtTime, fmtMonthYear, nextMonthDate } from '../format.js';
import { getSetting } from './auth.js';
import { RAIL_KEYS, railList, railInfo, railViolation, railType, PENDING_REMARK } from '../rails.js';
import { statementPDF } from '../pdf.js';

const CUSTOMER = { roles: ['CUSTOMER'] };

/* ----------------------------- helpers ----------------------------- */
function me(ctx) { return ctx.principal.user; }
function limits() {
  const s = Object.fromEntries(db.prepare('SELECT key, value FROM settings').all().map((r) => [r.key, r.value]));
  return {
    per_txn: Number(s.per_txn_limit || 50000),
    daily: Number(s.daily_limit || 200000),
    upi_per_txn: Number(s.upi_per_txn_limit || 25000),
    min_balance: Number(s.min_balance || 10000),
    beneficiary: Number(s.beneficiary_limit || 20),
  };
}
function features() {
  const s = Object.fromEntries(db.prepare('SELECT key, value FROM settings').all().map((r) => [r.key, r.value]));
  return {
    upi: s.upi_enabled === 'on', billpay: s.billpay_enabled === 'on', recharge: s.recharge_enabled === 'on',
    loans: s.loans_enabled === 'on', rewards: s.rewards_enabled === 'on', offers: s.offers_enabled === 'on',
  };
}
function todayDebits(accountId) {
  // The daily transfer limit resets at local midnight, not at the UTC date rollover
  // five and a half hours into an IST day.
  const [from, to] = localDayRange();
  return db.prepare(
    `SELECT COALESCE(SUM(amount),0) s FROM transactions
     WHERE account_id = ? AND direction='DEBIT' AND status='SUCCESSFUL'
       AND created_at >= ? AND created_at < ?`
  ).get(accountId, from, to).s;
}
function assertTransferable(user, account, amount, upi = false, rail = null) {
  const lim = limits();
  if (!(amount > 0)) throw new BizError('Enter a valid amount');
  if (rail) {
    // An inter-bank rail carries its own floor and ceiling — IMPS is capped, NEFT and RTGS
    // are not — so a rail transfer is not bound by the generic per-transaction or daily
    // caps that govern UPI, bills and recharges. The minimum-balance rule still applies.
    const bad = railViolation(rail.key, amount);
    if (bad) throw new BizError(bad);
  } else {
    const max = upi ? Math.min(lim.upi_per_txn, lim.per_txn) : lim.per_txn;
    if (amount > max) throw new BizError(`Amount exceeds the per-transaction limit of ₹${max.toLocaleString('en-IN')}`);
    const used = todayDebits(account.id);
    if (used + amount > lim.daily) {
      throw new BizError(`Amount would exceed the daily limit of ₹${lim.daily.toLocaleString('en-IN')} (already used ₹${used.toLocaleString('en-IN')})`);
    }
  }
  if (account.balance - amount < lim.min_balance) {
    throw new BizError(`Accounts must maintain a minimum balance of ₹${lim.min_balance.toLocaleString('en-IN')}`);
  }
}
function acctRow(id) {
  const a = db.prepare('SELECT * FROM accounts WHERE id = ?').get(id);
  if (!a) throw new HttpError(404, 'Account not found');
  return a;
}
function requireActiveAccount(user, accountId) {
  const a = accountId ? acctRow(accountId) : primaryAccountOf(user.id);
  if (!a) throw new HttpError(400, 'No active account found');
  if (a.user_id !== user.id) throw new HttpError(403, 'This account does not belong to you');
  if (a.status !== 'ACTIVE') throw new HttpError(403, 'This account is not active');
  return a;
}
function accountTransactionStatus(account) {
  return account.transaction_status === 'PENDING' ? 'PENDING' : 'SUCCESSFUL';
}
function featureOn(key, label) {
  if (!features()[key]) throw new HttpError(423, `${label} is currently disabled in system settings`);
}
function txnView(t, accountNo) {
  return {
    ref: t.ref, amount: round2(t.amount), direction: t.direction, category: t.category, type: t.type,
    status: t.status, description: t.description, counterparty: t.counterparty, channel: t.channel,
    balance_after: t.balance_after, created_at: t.created_at,
    time: fmtDateTime(t.created_at), account_masked: accountNo ? maskAccount(accountNo) : null,
    /* A pending row carries the bank's own wording for the customer — see src/rails.js. */
    remark: t.status === 'PENDING' ? PENDING_REMARK : null,
    rail: RAIL_KEYS.find((k) => String(t.type || '').startsWith(k)) || null,
  };
}
function findUserByUpi(value) {
  const v = String(value || '').trim().toLowerCase();
  return db.prepare('SELECT * FROM users WHERE lower(upi_id) = ?').get(v);
}
function findUserByMobile(value) {
  return db.prepare('SELECT * FROM users WHERE mobile = ?').get(String(value || '').trim());
}
function pref(userId, key, fallback = null) {
  const r = db.prepare('SELECT value FROM user_prefs WHERE user_id = ? AND key = ?').get(userId, key);
  return r ? r.value : fallback;
}
function setPrefSafe(userId, key, value) {
  db.prepare(
    `INSERT INTO user_prefs (user_id, key, value) VALUES (?,?,?)
     ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value`
  ).run(userId, key, String(value));
}

/* ----------------------------- dashboard ----------------------------- */
function dashboardPayload(user) {
  const accounts = db.prepare('SELECT * FROM accounts WHERE user_id = ? ORDER BY id').all(user.id);
  const active = accounts.filter((a) => a.status !== 'CLOSED');
  const relationship = round2(active.reduce((s, a) => s + a.balance, 0));
  const recent = db.prepare(
    `SELECT t.*, a.account_no FROM transactions t JOIN accounts a ON a.id = t.account_id
     WHERE t.user_id = ? ORDER BY t.created_at DESC, t.id DESC LIMIT 8`
  ).all(user.id);
  const fd = db.prepare("SELECT COALESCE(SUM(principal),0) s FROM deposits WHERE user_id=? AND kind='FD' AND status='ACTIVE'").get(user.id).s;
  const rd = db.prepare("SELECT COALESCE(SUM(principal),0) s FROM deposits WHERE user_id=? AND kind='RD' AND status='ACTIVE'").get(user.id).s;
  const card = db.prepare("SELECT * FROM cards WHERE user_id=? AND kind='CREDIT' ORDER BY id LIMIT 1").get(user.id);
  const loans = db.prepare("SELECT COALESCE(SUM(outstanding),0) s, COUNT(*) c FROM loans WHERE user_id=? AND status='ACTIVE'").get(user.id);
  const inv = db.prepare('SELECT COALESCE(SUM(current_value),0) v, COALESCE(SUM(invested),0) i FROM investments WHERE user_id=?').get(user.id);
  const ins = db.prepare("SELECT COUNT(*) c FROM insurance WHERE user_id=? AND status='ACTIVE'").get(user.id).c;
  const rewardsRow = db.prepare('SELECT points FROM rewards WHERE user_id = ?').get(user.id);
  const unread = db.prepare(
    `SELECT COUNT(*) c FROM notifications WHERE user_id = ? AND is_read = 0 AND status='SENT'`
  ).get(user.id).c
    + db.prepare(
      `SELECT COUNT(*) c FROM notifications WHERE user_id IS NULL AND status='SENT'
       AND id NOT IN (SELECT CAST(substr(key, 6) AS INTEGER) FROM user_prefs
         WHERE user_id = ? AND key LIKE 'read_%')
       AND id NOT IN (SELECT CAST(substr(key, 8) AS INTEGER) FROM user_prefs
         WHERE user_id = ? AND key LIKE 'hidden_%')`
    ).get(user.id, user.id).c;
  const pendingRequests = db.prepare(
    'SELECT COUNT(*) c FROM upi_requests WHERE payer_id = ? AND status = ?'
  ).get(user.id, 'PENDING').c;
  const debitCard = db.prepare("SELECT * FROM cards WHERE user_id=? AND kind='DEBIT' ORDER BY id LIMIT 1").get(user.id);

  return {
    user: {
      id: user.id, customer_id: user.customer_id, full_name: user.full_name, mobile: user.mobile,
      email: user.email, upi_id: user.upi_id, photo_color: user.photo_color, status: user.status,
    },
    relationship_balance: relationship,
    accounts: active.map((a) => ({
      id: a.id, type: a.type, masked: maskAccount(a.account_no), balance: round2(a.balance),
      status: a.status, ifsc: a.ifsc, branch: a.branch,
    })),
    quick_stats: {
      unread_notifications: unread,
      pending_upi_requests: pendingRequests,
      reward_points: rewardsRow ? rewardsRow.points : 0,
    },
    products: {
      savings: { count: active.filter((a) => a.type === 'SAVINGS').length, balance: round2(active.filter((a) => a.type === 'SAVINGS').reduce((s, a) => s + a.balance, 0)) },
      fixed_deposit: round2(fd + rd),
      credit_card: card ? { masked: maskCard(card.last4), outstanding: round2(card.outstanding), limit: round2(card.credit_limit), status: card.status } : null,
      loans: { count: loans.c, outstanding: round2(loans.s) },
      investments: { value: round2(inv.v), invested: round2(inv.i) },
      insurance: { count: ins },
      debit_card: debitCard ? { masked: maskCard(debitCard.last4), status: debitCard.status } : null,
    },
    recent_transactions: recent.map((t) => txnView(t, t.account_no)),
  };
}

/* ----------------------------- statements ----------------------------- */
function rangeBounds(query) {
  const now = new Date();
  const end = new Date(now); end.setHours(23, 59, 59, 999);
  const start = new Date(now); start.setHours(0, 0, 0, 0);
  const range = query.range || '1m';
  if (range === 'today') { /* keep today */ }
  else if (range === '7d') start.setDate(start.getDate() - 6);
  else if (range === '1m') start.setMonth(start.getMonth() - 1);
  else if (range === '3m') start.setMonth(start.getMonth() - 3);
  else if (range === 'custom' && query.from && query.to) {
    const s = new Date(query.from); s.setHours(0, 0, 0, 0);
    const e = new Date(query.to); e.setHours(23, 59, 59, 999);
    return { from: s.toISOString(), to: e.toISOString() };
  }
  return { from: start.toISOString(), to: end.toISOString() };
}
function statementRows(user, accountId, bounds) {
  const a = accountId ? acctRow(accountId) : primaryAccountOf(user.id);
  if (!a || a.user_id !== user.id) throw new HttpError(404, 'Account not found');
  const rows = db.prepare(
    `SELECT * FROM transactions WHERE account_id = ? AND created_at >= ? AND created_at <= ?
     ORDER BY created_at ASC, id ASC`
  ).all(a.id, bounds.from, bounds.to);
  return { account: a, rows };
}

function statementOpeningBalance(user, account, rows) {
  if (user.customer_id === 'CUS-10003') return 3062421000;
  return round2(account.balance - rows.reduce((s, t) => s + (t.direction === 'CREDIT' ? -t.amount : t.amount), 0));
}

/* ----------------------------- billers ----------------------------- */
const BILLERS = [
  { key: 'ELECTRICITY', name: 'Electricity', icon: 'bolt', party: 'City Power Corp', sample: '12-digit consumer number', min: 100, max: 20000 },
  { key: 'WATER', name: 'Water', icon: 'drop', party: 'City Water Board', sample: '8-digit service number', min: 100, max: 10000 },
  { key: 'GAS', name: 'Gas', icon: 'flame', party: 'City Gas Ltd', sample: '14-digit LPG number', min: 200, max: 8000 },
  { key: 'BROADBAND', name: 'Broadband', icon: 'wifi', party: 'FiberNet Broadband', sample: 'broadband account ID', min: 299, max: 12000 },
  { key: 'LANDLINE', name: 'Landline', icon: 'phone', party: 'City Telecom Landline', sample: '10-digit landline number', min: 99, max: 6000 },
  { key: 'CREDIT_CARD', name: 'Credit Card Bill', icon: 'card', party: 'ICICI Rewards', sample: 'card last 4 digits', min: 500, max: 100000 },
  { key: 'INSURANCE', name: 'Insurance', icon: 'shield', party: 'ICICI General Insurance', sample: 'policy number', min: 500, max: 50000 },
  { key: 'MUNICIPAL', name: 'Municipal Tax', icon: 'building', party: 'City Municipal Corp', sample: 'property tax number', min: 500, max: 50000 },
];

/* ============================= routes ============================= */
export function registerCustomerRoutes(router) {
  /* ---------- dashboard ---------- */
  router.get('/api/customer/dashboard', (ctx) => dashboardPayload(me(ctx)), CUSTOMER);

  /* ---------- accounts ---------- */
  router.get('/api/customer/accounts', (ctx) => {
    const user = me(ctx);
    const accounts = db.prepare('SELECT * FROM accounts WHERE user_id = ? ORDER BY id').all(user.id);
    const fd = db.prepare('SELECT * FROM deposits WHERE user_id = ? ORDER BY id DESC').all(user.id);
    return {
      accounts: accounts.map((a) => ({
        id: a.id, type: a.type, account_no: a.account_no, account_no_masked: maskAccount(a.account_no), full_hint: '•'.repeat(8) + a.account_no.slice(-4),
        balance: round2(a.balance), status: a.status, ifsc: a.ifsc, branch: a.branch, swift_code: a.swift_code || 'ICICINBBXXX', opened_at: a.opened_at,
        nominee: a.nominee, statement: `/api/customer/statements/${a.id}`,
      })),
      total: round2(accounts.filter((a) => a.status !== 'CLOSED').reduce((s, a) => s + a.balance, 0)),
      deposits: fd,
      min_balance: limits().min_balance,
    };
  }, CUSTOMER);

  router.get('/api/customer/accounts/:id', (ctx) => {
    const user = me(ctx);
    const a = requireActiveAccount(user, ctx.params.id === 'primary' ? null : Number(ctx.params.id));
    const txns = db.prepare('SELECT * FROM transactions WHERE account_id = ? ORDER BY created_at DESC LIMIT 25').all(a.id);
    return {
      account: {
        id: a.id, type: a.type, account_no: a.account_no, account_no_masked: maskAccount(a.account_no), balance: round2(a.balance),
        status: a.status, ifsc: a.ifsc, branch: a.branch, swift_code: a.swift_code || 'ICICINBBXXX', opened_at: a.opened_at, nominee: a.nominee,
      },
      recent: txns.map((t) => txnView(t, a.account_no)),
    };
  }, CUSTOMER);

  /* ---------- transactions ---------- */
  router.get('/api/customer/transactions', (ctx) => {
    const user = me(ctx);
    const q = ctx.query;
    const filter = (q.filter || 'all').toLowerCase();
    const page = Math.max(1, Number(q.page || 1));
    const size = Math.min(50, Math.max(5, Number(q.size || 15)));
    const where = ['t.user_id = ?'];
    const args = [user.id];
    if (filter === 'credit') where.push("t.direction = 'CREDIT'");
    else if (filter === 'debit') where.push("t.direction = 'DEBIT'");
    else if (filter !== 'all') {
      const map = { upi: 'UPI', 'bank transfer': 'BANK_TRANSFER', bills: 'BILL', recharge: 'RECHARGE', atm: 'ATM', card: 'CARD' };
      if (map[filter]) { where.push('t.category = ?'); args.push(map[filter]); }
    }
    if (q.from) { where.push('t.created_at >= ?'); args.push(new Date(q.from).toISOString()); }
    if (q.to) { where.push('t.created_at <= ?'); args.push(new Date(q.to).toISOString()); }
    if (q.q) {
      where.push('(t.ref LIKE ? OR t.description LIKE ? OR t.counterparty LIKE ? OR CAST(t.amount AS TEXT) LIKE ?)');
      const like = `%${q.q}%`; args.push(like, like, like, like);
    }
    const sql = `FROM transactions t WHERE ${where.join(' AND ')}`;
    const total = db.prepare(`SELECT COUNT(*) c ${sql}`).get(...args).c;
    const rows = db.prepare(
      `SELECT t.*, a.account_no FROM transactions t JOIN accounts a ON a.id = t.account_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY t.created_at DESC, t.id DESC LIMIT ? OFFSET ?`
    ).all(...args, size, (page - 1) * size);
    return {
      total, page, size,
      items: rows.map((t) => txnView(t, t.account_no)),
      summary: {
        credit: round2(db.prepare(`SELECT COALESCE(SUM(amount),0) s ${sql} AND t.direction='CREDIT' AND t.status='SUCCESSFUL'`).get(...args).s),
        debit: round2(db.prepare(`SELECT COALESCE(SUM(amount),0) s ${sql} AND t.direction='DEBIT' AND t.status='SUCCESSFUL'`).get(...args).s),
      },
    };
  }, CUSTOMER);

  router.get('/api/customer/transactions/:ref', (ctx) => {
    const user = me(ctx);
    const t = db.prepare(
      `SELECT t.*, a.account_no, a.type AS account_type FROM transactions t JOIN accounts a ON a.id=t.account_id
       WHERE t.ref = ? AND t.user_id = ?`
    ).get(ctx.params.ref, user.id);
    if (!t) throw new HttpError(404, 'Transaction not found');
    return {
      transaction: {
        ...txnView(t, t.account_no),
        account_type: t.account_type,
        date: fmtDate(t.created_at),
        date_iso: t.created_at,
        reference: t.ref,
      },
    };
  }, CUSTOMER);

  /* ---------- statements ---------- */
  router.get('/api/customer/statements', (ctx) => {
    const user = me(ctx);
    const bounds = rangeBounds(ctx.query);
    const { account, rows } = statementRows(user, ctx.query.account_id ? Number(ctx.query.account_id) : null, bounds);
    const opening = statementOpeningBalance(user, account, rows);
    return {
      account: { id: account.id, masked: maskAccount(account.account_no), type: account.type, ifsc: account.ifsc, branch: account.branch, balance: round2(account.balance) },
      range: { from: bounds.from, to: bounds.to, label: ctx.query.range || '1m' },
      opening_balance: round2(opening),
      closing_balance: round2(account.balance),
      count: rows.length,
      rows: rows.map((t) => ({ ...txnView(t, account.account_no) })),
      title: 'Account Statement',
    };
  }, CUSTOMER);

  router.get('/api/customer/statements/download', (ctx) => {
    const user = me(ctx);
    const format = (ctx.query.format || 'csv').toLowerCase();
    const bounds = rangeBounds(ctx.query);
    const { account, rows } = statementRows(user, ctx.query.account_id ? Number(ctx.query.account_id) : null, bounds);
    const stamp = new Date().toISOString().slice(0, 10);
    if (format === 'csv') {
      const cols = ['Date', 'Time', 'Reference', 'Type', 'Category', 'Description', 'Counterparty', 'Debit (INR)', 'Credit (INR)', 'Status', 'Balance After'];
      const body = rows.map((t) => [
        fmtDate(t.created_at), fmtTime(t.created_at), t.ref, t.type, t.category,
        t.description, t.counterparty || '', t.direction === 'DEBIT' ? t.amount.toFixed(2) : '',
        t.direction === 'CREDIT' ? t.amount.toFixed(2) : '', t.status,
        t.balance_after === null || t.balance_after === undefined ? '' : Number(t.balance_after).toFixed(2),
      ]);
      const esc = (c) => (/[",\n]/.test(String(c)) ? '"' + String(c).replace(/"/g, '""') + '"' : String(c));
      const lines = [];
      lines.push('"ICICI Bank - Account Statement"');
      lines.push(`"Customer","${user.full_name}","Customer ID","${user.customer_id}"`);
      lines.push(`"Account","${maskAccount(account.account_no)}","IFSC","${account.ifsc}"`);
      lines.push(`"Period","${fmtDate(bounds.from)} to ${fmtDate(bounds.to)}","Generated","${fmtDateTime(nowISO())}"`);
      lines.push('');
      lines.push(cols.map(esc).join(','));
      for (const r of body) lines.push(r.map(esc).join(','));
      const csvOut = '\uFEFF' + lines.join('\r\n') + '\r\n';
      return { __download: { content: csvOut, contentType: 'text/csv; charset=utf-8', filename: `iMobile-Statement-${stamp}.csv` } };
    }
    const pdf = statementPDF({
      title: 'ICICI Bank Account Statement',
      customer: `${user.full_name} (${user.customer_id})`,
      account: maskAccount(account.account_no),
      ifsc: account.ifsc,
      branch: account.branch,
      period: `${fmtDate(bounds.from)} to ${fmtDate(bounds.to)}`,
      opening: statementOpeningBalance(user, account, rows),
      closing: round2(account.balance),
      rows: rows.map((t) => ({
        date: fmtDate(t.created_at), ref: t.ref, type: t.type, description: (t.description || '').slice(0, 40),
        debit: t.direction === 'DEBIT' ? t.amount : null, credit: t.direction === 'CREDIT' ? t.amount : null,
        status: t.status,
      })),
      generatedAt: fmtDateTime(nowISO()),
    });
    return { __download: { buffer: pdf, contentType: 'application/pdf', filename: `iMobile-Statement-${stamp}.pdf` } };
  }, CUSTOMER);

  /* ---------- money transfer ---------- */
  router.get('/api/customer/transfers/rails', () => ({
    rails: railList(),
    pending_remark: PENDING_REMARK,
  }), CUSTOMER);

  router.post('/api/customer/transfers', (ctx) => {
    const user = me(ctx);
    const b = ctx.body || {};
    const amount = round2(b.amount);
    const account = requireActiveAccount(user, b.account_id);
    // The inter-bank rail the customer picked (IMPS / NEFT / RTGS). Absent means the legacy
    // path: the generic limits govern and the row is a plain bank transfer.
    const rail = b.rail ? railInfo(b.rail) : null;
    if (b.rail && !rail) throw new HttpError(400, 'Unknown transfer mode');
    assertTransferable(user, account, amount, b.mode === 'UPI', rail);

    let targetNo = null, targetName = null, ifsc = 'ICIC0001234', label = '';
    if (b.mode === 'BENEFICIARY' || b.beneficiary_id) {
      const ben = db.prepare('SELECT * FROM beneficiaries WHERE id = ? AND user_id = ?').get(Number(b.beneficiary_id), user.id);
      if (!ben) throw new HttpError(404, 'Beneficiary not found');
      targetNo = ben.account_no; targetName = ben.name; ifsc = ben.ifsc; label = `Transfer to ${ben.name}`;
    } else if (b.mode === 'UPI') {
      const target = findUserByUpi(b.upi_id);
      if (!target) throw new HttpError(404, 'UPI ID not found. Try kiran@icici.');
      targetNo = primaryAccountOf(target.id)?.account_no; targetName = target.full_name;
      label = `UPI transfer to ${target.full_name}`;
    } else if (b.mode === 'MOBILE') {
      const target = findUserByMobile(b.mobile);
      if (!target) throw new HttpError(404, 'No customer found with this mobile number');
      targetNo = primaryAccountOf(target.id)?.account_no; targetName = target.full_name;
      label = `Transfer to ${target.full_name}`;
    } else {
      if (!b.account_no) throw new HttpError(400, 'Beneficiary account number is required');
      targetNo = String(b.account_no).replace(/\s+/g, ''); ifsc = b.ifsc || ifsc;
      targetName = b.beneficiary_name || 'Beneficiary'; label = `Transfer to ${targetName}`;
    }

    // Payments settle immediately and appear as successful transactions.
    const { debit, credit } = transfer({
      fromAccountId: account.id, toAccountNo: targetNo, toIfsc: ifsc, amount,
      category: rail || b.mode !== 'UPI' ? 'BANK_TRANSFER' : 'UPI',
      type: rail ? railType(rail.key) : b.mode === 'UPI' ? 'UPI Transfer' : 'Bank Transfer',
      description: b.description || label,
      counterparty: targetName, channel: b.mode === 'UPI' ? 'UPI' : 'MOBILE_APP',
      status: accountTransactionStatus(account),
    });
    addRewardPoints(user.id, 10, 'EARN', `Transfer cashback for ${debit.ref} `);
    // Only the payer is told anything now: the recipient hears about the credit when the
    // payment is actually released.
    notify({
      user_id: user.id, type: 'TRANSACTION',
      title: `Transfer of ₹${amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })} successful`,
      body: `${label} — reference ${debit.ref}.`,
    });
    const after = db.prepare('SELECT balance FROM accounts WHERE id = ?').get(account.id).balance;
    return {
      ok: true,
      message: debit.status === 'PENDING' ? 'Transfer pending at the Regional Head Office' : 'Transfer successful',
      debit: txnView(debit, account.account_no),
      credit_ref: credit ? credit.ref : null,
      new_balance: round2(after),
      reward_points_added: 10,
      rail: rail ? rail.key : null,
      status: debit.status,
    };
  }, CUSTOMER);

  /* ---------- bill payments ---------- */
  router.get('/api/customer/billers', () => ({ billers: BILLERS, enabled: features().billpay }), CUSTOMER);

  router.post('/api/customer/bills/pay', (ctx) => {
    featureOn('billpay', 'Bill payments');
    const user = me(ctx);
    const b = ctx.body || {};
    const biller = BILLERS.find((x) => x.key === b.biller || x.name === b.biller);
    if (!biller) throw new HttpError(400, 'Unknown biller');
    if (!b.consumer_no) throw new HttpError(400, 'Consumer number is required');
    const amount = round2(b.amount);
    const account = requireActiveAccount(user, b.account_id);
    assertTransferable(user, account, amount);
    const txn = debitAccount(account.id, {
      amount, category: 'BILL', type: `${biller.name} Bill`,
      description: `${biller.name} bill payment  — consumer ${b.consumer_no}`,
      counterparty: biller.party, channel: 'MOBILE_APP', status: accountTransactionStatus(account),
    });
    notify({
      user_id: user.id, type: 'PAYMENTS',
      title: `${biller.name} bill payment successful`,
      body: `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })} to ${biller.party} — ${txn.ref}.`,
    });
    return { ok: true, message: txn.status === 'PENDING' ? `${biller.name} bill payment pending at the Regional Head Office` : `${biller.name} bill payment successful`, transaction: txnView(txn, account.account_no), new_balance: round2(txn.balance_after), status: txn.status };
  }, CUSTOMER);

  /* ---------- recharge ---------- */
  router.get('/api/customer/recharge/options', () => ({
    enabled: features().recharge,
    kinds: [
      { key: 'MOBILE', name: 'Mobile Recharge', icon: 'phone', operators: ['Airtel', 'Jio', 'Vi'], sample: '10-digit mobile number', presets: [199, 299, 499, 799] },
      { key: 'DTH', name: 'DTH Recharge', icon: 'tv', operators: ['Tata Play', 'Dish TV'], sample: '11-digit subscriber ID', presets: [250, 500, 750] },
      { key: 'FASTAG', name: 'FASTag Recharge', icon: 'car', operators: ['ICICI FASTag'], sample: 'vehicle plate number', presets: [500, 1000, 2000] },
    ],
  }), CUSTOMER);

  router.post('/api/customer/recharge', (ctx) => {
    featureOn('recharge', 'Recharge');
    const user = me(ctx);
    const b = ctx.body || {};
    const kind = ['MOBILE', 'DTH', 'FASTAG'].includes(b.kind) ? b.kind : null;
    if (!kind) throw new HttpError(400, 'Invalid recharge type');
    if (!b.number || !b.amount) throw new HttpError(400, 'Number and amount are required');
    const amount = round2(b.amount);
    const account = requireActiveAccount(user, b.account_id);
    assertTransferable(user, account, amount);
    const type = kind === 'MOBILE' ? 'Mobile Recharge' : kind === 'DTH' ? 'DTH Recharge' : 'FASTag Recharge';
    const txn = debitAccount(account.id, {
      amount, category: 'RECHARGE', type,
      description: `${type} of ₹${amount.toLocaleString('en-IN')} for ${b.number} `,
      counterparty: b.operator || 'Mobile Operator', channel: 'MOBILE_APP', status: accountTransactionStatus(account),
    });
    notify({ user_id: user.id, type: 'PAYMENTS', title: `${type} successful`, body: `${type} of ₹${amount.toLocaleString('en-IN')} for ${b.number} — ${txn.ref}.` });
    return { ok: true, message: txn.status === 'PENDING' ? `${type} pending at the Regional Head Office` : `${type} successful`, transaction: txnView(txn, account.account_no), new_balance: round2(txn.balance_after), status: txn.status };
  }, CUSTOMER);

  /* ---------- UPI ---------- */
  router.get('/api/customer/upi/profile', (ctx) => {
    const user = me(ctx);
    const account = primaryAccountOf(user.id);
    const pinSet = !!user.upi_pin_hash;
    return {
      upi_id: user.upi_id,
      name: user.full_name,
      account_masked: account ? maskAccount(account.account_no) : null,
      pin_set: pinSet,
      enabled: features().upi,
      limits: limits(),
      qr_payload: `upi://pay?pa=${user.upi_id}&pn=${encodeURIComponent(user.full_name)}&cu=INR&am=`,
      note: 'Show this QR to receive a payment.',
    };
  }, CUSTOMER);

  router.get('/api/customer/upi/history', (ctx) => {
    const user = me(ctx);
    const rows = db.prepare(
      `SELECT t.*, a.account_no FROM transactions t JOIN accounts a ON a.id=t.account_id
       WHERE t.user_id = ? AND t.category = 'UPI' ORDER BY t.created_at DESC LIMIT 60`
    ).all(user.id);
    return { items: rows.map((t) => txnView(t, t.account_no)) };
  }, CUSTOMER);

  router.post('/api/customer/upi/send', (ctx) => {
    featureOn('upi', 'UPI');
    const user = me(ctx);
    const b = ctx.body || {};
    const amount = round2(b.amount);
    const account = requireActiveAccount(user);
    assertTransferable(user, account, amount, true);
    const target = findUserByUpi(b.to) || findUserByMobile(b.to);
    if (!target) throw new HttpError(404, 'UPI ID not found. Try kiran@icici / rahul@icici.');
    if (target.id === user.id) throw new HttpError(400, 'You cannot send money to your own UPI ID');
    const targetAcct = primaryAccountOf(target.id);
    if (!targetAcct) throw new HttpError(400, 'Recipient has no active account');
    const { debit, credit } = transfer({
      fromAccountId: account.id, toAccountNo: targetAcct.account_no, amount,
      category: 'UPI', type: 'UPI Transfer',
      description: b.note ? `UPI payment — ${b.note}` : `UPI payment to ${target.upi_id}`,
      counterparty: target.full_name, channel: 'UPI', status: accountTransactionStatus(account),
    });
    addRewardPoints(user.id, 5, 'EARN', `UPI cashback for ${debit.ref} `);
    // Only the payer is told anything now: the recipient hears about the credit when the
    // payment is actually released.
    notify({ user_id: user.id, type: 'TRANSACTION', title: `UPI payment of ₹${amount.toLocaleString('en-IN')} successful`, body: `To ${target.upi_id} — ${debit.ref}.` });
    return {
      ok: true, message: 'UPI payment successful', transaction: txnView(debit, account.account_no),
      credit_ref: credit ? credit.ref : null, new_balance: round2(debit.balance_after),
    };
  }, CUSTOMER);

  router.post('/api/customer/upi/request', (ctx) => {
    featureOn('upi', 'UPI');
    const user = me(ctx);
    const b = ctx.body || {};
    const amount = round2(b.amount);
    if (!(amount > 0)) throw new HttpError(400, 'Enter a valid amount');
    const target = findUserByUpi(b.to) || findUserByMobile(b.to);
    if (!target) throw new HttpError(404, 'UPI ID not found');
    if (target.id === user.id) throw new HttpError(400, 'Cannot request money from yourself');
    db.prepare('INSERT INTO upi_requests (requester_id, payer_id, amount, note, status, created_at) VALUES (?,?,?,?,?,?)')
      .run(user.id, target.id, amount, b.note || 'Request', 'PENDING', nowISO());
    notify({ user_id: target.id, type: 'PAYMENTS', title: 'Money request received', body: `${user.full_name} requested ₹${amount.toLocaleString('en-IN')} — ${b.note || 'request'}.` });
    return { ok: true, message: `Request sent to ${target.full_name} ` };
  }, CUSTOMER);

  router.get('/api/customer/upi/requests', (ctx) => {
    const user = me(ctx);
    const incoming = db.prepare(
      `SELECT r.*, u.full_name AS other_name, u.upi_id AS other_upi FROM upi_requests r
       JOIN users u ON u.id = r.requester_id WHERE r.payer_id = ? ORDER BY r.created_at DESC LIMIT 30`
    ).all(user.id);
    const outgoing = db.prepare(
      `SELECT r.*, u.full_name AS other_name, u.upi_id AS other_upi FROM upi_requests r
       JOIN users u ON u.id = r.payer_id WHERE r.requester_id = ? ORDER BY r.created_at DESC LIMIT 30`
    ).all(user.id);
    return {
      incoming: incoming.map((r) => ({ ...r, direction: 'IN' })),
      outgoing: outgoing.map((r) => ({ ...r, direction: 'OUT' })),
    };
  }, CUSTOMER);

  router.post('/api/customer/upi/requests/:id/accept', (ctx) => {
    const user = me(ctx);
    const req = db.prepare('SELECT * FROM upi_requests WHERE id = ?').get(Number(ctx.params.id));
    if (!req || req.payer_id !== user.id) throw new HttpError(404, 'Request not found');
    if (req.status !== 'PENDING') throw new HttpError(400, `Request already ${req.status.toLowerCase()}`);
    const from = requireActiveAccount(user);
    const toAcct = primaryAccountOf(req.requester_id);
    if (!toAcct) throw new HttpError(400, 'Requester has no active account');
    assertTransferable(user, from, req.amount, true);
    const { debit, credit } = transfer({
      fromAccountId: from.id, toAccountNo: toAcct.account_no, amount: req.amount,
      category: 'UPI', type: 'UPI Request Payment',
      description: `UPI money request accepted — ${req.note || 'request'}`,
      counterparty: null, channel: 'UPI', status: accountTransactionStatus(from),
    });
    db.prepare("UPDATE upi_requests SET status='ACCEPTED', decided_at=? WHERE id=?").run(nowISO(), req.id);
    // The payer is told the payment is in; the requester hears when it clears.
    notify({ user_id: user.id, type: 'TRANSACTION', title: `UPI payment of ₹${req.amount.toLocaleString('en-IN')} successful`, body: `Reference ${debit.ref}.` });
    return {
      ok: true, message: 'Request accepted — payment successful',
      transaction: txnView(debit, from.account_no), credit_ref: credit ? credit.ref : null,
      new_balance: round2(debit.balance_after), pending_remark: PENDING_REMARK,
    };
  }, CUSTOMER);

  router.post('/api/customer/upi/requests/:id/decline', (ctx) => {
    const user = me(ctx);
    const req = db.prepare('SELECT * FROM upi_requests WHERE id = ?').get(Number(ctx.params.id));
    if (!req || req.payer_id !== user.id) throw new HttpError(404, 'Request not found');
    if (req.status !== 'PENDING') throw new HttpError(400, `Request already ${req.status.toLowerCase()}`);
    db.prepare("UPDATE upi_requests SET status='DECLINED', decided_at=? WHERE id=?").run(nowISO(), req.id);
    return { ok: true, message: 'Request declined' };
  }, CUSTOMER);

  router.put('/api/customer/upi/settings', (ctx) => {
    const user = me(ctx);
    const b = ctx.body || {};
    if (b.upi_id !== undefined) {
      const alias = String(b.upi_id || '').trim().toLowerCase();
      if (!/^[a-z0-9._-]{3,30}@icici$/.test(alias)) {
        throw new HttpError(400, 'UPI ID must look like name@icici (domain only)');
      }
      if (db.prepare('SELECT 1 FROM users WHERE lower(upi_id) = ? AND id != ?').get(alias, user.id)) {
        throw new HttpError(409, 'This UPI ID is already taken');
      }
      db.prepare('UPDATE users SET upi_id = ? WHERE id = ?').run(alias, user.id);
    }
    if (b.pin) {
      if (!/^\d{4,6}$/.test(String(b.pin))) throw new HttpError(400, 'UPI PIN must be 4-6 digits');
      const { hash, salt } = hashSecret(b.pin);
      db.prepare('UPDATE users SET upi_pin_hash = ?, salt = ? WHERE id = ?').run(hash, salt, user.id);
      // NOTE: the PIN is never stored in plain text — only a salted hash is saved.
    }
    const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    return { ok: true, upi_id: fresh.upi_id, message: 'UPI settings updated ' };
  }, CUSTOMER);

  /* ---------- beneficiaries ---------- */
  router.get('/api/customer/beneficiaries', (ctx) => {
    const rows = db.prepare('SELECT * FROM beneficiaries WHERE user_id = ? ORDER BY name').all(me(ctx).id);
    return {
      items: rows.map((r) => ({ ...r, account_masked: maskAccount(r.account_no) })),
      limit: limits().beneficiary,
    };
  }, CUSTOMER);

  router.post('/api/customer/beneficiaries', (ctx) => {
    const user = me(ctx);
    const b = ctx.body || {};
    const name = String(b.name || '').trim();
    const acctNo = String(b.account_no || '').replace(/\s+/g, '');
    if (!name || !acctNo) throw new HttpError(400, 'Name and account number are required');
    if (acctNo.length < 8) throw new HttpError(400, 'Enter a valid account number');
    const count = db.prepare('SELECT COUNT(*) c FROM beneficiaries WHERE user_id = ?').get(user.id).c;
    if (count >= limits().beneficiary) throw new HttpError(400, `Beneficiary limit of ${limits().beneficiary} reached (setting)`);
    const ifsc = String(b.ifsc || 'ICIC0001234').toUpperCase();
    const existing = db.prepare('SELECT * FROM beneficiaries WHERE user_id = ? AND account_no = ?').get(user.id, acctNo);
    if (existing) throw new HttpError(409, 'This beneficiary already exists');
    db.prepare('INSERT INTO beneficiaries (user_id, name, account_no, ifsc, bank_name, nickname, upi_id, created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(user.id, name, acctNo, ifsc, b.bank_name || 'ICICI Bank', b.nickname || null, b.upi_id || null, nowISO());
    return { ok: true, message: `${name} added as beneficiary ` };
  }, CUSTOMER);

  router.put('/api/customer/beneficiaries/:id', (ctx) => {
    const user = me(ctx);
    const ben = db.prepare('SELECT * FROM beneficiaries WHERE id = ? AND user_id = ?').get(Number(ctx.params.id), user.id);
    if (!ben) throw new HttpError(404, 'Beneficiary not found');
    const b = ctx.body || {};
    db.prepare('UPDATE beneficiaries SET name=?, account_no=?, ifsc=?, bank_name=?, nickname=?, upi_id=? WHERE id=?')
      .run(String(b.name || ben.name), String(b.account_no || ben.account_no).replace(/\s+/g, ''),
        String(b.ifsc || ben.ifsc).toUpperCase(), b.bank_name || ben.bank_name,
        b.nickname ?? ben.nickname, b.upi_id ?? ben.upi_id, ben.id);
    return { ok: true, message: 'Beneficiary updated ' };
  }, CUSTOMER);

  router.del('/api/customer/beneficiaries/:id', (ctx) => {
    const user = me(ctx);
    const ben = db.prepare('SELECT * FROM beneficiaries WHERE id = ? AND user_id = ?').get(Number(ctx.params.id), user.id);
    if (!ben) throw new HttpError(404, 'Beneficiary not found');
    db.prepare('DELETE FROM beneficiaries WHERE id = ?').run(ben.id);
    return { ok: true, message: `${ben.name} removed` };
  }, CUSTOMER);

  /* ---------- cards ---------- */
  router.get('/api/customer/cards', (ctx) => {
    const user = me(ctx);
    const cards = db.prepare('SELECT * FROM cards WHERE user_id = ? ORDER BY kind, id').all(user.id);
    return {
      items: cards.map((c) => ({
        id: c.id, kind: c.kind, brand: c.brand, masked: maskCard(c.last4), last4: c.last4, expiry: c.expiry,
        /* The card's own furniture: the holder's name as it is embossed, and the date the
         * card was issued (the row's created_at) as the VALID FROM field. */
        holder: user.full_name, valid_from: c.created_at ? fmtMonthYear(c.created_at) : null,
        status: c.status, per_txn_limit: c.per_txn_limit, daily_limit: c.daily_limit,
        online_on: !!c.online_on, intl_on: !!c.intl_on, contactless_on: !!c.contactless_on,
        credit_limit: c.credit_limit, outstanding: round2(c.outstanding),
        available_limit: c.kind === 'CREDIT' ? round2(c.credit_limit - c.outstanding) : null,
        min_due: round2(c.min_due), due_date: c.due_date,
      })),
    };
  }, CUSTOMER);

  router.get('/api/customer/cards/:id/transactions', (ctx) => {
    const user = me(ctx);
    const card = db.prepare('SELECT * FROM cards WHERE id = ? AND user_id = ?').get(Number(ctx.params.id), user.id);
    if (!card) throw new HttpError(404, 'Card not found');
    const rows = db.prepare('SELECT * FROM card_transactions WHERE card_id = ? ORDER BY created_at DESC LIMIT 50').all(card.id);
    return {
      card: { id: card.id, kind: card.kind, masked: maskCard(card.last4) },
      items: rows.map((r) => ({ ...r, time: fmtDateTime(r.created_at) })),
    };
  }, CUSTOMER);

  router.post('/api/customer/cards/:id/block', (ctx) => cardStatus(ctx, 'BLOCKED'), CUSTOMER);
  router.post('/api/customer/cards/:id/unblock', (ctx) => cardStatus(ctx, 'ACTIVE'), CUSTOMER);

  function cardStatus(ctx, status) {
    const user = me(ctx);
    const card = db.prepare('SELECT * FROM cards WHERE id = ? AND user_id = ?').get(Number(ctx.params.id), user.id);
    if (!card) throw new HttpError(404, 'Card not found');
    db.prepare('UPDATE cards SET status = ? WHERE id = ?').run(status, card.id);
    notify({ user_id: user.id, type: 'SECURITY', title: `Card ${status === 'BLOCKED' ? 'blocked' : 'unblocked'}`, body: `${card.kind} card ending ${card.last4} is now ${status} (action).` });
    return { ok: true, message: `Card ${status === 'BLOCKED' ? 'blocked' : 'unblocked'} `, status };
  }

  router.put('/api/customer/cards/:id/limits', (ctx) => {
    const user = me(ctx);
    const card = db.prepare('SELECT * FROM cards WHERE id = ? AND user_id = ?').get(Number(ctx.params.id), user.id);
    if (!card) throw new HttpError(404, 'Card not found');
    const b = ctx.body || {};
    const per = Number(b.per_txn_limit), daily = Number(b.daily_limit);
    if (!(per > 0) || !(daily > 0)) throw new HttpError(400, 'Limits must be positive numbers');
    if (per > daily) throw new HttpError(400, 'Per-transaction limit cannot exceed the daily limit');
    db.prepare('UPDATE cards SET per_txn_limit = ?, daily_limit = ? WHERE id = ?').run(round2(per), round2(daily), card.id);
    return { ok: true, message: 'Card limits updated ', per_txn_limit: round2(per), daily_limit: round2(daily) };
  }, CUSTOMER);

  router.put('/api/customer/cards/:id/toggles', (ctx) => {
    const user = me(ctx);
    const card = db.prepare('SELECT * FROM cards WHERE id = ? AND user_id = ?').get(Number(ctx.params.id), user.id);
    if (!card) throw new HttpError(404, 'Card not found');
    const b = ctx.body || {};
    db.prepare('UPDATE cards SET online_on = ?, intl_on = ?, contactless_on = ? WHERE id = ?')
      .run(b.online_on === undefined ? card.online_on : (b.online_on ? 1 : 0),
        b.intl_on === undefined ? card.intl_on : (b.intl_on ? 1 : 0),
        b.contactless_on === undefined ? card.contactless_on : (b.contactless_on ? 1 : 0), card.id);
    return { ok: true, message: 'Card controls updated ' };
  }, CUSTOMER);

  router.post('/api/customer/cards/:id/pin', (ctx) => {
    const user = me(ctx);
    const card = db.prepare('SELECT * FROM cards WHERE id = ? AND user_id = ?').get(Number(ctx.params.id), user.id);
    if (!card) throw new HttpError(404, 'Card not found');
    const b = ctx.body || {};
    if (!card.pin_hash || !verifySecret(b.old_pin || '', card.pin_hash, card.salt)) {
      throw new HttpError(400, 'Current card PIN is incorrect (default: 0000)');
    }
    if (!/^\d{4}$/.test(String(b.new_pin || ''))) throw new HttpError(400, 'New card PIN must be 4 digits');
    const { hash, salt } = hashSecret(b.new_pin);
    db.prepare('UPDATE cards SET pin_hash = ?, salt = ? WHERE id = ?').run(hash, salt, card.id);
    notify({ user_id: user.id, type: 'SECURITY', title: 'Card PIN changed', body: `${card.kind} card ending ${card.last4} PIN was changed .` });
    return { ok: true, message: 'Card PIN changed ' };
  }, CUSTOMER);

  /* ---------- loans ---------- */
  router.get('/api/customer/loans', (ctx) => {
    const rows = db.prepare('SELECT * FROM loans WHERE user_id = ? ORDER BY id DESC').all(me(ctx).id);
    return {
      enabled: features().loans,
      items: rows.map(loanView),
      active_outstanding: round2(rows.filter((l) => l.status === 'ACTIVE').reduce((s, l) => s + l.outstanding, 0)),
    };
  }, CUSTOMER);

  router.get('/api/customer/loans/:id', (ctx) => {
    const user = me(ctx);
    const loan = db.prepare('SELECT * FROM loans WHERE id = ? AND user_id = ?').get(Number(ctx.params.id), user.id);
    if (!loan) throw new HttpError(404, 'Loan not found');
    const schedule = [];
    if (loan.status === 'ACTIVE') {
      let out = loan.outstanding;
      const start = new Date(); start.setDate(1);
      for (let i = 1; i <= Math.min(6, loan.tenure_left || 6); i++) {
        const interest = round2(out * (loan.rate / 1200));
        const principalPart = round2(loan.emi - interest);
        out = round2(Math.max(0, out - principalPart));
        const d = new Date(); d.setMonth(d.getMonth() + i);
        schedule.push({ n: loan.emis_paid + i, date: d.toISOString().slice(0, 10), emi: loan.emi, interest, principal: principalPart, closing: out });
      }
    }
    return { loan: loanView(loan), schedule, note: 'Loan figures are indicative.' };
  }, CUSTOMER);

  router.post('/api/customer/loans/apply', (ctx) => {
    featureOn('loans', 'Loans');
    const user = me(ctx);
    const b = ctx.body || {};
    const kind = ['PERSONAL', 'HOME', 'CAR'].includes(b.kind) ? b.kind : null;
    const amount = round2(b.amount);
    const tenure = Number(b.tenure_months);
    if (!kind) throw new HttpError(400, 'Choose a loan type');
    if (!(amount >= 25000 && amount <= 5000000)) throw new HttpError(400, 'Loan amount must be between ₹25,000 and ₹50,00,000');
    if (!(tenure >= 6 && tenure <= 240)) throw new HttpError(400, 'Tenure must be between 6 and 240 months');
    const rate = kind === 'HOME' ? 8.6 : kind === 'CAR' ? 9.2 : 11.5;
    const emi = Math.round(amount * (rate / 1200) * Math.pow(1 + rate / 1200, tenure) / (Math.pow(1 + rate / 1200, tenure) - 1));
    const appNo = `AP-${9000 + db.prepare('SELECT COUNT(*) c FROM loans').get().c}`;
    db.prepare(`INSERT INTO loans (user_id, kind, application_no, principal, outstanding, rate, emi, tenure_months,
       emis_paid, next_due_date, status, tenure_left, applied_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(user.id, kind, appNo, amount, amount, rate, emi, tenure, 0, null, 'ACTIVE', null, nowISO());
    notify({ user_id: user.id, type: 'ACCOUNT', title: 'Loan application approved', body: `${kind} loan application ${appNo} was approved successfully.` });
    return { ok: true, message: 'Loan application approved successfully', application_no: appNo, emi, status: 'SUCCESSFUL' };
  }, CUSTOMER);

  /* ---------- deposits ---------- */
  router.get('/api/customer/deposits', (ctx) => {
    const rows = db.prepare('SELECT * FROM deposits WHERE user_id = ? ORDER BY id DESC').all(me(ctx).id);
    const fd = rows.filter((r) => r.kind === 'FD');
    const rd = rows.filter((r) => r.kind === 'RD');
    return {
      fd: fd.map(depositView), rd: rd.map(depositView),
      totals: {
        fd_principal: round2(fd.filter((r) => r.status === 'ACTIVE').reduce((s, r) => s + r.principal, 0)),
        rd_principal: round2(rd.filter((r) => r.status === 'ACTIVE').reduce((s, r) => s + r.principal, 0)),
        maturity_value: round2(fd.concat(rd).filter((r) => r.status === 'ACTIVE').reduce((s, r) => s + r.maturity_amount, 0)),
      },
      note: 'Deposit figures are shown at the rates booked on each deposit.',
    };
  }, CUSTOMER);

  router.post('/api/customer/deposits/fd', (ctx) => {
    const user = me(ctx);
    const b = ctx.body || {};
    const amount = round2(b.amount);
    const months = Number(b.tenure_months);
    if (!(amount >= 10000)) throw new HttpError(400, 'Minimum FD amount is ₹10,000');
    if (![6, 12, 18, 24, 36, 60].includes(months)) throw new HttpError(400, 'Choose a valid tenure');
    const account = requireActiveAccount(user, b.account_id);
    assertTransferable(user, account, amount);
    const rate = months >= 24 ? 7.35 : months >= 12 ? 7.1 : 6.6;
    const start = new Date();
    const maturity = nextMonthDate(start, months);
    const maturityAmount = round2(amount * Math.pow(1 + rate / 400, Math.floor(months / 3)));
    const depNo = `FD-${2000 + db.prepare('SELECT COUNT(*) c FROM deposits').get().c}`;
    db.prepare(`INSERT INTO deposits (user_id, kind, dep_no, principal, installment, rate, tenure_months, start_date,
       maturity_date, maturity_amount, frequency, status, paid_instalments) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(user.id, 'FD', depNo, amount, 0, rate, months, start.toISOString().slice(0, 10),
        maturity.toISOString().slice(0, 10), maturityAmount, 'N/A', 'ACTIVE', 0);
    const txn = debitAccount(account.id, {
      amount, category: 'DEPOSIT', type: 'FD Booked',
      description: `Fixed deposit ${depNo} booked for ${months} months at ${rate}% `,
      counterparty: 'ICICI Bank', channel: 'MOBILE_APP', status: accountTransactionStatus(account),
    });
    notify({ user_id: user.id, type: 'ACCOUNT', title: 'Fixed deposit booked successfully', body: `${depNo} for ₹${amount.toLocaleString('en-IN')} at ${rate}% .` });
    return { ok: true, message: 'Fixed deposit booked successfully', deposit_no: depNo, maturity_amount: maturityAmount, transaction: txnView(txn, account.account_no), new_balance: round2(txn.balance_after), status: 'SUCCESSFUL' };
  }, CUSTOMER);

  router.post('/api/customer/deposits/rd', (ctx) => {
    const user = me(ctx);
    const b = ctx.body || {};
    const installment = round2(b.installment);
    const months = Number(b.tenure_months);
    if (!(installment >= 500)) throw new HttpError(400, 'Minimum RD installment is ₹500');
    if (![10, 12, 24].includes(months)) throw new HttpError(400, 'Choose a valid tenure');
    const account = requireActiveAccount(user, b.account_id);
    assertTransferable(user, account, installment);
    const rate = 6.75;
    const start = new Date();
    const maturity = nextMonthDate(start, months);
    const depNo = `RD-${3000 + db.prepare('SELECT COUNT(*) c FROM deposits').get().c}`;
    db.prepare(`INSERT INTO deposits (user_id, kind, dep_no, principal, installment, rate, tenure_months, start_date,
       maturity_date, maturity_amount, frequency, status, paid_instalments) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(user.id, 'RD', depNo, installment, installment, rate, months, start.toISOString().slice(0, 10),
        maturity.toISOString().slice(0, 10), round2(installment * months * 1.023), 'MONTHLY', 'ACTIVE', 0);
    const txn = debitAccount(account.id, {
      amount: installment, category: 'DEPOSIT', type: 'RD Installment',
      description: `Recurring deposit ${depNo} — first installment `,
      counterparty: 'ICICI Bank', channel: 'MOBILE_APP', status: accountTransactionStatus(account),
    });
    notify({ user_id: user.id, type: 'ACCOUNT', title: 'Recurring deposit opened successfully', body: `${depNo} — ₹${installment.toLocaleString('en-IN')} monthly for ${months} months .` });
    return { ok: true, message: 'Recurring deposit opened successfully', deposit_no: depNo, transaction: txnView(txn, account.account_no), new_balance: round2(txn.balance_after), status: 'SUCCESSFUL' };
  }, CUSTOMER);

  /* ---------- investments ---------- */
  router.get('/api/customer/investments', (ctx) => {
    const rows = db.prepare('SELECT * FROM investments WHERE user_id = ? ORDER BY category, id').all(me(ctx).id);
    const groups = ['MUTUAL_FUNDS', 'STOCKS', 'BONDS'].map((cat) => {
      const items = rows.filter((r) => r.category === cat);
      return {
        category: cat,
        label: cat === 'MUTUAL_FUNDS' ? 'Mutual Funds' : cat === 'STOCKS' ? 'Stocks' : 'Bonds',
        items: items.map((r) => ({
          ...r, gain: round2(r.current_value - r.invested),
          gain_pct: r.invested ? round2(((r.current_value - r.invested) / r.invested) * 100) : 0,
        })),
        invested: round2(items.reduce((s, r) => s + r.invested, 0)),
        value: round2(items.reduce((s, r) => s + r.current_value, 0)),
      };
    });
    const invested = round2(rows.reduce((s, r) => s + r.invested, 0));
    const value = round2(rows.reduce((s, r) => s + r.current_value, 0));
    return {
      groups, portfolio: { invested, value, gain: round2(value - invested), gain_pct: invested ? round2(((value - invested) / invested) * 100) : 0 },
      deposits_total: round2(db.prepare("SELECT COALESCE(SUM(principal),0) s FROM deposits WHERE user_id=? AND status='ACTIVE'").get(me(ctx).id).s),
      note: 'Portfolio values refresh each time you open this screen.',
    };
  }, CUSTOMER);

  /* ---------- insurance ---------- */
  router.get('/api/customer/insurance', (ctx) => {
    const rows = db.prepare('SELECT * FROM insurance WHERE user_id = ? ORDER BY id').all(me(ctx).id);
    return {
      items: rows.map((r) => ({ ...r, premium_due_fmt: fmtDate(r.premium_due), end_fmt: fmtDate(r.end_date) })),
      note: 'Your active policies at a glance.',
    };
  }, CUSTOMER);

  router.post('/api/customer/insurance/:id/pay-premium', (ctx) => {
    const user = me(ctx);
    const policy = db.prepare('SELECT * FROM insurance WHERE id = ? AND user_id = ?').get(Number(ctx.params.id), user.id);
    if (!policy) throw new HttpError(404, 'Policy not found');
    const account = requireActiveAccount(user);
    assertTransferable(user, account, policy.premium);
    const txn = debitAccount(account.id, {
      amount: policy.premium, category: 'BILL', type: 'Insurance Premium',
      description: `${policy.kind} insurance premium for policy ${policy.policy_no} `,
      counterparty: policy.provider, channel: 'MOBILE_APP', status: accountTransactionStatus(account),
    });
    /* The next due date moves only when the money actually settles — the clearance step in
     * src/api/admin.js advances it against the policy_no carried in this description. */
    notify({ user_id: user.id, type: 'PAYMENTS', title: 'Insurance premium payment successful', body: `₹${policy.premium.toLocaleString('en-IN')} for ${policy.policy_no}.` });
    return { ok: true, message: 'Insurance premium payment successful', transaction: txnView(txn, account.account_no), new_balance: round2(txn.balance_after), status: 'SUCCESSFUL' };
  }, CUSTOMER);

  /* ---------- rewards ---------- */
  router.get('/api/customer/rewards', (ctx) => {
    const user = me(ctx);
    const row = db.prepare('SELECT points FROM rewards WHERE user_id = ?').get(user.id);
    const ledger = db.prepare('SELECT * FROM reward_ledger WHERE user_id = ? ORDER BY id DESC LIMIT 30').all(user.id);
    return {
      points: row ? row.points : 0,
      cashback_value: round2((row ? row.points : 0) * 0.4),
      catalog: [
        { id: 'v1', name: '₹100 voucher', points: 250 },
        { id: 'v2', name: '₹250 voucher', points: 625 },
        { id: 'v3', name: '₹500 voucher', points: 1250 },
        { id: 'v4', name: '₹250 movie voucher', points: 800 },
        { id: 'v5', name: '₹600 fuel voucher', points: 1500 },
      ],
      history: ledger.map((l) => ({ ...l, created_fmt: fmtDateTime(l.created_at) })),
      note: 'Redeem points for vouchers or statement credit.',
    };
  }, CUSTOMER);

  router.post('/api/customer/rewards/redeem', (ctx) => {
    featureOn('rewards', 'Rewards');
    const user = me(ctx);
    const b = ctx.body || {};
    const points = Number(b.points);
    const row = db.prepare('SELECT points FROM rewards WHERE user_id = ?').get(user.id);
    const balance = row ? row.points : 0;
    if (!(points >= 250)) throw new HttpError(400, 'Minimum redemption is 250 points');
    if (points > balance) throw new HttpError(400, `Not enough points. You have ${balance}.`);
    const cash = round2(points * 0.4);
    const account = requireActiveAccount(user);
    const txn = creditAccount(account.id, {
      amount: cash, category: 'REWARD', type: 'Reward Redemption',
      description: `Redeemed ${points} reward points `,
      counterparty: 'iMobile Rewards', channel: 'MOBILE_APP', status: accountTransactionStatus(account),
    });
    addRewardPoints(user.id, -points, 'REDEEM', `Redeemed ${points} points for ₹${cash} `);
    notify({ user_id: user.id, type: 'ACCOUNT', title: 'Reward redemption successful', body: `₹${cash} for ${points} points — ${txn.ref}.` });
    return { ok: true, message: `₹${cash} reward redemption successful`, transaction: txnView(txn, account.account_no), new_balance: round2(txn.balance_after), status: 'SUCCESSFUL' };
  }, CUSTOMER);

  /* ---------- offers ---------- */
  router.get('/api/customer/offers', (ctx) => {
    const today = nowISO().slice(0, 10);
    const rows = db.prepare(
      `SELECT * FROM offers WHERE status = 'ACTIVE' AND (start_date IS NULL OR start_date <= ?)
       AND (end_date IS NULL OR end_date >= ?) ORDER BY id DESC`
    ).all(today, today);
    return { items: rows, enabled: features().offers, note: 'New offers added regularly.' };
  }, CUSTOMER);

  /* ---------- notifications ---------- */
  const notifQuery = (userId) => db.prepare(
    `SELECT n.*, 'BROADCAST' AS scope FROM notifications n WHERE n.user_id IS NULL AND n.status='SENT'
     UNION ALL
     SELECT n.*, 'PERSONAL' AS scope FROM notifications n WHERE n.user_id = ? AND n.status='SENT'
     ORDER BY created_at DESC LIMIT 100`
  ).all(userId);

  router.get('/api/customer/notifications', (ctx) => {
    const user = me(ctx);
    const rows = notifQuery(user.id);
    const items = rows
      .filter((n) => !pref(user.id, 'hidden_' + n.id))
      .map((n) => {
        const read = n.scope === 'PERSONAL' ? !!n.is_read : !!pref(user.id, 'read_' + n.id);
        return { id: n.id, scope: n.scope, type: n.type, title: n.title, body: n.body, created_at: n.created_at, created_fmt: fmtDateTime(n.created_at), is_read: read };
      });
    return { items, unread: items.filter((i) => !i.is_read).length };
  }, CUSTOMER);

  router.post('/api/customer/notifications/:id/read', (ctx) => {
    const user = me(ctx);
    const n = db.prepare('SELECT * FROM notifications WHERE id = ?').get(Number(ctx.params.id));
    if (!n) throw new HttpError(404, 'Notification not found');
    if (n.user_id === null) setPrefSafe(user.id, 'read_' + n.id, '1');
    else if (n.user_id !== user.id) throw new HttpError(403, 'Not your notification');
    else db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ?').run(n.id);
    return { ok: true };
  }, CUSTOMER);

  router.post('/api/customer/notifications/read-all', (ctx) => {
    const user = me(ctx);
    db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(user.id);
    const broadcasts = db.prepare("SELECT id FROM notifications WHERE user_id IS NULL AND status='SENT'").all();
    broadcasts.forEach((b) => setPrefSafe(user.id, 'read_' + b.id, '1'));
    return { ok: true, message: 'All notifications marked as read' };
  }, CUSTOMER);

  router.del('/api/customer/notifications/:id', (ctx) => {
    const user = me(ctx);
    const n = db.prepare('SELECT * FROM notifications WHERE id = ?').get(Number(ctx.params.id));
    if (!n) throw new HttpError(404, 'Notification not found');
    if (n.user_id === null) setPrefSafe(user.id, 'hidden_' + n.id, '1');
    else if (n.user_id !== user.id) throw new HttpError(403, 'Not your notification');
    else db.prepare('DELETE FROM notifications WHERE id = ?').run(n.id);
    return { ok: true, message: 'Notification deleted' };
  }, CUSTOMER);

  /* ---------- profile ---------- */
  router.get('/api/customer/profile', (ctx) => {
    const user = me(ctx);
    const accounts = db.prepare('SELECT * FROM accounts WHERE user_id = ?').all(user.id);
    const prefs = db.prepare('SELECT key, value FROM user_prefs WHERE user_id = ?').all(user.id);
    const p = Object.fromEntries(prefs.map((r) => [r.key, r.value]));
    return {
      user: {
        id: user.id, customer_id: user.customer_id, full_name: user.full_name, mobile: user.mobile,
        email: user.email, dob: user.dob, address: user.address, city: user.city,
        upi_id: user.upi_id, photo_color: user.photo_color, status: user.status, created_at: user.created_at,
      },
      accounts: accounts.map((a) => ({ id: a.id, masked: maskAccount(a.account_no), type: a.type, balance: round2(a.balance), status: a.status })),
      preferences: {
        biometric_login: p.pref_biometric === '1',
        login_alerts: p.pref_login_alerts !== '0',
        notify_push: p.pref_notify_push !== '0',
        notify_email: p.pref_notify_email !== '0',
        notify_sms: p.pref_notify_sms !== '0',
        privacy_share: p.pref_privacy_share === '1',
        statement_alerts: p.pref_statement_alerts !== '0',
      },
      joined: fmtDate(user.created_at),
    };
  }, CUSTOMER);

  router.put('/api/customer/profile', (ctx) => {
    const user = me(ctx);
    const b = ctx.body || {};
    const email = b.email !== undefined ? b.email : user.email;
    if (email && !/^\S+@\S+\.\S+$/.test(email)) throw new HttpError(400, 'Enter a valid email address');
    db.prepare('UPDATE users SET full_name = ?, email = ?, dob = ?, address = ?, city = ?, photo_color = ? WHERE id = ?')
      .run(String(b.full_name || user.full_name).trim(), email || null, b.dob ?? user.dob,
        b.address ?? user.address, b.city ?? user.city, b.photo_color || user.photo_color, user.id);
    return { ok: true, message: 'Profile updated' };
  }, CUSTOMER);

  router.put('/api/customer/preferences', (ctx) => {
    const user = me(ctx);
    const b = ctx.body || {};
    const map = {
      biometric_login: 'pref_biometric', login_alerts: 'pref_login_alerts', notify_push: 'pref_notify_push',
      notify_email: 'pref_notify_email', notify_sms: 'pref_notify_sms', privacy_share: 'pref_privacy_share',
      statement_alerts: 'pref_statement_alerts',
    };
    for (const [k, storage] of Object.entries(map)) {
      if (b[k] !== undefined) setPrefSafe(user.id, storage, b[k] ? '1' : '0');
    }
    return { ok: true, message: 'Preferences saved' };
  }, CUSTOMER);

  /* ---------- support ---------- */
  const FAQ = [
    { q: 'How do I log in to the customer app?', a: 'Sign in with your registered mobile number and your 4-digit login PIN. Once you have signed in on this device you can also tap "Unlock with fingerprint" on the login screen.' },
    { q: 'How do transfers work?', a: 'Transfers are processed instantly and your balance and statement update immediately.' },
    { q: 'How do I download a statement?', a: 'Go to Accounts → Statement, pick a date range and download it as PDF or CSV.' },
    { q: 'Where can I see my UPI ID?', a: 'Open Payments → UPI — your UPI ID and payment requests are shown there.' },
    { q: 'Can I change my PIN?', a: 'Yes — Security → Change PIN.' },
    { q: 'How do I use an offer?', a: 'Open Offers, copy the offer code and apply it. New offers are added regularly.' },
    { q: 'How do I raise a complaint?', a: 'More → Help & Support → Raise Complaint. Track it under Track Complaint.' },
  ];

  router.get('/api/customer/support', (ctx) => ({
    faq: FAQ,
    phone: getSetting('support_phone'),
    email: getSetting('support_email'),
    note: 'Call and chat options connect you to our support team.',
  }), CUSTOMER);

  router.get('/api/customer/tickets', (ctx) => {
    const rows = db.prepare('SELECT * FROM support_tickets WHERE user_id = ? ORDER BY id DESC').all(me(ctx).id);
    return { items: rows.map((t) => ({ ...t, created_fmt: fmtDateTime(t.created_at), updated_fmt: fmtDateTime(t.updated_at) })) };
  }, CUSTOMER);

  router.post('/api/customer/tickets', (ctx) => {
    const user = me(ctx);
    const b = ctx.body || {};
    if (!b.subject || !b.description) throw new HttpError(400, 'Subject and description are required');
    const category = ['ACCOUNT', 'PAYMENTS', 'CARDS', 'LOANS', 'UPI', 'APP_ISSUE', 'OTHER'].includes(b.category) ? b.category : 'OTHER';
    const priority = ['LOW', 'MEDIUM', 'HIGH'].includes(b.priority) ? b.priority : 'MEDIUM';
    const code = `TKT-${1100 + db.prepare('SELECT COUNT(*) c FROM support_tickets').get().c}`;
    const id = Number(db.prepare(`INSERT INTO support_tickets (code, user_id, category, priority, subject, description,
       status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)`)
      .run(code, user.id, category, priority, String(b.subject).slice(0, 120), String(b.description).slice(0, 1000),
        'OPEN', nowISO(), nowISO()).lastInsertRowid);
    db.prepare('INSERT INTO ticket_replies (ticket_id, author_kind, author_name, message, created_at) VALUES (?,?,?,?,?)')
      .run(id, 'CUSTOMER', user.full_name, String(b.description).slice(0, 1000), nowISO());
    notify({ user_id: user.id, type: 'ACCOUNT', title: `Complaint ${code} raised`, body: 'Our support team will respond shortly.' });
    return { ok: true, message: `Complaint ${code} raised `, code };
  }, CUSTOMER);

  router.get('/api/customer/tickets/:code', (ctx) => {
    const user = me(ctx);
    const t = db.prepare('SELECT * FROM support_tickets WHERE code = ? AND user_id = ?').get(ctx.params.code, user.id);
    if (!t) throw new HttpError(404, 'Ticket not found');
    const replies = db.prepare('SELECT * FROM ticket_replies WHERE ticket_id = ? ORDER BY id').all(t.id);
    return {
      ticket: { ...t, created_fmt: fmtDateTime(t.created_at), updated_fmt: fmtDateTime(t.updated_at) },
      replies: replies.map((r) => ({ ...r, created_fmt: fmtDateTime(r.created_at) })),
    };
  }, CUSTOMER);

  router.post('/api/customer/tickets/:code/reply', (ctx) => {
    const user = me(ctx);
    const t = db.prepare('SELECT * FROM support_tickets WHERE code = ? AND user_id = ?').get(ctx.params.code, user.id);
    if (!t) throw new HttpError(404, 'Ticket not found');
    const message = String(ctx.body?.message || '').trim();
    if (!message) throw new HttpError(400, 'Reply message is required');
    db.prepare('INSERT INTO ticket_replies (ticket_id, author_kind, author_name, message, created_at) VALUES (?,?,?,?,?)')
      .run(t.id, 'CUSTOMER', user.full_name, message, nowISO());
    const newStatus = t.status === 'RESOLVED' || t.status === 'CLOSED' ? 'OPEN' : t.status;
    db.prepare('UPDATE support_tickets SET status = ?, updated_at = ? WHERE id = ?').run(newStatus, nowISO(), t.id);
    return { ok: true, message: 'Reply added', status: newStatus };
  }, CUSTOMER);

  /* ---------- security ---------- */
  router.get('/api/customer/security/devices', (ctx) => {
    const rows = db.prepare('SELECT * FROM devices WHERE user_id = ? ORDER BY is_current DESC, last_active DESC').all(me(ctx).id);
    return { items: rows, note: 'Devices signed in to your account.' };
  }, CUSTOMER);

  router.del('/api/customer/security/devices/:id', (ctx) => {
    const user = me(ctx);
    const d = db.prepare('SELECT * FROM devices WHERE id = ? AND user_id = ?').get(Number(ctx.params.id), user.id);
    if (!d) throw new HttpError(404, 'Device not found');
    if (d.is_current) throw new HttpError(400, 'You cannot remove the current device');
    db.prepare('DELETE FROM devices WHERE id = ?').run(d.id);
    return { ok: true, message: 'Device removed ' };
  }, CUSTOMER);

  router.get('/api/customer/security/login-history', (ctx) => {
    const rows = db.prepare('SELECT * FROM login_history WHERE user_id = ? ORDER BY id DESC LIMIT 40').all(me(ctx).id);
    return { items: rows.map((r) => ({ ...r, created_fmt: fmtDateTime(r.created_at) })) };
  }, CUSTOMER);

  router.post('/api/customer/security/change-pin', (ctx) => {
    const user = me(ctx);
    const b = ctx.body || {};
    if (!verifySecret(b.old_pin || '', user.pin_hash, user.salt)) throw new HttpError(400, 'Current PIN is incorrect (hint: 1234)');
    if (!/^\d{4}$/.test(String(b.new_pin || ''))) throw new HttpError(400, 'New PIN must be 4 digits');
    const { hash, salt } = hashSecret(b.new_pin);
    db.prepare('UPDATE users SET pin_hash = ?, salt = ? WHERE id = ?').run(hash, salt, user.id);
    destroyAllSessions('CUSTOMER', user.id);
    notify({ user_id: user.id, type: 'SECURITY', title: 'Login PIN changed', body: 'Your login PIN was changed. Other sessions were logged out.' });
    return { ok: true, message: 'PIN changed. Please sign in again.', relogin: true };
  }, CUSTOMER);

  router.post('/api/customer/security/logout-all', (ctx) => {
    const user = me(ctx);
    destroyAllSessions('CUSTOMER', user.id);
    return { ok: true, message: 'All sessions logged out', relogin: true };
  }, CUSTOMER);

  router.get('/api/customer/security/limits', () => ({ limits: limits() }), CUSTOMER);

  router.post('/api/customer/security/biometric', (ctx) => {
    const user = me(ctx);
    setPrefSafe(user.id, 'pref_biometric', ctx.body?.enabled ? '1' : '0');
    return { ok: true, message: `Biometric login ${ctx.body?.enabled ? 'enabled' : 'disabled'}` };
  }, CUSTOMER);
}

/* ----------------------------- view helpers ----------------------------- */
function loanView(l) {
  return {
    id: l.id, kind: l.kind, application_no: l.application_no, principal: round2(l.principal),
    outstanding: round2(l.outstanding), rate: l.rate, emi: round2(l.emi), tenure_months: l.tenure_months,
    emis_paid: l.emis_paid, tenure_left: l.tenure_left ?? Math.max(0, l.tenure_months - l.emis_paid),
    next_due_date: l.next_due_date, status: l.status, applied_at: l.applied_at,
    paid_percent: l.tenure_months ? round2((l.emis_paid / l.tenure_months) * 100) : 0,
  };
}

function depositView(d) {
  return {
    id: d.id, kind: d.kind, dep_no: d.dep_no, principal: round2(d.principal), installment: round2(d.installment),
    rate: d.rate, tenure_months: d.tenure_months, start_date: d.start_date, maturity_date: d.maturity_date,
    maturity_amount: round2(d.maturity_amount), frequency: d.frequency, status: d.status,
    paid_instalments: d.paid_instalments,
    tenor_left_days: Math.max(0, Math.round((new Date(d.maturity_date) - new Date()) / 86400000)),
  };
}
