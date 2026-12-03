# BiDOCS deployment checklist

## Before every release
1. `npm ci` (clean install from the lockfile)
2. `npm run typecheck` — must pass
3. `npm run lint` and `npm run lint:pdf` — must pass
4. `npm test` — must pass (the ledger fuzz test takes about 2 minutes)
5. `npm audit --omit=dev` — must report 0 vulnerabilities
6. `npm run build` — must finish without errors

## Web (Netlify)
- Build command `npm run build`, publish directory `dist` (set in `netlify.toml`).
- `netlify.toml` already sends the CSP, HSTS, `nosniff`, X-Frame-Options, Referrer-Policy and Permissions-Policy headers and the SPA redirect.
- Optional online sync: set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in the Netlify environment (see `.env.example`). Never put a service-role key in any `VITE_` variable.

## Web (Node / Express)
- `npm run build`, then `npm start` (`node server.js`). `PORT` is read from the environment (default 3000).
- Put it behind a TLS-terminating proxy that sets `X-Forwarded-Proto: https`; the server then adds HSTS itself.
- Health check: `GET /api/health`.
- Hashed files under `/assets` are cached for a year; `index.html` is `no-cache`.

## Desktop (Electron)
- `npm run desktop:pack` for an unpacked test build, `npm run desktop:build` for installers.

## Android (Capacitor)
- `npm run android:open` or `npm run android:run` (runs `mobile:sync` first).

## After deploying
- Open the site on a phone, a tablet and a desktop and check: login, Dashboard, POW (New POW, New Quotation, Watermark, PDF attachments, PDF/Word export), Covers (no QR codes), Vault, Bids, Ledger.
- Check the browser console for CSP violations.

## Known limits
- Data lives in the browser (localStorage / IndexedDB). Clearing site data deletes it; use the online sync or exports for backups.
- Local accounts protect against casual access only; real multi-user security needs a server-side backend.
- `connect-src` allows any `https:` host. Narrow it to your sync/API hosts in both `server.js` and `netlify.toml` once those are fixed.
