import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const DEFAULT_PORT = Number(process.env.PORT) || 3000;
const BIND_HOST = process.env.HOST || '127.0.0.1';

// Zero-leak strict CSP (keep in sync with netlify.toml & electron/main.cjs):
// - No wildcard https: in connect-src or img-src (blocks unauthorized data exfiltration).
// - No external fonts, third-party scripts, or third-party frames.
// - connect-src permits only self, local in-memory blobs/data URLs, and official opt-in Supabase cloud sync.
const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; connect-src 'self' data: blob: http://127.0.0.1:8000 https://*.supabase.co https://*.supabase.in; frame-src 'self' data: blob:; object-src 'self' data: blob:; worker-src 'self' blob:; manifest-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

// Security & Zero-Exposure Headers (must precede routes/static to apply to every response)
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), interest-cohort=(), payment=(), usb=()');
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  // HSTS when served over HTTPS (directly or via a TLS-terminating proxy)
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  }
  if (req.path.startsWith('/api')) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
  }
  next();
});

// Same-origin only (Vite proxies /api in dev), so no permissive CORS headers are emitted.
app.use(express.json({ limit: '100kb' }));

// Serve static assets if dist exists (never serve dotfiles or source maps)
const distPath = path.join(__dirname, 'dist');
if (fs.existsSync(distPath)) {
  app.use(express.static(distPath, {
    dotfiles: 'deny',
    maxAge: '1h',
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.html')) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      } else if (/[\\/]assets[\\/].+-[A-Za-z0-9_-]{8}\.\w+$/.test(filePath)) {
        // Vite fingerprints these file names, so they can be cached for a year
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      }
    }
  }));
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
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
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
    console.log(`================================================================`);
    console.log(`  BiDOCS - PHILIPPINE PUBLIC BIDDING PLATFORM (Node.js Express) `);
    console.log(`  Quantum Cloud Corporation - Enterprise Portal                `);
    console.log(`  Local URL:  http://${host}:${port}                            `);
    console.log(`  Statute:    RA 12009 (NGPA) & RA 9184 Dual-Regime Enabled     `);
    console.log(`================================================================`);
  });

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
