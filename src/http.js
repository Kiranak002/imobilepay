/**
 * iMobile - minimal HTTP toolkit (router, body parsing, static files).
 * Zero dependencies.
 */
import fs from 'node:fs';
import path from 'node:path';

export class Router {
  constructor() { this.routes = []; }
  add(method, pattern, handler, meta = {}) {
    const keys = [];
    const rx = pattern.replace(/\/:([A-Za-z0-9_]+)/g, (_, k) => { keys.push(k); return '/([^/]+)'; });
    this.routes.push({ method, rx: new RegExp('^' + rx + '$'), keys, handler, meta, pattern });
    return this;
  }
  get(p, h, m) { return this.add('GET', p, h, m); }
  post(p, h, m) { return this.add('POST', p, h, m); }
  put(p, h, m) { return this.add('PUT', p, h, m); }
  patch(p, h, m) { return this.add('PATCH', p, h, m); }
  del(p, h, m) { return this.add('DELETE', p, h, m); }
  match(method, pathname) {
    for (const r of this.routes) {
      if (r.method !== method) continue;
      const m = r.rx.exec(pathname);
      if (!m) continue;
      const params = {};
      r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      return { route: r, params };
    }
    return null;
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.csv': 'text/csv; charset=utf-8', '.pdf': 'application/pdf',
  '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8',
};

export function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(body);
}

export function sendBlob(res, status, buffer, contentType, filename) {
  const headers = {
    'Content-Type': contentType,
    'Content-Length': buffer.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  if (filename) headers['Content-Disposition'] = `attachment; filename="${filename}"`;
  res.writeHead(status, headers);
  res.end(buffer);
}

export function readJsonBody(req, limitBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limitBytes) { reject(new Error('Request body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new Error('Invalid JSON body')); }
    });
    req.on('error', reject);
  });
}

export function parseQuery(search) {
  const q = {};
  if (!search) return q;
  for (const [k, v] of new URLSearchParams(search)) q[k] = v;
  return q;
}

/* ------------------------------------------------------------------------
 * Build-tag versioning. The hosting edge caches .js/.css for hours regardless
 * of origin headers, so a deploy would leave visitors on stale code. HTML is
 * never edge-cached — we stamp a per-process build tag into asset URLs (HTML)
 * and relative import specifiers (JS) so every deploy gets fresh URLs.
 * ---------------------------------------------------------------------- */
function versionJs(src, v) {
  return src
    .replace(/((?:from\s+|import\s*\(\s*|import\s+))(['"])(\.\.?\/[^'"\s)]+)(['"])/g,
      (m, pre, q, spec, q2) => (spec.includes('?') ? m : `${pre}${q}${spec}?v=${v}${q2}`))
    .replace(/(register\(\s*)(['"])(\.\/[^'"\s]+)(['"])/g,
      (m, pre, q, spec, q2) => (spec.includes('?') ? m : `${pre}${q}${spec}?v=${v}${q2}`));
}
function versionHtml(src, v) {
  return src.replace(/((?:href|src)=["'])(\.\/[^"'>]+)(["'])/g,
    (m, pre, url, post) => (url.includes('?') ? m : `${pre}${url}?v=${v}${post}`));
}

/** Serve a static file with traversal protection. Returns true when handled.
 *  Pass a buildTag to version-referenced assets (see versionJs/versionHtml). */
export function serveStatic(res, rootDir, urlPath, buildTag = null) {
  let rel = decodeURIComponent(urlPath.split('?')[0]);
  if (rel.endsWith('/')) rel += 'index.html';
  const abs = path.normalize(path.join(rootDir, rel));
  if (!abs.startsWith(path.normalize(rootDir))) return false;
  let target = abs;
  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    // SPA fallback inside the same app directory
    const indexFile = path.join(rootDir, 'index.html');
    if (fs.existsSync(indexFile)) target = indexFile; else return false;
  }
  const ext = path.extname(target).toLowerCase();
  let body = fs.readFileSync(target);
  if (buildTag && ext === '.js') body = Buffer.from(versionJs(body.toString('utf8'), buildTag), 'utf8');
  if (buildTag && ext === '.html') body = Buffer.from(versionHtml(body.toString('utf8'), buildTag), 'utf8');
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': body.length,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
  return true;
}
