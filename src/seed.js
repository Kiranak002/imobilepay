/**
 * iMobile - deterministic seed of the dataset.
 * Run: npm run seed        (re-seed the database)
 *
 * Everything here is deterministic seed data for the banking app.
 */
import './tz.js'; // the bank's clock (IST): seed the same wall clocks the server counts
import { db, initSchema, round2, rng, nowISO, localDayRange } from './db.js';
import { hashSecret } from './auth.js';
import { insertTransaction, notify, audit, addRewardPoints } from './ledger.js';

const DAY = 86400000;
const NOW = new Date();
/** Local midnight at the start of the day this seed is generated on. */
const TODAY_START = (() => { const d = new Date(NOW); d.setHours(0, 0, 0, 0); return d.getTime(); })();

/* ------------------------------ targets from the spec ------------------------------ */
/** Bump this whenever the seeded dataset changes: the server reseeds any
 *  database whose stored seed_version differs (see server.js boot guard). */
export const SEED_VERSION = '11';

const TOTAL_CUSTOMERS = 3; // Kiran + N Venkatesh + Korada Ramakanth
const ACTIVE_CUSTOMERS = 3;
const TXNS_TODAY = 3; // Kiran's three transactions dated today (local day, never future)
const PENDING_LOANS = 0;
const ACTIVE_TICKETS = 1; // Kiran's open ticket
const TOTAL_DEPOSITS_TARGET = 14062061012; // includes N Venkatesh's stated closing balance after the five 27 Dec debits

/* ------------------------------ helpers ------------------------------ */
const TABLES = [
  'sessions', 'transactions', 'card_transactions', 'accounts', 'users', 'admin_users', 'beneficiaries',
  'cards', 'loans', 'deposits', 'investments', 'insurance', 'rewards', 'reward_ledger', 'offers',
  'notifications', 'support_tickets', 'ticket_replies', 'audit_logs', 'settings', 'login_history',
  'devices', 'upi_requests', 'user_prefs',
];

function wipe() {
  db.exec('PRAGMA foreign_keys=OFF');
  for (const t of TABLES) db.exec(`DROP TABLE IF EXISTS ${t}`);
  db.exec('PRAGMA foreign_keys=ON');
  initSchema();
}

function iso(date) { return new Date(date).toISOString(); }
function dayStr(date) { return new Date(date).toISOString().slice(0, 10); }
function daysAgo(n, h = 10, m = 20) {
  const d = new Date(NOW);
  d.setDate(d.getDate() - n);
  d.setHours(h, m, Math.floor((n * 7) % 60), 0);
  // A "today" row must be dated today and must not sit in the future. K(0, 9, 5) asks
  // for today at 09:05, but a seed run at 00:05 would place that salary credit six
  // hours ahead of the clock — and, because ISO dates are written in UTC, the row
  // would not even carry today's date. Fold the part of the day that has not elapsed
  // away, keeping the three rows in their original order and spacing.
  if (n === 0 && d.getTime() > NOW.getTime()) {
    const elapsed = NOW.getTime() - TODAY_START;
    d.setTime(TODAY_START + Math.floor((d.getTime() - TODAY_START) * (elapsed / DAY)));
  }
  return d;
}
function emiOf(P, annualRate, months) {
  const r = annualRate / 1200;
  return Math.round(P * r * Math.pow(1 + r, months) / (Math.pow(1 + r, months) - 1));
}
function maturityOf(P, rate, months) {
  return round2(P * Math.pow(1 + rate / 400, Math.floor(months / 3)) * (1 + (rate / 400) * ((months % 3) / 3)));
}

const FIRST = ['Aarav', 'Vivaan', 'Aditya', 'Arjun', 'Rohan', 'Kabir', 'Rahul', 'Amit', 'Nikhil', 'Siddharth',
  'Ananya', 'Diya', 'Ishita', 'Kavya', 'Meera', 'Neha', 'Priya', 'Riya', 'Sneha', 'Tanvi',
  'Kiran', 'Manish', 'Pooja', 'Varun', 'Zoya', 'Imran', 'Tara', 'Dev', 'Naina', 'Yash',
  'Suresh', 'Anita', 'Pankaj', 'Lakshmi', 'Ravi', 'Shreya', 'Gaurav', 'Pallavi', 'Naveen', 'Divya'];
const LAST = ['Sharma', 'Verma', 'Patel', 'Reddy', 'Nair', 'Iyer', 'Kumar', 'Singh', 'Mehta', 'Desai',
  'Rao', 'Joshi', 'Gupta', 'Malhotra', 'Kapoor', 'Banerjee', 'Chatterjee', 'Shetty', 'Pillai', 'Rao',
  'Kulkarni', 'Chauhan', 'Bhat', 'Menon', 'Agarwal'];
const MERCHANTS = ['MetroMart', 'Smart Bazaar', 'Foodie Hub', 'Sky Travels', 'TechWorld', 'City Malls',
  'Fresh Grocery', 'FuelPoint Petrol', 'HealthPlus Pharmacy', 'BookNook', 'StyleStudio', 'CinePlex'];
const BILLERS = ['City Power Corp', 'City Water Board', 'City Gas Ltd', 'FiberNet Broadband', 'City Telecom Landline'];
const CITIES = ['Mumbai', 'Pune', 'Bengaluru', 'Hyderabad', 'Delhi', 'Chennai', 'Ahmedabad', 'Jaipur', 'Kolkata', 'Indore'];

/* ------------------------------ seed ------------------------------ */
export function seedAll() {
  wipe();
  // Bulk load: skip per-commit fsync so a full reseed stays well inside boot
  // windows even on network volumes. Safe here — if a reseed is ever interrupted,
  // seed_version stays missing and the next boot simply runs seedAll() again.
  db.exec('PRAGMA synchronous = OFF');
  try {
  const rand = rng(20261004);

  /* ---- system settings (single source of truth for app-wide config) ---- */
  const settings = {
    app_name: 'iMobile',
    app_subtitle: 'iMobile Pay by ICICI Bank',
    seed_version: SEED_VERSION,
    currency: 'INR',
    currency_symbol: '₹',
    demo_banner: '',
    /* loading screen + top bar (images are uploaded from the admin console) */
    splash_foot: 'App Ver 8.0',
    splash_logo: '',
    splash_image: '',
    topbar_name: '',
    topbar_logo: '',
    maintenance_mode: 'off',
    upi_enabled: 'on',
    billpay_enabled: 'on',
    recharge_enabled: 'on',
    loans_enabled: 'on',
    rewards_enabled: 'on',
    offers_enabled: 'on',
    min_balance: '10000',
    per_txn_limit: '50000',
    daily_limit: '200000',
    upi_per_txn_limit: '25000',
    beneficiary_limit: '20',
    /* Inter-bank rails: IMPS is instant and capped, NEFT is uncapped from ₹1,000, RTGS is
       the high-value rail from ₹2,00,000 (0 = no upper limit). See src/rails.js. */
    imps_min_limit: '1',
    imps_max_limit: '500000',
    neft_min_limit: '1000',
    neft_max_limit: '0',
    rtgs_min_limit: '200000',
    rtgs_max_limit: '0',
    support_phone: '1800-000-1000',
    support_email: 'help@imobile.local',
  };
  const insSetting = db.prepare('INSERT INTO settings (key, value, updated_at, updated_by) VALUES (?,?,?,?)');
  for (const [k, v] of Object.entries(settings)) insSetting.run(k, v, nowISO(), 'superadmin');
  console.log('  • system settings seeded');

  /* ---- admin users ---- */
  const insAdmin = db.prepare(
    `INSERT INTO admin_users (name, email, password_hash, salt, role, status, created_at, last_login_at)
     VALUES (?,?,?,?,?,?,?,?)`);
  const admins = [
    ['Super Admin', 'superadmin@imobile.local', 'SUPER_ADMIN'],
    ['Operations Admin', 'ops.admin@imobile.local', 'ADMIN'],
    ['Support Agent', 'support.agent@imobile.local', 'SUPPORT_ADMIN'],
  ];
  for (const [name, email, role] of admins) {
    const { hash, salt } = hashSecret('Admin@12345');
    insAdmin.run(name, email, hash, salt, role, 'ACTIVE', iso(daysAgo(400)), null);
  }

  /* ---- customers: 1250 total, 1105 active ---- */
  const insUser = db.prepare(
    `INSERT INTO users (customer_id, full_name, mobile, email, pin_hash, salt, dob, address, city,
       photo_color, status, role, upi_id, upi_pin_hash, created_at, last_login_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const insAccount = db.prepare(
    `INSERT INTO accounts (user_id, account_no, type, ifsc, branch, balance, status, opened_at, nominee)
     VALUES (?,?,?,?,?,?,?,?,?)`);
  const insRewards = db.prepare('INSERT INTO rewards (user_id, points) VALUES (?,?)');

  const pin = hashSecret('1234');
  const upiPin = hashSecret('1234');
  const colors = ['#2f6df6', '#0ea472', '#e8663d', '#7c4dbe', '#d43f77', '#0f8ea8', '#b8860b'];
  const hero = { id: null, acctId: null };

  // Kiran (customer from the spec)
  const kiranCreated = iso(daysAgo(700));
  const kiran = insUser.run('CUS-10001', 'Kiran Sharma', '9876543210', 'kiran@imobile.local',
    pin.hash, pin.salt, '1991-06-14', '42, Lake View Apartments, Nagar', 'Mumbai',
    '#2f6df6', 'ACTIVE', 'CUSTOMER', 'kiran@icici', upiPin.hash, kiranCreated, iso(daysAgo(0, 9, 12))).lastInsertRowid;
  hero.id = Number(kiran);
  const kiranAcct = insAccount.run(hero.id, '50010000004521', 'CURRENT', 'ICIC0001234', 'ICICI Main Branch',
    3000000000, 'ACTIVE', iso(daysAgo(690)), 'Meera Sharma').lastInsertRowid;
  hero.acctId = Number(kiranAcct);
  insRewards.run(hero.id, 4250);

  // N Venkatesh (spec) — only the five credits dated 5 October on the account;
  // no cards, deposits, loans, insurance or other activity for this customer.
  // The balance is the exact, un-rounded figure the account statement walks to
  // (₹306.2421 cr): four credits are whole crores and the My Home credit below
  // carries the odd ₹24,21,000, so balance_after on the last credit agrees with it.
  const venkatPin = hashSecret('3252');
  const venkatId = Number(insUser.run('CUS-10003', 'N Venkatesh', '9515563252', 'nemapuvenkatesh1997@gmail.com',
    venkatPin.hash, venkatPin.salt, '1997-03-08', '8-2-120, Road No. 2, Banjara Hills', 'Hyderabad',
    '#0f8ea8', 'ACTIVE', 'CUSTOMER', 'venkatesh@icici', venkatPin.hash, iso(daysAgo(420)), null).lastInsertRowid);
  const venkat = { id: venkatId, acctId: 0 };
  venkat.acctId = Number(insAccount.run(venkat.id, '000201705934', 'CURRENT', 'ICIC0001234',
    'MG Road, Bengaluru', 3061841012, 'ACTIVE', iso(daysAgo(400)), null).lastInsertRowid);
  insRewards.run(venkat.id, 0);

  // Korada Ramakanth (spec) — the same shape as N Venkatesh: an account whose whole
  // balance arrives as credits from large institutions, dated 5 October, with no
  // cards, deposits, loans or other activity. His credits add up to exactly ₹800 cr.
  // Login PIN 9779 (chosen by the account owner). The Super Admin panel's "Reset PIN"
  // applies 1234 unless a PIN is given, so a reseed is the only thing that can put this
  // account back on a PIN nobody asked for — keep this in step with any console reset.
  const ramPin = hashSecret('9779');
  const ramId = Number(insUser.run('CUS-10004', 'Korada Ramakanth', '7674994016', 'rameshnivi092@gmail.com',
    ramPin.hash, ramPin.salt, '1994-11-22', '27-1-84, Gandhinagar, Vijayawada', 'Vijayawada',
    '#7c4dbe', 'ACTIVE', 'CUSTOMER', 'ramakanth@icici', ramPin.hash, iso(daysAgo(300)), null).lastInsertRowid);
  const ram = { id: ramId, acctId: 0 };
  ram.acctId = Number(insAccount.run(ram.id, '5001000004016', 'CURRENT', 'ICIC0001234',
    'ICICI Vijayawada Branch', 8000000000, 'ACTIVE', iso(daysAgo(280)), null).lastInsertRowid);
  insRewards.run(ram.id, 0);

  /* ---- deposits ---- */
  const insDeposit = db.prepare(
    `INSERT INTO deposits (user_id, kind, dep_no, principal, installment, rate, tenure_months, start_date,
       maturity_date, maturity_amount, frequency, status, paid_instalments) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  /* ---- Kiran's term deposits (spec: FD + RD) ---- */
  const fdStart = daysAgo(202);
  const fdMaturity = new Date(fdStart.getTime() + 365 * DAY);
  const kiranFd = { principal: 200000, rate: 7.1, months: 12 };
  insDeposit.run(hero.id, 'FD', 'FD-1001', kiranFd.principal, 0, kiranFd.rate, 12,
    dayStr(fdStart), dayStr(fdMaturity), maturityOf(kiranFd.principal, kiranFd.rate, 12), 'N/A',
    fdMaturity < NOW ? 'MATURED' : 'ACTIVE', 0);
  const rdStart = daysAgo(120);
  insDeposit.run(hero.id, 'RD', 'RD-1002', 5000 * 4, 5000, 6.75, 10, dayStr(rdStart),
    dayStr(new Date(rdStart.getTime() + 300 * DAY)), maturityOf(50000, 6.75, 10), 'MONTHLY', 'ACTIVE', 4);

  /* ---- "Total Deposits" = every account balance + deposit principals ---- */
  const accountTotal = round2(db.prepare('SELECT COALESCE(SUM(balance),0) s FROM accounts').get().s);
  const depositTotal = round2(db.prepare('SELECT COALESCE(SUM(principal),0) s FROM deposits').get().s);
  if (round2(accountTotal + depositTotal) !== TOTAL_DEPOSITS_TARGET) {
    console.warn(`  ! total deposits = ${round2(accountTotal + depositTotal)}, expected ${TOTAL_DEPOSITS_TARGET}`);
  }

  /* ---- cards ---- */
  const insCard = db.prepare(
    `INSERT INTO cards (user_id, kind, brand, last4, expiry, status, pin_hash, salt, per_txn_limit,
       daily_limit, online_on, intl_on, contactless_on, credit_limit, outstanding, min_due, due_date, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const cardPin = hashSecret('0000');
  /* The debit card is the bank's Wealth Select product — the black-and-gold card the app
   * draws. The credit card keeps its own product line. */
  const debitKiran = Number(insCard.run(hero.id, 'DEBIT', 'ICICI Wealth Select', '6719', '08/29', 'ACTIVE',
    cardPin.hash, cardPin.salt, 25000, 50000, 1, 0, 1, 0, 0, 0, null, iso(daysAgo(600))).lastInsertRowid);
  const creditKiran = Number(insCard.run(hero.id, 'CREDIT', 'ICICI Rewards', '4417', '11/28', 'ACTIVE',
    cardPin.hash, cardPin.salt, 50000, 100000, 1, 1, 1, 150000, 42350, 4700, '2026-10-18', iso(daysAgo(500))).lastInsertRowid);

  /* ---- card transactions (credit/debit card spends) ---- */
  const insCardTxn = db.prepare('INSERT INTO card_transactions (card_id, user_id, merchant, amount, category, status, created_at) VALUES (?,?,?,?,?,?,?)');
  const cardCats = ['SHOPPING', 'DINING', 'TRAVEL', 'GROCERY', 'ENTERTAINMENT', 'FUEL'];
  const kiranCardTxns = [
    [4, 'Smart Bazaar', 3499, 'SHOPPING'], [9, 'City Malls', 1299, 'SHOPPING'],
    [0, 'Foodie Hub', 749, 'DINING'], [11, 'TechWorld', 5600, 'SHOPPING'],
    [16, 'Sky Travels', 8250, 'TRAVEL'], [21, 'Fresh Grocery', 2380, 'GROCERY'],
    [28, 'CinePlex', 960, 'ENTERTAINMENT'], [35, 'FuelPoint Petrol', 2100, 'FUEL'],
    [44, 'HealthPlus Pharmacy', 1420, 'HEALTH'], [52, 'BookNook', 890, 'SHOPPING'],
    [63, 'StyleStudio', 2760, 'SHOPPING'], [71, 'Foodie Hub', 1650, 'DINING'],
  ];
  kiranCardTxns.forEach(([d, merchant, amount, cat]) =>
    insCardTxn.run(creditKiran, hero.id, merchant, amount, cat, 'SUCCESSFUL', iso(daysAgo(d, 12 + (d % 6), (d * 3) % 59))));

  /* ---- loans: Kiran's three, plus exactly 24 pending applications ---- */
  const insLoan = db.prepare(
    `INSERT INTO loans (user_id, kind, application_no, principal, outstanding, rate, emi, tenure_months,
       emis_paid, next_due_date, status, tenure_left, applied_at, decided_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const loanSpec = [
    ['PERSONAL', 'PL-7001', 300000, 184500, 10.5, 36, 14, '2026-10-18'],
    ['HOME', 'HL-7002', 4500000, 3875000, 8.6, 240, 32, '2026-10-05'],
    ['CAR', 'CL-7003', 850000, 512000, 9.2, 60, 20, '2026-10-12'],
  ];
  loanSpec.forEach(([kind, no, P, out, rate, months, paid, due]) => {
    insLoan.run(hero.id, kind, no, P, out, rate, emiOf(P, rate, months), months, paid, due,
      'ACTIVE', months - paid, iso(daysAgo(400)), iso(daysAgo(398)));
  });

  /* ---- investments + insurance ---- */
  const insInv = db.prepare('INSERT INTO investments (user_id, category, name, folio, units, nav, invested, current_value) VALUES (?,?,?,?,?,?,?,?)');
  [
    ['MUTUAL_FUNDS', 'ICICI Flexi Cap Fund - Direct Growth', 'MF-4411', 1250.5, 78.4, 100000, 118450],
    ['MUTUAL_FUNDS', 'ICICI Nifty 50 Index Fund', 'MF-4412', 860, 121.6, 95000, 101320],
    ['STOCKS', 'Apex Industries Ltd (APEXIND)', 'STK-118', 150, 642, 84000, 96300],
    ['BONDS', 'Sovereign Savings Bond 7.5%', 'BND-077', 1, 100000, 100000, 104500],
  ].forEach(([cat, name, folio, units, nav, inv, cv]) => insInv.run(hero.id, cat, name, folio, units, nav, inv, cv));

  const insIns = db.prepare('INSERT INTO insurance (user_id, kind, policy_no, provider, coverage, premium, premium_due, start_date, end_date, status) VALUES (?,?,?,?,?,?,?,?,?,?)');
  [
    ['LIFE', 'LIC-9001', 'ICICI Life Insurance', 2500000, 18500, '2026-12-05', -430, 335],
    ['HEALTH', 'HLT-9002', 'ICICI Health Guard', 1000000, 12499, '2026-11-12', -380, 365],
    ['MOTOR', 'MTR-9003', 'ICICI Motor Assurance', 650000, 7890, '2026-10-21', -250, 365],
  ].forEach(([kind, no, provider, cov, prem, due, startOff, len]) => insIns.run(hero.id, kind, no, provider,
    cov, prem, due, dayStr(daysAgo(-startOff)), dayStr(daysAgo(-startOff + len)), 'ACTIVE'));

  /* ---- beneficiaries ---- */
  const insBen = db.prepare('INSERT INTO beneficiaries (user_id, name, account_no, ifsc, bank_name, nickname, upi_id, created_at) VALUES (?,?,?,?,?,?,?,?)');
  insBen.run(hero.id, 'Rahul Kumar', '50010000007890', 'ICIC0001234', 'ICICI Bank', 'Rahul', 'rahul@icici', iso(daysAgo(180)));
  insBen.run(hero.id, 'Anita Desai', '220000011445566', 'ICIC0009987', 'Apex Micro Finance', 'Anita', null, iso(daysAgo(120)));
  insBen.run(hero.id, 'Priya Nair', '500100000443211', 'ICIC0001234', 'ICICI Bank', 'Priya', null, iso(daysAgo(60)));

  /* ---- transactions ---- */
  const insTxn = db.prepare(
    `INSERT INTO transactions (ref, user_id, account_id, direction, category, type, amount, status,
       description, counterparty, channel, balance_after, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  let txnSeq = 0;
  const mkRef = (p = 'TXN') => `${p}-2026${String(++txnSeq).padStart(6, '0')}${String(100 + Math.floor(rand() * 899))}`;

  // Kiran's history (walk backwards so balance_after is coherent and ends at 3,00,00,00,000.00)
  const K = (d, h, m) => daysAgo(d, h, m);
  const kiranHistory = [
    { at: K(0, 9, 5), dir: 'CREDIT', cat: 'OTHER', type: 'Salary Credit', amt: 85000, desc: 'Monthly salary credit', cp: 'Apex Corp Pvt Ltd', st: 'SUCCESSFUL' },
    { at: K(0, 13, 41), dir: 'DEBIT', cat: 'UPI', type: 'UPI Transfer', amt: 1200, desc: 'UPI payment to MetroMart@icici', cp: 'MetroMart', st: 'SUCCESSFUL' },
    { at: K(0, 11, 22), dir: 'DEBIT', cat: 'CARD', type: 'Card Purchase', amt: 749, desc: 'Debit card purchase ending 6719', cp: 'Foodie Hub', st: 'SUCCESSFUL' },
    { at: K(2, 20, 12), dir: 'DEBIT', cat: 'UPI', type: 'UPI Transfer', amt: 899, desc: 'UPI payment to Foodie Hub', cp: 'Foodie Hub', st: 'SUCCESSFUL' },
    { at: K(2, 8, 30), dir: 'DEBIT', cat: 'RECHARGE', type: 'Mobile Recharge', amt: 299, desc: 'Prepaid mobile recharge  98XXXXXX21', cp: 'City Telecom', st: 'SUCCESSFUL' },
    { at: K(3, 19, 0), dir: 'DEBIT', cat: 'BANK_TRANSFER', type: 'Rent Transfer', amt: 22000, desc: 'House rent transfer', cp: 'Property Owner', st: 'SUCCESSFUL' },
    { at: K(3, 17, 15), dir: 'DEBIT', cat: 'UPI', type: 'UPI Transfer', amt: 2500, desc: 'UPI payment to Rahul Kumar', cp: 'Rahul Kumar', st: 'SUCCESSFUL' },
    { at: K(4, 10, 5), dir: 'DEBIT', cat: 'BILL', type: 'Electricity Bill', amt: 1840, desc: 'Electricity bill payment', cp: 'City Power Corp', st: 'SUCCESSFUL' },
    { at: K(5, 14, 45), dir: 'CREDIT', cat: 'UPI', type: 'UPI Receive', amt: 3000, desc: 'UPI receive from Rahul Kumar', cp: 'Rahul Kumar', st: 'SUCCESSFUL' },
    { at: K(5, 12, 10), dir: 'DEBIT', cat: 'CARD', type: 'Card Purchase', amt: 3499, desc: 'Debit card purchase ending 6719', cp: 'Smart Bazaar', st: 'SUCCESSFUL' },
    { at: K(6, 18, 25), dir: 'DEBIT', cat: 'CARD', type: 'Credit Card Bill Payment', amt: 25000, desc: 'Credit card bill payment ending 4417', cp: 'ICICI Rewards', st: 'SUCCESSFUL' },
    { at: K(6, 9, 50), dir: 'DEBIT', cat: 'UPI', type: 'UPI Transfer', amt: 450, desc: 'UPI payment to Auto Ride', cp: 'Auto Ride', st: 'SUCCESSFUL' },
    { at: K(7, 16, 40), dir: 'DEBIT', cat: 'ATM', type: 'ATM Withdrawal', amt: 5000, desc: 'ATM cash withdrawal', cp: 'ICICI ATM Andheri', st: 'SUCCESSFUL' },
    { at: K(8, 11, 30), dir: 'DEBIT', cat: 'BILL', type: 'Broadband Bill', amt: 999, desc: 'Broadband bill payment', cp: 'FiberNet Broadband', st: 'SUCCESSFUL' },
    { at: K(9, 15, 55), dir: 'DEBIT', cat: 'CARD', type: 'Card Purchase', amt: 1299, desc: 'Debit card purchase ending 6719', cp: 'City Malls', st: 'FAILED' },
    { at: K(10, 10, 0), dir: 'CREDIT', cat: 'DEPOSIT', type: 'FD Interest Credit', amt: 1420, desc: 'Interest credit on FD-1001', cp: 'ICICI Bank', st: 'SUCCESSFUL' },
    { at: K(11, 13, 20), dir: 'DEBIT', cat: 'CARD', type: 'Card Purchase', amt: 5600, desc: 'Debit card purchase ending 6719', cp: 'TechWorld', st: 'SUCCESSFUL' },
    { at: K(12, 17, 5), dir: 'DEBIT', cat: 'RECHARGE', type: 'FASTag Recharge', amt: 1000, desc: 'FASTag recharge', cp: 'Metro Toll', st: 'SUCCESSFUL' },
    { at: K(12, 9, 40), dir: 'DEBIT', cat: 'BILL', type: 'Water Bill', amt: 620, desc: 'Water bill payment', cp: 'City Water Board', st: 'SUCCESSFUL' },
    { at: K(12, 8, 15), dir: 'DEBIT', cat: 'OTHER', type: 'Loan EMI', amt: 17830, desc: 'Car loan EMI auto-debit', cp: 'ICICI Bank', st: 'SUCCESSFUL' },
    { at: K(13, 19, 25), dir: 'DEBIT', cat: 'UPI', type: 'UPI Transfer', amt: 1999, desc: 'UPI payment to StyleStudio', cp: 'StyleStudio', st: 'SUCCESSFUL' },
    { at: K(14, 12, 0), dir: 'DEBIT', cat: 'RECHARGE', type: 'DTH Recharge', amt: 250, desc: 'DTH recharge', cp: 'Sun DTH', st: 'SUCCESSFUL' },
    { at: K(15, 10, 45), dir: 'DEBIT', cat: 'BILL', type: 'Gas Bill', amt: 2150, desc: 'Gas bill payment', cp: 'City Gas Ltd', st: 'SUCCESSFUL' },
    { at: K(16, 14, 10), dir: 'CREDIT', cat: 'CARD', type: 'Refund Credited', amt: 1299, desc: 'Refund for failed card transaction', cp: 'City Malls', st: 'SUCCESSFUL' },
    { at: K(18, 15, 30), dir: 'DEBIT', cat: 'ATM', type: 'ATM Withdrawal', amt: 2000, desc: 'ATM cash withdrawal', cp: 'ICICI ATM Bandra', st: 'SUCCESSFUL' },
    { at: K(18, 8, 5), dir: 'DEBIT', cat: 'OTHER', type: 'Loan EMI', amt: 9718, desc: 'Personal loan EMI auto-debit', cp: 'ICICI Bank', st: 'SUCCESSFUL' },
    { at: K(19, 11, 15), dir: 'DEBIT', cat: 'BILL', type: 'Landline Bill', amt: 399, desc: 'Landline bill payment', cp: 'City Telecom Landline', st: 'SUCCESSFUL' },
    { at: K(20, 9, 30), dir: 'DEBIT', cat: 'BILL', type: 'Municipal Tax', amt: 4500, desc: 'Municipal property tax', cp: 'City Municipal Corp', st: 'SUCCESSFUL' },
    { at: K(21, 16, 0), dir: 'CREDIT', cat: 'OTHER', type: 'Mutual Fund Redemption', amt: 18000, desc: 'Redemption from ICICI Liquid Fund', cp: 'ICICI Asset Mgmt', st: 'SUCCESSFUL' },
    { at: K(25, 10, 20), dir: 'DEBIT', cat: 'RECHARGE', type: 'FASTag Recharge', amt: 1000, desc: 'FASTag recharge', cp: 'Metro Toll', st: 'REVERSED' },
    { at: K(27, 12, 45), dir: 'DEBIT', cat: 'OTHER', type: 'Insurance Premium', amt: 12500, desc: 'Health insurance premium', cp: 'ICICI Health Guard', st: 'SUCCESSFUL' },
    { at: K(30, 9, 10), dir: 'DEBIT', cat: 'BANK_TRANSFER', type: 'Rent Transfer', amt: 22000, desc: 'House rent transfer', cp: 'Property Owner', st: 'SUCCESSFUL' },
    { at: K(31, 9, 5), dir: 'CREDIT', cat: 'OTHER', type: 'Salary Credit', amt: 85000, desc: 'Monthly salary credit', cp: 'Apex Corp Pvt Ltd', st: 'SUCCESSFUL' },
    { at: K(35, 8, 5), dir: 'DEBIT', cat: 'OTHER', type: 'Loan EMI', amt: 38640, desc: 'Home loan EMI auto-debit', cp: 'ICICI Bank', st: 'SUCCESSFUL' },
    { at: K(60, 9, 15), dir: 'DEBIT', cat: 'BANK_TRANSFER', type: 'Rent Transfer', amt: 22000, desc: 'House rent transfer', cp: 'Property Owner', st: 'SUCCESSFUL' },
    { at: K(61, 9, 5), dir: 'CREDIT', cat: 'OTHER', type: 'Salary Credit', amt: 85000, desc: 'Monthly salary credit', cp: 'Apex Corp Pvt Ltd', st: 'SUCCESSFUL' },
    { at: K(74, 13, 30), dir: 'DEBIT', cat: 'UPI', type: 'UPI Transfer', amt: 640, desc: 'UPI payment to Fresh Grocery', cp: 'Fresh Grocery', st: 'SUCCESSFUL' },
    { at: K(83, 18, 45), dir: 'DEBIT', cat: 'CARD', type: 'Card Purchase', amt: 2380, desc: 'Debit card purchase ending 6719', cp: 'Fresh Grocery', st: 'SUCCESSFUL' },
  ];
  const creditSum = kiranHistory.filter(t => t.dir === 'CREDIT').reduce((s, t) => s + t.amt, 0);
  const debitSum = kiranHistory.filter(t => t.dir === 'DEBIT').reduce((s, t) => s + t.amt, 0);
  let running = 3000000000;
  const ordered = [...kiranHistory].sort((a, b) => b.at - a.at); // newest first for walk
  ordered.forEach(t => {
    const after = round2(running);
    if (t.dir === 'CREDIT') running = round2(running - t.amt);
    else running = round2(running + t.amt);
    insTxn.run(mkRef(), hero.id, hero.acctId, t.dir, t.cat, t.type, t.amt, t.st, t.desc, t.cp,
      'MOBILE_APP', after, iso(t.at));
  });
  if (running < 0) {
    // opening balance entry so the walk stays coherent
    const topup = round2(Math.abs(running) + 50000);
    insTxn.run(mkRef(), hero.id, hero.acctId, 'CREDIT', 'BANK_TRANSFER', 'Balance Brought Forward', topup,
      'SUCCESSFUL', 'Opening balance carried forward', 'Bank Migration', 'INTERNET_BANKING',
      round2(running + topup), iso(daysAgo(91, 8, 0)));
  }

  // N Venkatesh — the five credits dated 5 October, and nothing else. Four of them
  // are whole crores; the ₹24,21,000 that lifts the balance to ₹306.2421 cr rides on
  // the last (My Home Industries) credit, so the running balance printed on the
  // statement lands exactly on the account balance instead of drifting from it.
  const venkatTxns = [
    { at: '2026-10-05T05:45:00.000Z', type: 'RTGS Credit', amt: 940000000, cp: 'Lalitha Jewellery Mart Ltd' },
    { at: '2026-10-05T07:10:00.000Z', type: 'RTGS Credit', amt: 580000000, cp: 'Lalitha Jewellery Mart Ltd' },
    { at: '2026-10-05T08:35:00.000Z', type: 'NEFT Credit', amt: 720000000, cp: 'Maha Cement' },
    { at: '2026-10-05T10:20:00.000Z', type: 'NEFT Credit', amt: 170000000, cp: 'Maha Cement' },
    { at: '2026-10-05T11:50:00.000Z', type: 'RTGS Credit', amt: 652421000, cp: 'My Home Industries Private Limited' },
  ];
  let vBal = 0;
  venkatTxns.forEach((t) => {
    vBal = round2(vBal + t.amt);
    insTxn.run(mkRef(), venkat.id, venkat.acctId, 'CREDIT', 'BANK_TRANSFER', t.type, t.amt, 'SUCCESSFUL',
      `${t.type} from ${t.cp}`, t.cp, 'INTERNET_BANKING', vBal, t.at);
  });
  const venkatStatementDebits = [
    { at: '2026-10-08T09:30:00.000Z', ref: 'TXN-202600001739021', cp: 'VASUDEVA RAOV', amt: 50000, status: 'SUCCESSFUL' },
    { at: '2026-10-14T10:00:00.000Z', ref: 'TXN-202600008544724', cp: 'VASUDEVA RAOV', amt: 200000000, status: 'PENDING' },
    { at: '2026-10-22T10:00:00.000Z', ref: 'TXN-202600001413863', cp: 'VASUDEVA RAOV', amt: 2499, status: 'SUCCESSFUL' },
    { at: '2026-10-22T11:00:00.000Z', ref: 'TXN-202600002586360', cp: 'KANDI RAMA LAKSHMI', amt: 100000, status: 'SUCCESSFUL' },
    { at: '2026-10-22T12:00:00.000Z', ref: 'TXN-202600003656510', cp: 'GOLLAMUDI KAMALAKARA RAO', amt: 100000, status: 'SUCCESSFUL' },
    { at: '2026-10-22T13:00:00.000Z', ref: 'TXN-202600004507481', cp: 'DAVALA APPALARAJU', amt: 100000, status: 'SUCCESSFUL' },
    { at: '2026-10-22T14:00:00.000Z', ref: 'TXN-202600005552897', cp: 'A BADRI NARAYANA', amt: 100000, status: 'SUCCESSFUL' },
    { at: '2026-10-23T09:00:00.000Z', ref: 'TXN-202600007866189', cp: 'DAVALA APPALARAJU', amt: 2499, status: 'SUCCESSFUL' },
    { at: '2026-10-23T10:00:00.000Z', ref: 'TXN-202600009816669', cp: 'A BADRI NARAYANA', amt: 2499, status: 'SUCCESSFUL' },
    { at: '2026-10-23T11:00:00.000Z', ref: 'TXN-202600006466692', cp: 'KANDI RAMA LAKSHMI', amt: 2499, status: 'SUCCESSFUL' },
    { at: '2026-10-23T12:00:00.000Z', ref: 'TXN-202600008660119', cp: 'GOLLAMUDI KAMALAKARA RAO', amt: 2499, status: 'SUCCESSFUL' },
    { at: '2026-10-24T10:00:00.000Z', ref: 'TXN-202600010396145', cp: 'S SIVA REDDY', amt: 49999, status: 'SUCCESSFUL' },
    { at: '2026-10-25T10:00:00.000Z', ref: 'TXN-202600011700355', cp: 'S SIVA REDDY', amt: 49999, status: 'SUCCESSFUL' },
    { at: '2026-12-07T10:00:00.000Z', ref: 'TXN-202600001305981', cp: 'GOLLAMUDI KAMALAKARA RAO', amt: 1000, status: 'SUCCESSFUL' },
    { at: '2026-12-10T10:00:00.000Z', ref: 'TXN-202600001104377', cp: 'GOLLAMUDI KAMALAKARA RAO', amt: 1000, status: 'SUCCESSFUL' },
    { at: '2026-12-11T10:00:00.000Z', ref: 'TXN-634517978366', cp: 'SRINIVAS BALLEDA', amt: 1000, status: 'SUCCESSFUL' },
    { at: '2026-12-11T11:00:00.000Z', ref: 'TXN-634521398919', cp: 'S Srinivasarao', amt: 1000, status: 'SUCCESSFUL' },
    { at: '2026-12-12T10:00:00.000Z', ref: 'TXN-202600001291827', cp: 'SR NAIDU jEWELLERS', amt: 1000, status: 'SUCCESSFUL' },
  ];
  venkatStatementDebits.forEach((t) => {
    if (t.status === 'SUCCESSFUL') vBal = round2(vBal - t.amt);
    insTxn.run(t.ref, venkat.id, venkat.acctId, 'DEBIT', 'BANK_TRANSFER',
      t.ref === 'TXN-202600008544724' ? 'RTGS Transfer' : 'Transfer', t.amt, t.status,
      `Transfer to ${t.cp}`, t.cp, 'MOBILE_APP', vBal, t.at);
  });
  const venkatMissingDebits = [
    { at: '2026-12-27T14:52:00.000Z', ref: 'TXN-202600001129940', cp: 'VASUDEVA RAOV' },
    { at: '2026-12-27T15:39:00.000Z', ref: 'TXN-202600001208220', cp: 'A BADRI NARAYANA' },
    { at: '2026-12-27T15:40:00.000Z', ref: 'TXN-202600002455231', cp: 'KANDI RAMA LAKSHMI' },
    { at: '2026-12-27T15:42:00.000Z', ref: 'TXN-202600003823867', cp: 'SRINIVAS BALLEDA' },
    { at: '2026-12-27T15:44:00.000Z', ref: 'TXN-202600004908639', cp: 'S SIVA REDDY' },
  ];
  venkatMissingDebits.forEach((t) => {
    vBal = round2(vBal - 2499);
    insTxn.run(t.ref, venkat.id, venkat.acctId, 'DEBIT', 'BANK_TRANSFER', 'IMPS Transfer', 2499, 'SUCCESSFUL',
      `IMPS transfer to ${t.cp}`, t.cp, 'MOBILE_APP', vBal, t.at);
  });

  // Korada Ramakanth — ₹800 cr from the same large institutions, dated 5 October. Four
  // credits are whole crores and the last (My Home Industries) carries the remainder, so
  // the running balance on his statement ends exactly on the ₹8,00,00,00,000.00 balance.
  const ramTxns = [
    { at: '2026-10-05T04:30:00.000Z', type: 'RTGS Credit', amt: 2100000000, cp: 'Lalitha Jewellery Mart Ltd' },
    { at: '2026-10-05T06:05:00.000Z', type: 'RTGS Credit', amt: 1450000000, cp: 'Lalitha Jewellery Mart Ltd' },
    { at: '2026-10-05T07:40:00.000Z', type: 'NEFT Credit', amt: 1900000000, cp: 'Maha Cement' },
    { at: '2026-10-05T09:15:00.000Z', type: 'NEFT Credit', amt: 950000000, cp: 'Maha Cement' },
    { at: '2026-10-05T10:55:00.000Z', type: 'RTGS Credit', amt: 1600000000, cp: 'My Home Industries Private Limited' },
  ];
  let rBal = 0;
  ramTxns.forEach((t) => {
    rBal = round2(rBal + t.amt);
    insTxn.run(mkRef(), ram.id, ram.acctId, 'CREDIT', 'BANK_TRANSFER', t.type, t.amt, 'SUCCESSFUL',
      `${t.type} from ${t.cp}`, t.cp, 'INTERNET_BANKING', rBal, t.at);
  });

  console.log(`  • ${TXNS_TODAY} transactions dated today`);
  console.log('  • accounts, cards, loans, deposits and beneficiaries seeded');

  /* ---- offers ---- */
  const insOffer = db.prepare('INSERT INTO offers (title, description, category, icon, code, start_date, end_date, status, terms, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)');  const offers = [
    ['Smart Bazaar Mega Sale', 'Flat 10% off on orders above ₹999 using your ICICI Bank card.', 'SHOPPING', 'bag', 'SBZ10', 'ACTIVE'],
    ['Sky Travels Getaway', 'Cashback of ₹1,500 on flight bookings made in the app.', 'TRAVEL', 'plane', 'SKY1500', 'ACTIVE'],
    ['Foodie Hub Weekends', 'Enjoy 20% off at partner restaurants, every Saturday and Sunday.', 'DINING', 'coffee', 'FOODIE20', 'ACTIVE'],
    ['TechWorld EMI Fest', 'No-cost EMI on electronics purchases between ₹15,000 and ₹80,000.', 'ELECTRONICS', 'phone', 'TECHNOEMI', 'ACTIVE'],
    ['CinePlex Movie Nights', 'Buy one get one free on weekday movie tickets.', 'ENTERTAINMENT', 'film', 'CINEBOGO', 'ACTIVE'],
    ['Fresh Grocery Basket', '₹200 discount on your first grocery order of the month.', 'SHOPPING', 'cart', 'FRESH200', 'ACTIVE'],
    ['Sky Travels Hotel Escapes', '12% discount on hotel stays booked for weekdays.', 'TRAVEL', 'bed', 'SKYSTAY12', 'ACTIVE'],
    ['StyleStudio Style Pass', 'Extra 15% off on apparel during the festive period.', 'SHOPPING', 'shirt', 'STYLE15', 'ACTIVE'],
    ['Foodie Hub Coffee Club', 'Buy one coffee get one free, all week long.', 'DINING', 'coffee', 'COFFEEBOGO', 'ACTIVE'],
    ['StreamFlix Bundle', 'One month free on annual streaming subscriptions.', 'ENTERTAINMENT', 'film', 'STREAM1M', 'ACTIVE'],
    ['TechWorld Accessory Dash', 'Flat ₹500 off on accessories above ₹2,000.', 'ELECTRONICS', 'headphones', 'TECHACC500', 'ACTIVE'],
    ['CinePlex Première (Draft)', 'An upcoming festive offer — draft in the admin panel.', 'ENTERTAINMENT', 'film', 'DRAFTFILM', 'DRAFT'],
  ];
  offers.forEach(([title, description, category, icon, code, status]) =>
    insOffer.run(title, description, category, icon, code, dayStr(daysAgo(20)), dayStr(daysAgo(-40)), status,
      'Valid till the offer end date. Terms and conditions apply.', nowISO()));

  /* ---- notifications ---- */
  const insNotif = db.prepare('INSERT INTO notifications (user_id, type, title, body, is_read, status, scheduled_at, created_at) VALUES (?,?,?,?,?,?,?,?)');
  insNotif.run(null, 'OFFERS', 'New offers are live', 'Explore 10 fresh offers in the Offers section — shopping, travel, dining and more.', 0, 'SENT', null, iso(daysAgo(1, 8, 0)));
  insNotif.run(null, 'ACCOUNT', 'Scheduled maintenance', 'This will be briefly unavailable between 02:00–02:30 IST.', 0, 'SENT', null, iso(daysAgo(3, 7, 30)));
  [
    ['TRANSACTION', 'Salary credited ₹85,000.00', 'Your current account ending 4521 is credited by ₹85,000.00 (salary).', 1, 1],    ['PAYMENTS', 'Electricity bill paid', '₹1,840.00 paid to City Power Corp — reference recorded in transactions.', 1, 4],
    ['SECURITY', 'New login detected', 'A new sign-in to your account was recorded from Chrome, Windows.', 0, 0],
    ['OFFERS', 'Foodie Hub Weekends is live', 'Enjoy 20% off at partner restaurants this weekend.', 0, 2],
    ['ACCOUNT', 'FD maturity approaching', 'Your Fixed Deposit FD-1001 matures soon.', 0, 6],
    ['TRANSACTION', 'UPI payment of ₹1,200.00', 'Paid to MetroMart@icici from your current account ending 4521.', 0, 0],
    ['PAYMENTS', 'Credit card bill due', 'Minimum due ₹4,700.00 on ICICI Rewards ••4417 (statement).', 0, 5],
  ].forEach(([type, title, body, read, d]) =>
    insNotif.run(hero.id, type, title, body, read, 'SENT', null, iso(daysAgo(d, 9, 15))));

  /* ---- support tickets: exactly 1 open ticket ---- */
  const insTicket = db.prepare(`INSERT INTO support_tickets (code, user_id, category, priority, subject, description, status,
    assigned_admin_id, assigned_admin_name, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
  const insReply = db.prepare('INSERT INTO ticket_replies (ticket_id, author_kind, author_name, message, created_at) VALUES (?,?,?,?,?)');
  const cats = ['ACCOUNT', 'PAYMENTS', 'CARDS', 'LOANS', 'UPI', 'APP_ISSUE', 'OTHER'];
  const subjects = [
    'Unable to complete UPI payment', 'Card block request', 'Statement download query',
    'Beneficiary not visible after adding', 'Reward points not updated', 'PIN reset assistance',
    'Bill payment failed', 'Loan statement query', 'Transaction status shows pending',
    'Cannot login with registered mobile', 'UPI limit clarification', 'FD maturity date clarification',
  ];
  let tktNo = 1001;
  const activeStatuses = ['OPEN', 'OPEN', 'IN_PROGRESS'];
  const adminRows = db.prepare('SELECT id, name, role FROM admin_users').all();
  // Kiran's open ticket
  const kiranTkt = Number(insTicket.run(`TKT-${tktNo++}`, hero.id, 'PAYMENTS', 'MEDIUM',
    'Bill payment failed', 'I tried paying the electricity bill twice and it failed. Please check.',
    'OPEN', null, null, iso(daysAgo(1, 11, 20)), iso(daysAgo(1, 11, 20))).lastInsertRowid);
  insReply.run(kiranTkt, 'CUSTOMER', 'Kiran Sharma', 'It failed at the confirmation step. Could you please check?', iso(daysAgo(1, 11, 21)));

  /* ---- UPI requests: none in the two-account dataset ---- */

  /* ---- devices + login history ---- */
  const insDevice = db.prepare('INSERT INTO devices (user_id, device_name, platform, last_active, is_current) VALUES (?,?,?,?,?)');
  insDevice.run(hero.id, 'Pixel 8', 'Android 15', iso(daysAgo(0, 9, 12)), 1);
  insDevice.run(hero.id, 'Chrome on Windows', 'Windows 11', iso(daysAgo(2, 21, 4)), 0);
  insDevice.run(hero.id, 'iPhone 14', 'iOS 18', iso(daysAgo(11, 19, 30)), 0);
  const insLogin = db.prepare('INSERT INTO login_history (user_id, device, ip, status, created_at) VALUES (?,?,?,?,?)');
  [
    [0, 9, 12, 'Pixel 8 (Device)', 'SUCCESS'],
    [1, 21, 4, 'Chrome on Windows', 'SUCCESS'],
    [2, 14, 40, 'Chrome on Windows', 'FAILED_PIN'],
    [5, 19, 30, 'iPhone 14 (Device)', 'SUCCESS'],
    [9, 10, 2, 'Pixel 8 (Device)', 'SUCCESS'],
    [14, 8, 45, 'Chrome on Windows', 'SUCCESS'],
  ].forEach(([d, h, m, device, st]) => insLogin.run(hero.id, device, '103.21.52.44', st, iso(daysAgo(d, h, m))));

  /* ---- rewards ledgers ---- */
  [
    [1200, 'EARN', 'Monthly salary crediting bonus'],
    [800, 'EARN', 'Bill payments cashback'],
    [500, 'EARN', 'UPI transactions bonus'],
    [-1000, 'REDEEM', 'Redeemed voucher worth ₹1,000'],
    [1750, 'EARN', 'Festive campaign'],
  ].forEach(([delta, type, note]) => db.prepare('INSERT INTO reward_ledger (user_id, delta, type, note, created_at) VALUES (?,?,?,?,?)').run(hero.id, delta, type, note, iso(daysAgo(Math.floor(rand() * 120)))));

  /* ---- audit logs ---- */
  const auditSeed = [
    ['Updated customer account', 'ACCOUNT', '10001', 'CUS-10001', 'Modified balance of account ending 4521 by ₹2,500.00', 'SUCCESS'],
    ['Approved loan', 'LOAN', '3', 'CUS-10001', 'Approved personal loan application PL-7001', 'SUCCESS'],
    ['Suspended customer', 'USER', '10003', 'CUS-10003', 'Account suspended after fraud review', 'SUCCESS'],
    ['Created support notification', 'NOTIFICATION', 'broadcast', null, 'Broadcast maintenance notice to all customers', 'SUCCESS'],
    ['Exported transaction report', 'REPORT', 'txn-2026-10', null, 'Generated CSV export of October transactions', 'SUCCESS'],
    ['Failed login attempt', 'ADMIN', '2', null, 'Invalid password attempt for ops.admin@imobile.local', 'FAILED'],
    ['Blocked card', 'CARD', '1', 'CUS-10001', 'Blocked debit card ending 6719 on customer request', 'SUCCESS'],
    ['Updated system settings', 'SETTING', 'per_txn_limit', null, 'Per-transaction limit set to ₹50,000', 'SUCCESS'],
  ];
  const insAudit = db.prepare('INSERT INTO audit_logs (admin_id, admin_name, action, entity, entity_id, customer_ref, details, ip, result, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)');
  auditSeed.forEach(([action, entity, eid, cref, details, result], i) => {
    insAudit.run(1, 'superadmin', action, entity, eid, cref, details, '106.51.72.19', result, iso(daysAgo(i * 1.5, 11, 5)));
  });

  /* ---- final consistency checks ---- */
  // "Today" is the local calendar day, matching how the dashboard counts it (see
  // localDayRange in db.js). Comparing UTC calendar dates here is what let a freshly
  // seeded database warn that it held 0 transactions for today.
  const [todayFrom, todayTo] = localDayRange(NOW);
  const checks = {
    customers: db.prepare('SELECT COUNT(*) c FROM users').get().c,
    active: db.prepare("SELECT COUNT(*) c FROM users WHERE status='ACTIVE'").get().c,
    txnsToday: db.prepare('SELECT COUNT(*) c FROM transactions WHERE created_at >= ? AND created_at < ?').get(todayFrom, todayTo).c,
    pendingLoans: db.prepare("SELECT COUNT(*) c FROM loans WHERE status='PENDING'").get().c,
    activeTickets: db.prepare("SELECT COUNT(*) c FROM support_tickets WHERE status IN ('OPEN','IN_PROGRESS')").get().c,
    depositsTotal: round2(db.prepare('SELECT COALESCE(SUM(balance),0) s FROM accounts').get().s
      + db.prepare('SELECT COALESCE(SUM(principal),0) s FROM deposits').get().s),
    kiranBalance: db.prepare('SELECT balance b FROM accounts WHERE id = ?').get(hero.acctId).b,
    txnsTotal: db.prepare('SELECT COUNT(*) c FROM transactions').get().c,
  };
  if (checks.txnsToday !== TXNS_TODAY) console.warn(`  ! transactions today = ${checks.txnsToday}, expected ${TXNS_TODAY}`);
  return checks;
  } finally {
    db.exec('PRAGMA synchronous = FULL');
  }
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('seed.js')) {
  const checks = seedAll();
  console.log('iMobile database seeded:');
  console.table(checks);
}
