/**
 * iMobile - authentication + role based access control (local only).
 * scrypt password/PIN hashing, session tokens, role guards.
 * Authorization is enforced HERE (data layer), never only in the UI.
 */
import crypto from 'node:crypto';
import { db, nowISO } from './db.js';

const SESSION_TTL_HOURS = 12;

export function hashSecret(secret, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(secret), salt, 32).toString('hex');
  return { hash, salt };
}

export function verifySecret(secret, hash, salt) {
  const candidate = crypto.scryptSync(String(secret), salt, 32).toString('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(candidate, 'hex'), Buffer.from(hash, 'hex'));
  } catch {
    return false;
  }
}

export function createSession({ subjectKind, subjectId, role, ip = '103.21.52.44', userAgent = '' }) {
  const token = crypto.randomBytes(32).toString('hex');
  const created = new Date();
  const expires = new Date(created.getTime() + SESSION_TTL_HOURS * 3600 * 1000);
  db.prepare(
    `INSERT INTO sessions (token, subject_kind, subject_id, role, ip, user_agent, created_at, expires_at)
     VALUES (?,?,?,?,?,?,?,?)`
  ).run(token, subjectKind, subjectId, role, ip, userAgent, created.toISOString(), expires.toISOString());
  return { token, expiresAt: expires.toISOString() };
}

export function getSession(token) {
  if (!token) return null;
  const row = db.prepare('SELECT * FROM sessions WHERE token = ?').get(token);
  if (!row) return null;
  if (new Date(row.expires_at) < new Date()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }
  return row;
}

export function destroySession(token) {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
}

export function destroyAllSessions(subjectKind, subjectId) {
  db.prepare('DELETE FROM sessions WHERE subject_kind = ? AND subject_id = ?').run(subjectKind, subjectId);
}

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function tokenFromReq(req) {
  const h = req.headers['authorization'] || '';
  if (h.startsWith('Bearer ')) return h.slice(7).trim();
  const cookie = req.headers['cookie'] || '';
  const m = cookie.match(/(?:^|;\s*)demo_token=([^;]+)/);
  return m ? m[1] : null;
}

/**
 * Authorize a request against required roles.
 * Returns the session's principal record (customer user or admin user).
 * Throws HttpError(401/403) when unauthorized — the UI is never trusted.
 */
export function authorize(req, allowedRoles) {
  const token = tokenFromReq(req);
  const session = getSession(token);
  if (!session) throw new HttpError(401, 'Authentication required');
  if (allowedRoles && allowedRoles.length && !allowedRoles.includes(session.role)) {
    throw new HttpError(403, `Role ${session.role} is not allowed to access this resource`);
  }
  if (session.subject_kind === 'CUSTOMER') {
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(session.subject_id);
    if (!user) throw new HttpError(401, 'Unknown customer');
    if (user.status !== 'ACTIVE') throw new HttpError(403, 'Account is ' + user.status.toLowerCase());
    return { kind: 'CUSTOMER', role: 'CUSTOMER', user, token: session.token };
  }
  const admin = db.prepare('SELECT * FROM admin_users WHERE id = ?').get(session.subject_id);
  if (!admin) throw new HttpError(401, 'Unknown administrator');
  if (admin.status !== 'ACTIVE') throw new HttpError(403, 'Admin account is disabled');
  return { kind: 'ADMIN', role: admin.role, admin, token: session.token };
}
