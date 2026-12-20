/**
 * iMobile - ledger.
 * Every balance movement in the platform goes through this module so that
 * accounts, transactions, admin views and audit data always stay consistent.
 */
import { db, round2, makeRef, nowISO, tx } from './db.js';

export class BizError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

/* A product record booked against money that has not cleared yet. The deposit exists as a
 * promise, but it is unfunded: the customer's deposit list and the deposit totals both read
 * ACTIVE only, so a held booking is invisible until the back office clears the payment that
 * funds it (see the clearance step in src/api/admin.js). */
export const DEPOSIT_PENDING = 'PENDING';
export const DEPOSIT_REJECTED = 'REJECTED';
export const DEPOSIT_ACTIVE = 'ACTIVE';

export function getAccount(id) {
  return db.prepare('SELECT * FROM accounts WHERE id = ?').get(id);
}

export function getAccountByNo(accountNo) {
  const cleaned = String(accountNo || '').replace(/\s+/g, '');
  return db.prepare('SELECT * FROM accounts WHERE account_no = ?').get(cleaned);
}

export function primaryAccountOf(userId) {
  return db
    .prepare("SELECT * FROM accounts WHERE user_id = ? AND status = 'ACTIVE' ORDER BY id LIMIT 1")
    .get(userId);
}

export function insertTransaction(t) {
  const ref = t.ref || makeRef(t.refPrefix || 'TXN');
  const createdAt = t.created_at || nowISO();
  db.prepare(
    `INSERT INTO transactions (ref, user_id, account_id, direction, category, type, amount, status,
       description, counterparty, channel, balance_after, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(
    ref, t.user_id, t.account_id, t.direction, t.category, t.type, round2(t.amount),
    t.status || 'SUCCESSFUL', t.description, t.counterparty || null, t.channel || 'MOBILE_APP',
    t.balance_after ?? null, createdAt
  );
  return db.prepare('SELECT * FROM transactions WHERE ref = ?').get(ref);
}

function assertSufficient(account, amount) {
  if (account.status !== 'ACTIVE') throw new BizError('Account is not active', 403);
  if (round2(account.balance) < round2(amount)) {
    throw new BizError('Insufficient balance in account ending ' + account.account_no.slice(-4));
  }
}

function setBalance(accountId, balance) {
  db.prepare('UPDATE accounts SET balance = ? WHERE id = ?').run(round2(balance), accountId);
}

/**
 * Debit an account and record a transaction.
 * opts: {user_id, amount, category, type, description, counterparty, channel, status, ref}
 */
export function debitAccount(accountId, opts) {
  return tx(() => {
    const acc = getAccount(accountId);
    if (!acc) throw new BizError('Account not found', 404);
    const status = opts.status || 'SUCCESSFUL';
    const deduct = status === 'SUCCESSFUL' || (status === 'PENDING' && Number(acc.pending_deduct_balance) === 1);
    if (deduct) assertSufficient(acc, opts.amount);
    const after = round2(acc.balance - (deduct ? opts.amount : 0));
    if (deduct) setBalance(accountId, after);
    return insertTransaction({
      ...opts,
      user_id: opts.user_id ?? acc.user_id,
      account_id: accountId,
      direction: 'DEBIT',
      balance_after: deduct ? after : acc.balance,
    });
  });
}

/** Credit an account and record a transaction. */
export function creditAccount(accountId, opts) {
  return tx(() => {
    const acc = getAccount(accountId);
    if (!acc) throw new BizError('Account not found', 404);
    const after = round2(acc.balance + (opts.status === 'PENDING' ? 0 : opts.amount));
    if (opts.status !== 'PENDING') setBalance(accountId, after);
    return insertTransaction({
      ...opts,
      user_id: opts.user_id ?? acc.user_id,
      account_id: accountId,
      direction: 'CREDIT',
      balance_after: opts.status === 'PENDING' ? acc.balance : after,
    });
  });
}

/**
 * money transfer.
 * - Internal recipient (account exists in this bank): debits sender and credits recipient.
 * - External recipient: debits sender only ( inter-bank settlement).
 * Returns {debit, credit|null}.
 */
export function transfer({ fromAccountId, toAccountNo, toIfsc = 'ICIC0001234', amount, category = 'BANK_TRANSFER',
  type = 'Bank Transfer', description, counterparty, channel = 'MOBILE_APP', status = 'SUCCESSFUL' }) {
  const amt = round2(amount);
  if (!(amt > 0)) throw new BizError('Transfer amount must be greater than zero');
  const pending = status === 'PENDING';
  return tx(() => {
    const from = getAccount(fromAccountId);
    if (!from) throw new BizError('Sender account not found', 404);
    const deductPending = pending && Number(from.pending_deduct_balance) === 1;
    // A pending payment has not cleared yet, so nothing leaves either account until the
    // bank releases it — the approval path applies the movement and reconciles the chain.
    if (!pending || deductPending) assertSufficient(from, amt);
    const toAcc = getAccountByNo(toAccountNo);
    const fromAfter = (pending && !deductPending) ? round2(from.balance) : round2(from.balance - amt);
    if (!pending || deductPending) setBalance(fromAccountId, fromAfter);
    const debit = insertTransaction({
      user_id: from.user_id, account_id: fromAccountId, direction: 'DEBIT', category, type,
      amount: amt, description, counterparty: counterparty || (toAcc ? '' : 'Beneficiary'),
      channel, balance_after: fromAfter, status,
    });
    let credit = null;
    if (toAcc && toAcc.status === 'ACTIVE') {
      // The recipient's leg travels with the sender's: it stays PENDING until the same
      // clearance and is published as `<debit ref>-RECV` so that approval can find it.
      // The recipient is told nothing before the money is actually released.
      const toAfter = pending ? round2(toAcc.balance) : round2(toAcc.balance + amt);
      if (!pending) setBalance(toAcc.id, toAfter);
      const beneficiaryName = db.prepare('SELECT full_name FROM users WHERE id = ?').get(toAcc.user_id);
      credit = insertTransaction({
        ref: pending ? `${debit.ref}-RECV` : undefined,
        user_id: toAcc.user_id, account_id: toAcc.id, direction: 'CREDIT', category, type,
        amount: amt, description: `Received from payer`, counterparty: counterparty || (beneficiaryName ? beneficiaryName.full_name : 'Payer'),
        channel, balance_after: toAfter, status,
      });
    }
    return { debit, credit };
  });
}

/** Record a customer notification (per-user or broadcast). */
export function notify({ user_id = null, type = 'ACCOUNT', title, body, status = 'SENT', scheduled_at = null }) {
  db.prepare(
    `INSERT INTO notifications (user_id, type, title, body, is_read, status, scheduled_at, created_at)
     VALUES (?,?,?,?,'0',?,?,?)`
  ).run(user_id, type, title, body, status, scheduled_at, nowISO());
}

/** Append an audit log entry (admin actions). */
export function audit({ adminId = null, adminName = 'system', action, entity = null, entityId = null,
  customerRef = null, details = null, result = 'SUCCESS', ip = '103.21.52.44' }) {
  db.prepare(
    `INSERT INTO audit_logs (admin_id, admin_name, action, entity, entity_id, customer_ref, details, ip, result, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`
  ).run(adminId, adminName, action, entity, entityId ? String(entityId) : null, customerRef, details, ip, result, nowISO());
}

export function addRewardPoints(userId, delta, type, note) {
  const row = db.prepare('SELECT points FROM rewards WHERE user_id = ?').get(userId);
  if (!row) {
    db.prepare('INSERT INTO rewards (user_id, points) VALUES (?,?)').run(userId, Math.max(0, delta));
  } else {
    db.prepare('UPDATE rewards SET points = ? WHERE user_id = ?').run(Math.max(0, row.points + delta), userId);
  }
  db.prepare('INSERT INTO reward_ledger (user_id, delta, type, note, created_at) VALUES (?,?,?,?,?)')
    .run(userId, delta, type, note, nowISO());
}
