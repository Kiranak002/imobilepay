/** Formatting helpers shared by API responses and generated documents. */

/**
 * Every timestamp this app renders is the bank's own clock time, IST — never the host's.
 * Containers run UTC; without this pin a statement or console row for a 5 October credit
 * read "10:55 am" while the customer's app showed it at "04:25 pm". src/tz.js pins the same
 * zone for the process clock (day bounds, seed walls) and public/customer/core.js for the
 * app, so no two views can ever disagree.
 */
const IST = 'Asia/Kolkata';

export function maskAccount(no) {
  const s = String(no || '');
  return 'XXXX XXXX ' + s.slice(-4);
}

export function maskCard(last4) {
  return 'XXXX XXXX XXXX ' + last4;
}

export function maskMobile(m) {
  const s = String(m || '');
  return s.length >= 10 ? s.slice(0, 2) + 'XXXXXX' + s.slice(-2) : s;
}

export function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: IST });
}

/** MM/YY, the way a card prints it — used for the VALID FROM field, on the bank's clock. */
export function fmtMonthYear(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-GB', { month: '2-digit', year: '2-digit', timeZone: IST })
    .formatToParts(d).reduce((acc, p) => ({ ...acc, [p.type]: p.value }), {});
  return `${parts.month}/${parts.year}`;
}

export function fmtDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true,
    timeZone: IST,
  });
}

/** Clock time on its own — never built by splitting a locale string apart, because the
 *  date/time pattern (its separator) changes with the ICU version: some builds emit
 *  "08 Oct 2026 at 01:35 am", and splitting on the comma then leaks the whole date into
 *  the Time field. */
export function fmtTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: IST });
}

export function csvEscape(v) {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function toCSV(headers, rows) {
  const lines = [headers.map(csvEscape).join(',')];
  for (const r of rows) lines.push(r.map(csvEscape).join(','));
  return '﻿' + lines.join('\r\n') + '\r\n'; // BOM so Excel opens UTF-8 correctly
}

export function daysBetween(a, b) {
  return Math.round((new Date(b) - new Date(a)) / 86400000);
}

export function addDays(date, days) {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

export function nextMonthDate(date, months) {
  const d = new Date(date);
  d.setMonth(d.getMonth() + months);
  return d;
}
