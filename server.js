/**
 * iMobile - local server.
 * Serves:
 *   /                 -> Customer mobile app (SPA)
 *   /superadmin       -> Super Admin panel (separate SPA, separate look & auth)
 *   /api/*            -> JSON API with session auth + role-based authorization
 *   /branding/*       -> admin-uploaded branding images
 */
import './src/tz.js'; // the bank's clock (IST) — before anything reads a Date
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, initSchema, nowISO, round2, BRANDING_DIR } from './src/db.js';
import { Router, sendJson, sendBlob, readJsonBody, parseQuery, serveStatic } from './src/http.js';
import { authorize, HttpError, getSession, tokenFromReq } from './src/auth.js';
import { registerAuthRoutes } from './src/api/auth.js';
import { registerCustomerRoutes } from './src/api/customer.js';
import { registerAdminRoutes } from './src/api/admin.js';
import { seedAll, SEED_VERSION } from './src/seed.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.DEMO_PORT || (process.env.PORT && process.env.PORT !== '0' ? process.env.PORT : 4400));
const HOST = process.env.HOST || '0.0.0.0';
// Per-process build tag — stamped into asset URLs so edge/HTTP caches can never
// serve a previous build's code after a deploy (see serveStatic versioning).
const BUILD = Date.now().toString(36);

initSchema();
// Data version guard: whenever the seeded dataset changes, old databases reseed
// automatically on next boot so the live volume always carries the current content.
// Bump SEED_VERSION in src/seed.js to publish a new dataset.
const storedSeed = db.prepare("SELECT value FROM settings WHERE key='seed_version'").get();
if (!storedSeed || storedSeed.value !== SEED_VERSION) {
  console.log(`[iMobile] seed_version ${storedSeed ? storedSeed.value : 'missing'} → ${SEED_VERSION} — reseeding database…`);
  try {
    seedAll();
    console.log('[iMobile] reseed complete');
  } catch (e) {
    console.error('[iMobile] reseed failed:', (e && e.stack) || e);
  }
}
// Backfill branding setting defaults (INSERT OR IGNORE) so the admin console always
// shows the effective values and a save cannot silently drop a default.
for (const [k, v] of [
  ['splash_foot', 'App Ver 8.0'], ['splash_logo', ''], ['splash_image', ''],
  ['topbar_name', ''], ['topbar_logo', ''],
]) {
  db.prepare('INSERT OR IGNORE INTO settings (key, value, updated_at, updated_by) VALUES (?,?,?,?)')
    .run(k, v, nowISO(), 'system');
}

const router = new Router();
registerAuthRoutes(router);
registerCustomerRoutes(router);
registerAdminRoutes(router);

function clientIp(req) {
  // Realistic source address: prefer the peer address, otherwise a stable public-looking IP.
  const ra = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  if (ra && ra !== '::1' && !ra.startsWith('127.') && !ra.startsWith('10.') && !ra.startsWith('192.168.')) return ra;
  return '103.21.52.44';
}
function clientDevice(req) {
  const ua = req.headers['user-agent'] || '';
  if (/iPhone|iPad/i.test(ua)) return 'iOS device';
  if (/Android/i.test(ua)) return 'Android device';
  if (/Windows/i.test(ua)) return 'Chrome on Windows';
  if (/Mac/i.test(ua)) return 'Safari on macOS';
  return 'Unknown device';
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  try {
    /* ---------- API ---------- */
    if (pathname.startsWith('/api/')) {
      const match = router.match(req.method, pathname);
      if (!match) throw new HttpError(404, `No API route for ${req.method} ${pathname}`);
      const meta = match.route.meta || {};
      let body = {};
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
        // branding uploads carry a base64 image — allow a larger body for those only
        body = await readJsonBody(req, pathname.startsWith('/api/admin/branding/') ? 4 * 1024 * 1024 : 1024 * 1024);
      }
      const ctx = {
        req, res, params: match.params, query: parseQuery(url.search), body,
        ip: clientIp(req), ua: req.headers['user-agent'] || '', device: clientDevice(req),
        token: tokenFromReq(req), principal: null,
      };
      // Server-side authorization (role gates) — never rely on hidden UI buttons.
      if (meta.roles) {
        ctx.principal = authorize(req, meta.roles);
      } else if (meta.optionalAuth) {
        try { ctx.principal = authorize(req, null); } catch { ctx.principal = null; }
      }
      const out = match.route.handler(ctx);
      if (out && typeof out === 'object' && out.__download) {
        const d = out.__download;
        const buffer = d.buffer || Buffer.from(d.content ?? '', 'utf8');
        return sendBlob(res, 200, buffer, d.contentType, d.filename);
      }
      return sendJson(res, 200, out);
    }

    /* ---------- static apps ---------- */
    if (pathname === '/superadmin') {
      // Trailing slash so the app's relative asset URLs (./app.js, ./styles.css) resolve
      // inside /superadmin/ instead of the customer app at the site root.
      res.writeHead(302, { Location: '/superadmin/' });
      return res.end();
    }
    if (pathname.startsWith('/superadmin/')) {
      const rel = pathname.replace(/^\/superadmin/, '') || '/';
      const ok = serveStatic(res, path.join(PUBLIC_DIR, 'admin'), rel, BUILD);
      if (!ok) sendJson(res, 404, { error: 'Admin app not found' });
      return;
    }
    if (pathname === '/health') {
      return sendJson(res, 200, { ok: true, app: 'iMobile', time: nowISO() });
    }
    /* admin-uploaded branding images (stored beside the database) */
    if (pathname.startsWith('/branding/')) {
      const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };
      const name = path.basename(pathname); // traversal-safe
      const file = path.join(BRANDING_DIR, name);
      if (!MIME[path.extname(name).toLowerCase()] || !fs.existsSync(file)) {
        return sendJson(res, 404, { error: 'Not found' });
      }
      const buf = fs.readFileSync(file);
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(name).toLowerCase()],
        'Content-Length': buf.length,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      return res.end(buf);
    }
    const ok = serveStatic(res, path.join(PUBLIC_DIR, 'customer'), pathname === '/' ? '/' : pathname, BUILD);
    if (!ok) sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    const status = err && err.status ? err.status : 500;
    if (status >= 500) console.error('[iMobile] server error:', err);
    sendJson(res, status, { error: err && err.message ? err.message : 'Internal server error' });
  }
});

/* ---------- housekeeping jobs ---------- */
// 1. activate scheduled notifications
// 2. expire old sessions
setInterval(() => {
  try {
    db.prepare(
      `UPDATE notifications SET status='SENT', scheduled_at=NULL
       WHERE status='SCHEDULED' AND scheduled_at IS NOT NULL AND scheduled_at <= ?`
    ).run(nowISO());
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(nowISO());
  } catch (e) {
    console.error('[iMobile] housekeeping error:', e);
  }
}, 15000);

server.listen(PORT, HOST, () => {
  console.log('');
  console.log('  ┌─────────────────────────────────────────────────────┐');
  console.log('  │  ' + 'iMobile — digital banking'.padEnd(53) + '│');
  console.log('  │  ' + 'iMobile Pay by ICICI Bank'.padEnd(53) + '│');
  console.log('  └─────────────────────────────────────────────────────┘');
  console.log(`  Customer app   : http://localhost:${PORT}/`);
  console.log(`  Super Admin    : http://localhost:${PORT}/superadmin`);
  console.log(`  API health     : http://localhost:${PORT}/health`);
  console.log('');
});

export default server;
