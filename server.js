import crypto from 'crypto';
import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const DEFAULT_PORT = Number(process.env.PORT) || 3000;
const BIND_HOST = process.env.HOST || '127.0.0.1';
const IS_PROD = process.env.NODE_ENV === 'production';
const IS_LOOPBACK_HOST = BIND_HOST === '127.0.0.1' || BIND_HOST === 'localhost' || BIND_HOST === '::1';
// Only permit local J.A.M.A.I loopback bridge when explicitly running locally in non-production.
const ALLOW_LOCAL_BRIDGE =
  process.env.BIDOCS_ALLOW_LOCAL_BRIDGE === 'true' || (!IS_PROD && IS_LOOPBACK_HOST);

// Trust first reverse-proxy hop in cloud hosting (Render, Railway, Fly, Nginx, Cloudflare) when enabled or in production.
if (process.env.TRUST_PROXY === 'true' || IS_PROD) {
  app.set('trust proxy', 1);
}

// Zero-leak strict CSP (keep in sync with netlify.toml, vercel.json & electron/main.cjs):
// - No wildcard https: in connect-src or img-src (blocks unauthorized data exfiltration).
// - No external fonts, third-party scripts, or third-party frames.
// - connect-src permits only self, local in-memory blobs/data URLs, and official opt-in Supabase cloud sync.
// - Never permits http://127.0.0.1:8000 when hosted online (prevents Private Network Access probing).
const CONNECT_SOURCES = [
  "'self'",
  'data:',
  'blob:',
  ...(ALLOW_LOCAL_BRIDGE ? ['http://127.0.0.1:8000'] : []),
  'https://*.supabase.co',
  'https://*.supabase.in',
].join(' ');

const CSP =
  `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; connect-src ${CONNECT_SOURCES}; frame-src 'self' data: blob:; object-src 'self' data: blob:; worker-src 'self' blob:; manifest-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests`;

// Local dev over plain http://127.0.0.1 must not receive upgrade-insecure-requests (would break self-requests over http).
const CSP_EFFECTIVE = IS_PROD ? CSP : CSP.replace('; upgrade-insecure-requests', '');

// Security & Zero-Exposure Headers (must precede routes/static to apply to every response)
app.disable('x-powered-by');
app.disable('etag');

// Reject dangerous or unneeded HTTP methods
const ALLOWED_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
app.use((req, res, next) => {
  if (!ALLOWED_METHODS.has(req.method)) {
    res.setHeader('Allow', 'GET, HEAD, OPTIONS');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  next();
});

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Permissions-Policy',
    'camera=(), microphone=(), geolocation=(), interest-cohort=(), payment=(), usb=(), browsing-topics=()',
  );
  res.setHeader('Content-Security-Policy', CSP_EFFECTIVE);
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive, nosnippet');
  res.setHeader('Origin-Agent-Cluster', '?1');

  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  if (isHttps) {
    res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
  }

  // Enforce HTTPS in production when behind a TLS-terminating reverse proxy
  if (IS_PROD && req.headers['x-forwarded-proto'] === 'http' && req.path !== '/api/health') {
    const rawHost = String(req.headers.host || '').trim();
    if (/^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(rawHost)) {
      return res.redirect(301, `https://${rawHost}${req.originalUrl}`);
    }
    return res.status(400).send('Bad Request');
  }

  if (req.path.startsWith('/api')) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
  }
  next();
});

// Bounded sliding-window per-IP rate limiter (DoS & brute-force protection for online deployments)
const RATE_WINDOW_MS = 60_000;
const API_RATE_MAX = Number(process.env.BIDOCS_API_RATE_MAX) || 120;
const SITE_RATE_MAX = Number(process.env.BIDOCS_SITE_RATE_MAX) || 600;
const MAX_TRACKED_IPS = 10_000;
const rateBuckets = new Map();

function checkRateLimit(bucketKey, maxHits) {
  const now = Date.now();
  const entry = rateBuckets.get(bucketKey);
  if (!entry || now >= entry.resetAt) {
    if (rateBuckets.size >= MAX_TRACKED_IPS) {
      // Evict oldest entry to keep memory strictly bounded
      const oldestKey = rateBuckets.keys().next().value;
      if (oldestKey !== undefined) rateBuckets.delete(oldestKey);
    }
    rateBuckets.set(bucketKey, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return { allowed: true, retryAfterSec: 0 };
  }
  entry.count += 1;
  if (entry.count > maxHits) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }
  return { allowed: true, retryAfterSec: 0 };
}

app.use((req, res, next) => {
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  const isApi = req.path.startsWith('/api');
  const { allowed, retryAfterSec } = checkRateLimit(
    `${isApi ? 'api' : 'site'}:${ip}`,
    isApi ? API_RATE_MAX : SITE_RATE_MAX,
  );
  if (!allowed) {
    res.setHeader('Retry-After', String(retryAfterSec));
    return res.status(429).json({ error: 'Too many requests. Please slow down.' });
  }
  next();
});

// Optional server-side site access gate (HTTP Basic Auth) for private online deployments.
// Set BIDOCS_GATE_USER and BIDOCS_GATE_PASS in environment variables to lock down the entire site.
const GATE_USER = process.env.BIDOCS_GATE_USER || '';
const GATE_PASS = process.env.BIDOCS_GATE_PASS || '';

function timingSafeEqualStr(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

if (GATE_USER && GATE_PASS) {
  app.use((req, res, next) => {
    // Keep minimal health check reachable for platform liveness probes
    if (req.path === '/api/health') return next();
    const header = req.headers.authorization || '';
    if (header.startsWith('Basic ')) {
      try {
        const decoded = Buffer.from(header.slice(6).trim(), 'base64').toString('utf8');
        const sep = decoded.indexOf(':');
        if (sep > 0) {
          const user = decoded.slice(0, sep);
          const pass = decoded.slice(sep + 1);
          if (timingSafeEqualStr(user, GATE_USER) && timingSafeEqualStr(pass, GATE_PASS)) {
            return next();
          }
        }
      } catch {
        /* invalid base64 */
      }
    }
    res.setHeader('WWW-Authenticate', 'Basic realm="BiDOCS Restricted Portal", charset="UTF-8"');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    return res.status(401).send('Authentication required.');
  });
}

// Explicitly block probing of sensitive file extensions / source files
const BLOCKED_PATH_RE =
  /(?:^|\/)(?:\.[^/]+|server\.js|package(?:-lock)?\.json|tsconfig.*\.json|vite\.config\.\w+|netlify\.toml|vercel\.json)$|\.(?:map|env|sql|ts|tsx|bak|log|pem|key)$/i;
app.use((req, res, next) => {
  let decodedPath = req.path;
  try {
    decodedPath = decodeURIComponent(req.path);
  } catch {
    return res.status(400).json({ error: 'Malformed path' });
  }
  if (decodedPath.includes('..') || BLOCKED_PATH_RE.test(decodedPath)) {
    return res.status(404).json({ error: 'Not found' });
  }
  next();
});

// Same-origin only (Vite proxies /api in dev), so no permissive CORS headers are emitted.
app.use(express.json({ limit: '100kb' }));

// Serve static assets if dist exists (never serve dotfiles or source maps)
const distPath = path.join(__dirname, 'dist');
if (fs.existsSync(distPath)) {
  app.use(
    express.static(distPath, {
      dotfiles: 'deny',
      etag: false,
      maxAge: '1h',
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html') || filePath.endsWith('sw.js')) {
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
        } else if (/[\\/]assets[\\/].+-[A-Za-z0-9_-]{8}\.\w+$/.test(filePath)) {
          // Vite fingerprints these file names, so they can be cached for a year
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    }),
  );
}

// Minimal health check (zero business data, zero uptime/clock fingerprinting)
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' });
});

// Explicit 404 for unknown API paths (never leak HTML or internal route information)
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// Wildcard SPA route if dist exists (Express 5 compatible)
if (fs.existsSync(distPath)) {
  app.use((req, res, next) => {
    if (req.method === 'GET' && !req.path.startsWith('/api')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.sendFile(path.join(distPath, 'index.html'));
    } else {
      next();
    }
  });
}

// Global API Error Handler (never exposes stack traces or internal details)
app.use((err, _req, res, _next) => {
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({ error: 'Malformed request' });
  }
  console.error('[BiDOCS API ERROR]', err?.message || 'Unknown error');
  res.status(500).json({ error: 'Internal server error' });
});

// --------------------------------------------------------------------------
// Start Server with Resilient Port Fallback (loopback-only unless HOST is set)
// --------------------------------------------------------------------------
export function startServer(port = DEFAULT_PORT, host = BIND_HOST) {
  const server = app.listen(port, host, () => {
    console.log(`[BiDOCS] Server listening on http://${host}:${port} (mode=${IS_PROD ? 'production' : 'local'}, gate=${GATE_USER && GATE_PASS ? 'enabled' : 'off'})`);
  });

  // Slowloris & connection exhaustion timeouts
  server.headersTimeout = 15_000;
  server.requestTimeout = 30_000;
  server.keepAliveTimeout = 5_000;

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.warn(`[BiDOCS SERVER] Port ${port} is in use. Trying fallback port ${port + 1}...`);
      startServer(port + 1, host);
    } else {
      console.error('[BiDOCS SERVER ERROR]', err?.message || err);
      process.exit(1);
    }
  });

  const shutdown = () => {
    server.close(() => {
      process.exit(0);
    });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  return server;
}

// If executed directly via `node server.js`
if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('server.js')) {
  startServer(Number(DEFAULT_PORT), BIND_HOST);
}

export default app;
