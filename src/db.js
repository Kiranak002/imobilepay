/**
 * iMobile - Data layer
 * Single source of truth for the whole platform (SQLite via node:sqlite).
 * Zero external dependencies.
 */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');
export const DATA_DIR = path.join(ROOT, 'data');

export const DB_FILE = process.env.DEMO_DB || path.join(DATA_DIR, 'imobile-demo.db');
/** Admin-uploaded branding images live next to the DB (a mounted volume in a container). */
export const BRANDING_DIR = path.join(path.dirname(path.resolve(DB_FILE)), 'branding');

mkdirSync(DATA_DIR, { recursive: true });
// When DEMO_DB points outside the default dir (e.g. a mounted volume in a
// container), its parent directory must exist or DatabaseSync cannot open.
mkdirSync(path.dirname(path.resolve(DB_FILE)), { recursive: true });

export const db = new DatabaseSync(DB_FILE);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id TEXT UNIQUE NOT NULL,
  full_name TEXT NOT NULL,
  mobile TEXT UNIQUE NOT NULL,
  email TEXT,
  pin_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  dob TEXT,
  address TEXT,
  city TEXT,
  photo_color TEXT DEFAULT '#e2620f',
  status TEXT NOT NULL DEFAULT 'ACTIVE',      -- ACTIVE | SUSPENDED | LOCKED
  role TEXT NOT NULL DEFAULT 'CUSTOMER',
  upi_id TEXT UNIQUE,
  upi_pin_hash TEXT,
  created_at TEXT NOT NULL,
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS admin_users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  role TEXT NOT NULL,                          -- SUPER_ADMIN | ADMIN | SUPPORT_ADMIN
  status TEXT NOT NULL DEFAULT 'ACTIVE',       -- ACTIVE | DISABLED
  created_at TEXT NOT NULL,
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  subject_kind TEXT NOT NULL,                  -- CUSTOMER | ADMIN
  subject_id INTEGER NOT NULL,
  role TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  account_no TEXT UNIQUE NOT NULL,
  type TEXT NOT NULL DEFAULT 'SAVINGS',        -- SAVINGS | CURRENT
  ifsc TEXT NOT NULL,
  branch TEXT NOT NULL,
  swift_code TEXT NOT NULL DEFAULT 'ICICINBBXXX',
  balance REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ACTIVE',       -- ACTIVE | SUSPENDED | CLOSED
  transaction_status TEXT NOT NULL DEFAULT 'SUCCESSFUL', -- SUCCESSFUL | PENDING
  pending_deduct_balance INTEGER NOT NULL DEFAULT 0,
  opened_at TEXT NOT NULL,
  nominee TEXT
);

CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ref TEXT UNIQUE NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  direction TEXT NOT NULL,                     -- CREDIT | DEBIT
  category TEXT NOT NULL,                      -- UPI | BANK_TRANSFER | BILL | RECHARGE | ATM | CARD | DEPOSIT | REWARD | ADJUSTMENT | OTHER
  type TEXT NOT NULL,                          -- human readable type label
  amount REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'SUCCESSFUL',   -- SUCCESSFUL | PENDING | FAILED | REVERSED
  description TEXT NOT NULL,
  counterparty TEXT,
  channel TEXT DEFAULT 'MOBILE_APP',
  balance_after REAL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS card_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  card_id INTEGER NOT NULL REFERENCES cards(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  merchant TEXT NOT NULL,
  amount REAL NOT NULL,
  category TEXT NOT NULL DEFAULT 'SHOPPING',
  status TEXT NOT NULL DEFAULT 'SUCCESSFUL',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS beneficiaries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  account_no TEXT NOT NULL,
  ifsc TEXT NOT NULL,
  bank_name TEXT NOT NULL DEFAULT 'ICICI Bank',
  nickname TEXT,
  upi_id TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL,                          -- DEBIT | CREDIT
  brand TEXT NOT NULL DEFAULT 'ICICI',
  last4 TEXT NOT NULL,
  expiry TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE',       -- ACTIVE | BLOCKED
  pin_hash TEXT,
  salt TEXT,
  per_txn_limit REAL NOT NULL DEFAULT 25000,
  daily_limit REAL NOT NULL DEFAULT 50000,
  online_on INTEGER NOT NULL DEFAULT 1,
  intl_on INTEGER NOT NULL DEFAULT 0,
  contactless_on INTEGER NOT NULL DEFAULT 1,
  credit_limit REAL DEFAULT 0,
  outstanding REAL DEFAULT 0,
  min_due REAL DEFAULT 0,
  due_date TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS loans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL,                          -- PERSONAL | HOME | CAR | EDUCATION
  application_no TEXT UNIQUE NOT NULL,
  principal REAL NOT NULL,
  outstanding REAL NOT NULL,
  rate REAL NOT NULL,
  emi REAL NOT NULL,
  tenure_months INTEGER NOT NULL,
  emis_paid INTEGER NOT NULL DEFAULT 0,
  next_due_date TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING',      -- PENDING | ACTIVE | APPROVED | REJECTED | PAID_OFF
  tenure_left INTEGER,
  applied_at TEXT NOT NULL,
  decided_at TEXT
);

CREATE TABLE IF NOT EXISTS deposits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL,                          -- FD | RD
  dep_no TEXT UNIQUE NOT NULL,
  principal REAL NOT NULL,
  installment REAL DEFAULT 0,                  -- RD monthly installment
  rate REAL NOT NULL,
  tenure_months INTEGER NOT NULL,
  start_date TEXT NOT NULL,
  maturity_date TEXT NOT NULL,
  maturity_amount REAL NOT NULL,
  frequency TEXT DEFAULT 'MONTHLY',
  status TEXT NOT NULL DEFAULT 'ACTIVE',       -- ACTIVE | MATURED | CLOSED
  paid_instalments INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS investments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  category TEXT NOT NULL,                      -- MUTUAL_FUNDS | STOCKS | BONDS
  name TEXT NOT NULL,
  folio TEXT NOT NULL,
  units REAL NOT NULL,
  nav REAL NOT NULL,
  invested REAL NOT NULL,
  current_value REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS insurance (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL,                          -- LIFE | HEALTH | MOTOR
  policy_no TEXT UNIQUE NOT NULL,
  provider TEXT NOT NULL,
  coverage REAL NOT NULL,
  premium REAL NOT NULL,
  premium_due TEXT,
  start_date TEXT,
  end_date TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE'        -- ACTIVE | EXPIRED | LAPSING
);

CREATE TABLE IF NOT EXISTS rewards (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  points INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS reward_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  delta INTEGER NOT NULL,
  type TEXT NOT NULL,                          -- EARN | REDEEM
  note TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS offers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL,                      -- SHOPPING | TRAVEL | DINING | ELECTRONICS | ENTERTAINMENT
  icon TEXT DEFAULT 'gift',
  code TEXT,
  start_date TEXT,
  end_date TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE',       -- ACTIVE | DRAFT | EXPIRED
  terms TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id),        -- NULL = broadcast to all customers
  type TEXT NOT NULL,                          -- TRANSACTION | SECURITY | OFFERS | ACCOUNT | PAYMENTS
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  is_read INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'SENT',         -- SENT | SCHEDULED
  scheduled_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS support_tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  category TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'MEDIUM',
  subject TEXT NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN',         -- OPEN | IN_PROGRESS | RESOLVED | CLOSED
  assigned_admin_id INTEGER REFERENCES admin_users(id),
  assigned_admin_name TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ticket_replies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id INTEGER NOT NULL REFERENCES support_tickets(id),
  author_kind TEXT NOT NULL,                   -- CUSTOMER | ADMIN
  author_name TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_id INTEGER,
  admin_name TEXT NOT NULL,
  action TEXT NOT NULL,
  entity TEXT,
  entity_id TEXT,
  customer_ref TEXT,
  details TEXT,
  ip TEXT DEFAULT '103.21.52.44',
  result TEXT NOT NULL DEFAULT 'SUCCESS',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT
);

CREATE TABLE IF NOT EXISTS login_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  device TEXT NOT NULL,
  ip TEXT NOT NULL DEFAULT '103.21.52.44',
  status TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS devices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  device_name TEXT NOT NULL,
  platform TEXT NOT NULL,
  last_active TEXT NOT NULL,
  is_current INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS user_prefs (
  user_id INTEGER NOT NULL REFERENCES users(id),
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);

CREATE TABLE IF NOT EXISTS upi_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  requester_id INTEGER NOT NULL REFERENCES users(id),
  payer_id INTEGER NOT NULL REFERENCES users(id),
  amount REAL NOT NULL,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING',      -- PENDING | ACCEPTED | DECLINED | EXPIRED
  created_at TEXT NOT NULL,
  decided_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_txn_user ON transactions(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_acct_user ON accounts(user_id);
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_tickets_user ON support_tickets(user_id);
`;

export function initSchema() {
  db.exec(SCHEMA);
  const accountColumns = db.prepare("PRAGMA table_info(accounts)").all();
  if (!accountColumns.some((column) => column.name === 'swift_code')) {
    db.exec("ALTER TABLE accounts ADD COLUMN swift_code TEXT NOT NULL DEFAULT 'ICICINBBXXX'");
  }
  if (!accountColumns.some((column) => column.name === 'transaction_status')) {
    db.exec("ALTER TABLE accounts ADD COLUMN transaction_status TEXT NOT NULL DEFAULT 'SUCCESSFUL'");
  }
  if (!accountColumns.some((column) => column.name === 'pending_deduct_balance')) {
    db.exec("ALTER TABLE accounts ADD COLUMN pending_deduct_balance INTEGER NOT NULL DEFAULT 0");
  }
}

/* ---------------- helpers ---------------- */

export function nowISO() {
  return new Date().toISOString();
}

/**
 * The current LOCAL day as [startISO, endISO) — bounds to compare a stored ISO
 * timestamp against. "Today" must mean today where the customer is, not today in UTC:
 * comparing a UTC calendar date against timestamps built from local calendar fields
 * is what made "transactions today" read 0 for the first 5½ hours of every IST day.
 */
export function localDayRange(d = new Date()) {
  const start = new Date(d);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return [start.toISOString(), end.toISOString()];
}

export function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

/** Format paise-safe rupee amount: 125450 -> "1,25,450.00" (Indian grouping) */
export function fmtINR(n) {
  const v = round2(Number(n) || 0);
  const neg = v < 0;
  const [i, d] = Math.abs(v).toFixed(2).split('.');
  let last3 = i.slice(-3);
  let rest = i.slice(0, -3);
  if (rest) last3 = ',' + last3;
  rest = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return (neg ? '-' : '') + '₹' + rest + last3 + '.' + d;
}

let refCounter = 0;
export function makeRef(prefix = 'TXN') {
  refCounter = (refCounter + 1) % 100000;
  const rnd = Math.floor(Math.random() * 900000) + 100000;
  return `${prefix}-${new Date().getFullYear()}${String(refCounter).padStart(5, '0')}${rnd}`;
}

export function pick(arr, rng = Math.random) {
  return arr[Math.floor(rng() * arr.length)];
}

/** deterministic PRNG (mulberry32) for reproducible seeding */
export function rng(seed = 20261004) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The next free customer number, e.g. 10005 -> CUS-10005.
 *
 * Deliberately derived from the highest existing customer_id, never from MAX(id). The seeded
 * accounts are CUS-10001 / CUS-10003 / CUS-10004 while their row ids are 1 / 2 / 3, so an
 * id-based counter emits `CUS-10004` again and every create fails on the UNIQUE constraint
 * (the seeded gap at 10002 is exactly why the two sequences have drifted apart).
 */
export function nextCustomerSeq() {
  const row = db.prepare(
    "SELECT COALESCE(MAX(CAST(SUBSTR(customer_id, 5) AS INTEGER)), 10000) n FROM users",
  ).get();
  return Number(row.n) + 1;
}

/** Run fn inside an SQLite transaction; rethrows on error and rolls back. */
export function tx(fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch (_) { /* ignore */ }
    throw e;
  }
}
