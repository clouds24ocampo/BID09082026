# BiDOCS deployment & online security checklist

## Before every release
1. `npm ci` (clean install from the lockfile)
2. `npm run typecheck` — must pass
3. `npm run lint` and `npm run lint:pdf` — must pass
4. `npm test` — must pass
5. `npm audit --omit=dev` — must report 0 vulnerabilities
6. `npm run build` — must finish cleanly (production source maps are disabled in `vite.config.ts`)

## Web (Netlify or Vercel)
- **Netlify**: `netlify.toml` builds with `npm run build`, publishes `dist`, enforces strict CSP (no wildcard `https:`, no external fonts, `upgrade-insecure-requests`, `frame-ancestors 'none'`), HSTS (`2 years`), `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex`, `Cache-Control: no-store` on HTML/SW, and immutable caching on `/assets/*`.
- **Vercel**: `vercel.json` enforces the identical security header set and SPA rewrite.
- Optional online sync: set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in the hosting environment (see `.env.example`). Never put a `service_role` or `sb_secret_*` key in any `VITE_` variable — the client actively rejects them at runtime.

## Web (Node / Express — Render, Railway, Fly.io, VPS)
- `npm run build`, then start with:
  - `NODE_ENV=production`
  - `HOST=0.0.0.0` (required on cloud PaaS; defaults to `127.0.0.1` locally for safety)
  - `PORT` (read from environment, default `3000`)
- **Mandatory TLS**: Deploy behind HTTPS (Cloudflare, Render/Railway TLS, or Nginx/Caddy with Let's Encrypt) setting `X-Forwarded-Proto: https`. In production mode, `server.js` automatically 301-redirects `http` proxy requests to `https` and emits HSTS (`max-age=63072000; includeSubDomains; preload`).
- **Private Online Access Gate (Strongly Recommended)**: Set `BIDOCS_GATE_USER` and `BIDOCS_GATE_PASS` in your server environment variables to put timing-safe HTTP Basic Auth in front of the entire web portal so unauthorized internet visitors cannot even load the application.
- **Built-in protections**:
  - Per-IP sliding-window rate limiting (`BIDOCS_API_RATE_MAX=120`, `BIDOCS_SITE_RATE_MAX=600` per minute)
  - Slowloris/connection timeouts (`headersTimeout`, `requestTimeout`, `keepAliveTimeout`)
  - Strict path guard blocking `.env`, `.map`, `.sql`, dotfiles, and source files with `404`
  - Minimal health check: `GET /api/health` returns `{"status":"ok"}` only
  - Local J.A.M.A.I bridge (`127.0.0.1:8000`) is automatically disabled in production / on non-loopback domains

## Securing Supabase Online Sync (When Enabled)
1. Apply `supabase/migrations/20261107000000_sync.sql` (enforces per-user RLS on `sync_records` and `storage.objects`, `with check` on updates, 500-record batch limit, and strict key/tenant validation).
2. In Supabase **Authentication > Providers > Email**: keep **Confirm email** ON.
3. Once your company owner account is created, turn **OFF** *"Allow new users to sign up"* in Supabase Auth settings so strangers on the internet cannot register accounts on your Supabase project.
4. Enable **MFA (TOTP)** and leaked-password protection in Supabase Auth settings.
5. Never expose your `service_role` key anywhere in frontend env vars or git.

## Optional Server-Side AI & Customer Email Delivery (Zero Key Exposure)
BiDOCS AI works out-of-the-box in **Zero-Leak Local Mode** with zero external API keys, and CRM emails open in the user's mail app or download as `.eml` drafts. If you also want server-proxied generative AI or 1-click direct server email delivery when hosted on Node (`server.js`), set these server-only environment variables (never prefix them with `VITE_`):
- **Optional Server AI Proxy (`POST /api/ai/chat`)**:
  - `BIDOCS_AI_PROVIDER=gemini` (or `openai` | `ollama`)
  - `BIDOCS_AI_API_KEY=<server-only-key>` (not needed for `ollama`; set `BIDOCS_OLLAMA_URL` instead)
  - `BIDOCS_AI_MODEL=<optional model override>`
- **Optional Server Customer Email Relay (`POST /api/crm/send`)**:
  - `BIDOCS_EMAIL_PROVIDER=resend` (or `brevo`)
  - `BIDOCS_EMAIL_API_KEY=<server-only-key>`
  - `BIDOCS_EMAIL_FROM=sales@yourdomain.ph` (must be a verified sender domain)

## Desktop (Electron) & Android (Capacitor)
- Desktop: `npm run desktop:pack` / `npm run desktop:build`
- Android: `npm run android:open` or `npm run android:run` (runs `mobile:sync` first)

## After deploying online
- Verify HTTPS padlock and inspect response headers (`Content-Security-Policy`, `Strict-Transport-Security`, `X-Frame-Options: DENY`, `X-Robots-Tag: noindex`).
- Verify `/.env`, `/server.js`, and `/assets/*.map` return `404`.
- Open DevTools Console and Network tab: confirm **0 CSP errors** and **0 unexpected outbound requests**.
- Test login, Dashboard, POW, Vault, Bids, Ledger, and Transportation on desktop and mobile.
