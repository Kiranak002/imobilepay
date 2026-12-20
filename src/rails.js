/**
 * iMobile — inter-bank transfer rails (IMPS / NEFT / RTGS).
 *
 * A beneficiary transfer leaves the bank over one of India's three retail rails, and each
 * has its own floor and ceiling: IMPS is instant and capped, NEFT and RTGS are not capped
 * (RTGS is the high-value rail, so it starts at ₹2,00,000). The numbers live in system
 * settings so the operations desk can move them from the console without a deploy — a
 * ceiling of 0 means "no upper limit".
 *
 * This module is the single source of truth for those rules: the customer API enforces
 * them, the transfer screen displays them and the console edits them.
 */
import { db } from './db.js';

export const RAIL_KEYS = ['IMPS', 'NEFT', 'RTGS'];

export const RAIL_NAMES = {
  IMPS: { name: 'IMPS', full: 'Immediate Payment Service' },
  NEFT: { name: 'NEFT', full: 'National Electronic Funds Transfer' },
  RTGS: { name: 'RTGS', full: 'Real Time Gross Settlement' },
};

/** Floors and ceilings in rupees; max 0 = no upper limit. */
export const RAIL_DEFAULTS = {
  IMPS: { min: 1, max: 500000 },
  NEFT: { min: 1000, max: 0 },
  RTGS: { min: 200000, max: 0 },
};

/** Settings keys the console writes — one floor and one ceiling per rail. */
export const RAIL_SETTING_KEYS = RAIL_KEYS.flatMap((k) => [`${k.toLowerCase()}_min_limit`, `${k.toLowerCase()}_max_limit`]);

/**
 * What a customer is told about a payment that has not been cleared yet.
 *
 * It deliberately names the bank's own office and nothing else: the customer never learns
 * that a panel in the back office is holding the payment, only that clearance is pending.
 */
export const PENDING_REMARK = 'Approval pending with the Regional Head Office';

function settingsMap() {
  return Object.fromEntries(db.prepare('SELECT key, value FROM settings').all().map((r) => [r.key, r.value]));
}

/** { IMPS: {min, max}, NEFT: {...}, RTGS: {...} } — settings override the defaults. */
export function railLimits() {
  const s = settingsMap();
  const out = {};
  for (const key of RAIL_KEYS) {
    const d = RAIL_DEFAULTS[key];
    const raw = { min: s[`${key.toLowerCase()}_min_limit`], max: s[`${key.toLowerCase()}_max_limit`] };
    const min = raw.min === undefined || raw.min === '' ? d.min : Number(raw.min);
    const max = raw.max === undefined || raw.max === '' ? d.max : Number(raw.max);
    out[key] = { min: Number.isFinite(min) && min >= 0 ? min : d.min, max: Number.isFinite(max) && max >= 0 ? max : d.max };
  }
  return out;
}

const inr = (n) => '₹' + Number(n).toLocaleString('en-IN');

/** The one-line limit summary shown next to a rail on the transfer screen. */
export function railHint(key, lim) {
  const blurb = { IMPS: 'Instant, 24x7', NEFT: 'Settled in half-hourly batches', RTGS: 'Real-time, high value' }[key] || '';
  const floor = lim.min > 0 ? `Minimum ${inr(lim.min)}` : 'No minimum';
  const ceiling = lim.max > 0 ? `up to ${inr(lim.max)} per transaction` : 'no upper limit';
  return `${blurb} · ${floor} · ${ceiling}`;
}

/** One rail, ready for the app: `{key, name, full, min, max, hint}`. */
export function railInfo(key) {
  const k = RAIL_KEYS.includes(String(key || '').toUpperCase()) ? String(key).toUpperCase() : null;
  if (!k) return null;
  const lim = railLimits()[k];
  return { key: k, ...RAIL_NAMES[k], min: lim.min, max: lim.max, hint: railHint(k, lim) };
}

/** All three rails, in IMPS → NEFT → RTGS order. */
export function railList() {
  return RAIL_KEYS.map((k) => railInfo(k));
}

/** The ledger label a rail writes on its row: "IMPS Transfer", "RTGS Transfer", … */
export function railType(key) {
  return `${key} Transfer`;
}

/**
 * Why an amount is not allowed on this rail, or null when it is fine. The caller turns
 * the string into its own error type (the API uses BizError).
 */
export function railViolation(key, amount) {
  const info = railInfo(key);
  if (!info) return null;
  if (info.min > 0 && amount < info.min) return `${info.name} requires a minimum of ${inr(info.min)}`;
  if (info.max > 0 && amount > info.max) return `${info.name} transfers are limited to ${inr(info.max)} per transaction`;
  return null;
}
