/**
 * Request guard for the web / dev mail bridge.
 * Every request must: come from the loopback interface, carry a loopback Host header (blocks DNS rebinding), come from the
 * app's own origin (no CORS for anyone else), present the random per-run token, and stay inside a rate limit.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const newToken = () => randomBytes(32).toString('hex');

export const isLoopbackAddress = (a) => !!a && (a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1' || /^127\./.test(a));

export function isLoopbackHost(hostHeader) {
  if (!hostHeader) return false;
  const h = String(hostHeader).toLowerCase().replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  return h === '127.0.0.1' || h === 'localhost' || h === '::1';
}

const digest = (s) => createHash('sha256').update(String(s)).digest();
export const tokensEqual = (a, b) => !!a && !!b && timingSafeEqual(digest(a), digest(b));

/**
 * @param {{ token: string, allowedOrigins?: string[], maxPerMinute?: number, now?: () => number }} opts
 */
export function createGuard({ token, allowedOrigins = [], maxPerMinute = 120, now = Date.now }) {
  const hits = [];

  const common = ({ remoteAddress, headers }) => {
    if (!isLoopbackAddress(remoteAddress)) return { ok: false, status: 403, error: 'Local connections only.' };
    if (!isLoopbackHost(headers.host)) return { ok: false, status: 403, error: 'Unexpected Host header.' };
    const origin = headers.origin;
    if (origin) {
      const sameOrigin = origin === `http://${headers.host}` || origin === `https://${headers.host}`;
      if (!sameOrigin && !allowedOrigins.includes(origin)) return { ok: false, status: 403, error: 'Origin not allowed.' };
    }
    const site = headers['sec-fetch-site'];
    if (site === 'cross-site') return { ok: false, status: 403, error: 'Cross-site request refused.' };
    return null;
  };

  const limited = () => {
    const t = now();
    while (hits.length && hits[0] <= t - 60_000) hits.shift();
    if (hits.length >= maxPerMinute) return true;
    hits.push(t);
    return false;
  };

  return {
    /** Handshake: same checks, no token yet (this is where the page learns the token). */
    checkHandshake(req) {
      return common(req) ?? (limited() ? { ok: false, status: 429, error: 'Too many requests.' } : { ok: true });
    },
    check(req) {
      const bad = common(req);
      if (bad) return bad;
      if (!tokensEqual(req.headers['x-bidocs-mail-token'], token)) return { ok: false, status: 401, error: 'Missing or wrong token.' };
      if (limited()) return { ok: false, status: 429, error: 'Too many requests.' };
      return { ok: true };
    },
  };
}
