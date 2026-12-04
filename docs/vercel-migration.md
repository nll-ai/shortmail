# Vercel + Convex migration — operations runbook

The live stack (this repo's `app/` directory) runs on **Vercel** (Next.js 16)
with **Convex** as the backend. The canonical hostname is
`https://shortmail.nonlinearlabs.ai` (DNS already CNAME’s to Vercel). The
app trusts HTTPS on that host for a same-host WorkOS callback, and the
embed snippet uses it. `https://shortmail-gamma.vercel.app` stays up for
embeds and callbacks that already point there. The FastAPI/Modal app is
no longer in this repository; stopping the leftover production Modal app
is a manual operator step after merge.

## Deployments

Convex function deploys for `app/` happen **only** on Vercel builds
(`scripts/vercel-build.sh`); do not deploy Convex from GitHub Actions or via
manual `npx convex deploy` to production except in an emergency. See
`AGENTS.md`.

| Surface | URL | Backend |
|---|---|---|
| Live Vercel production | https://shortmail-gamma.vercel.app | Convex `hallowed-leopard-387` |
| Canonical hostname | https://shortmail.nonlinearlabs.ai | Vercel production (Convex `hallowed-leopard-387`) |
| Per-PR previews | `shortmail-<hash>-eric-mas-projects-a230afd1.vercel.app` and `shortmail-git-<branch>-…` | that branch's Convex preview deployment. See `docs/preview-deployments.md`. |

## Environment inventory

### Vercel project `shortmail` (team `eric-mas-projects-a230afd1`)
- Root Directory: `app`; build command: `bash scripts/vercel-build.sh`
  (runs `npx convex deploy --cmd 'npm run build' --cmd-url-env-var-name NEXT_PUBLIC_CONVEX_URL`
  plus the widget esbuild step via `package.json` `build`)
- Preview keys, production hydration, and the mail block are in
  `docs/preview-deployments.md`. Do not put the production `RESEND_API_KEY`
  on the Vercel Preview environment or on Convex preview deployments.
- `WORKOS_CLIENT_ID`, `WORKOS_API_KEY`, `WORKOS_COOKIE_PASSWORD` (≥32 chars),
  `SUPER_ADMIN_EMAIL` — Production and Preview
- `RESEND_API_KEY` — not required on Vercel. Convex production reads it.
  Previews use `SHORTMAIL_PREVIEW_RESEND_API_KEY` only when preview mail
  should actually send, and only to `SHORTMAIL_EMAIL_ALLOWLIST`.
- `NEXT_PUBLIC_WORKOS_REDIRECT_URI` = `https://shortmail-gamma.vercel.app/callback`

### Stripe billing (ShortMail sandbox, test mode only)

Dedicated Stripe account **ShortMail** (`acct_1UbK9s0rcd9B0yFQ`). Do not use the Learn Anything account.

| Variable | Where |
|---|---|
| `STRIPE_SECRET_KEY` | Vercel (Production + Preview) |
| `STRIPE_WEBHOOK_SECRET` | Vercel (Production + Preview) — endpoint `https://<host>/api/webhooks/stripe` |
| `BILLING_INTERNAL_SECRET` | Vercel **and** Convex (same value; secures webhook → Convex sync) |
| `STRIPE_BILLING_LAUNCH_AT` | Convex (ISO date or Unix ms; starts founding window) |
| `STRIPE_FOUNDING_CAP` | Convex (optional, default `100`) |
| `STRIPE_FOUNDING_WINDOW_DAYS` | Convex (optional, default `90`) |

One-time product setup (test mode): `node scripts/stripe-setup-products.mjs` with `STRIPE_SECRET_KEY` set. Prices use lookup keys `shortmail_premium_yearly` and `shortmail_premium_founding_yearly`. The same script creates comp coupons `shortmail_comp_lifetime` and `shortmail_comp_1yr`. Statement descriptor **SHORTMAIL** is set on the product.

Admin comping and legacy migration: see [billing-comp-premium.md](./billing-comp-premium.md).

### Convex project `eric-036a4/shortmail`
- dev: `gallant-dogfish-30`; prod: `hallowed-leopard-387` (default prod);
  preview deployments per branch (`docs/preview-deployments.md`)
- Production env: `WORKOS_CLIENT_ID`, `SUPER_ADMIN_EMAIL`, `RESEND_API_KEY`,
  `SHORTMAIL_PUBLIC_ORIGIN` = `https://shortmail.nonlinearlabs.ai`
- Do not put `RESEND_API_KEY` in project default environment variables.
  Preview builds set `SHORTMAIL_PREVIEW=1` and remove `RESEND_API_KEY`
  unless a separate preview key was provided.

### WorkOS (Nonlinear Labs, staging environment)
- AuthKit domain: `warm-respect-91-staging.authkit.app`
- JWT template (Authentication → Features): `aud` = client ID,
  `email` = `{{ user.email }}`, `email_verified` = `{{ user.email_verified }}`
  — **required by Convex**; without it every authenticated Convex call fails
- Redirect URIs registered: `http://localhost:3000/callback`,
  `https://shortmail.vercel.app/callback`, `https://shortmail-gamma.vercel.app/callback`,
  `https://shortmail-test.nonlinearlabs.ai/callback`,
  `https://shortmail.nonlinearlabs.ai/callback`,
  `https://shortmail*-eric-mas-projects-a230afd1.vercel.app/callback`
- Helper: `scripts/setup-workos-uris.sh` (idempotent re-registration)

### Resend (nonlinearlabs team)
- Domain `mail.nonlinearlabs.ai` — **Verified** (DKIM/SPF/MX records live in
  Cloudflare: `resend._domainkey.mail` TXT, `send.mail` MX + SPF TXT)
- API key `shortmail-app` (sending access) — wired into Convex env + Vercel

## Test-domain setup (`shortmail-test.nonlinearlabs.ai`, optional)

In the Cloudflare dashboard → zone `nonlinearlabs.ai` → DNS → Add record:

| Type | Name | Content | Proxy | TTL |
|---|---|---|---|---|
| CNAME | `shortmail-test` | `cname.vercel-dns.com` | **DNS only (grey cloud)** | Auto |

Then: `vercel domains add shortmail-test.nonlinearlabs.ai` (attach to the
`shortmail` project; the certificate issues automatically).

Equivalent API call (needs a Cloudflare token with Zone → DNS → Edit):

```bash
curl -X POST "https://api.cloudflare.com/client/v4/zones/$ZONE_ID/dns_records" \
  -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" -H "Content-Type: application/json" \
  --json '{"type":"CNAME","name":"shortmail-test","content":"cname.vercel-dns.com","proxied":false,"ttl":1}'
```

## Production cutover

DNS for `shortmail.nonlinearlabs.ai` already points at Vercel
(`cname.vercel-dns.com`). HTTPS on that host is an allowed same-host
`/callback`, and embed copy uses
`https://shortmail.nonlinearlabs.ai/widget.js`. Gamma, project previews,
and localhost stay allowed. Untrusted hosts still fall back to the gamma
callback.

The remaining operator step is stopping the leftover production Modal
app (not done by git merge, and not run by agents):

```bash
uvx modal app list
uvx modal app stop shortmail
```

Confirm the name is `shortmail` in `modal app list` before stopping.
`https://ericmjl--shortmail-run-app.modal.run` then stops responding.
DNS on the canonical host is already Vercel, so this does not take down
`shortmail.nonlinearlabs.ai`.

## Data migration (already executed on both backends)

`convex/migrate.ts` (`migrate:importSqlite`) imported the production SQLite
data (pulled read-only from the Modal volume): 7 legacy user rows merged to
6 Convex users (`ericmajinglong@gmail.com` primary, `ericmjl@hey.com` alias),
6 subject headings, 1 FAQ. Users are **adopted on first login** (matched by
email or alias; WorkOS id stamped; vanity/isPaid/adminRole preserved).

Re-run only if a leftover Modal SQLite dump is newer than that import:
`npx convex run migrate:importSqlite "$(cat migration-data.json)"` against
the prod deployment. `migrate.ts` upserts by email — safe to re-run. The
Python exporter is gone with the FastAPI app; the Convex mutation still
accepts the JSON payload.

## Known deltas vs the legacy app

- The send result page is optimistic: the UI says "sent" when Convex accepted
  the submission; actual delivery failures land in Convex logs (legacy app
  was synchronous).
- The hosted send page is a JS-rendered widget (no no-JS fallback).
- Rate limiting is now real (legacy `RateLimiter` existed but was never
  wired): per-vanity daily send cap 200/day (enforced), per-IP windows
  (advisory).
- Sender inbox confirmation exists on the Convex `/api/send` path
  (Vercel app and `widget.js`).
- Sign-in stays on the host that started it when that host is
  `shortmail.nonlinearlabs.ai` (HTTPS only), `shortmail-gamma.vercel.app`,
  a `shortmail-*-eric-mas-projects-a230afd1.vercel.app` preview, or
  localhost. Any other host uses the gamma callback. This is not an open
  redirect, and it does not change WorkOS, Vercel domains, or DNS.
- Embedding is script-based (web component), never an iframe. Dashboard and
  embed docs tell owners to load
  `https://shortmail.nonlinearlabs.ai/widget.js`. Existing embeds of
  `https://shortmail-gamma.vercel.app/widget.js` keep working because gamma
  stays up. Host pages can read what visitors type — owners can restrict
  origins per account.

## Maintenance notes

- Releasing new versions: bump the BUSL `Change Date` to four years from the
  release date (`LICENSE`).
- `scripts/vercel-build.sh` deploys Convex functions before `next build`;
  `scripts/build-widget.mjs` rebuilds `public/widget.js` with the baked
  Convex site URL of that build's deployment (preview or production).
  Both run on every Vercel build. Preview data, mail blocking, and
  branch cleanup are in `docs/preview-deployments.md`.
- npm lifecycle scripts are disabled in Vercel builds — do not rely on
  `pre*` hooks; chain commands in the `build` script instead.
