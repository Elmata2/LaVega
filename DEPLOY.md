# Deploy — Vercel + Neon + `lavega.dev`

Vercel serves the web application and Hono API. Neon project `lavega`
(`royal-surf-52181032`) stores future authenticated application data in separate
`personal` and `investing` schemas. Personal vault data must be encrypted before
storage. Better Auth integration remains pending.

## Migrations

`db/migrations/*.sql` is applied by `scripts/migrate.ts`, which records each
file in `public.schema_migrations`. Migrations used to be applied by hand, and
`0006_broker_sync_lease.sql` was committed but never run: the Brokers page then
failed with `column "credential_generation" does not exist` for weeks. The
ledger replaces remembering with checking.

```
bun run db:migrate           # apply everything pending
bun run db:migrate:check     # exit 1 if a migration is unapplied — run before a deploy
bun run db:migrate:status    # how far this database is
bun run db:migrate:baseline  # record every file as applied, executing none
bun run db:migrate:adopt     # run every file, then record them — for an unknown database
```

`baseline` is for a database you know is current. `adopt` is for one you do not:
it runs every migration, which is safe because each is rerunnable, and then
records them. The preview branch needed `adopt`; `main` needed `baseline`.

Connect as the **schema owner**, not `lavega_runtime`, which cannot ALTER the
tables it reads:

```
MIGRATION_DATABASE_URL=$(neonctl connection-string main \
  --project-id royal-surf-52181032 --role-name lavega_owner --database-name lavega) \
  bun run db:migrate
```

`MIGRATION_DATABASE_URL` is read first; `DATABASE_URL` only when it is unset, so
the runtime connection string in `apps/server/.env` is never used by accident.

Rules the runner enforces:

- **Every migration must be rerunnable.** A file and its ledger row cannot share
  one transaction, because the files open their own, so a crash between the two
  costs one repeated apply. `packages/database/src/migrate.test.ts` applies the
  whole directory twice to keep this true.
- **Never edit an applied migration.** The checksum in the ledger would no
  longer match and the next run refuses to start. Write a new file instead.
- **No two files may share a numeric prefix**, which is why the purge migration
  is `0003a_purge_local_price_bars.sql` — lexical order is apply order, and two
  `0003_` files have no order at all.

**The Vercel build runs `db:migrate:check` before it builds anything.** A deploy
whose database is missing a migration fails there, with the file named, instead
of shipping and breaking a page — which is exactly how 0006 got to production.
The build reads the ledger with `DATABASE_URL` (the `lavega_runtime` role, which
`0007_migration_ledger_grants.sql` grants SELECT on it); it never applies
anything, because a rolled-back deploy must not leave the schema ahead of the
code. A build with no `DATABASE_URL` skips the check and says so.

So the order for a schema change is: merge, `bun run db:migrate`, then deploy. Out
of order, the deploy fails closed rather than half-working.

Production (`main`) and preview branches that predate the runner are baselined
already. A **new** database — a fresh Neon branch, a self-host — runs
`bun run db:migrate` from empty instead; `baseline` on an empty database is
refused.

Both long-lived branches were at the head of `db/migrations` on 2026-10-05
(`24/24 applied`, `bun run db:migrate:check` exits 0 on each); `0024` has been added
since, so run `bun run db:migrate:check` for the current state. The project is
`royal-surf-52181032`; `main` is `br-fragrant-cake-b1ylflhu` and `preview` is
`br-orange-tree-b1b7kdwm`.

**Renaming an applied migration leaves its old ledger row behind.** `preview`
was adopted before the portfolio-letter file moved from
`0022_portfolio_letters.sql` to `0023_portfolio_letters.sql`, and ran an
`0019_agent_memory.sql` that was committed later as `0020_agent_memory.sql`. Its
ledger therefore held 26 rows for the 24 files then present: the two old names survive as
orphans, and each renumbered file ran again under its new name — safe, because
every migration is rerunnable. The runner matches only the names present in
`db/migrations`, so it ignores the orphans and reports no drift. `main`, baselined
after the renumbering, held exactly 24. Orphans are harmless but leave the
ledger disagreeing with the directory; removing them is a manual `DELETE` from
`public.schema_migrations`, which the runner never does.

## What's already wired

- `vercel.json` — Vercel build command, SPA rewrites, and API function entrypoint.
- `db/migrations/0001_lavega.sql` — applied to Neon. Creates six tables and six
  RLS policies.
- `db/migrations/0002_auth.sql` — Better Auth tables and the `lavega_runtime`
  grants.
- `db/migrations/0003_eb_flow.sql` — the Enable Banking flow's two intermediate
  stores. **Must be applied to Neon before EB is switched on**, or `/api/eb/auth`
  fails on its first insert. They were module-scope `Map`s, which worked on
  Railway (one long-lived container) and cannot work on Vercel: `/auth` may write
  the state in one function instance and the bank's redirect to `/callback` land
  on another. `personal.eb_pending_auth` deliberately has NO row-level security —
  the callback arrives cross-site from the bank and may carry no session cookie,
  so its unguessable single-use `state` is the credential and the row is where
  the user's identity comes back from. `personal.eb_sessions` holds the account
  list, so it is encrypted and RLS-scoped like everything else.
- `db/migrations/0004_eb_grants.sql` — `0003_eb_flow.sql` granted nothing to
  `lavega_runtime` and left `eb_sessions` without `FORCE ROW LEVEL SECURITY`;
  this migration adds both, plus a default-privilege grant on `personal` and
  `investing` so a future table in either schema is not missed again. Apply it
  before the first live EB connection, alongside `0003_eb_flow.sql`.
- `docs/adr/0004-neon-data-boundaries.md` — personal/investing data boundary.
- Better Auth is mounted at `/api/auth/*`, and `apiGuard` (`apps/server/src/apiGuard.ts`)
  puts **every** `/api/*` route behind it — not just investing. **The investing SPA's
  `/investing/api/*` prefix is the same API surface and is behind the same guard**
  (`rewriteInvestingRequest` strips `/investing`, so `/investing/api/<ns>/…` becomes
  `/api/<ns>/…`; security review 2026-10-17, H1). Closed unless the
  path is on the public list (`/api/auth/*`, `/api/rates`, `/api/fx/rate`, the two
  `status` probes, `/api/investing/health`, and the two machine endpoints that
  carry their own secret: the card-terms ingest and `/api/cron/investing-sync`,
  plus `/api/cron/instinct`, guarded by `CRON_SECRET`, and
  `/api/whatsapp/webhook`, guarded by the Meta signature)
  or the request has a verified session. Everything else answers
  `401`, including the routes that spend the Mistral key (`/api/agent/*`), the
  bank flow (`/api/eb/*`) and the encrypted vault backup (`/api/vault/backup`).
  The two account deletes are guarded the same way: `DELETE /api/account/data` (full
  GDPR erase, confirm `ERASE`) and `DELETE /api/account/personal-data` (personal reset,
  confirm `RESET-PERSONAL` plus `expectedOwner` (409 when it is not the session's account); clears bank links, forwarding address, server vault copy and
  net-worth totals; keeps the login, the vault key, the AI spend ledger and all of Investing).
  Investing keeps a second, later check on top: `investingTenantId` decides
  _which tenant_ the request is served under, and `forwardInvesting` requires that
  tenant explicitly — there is no `LOCAL_TENANT_ID` default for a future call site
  to inherit. The `/investing/*` SPA shell and
  the personal SPA stay public — they have to load before anyone can sign in.
- **The guard fails closed.** Without `DATABASE_URL` and `BETTER_AUTH_SECRET`
  there are no sessions to verify, so a deployment with those unset refuses every
  non-public API call. That is deliberate: a flag defaulting to open would
  reproduce the hole the guard exists to close. A run that genuinely has no
  authentication — `bun run dev`, or a single-user self-host — opens it explicitly
  with `LAVEGA_ALLOW_UNAUTHENTICATED=1`. `bun run dev` already sets it; `bun run start`
  deliberately does not. **A hosted deployment refuses the flag outright**
  (`NODE_ENV=production`, or Vercel's `VERCEL_ENV`/`VERCEL`), so a value left in
  a platform's environment UI cannot publish the vault (security review
  2026-10-17, A1).

### Investing health

`GET /api/investing/health` is public **liveness only**: it proves that Vercel
ran the investing service. It does not prove that a broker, Neon, or stored
positions work.

`GET /api/investing/health/detail` requires a signed-in session and checks the
caller's actual tenant. It reports only status and counts — never credentials,
tokens, holdings, or user IDs — for Neon reachability, migration-ledger
presence, vault/key readability, Trading 212 credential presence, durable sync
freshness (stale after 26 hours), and stored Trading 212 snapshot position
count. It returns `200` only when all checks are healthy; `503` when degraded
or down. Use this endpoint to diagnose an empty Trading 212 portfolio.

- **Sign-up is open.** A new account is its own tenant (`session.user.id`) and
  cannot read another account's vault, brokers, or holdings. Sign-in waits until
  the address is confirmed. `RESEND_API_KEY` and `AUTH_EMAIL_FROM` send that
  mail. Accounts that existed before confirmation was required are marked
  verified by `db/migrations/0014_verify_existing_users.sql`.
- With `DATABASE_URL` set, every user-scoped store is in Neon and survives the
  invocation:

  | Store                              | Table                                 |
  | ---------------------------------- | ------------------------------------- |
  | Broker credentials and snapshots   | `investing.broker_vaults` (encrypted) |
  | Daily price bars (shared)          | `investing.instrument_price_bars`     |
  | Benchmarks and market-data consent | `investing.preferences`               |
  | Broker sync state                  | `investing.sync_state` (per broker)   |
  | Price sync progress                | `investing.sync_state` (key `prices`) |
  | Latest portfolio agent run         | `investing.agent_runs`                |

  Without `DATABASE_URL` each of these falls back to its file store, which is
  what local and self-hosted runs want.

- `personal.rate_limit_buckets` holds the agent routes' shared rate-limit
  counters (#246). Each row is one fixed window for one SHA-256 digest of route
  plus user id or address, so the table never stores an address in the clear.
  It deliberately has no row-level security: the limiter has to count an
  anonymous caller before a session exists. The same statement that counts a
  hit deletes every window that has passed. Without `DATABASE_URL` the limit
  falls back to the bounded process-local Map and logs once; on Vercel that
  means the ceiling multiplies by the warm instance count again. Deploy the
  migration before the code, or a request falls back to that same local Map
  until the table exists.

- Sector profiles are the one exception, still `/tmp/lavega-sectors.json`. They
  are a cache of public Yahoo data keyed by symbol, not user data, so a cold
  start costs a re-fetch and nothing else. `INVESTING_SECTOR_STORE_FILE` in
  `vercel.json` is therefore the only `/tmp` path left.

## Deploy steps

1. Vercel project `lavega` uses repository `Elmata2/LaVega`.
2. Vercel reads `vercel.json` and runs the configured build command.
3. Add `lavega.dev` under Vercel **Settings → Domains**.
4. Configure DNS using the target Vercel provides:
   - Type: `CNAME`
   - Name: `@`
   - Target: the Vercel target shown in the Domains screen
   - Proxy status: **DNS only** (grey cloud) until Vercel has issued its TLS
     certificate; Cloudflare may be enabled afterwards if desired.
5. Add Neon connection variables only after runtime adapters and authentication
   are implemented. Never put connection strings in repository files.

   Optional: add `www.lavega.dev` as a second Vercel domain, then create
   the matching `CNAME` record in Cloudflare. Pick one canonical hostname and
   redirect the other at Cloudflare if you use both.

   Vercel's generated hostname can remain enabled for troubleshooting, but do
   not use it in public integrations.

6. Verify:
   - `https://lavega.dev/` → landing
   - `https://lavega.dev/app` → personal vault (Home)
   - `https://lavega.dev/app/transactions` → Transacties (same for other modules)
   - `https://lavega.dev/health` → `{"ok":true}`
   - Signed in: `https://lavega.dev/api/investing/health/detail` → real tenant health
   - `https://lavega.dev/api/rates` → the live savings-rate JSON
   - Landing + app topnav **Investing** → `https://lavega.dev/investing/` (built in)

Personal app paths (SPA; server already serves `index.html` for unknown paths):

| Path                      | View                        |
| ------------------------- | --------------------------- |
| `/`                       | Landing (Dutch — canonical) |
| `/en`                     | Landing (English)           |
| `/app` or `/app/overview` | Home                        |
| `/app/transactions`       | Transacties                 |
| `/app/accounts`           | Rekeningen                  |
| `/app/forecast`           | Forecast                    |
| `/app/optimalisatie`      | Optimalisatie               |
| `/app/valuta`             | Valuta                      |
| `/app/punten`             | Punten                      |
| `/app/belasting`          | Belasting                   |
| `/app/facturen`           | Facturen                    |
| `/app/profiel`            | Profiel                     |
| `/app/koppelingen`        | Koppelingen                 |
| `/app/backup`             | Back-up                     |

Legacy `/#app` and `/?eb=…` still open the app (rewritten to `/app`).

The landing page is bilingual: Dutch at `/` and English at `/en`, same SPA —
`Root` reads the locale off the path. **Dutch stays the canonical page.** The
acquisition plan rests on one Dutch search cluster, so the two are declared to
search engines as `hreflang` alternates with Dutch as `x-default`, never as
separate competing pages. `/en` needs its own entry in the Vercel route table
(`scripts/vercel-build.mjs`); the Hono server needs nothing, since an
extensionless path already falls through to `index.html`.

The privacy policy and terms stay Dutch on both: they are legal documents of a
Dutch company and the Dutch text is the operative one.

## Investing dashboard (same deploy)

The Railway Railpack build (`railway.json`) also builds `apps/investing-web` and mounts it on the
personal server:

- UI: `https://lavega.dev/investing/`
- API: `/api/investing/*`, `/api/brokers/*`, `/api/prices/*`, `/api/market-data/*`
- Health probe for the link: `/investing/health`

The personal SPA link is baked as `VITE_INVESTING_URL=/investing`. To point at a
separate investing host instead, set a Vercel build variable
`VITE_INVESTING_URL=https://investing.lavega.dev` and redeploy.

Do not add filesystem persistence on Vercel. Anything a user must get back on
their next visit belongs in Neon, behind a repository in `@lavega/database` that
runs inside `withTenant` so row-level security applies.

### Investing sync scheduler (GitHub Actions)

A run that needs more than one 240 s budget cannot continue itself: Vercel
answers the fifth self-request with HTTP 508 (issue #306). The scheduler that
drains those runs lives outside the request chain:
`.github/workflows/investing-sync.yml`.

- **Cadence:** every 15 minutes UTC (`*/15 * * * *`), plus `workflow_dispatch`.
  GitHub can delay a scheduled run; the queue is drained eventually, not on the
  dot. One call advances the queue by one invocation budget, and the durable
  `investing.sync_state` cursors resume it on the next call.
- **Setup:** add repository secret `CRON_SECRET` with the same value as the
  Vercel `CRON_SECRET`. Vercel stores that variable as a Secret, so an existing
  value cannot be read or pulled; when it is unknown, rotate it: set a new
  random value in Vercel (Production), redeploy production so the function
  reads it, then save the same value as the repository secret. When the
  deployment is not `https://www.lavega.dev`, add repository variable
  `INVESTING_SYNC_URL` with the origin to call. The workflow is enabled on the
  default branch; GitHub disables scheduled workflows after 60 days without
  repository activity, so re-enable it in the Actions tab if the cadence stops.
  Until `CRON_SECRET` exists a scheduled tick warns and skips instead of failing
  every 15 minutes; a manual dispatch fails so the missing setup is visible.
- **Kill switch:** repository variable `INVESTING_SYNC_SCHEDULER=off` stops the
  workflow without editing it; Vercel variable `INVESTING_SYNC_SCHEDULER=off`
  stops the drain route on the server. `INVESTING_SYNC_CHAIN` stays off and is
  not needed on this path.
- **Cost:** each tick is one short runner job. Lower the frequency in the
  workflow file when the budget matters more than background freshness; the
  daily Vercel cron stays as a backstop.

## Environments

|                | Production                           | Preview                               | Local                                                   |
| -------------- | ------------------------------------ | ------------------------------------- | ------------------------------------------------------- |
| Neon branch    | `main` (`br-fragrant-cake-b1ylflhu`) | `preview` (`br-orange-tree-b1b7kdwm`) | none                                                    |
| Stores         | Neon                                 | Neon                                  | files on disk                                           |
| Authentication | on                                   | on                                    | off                                                     |
| `/api/*` guard | on                                   | on                                    | off (`LAVEGA_ALLOW_UNAUTHENTICATED=1` in `bun run dev`) |

Preview has its own `BETTER_AUTH_SECRET` and `LAVEGA_ENCRYPTION_KEY`, not
production's: a leaked preview key must not open production data. It shares one
`preview` branch rather than getting one per deployment, so test accounts
accumulate there — reset it with `neonctl branches reset preview --parent`.

Preview deliberately has no `BETTER_AUTH_URL` or `BETTER_AUTH_TRUSTED_ORIGINS`.
Every preview gets a new hostname, so no fixed value could name it; the server
reads `VERCEL_URL` instead (`apps/server/src/auth.ts`).

The Development scope is deliberately empty. Without `DATABASE_URL` the app uses
its file stores and authentication is off, which is what `bun run dev` should do —
pointing every developer's machine at the shared preview branch would let one
person's local experiment land in someone else's preview. To exercise auth
locally, create your own Neon branch and put its connection string, a
`BETTER_AUTH_SECRET` and a `LAVEGA_ENCRYPTION_KEY` in `apps/server/.env`.

## Environment variables (Vercel → Settings → Environment Variables)

- `DATABASE_URL` — Neon connection string, server-only. Use the
  `lavega_runtime` role, never the owner.
- `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `BETTER_AUTH_TRUSTED_ORIGINS` — session
  signing and the origins allowed to use it.
- `LAVEGA_ENCRYPTION_KEY` — 32 bytes, hex or base64. Encrypts vault blobs before
  they reach Neon; Neon never sees the key. It also seals every account's
  personal vault key (`personal.vault_keys`, docs/adr/0009). Losing it loses
  every stored credential and every personal vault. Preview and Production
  must use the same value.
- `AGENT_DEDUPE_HMAC_KEY` — 32 bytes, 64 hex characters (`openssl rand -hex 32`).
  Keys the HMAC stored in `personal.agent_events.dedupe_key`, so no merchant
  name or amount sits in that clear-text column (docs/adr/0014). Required once
  the instinct agent is on. `assertAgentConfig()` checks it, and
  `LAVEGA_ENCRYPTION_KEY`, on every agent route and every cron run, not at
  boot: a missing key answers `503 agent-not-configured` and never stops the
  server from starting. Rotating it only risks one repeated message per event.
- `AGENT_PHONE_HMAC_KEY` — 32 bytes, 64 hex characters (`openssl rand -hex 32`).
  Keys the HMAC that looks up a linked WhatsApp number
  (`personal.agent_whatsapp.phone_hash`) and the one-time link codes. No
  default: without it, linking and inbound lookups fail closed
  (`GET /api/agent/whatsapp` and `POST /api/agent/whatsapp/link-code` answer
  `503 whatsapp-unavailable`). Rotating it
  unlinks every phone (users link again).
- `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN` — WhatsApp Cloud API sender.
  `WHATSAPP_APP_SECRET` — Meta app secret; `POST /api/whatsapp/webhook` verifies
  `X-Hub-Signature-256` on the raw body with it and rejects every request while
  it is unset (fail closed). `WHATSAPP_VERIFY_TOKEN` — the string you enter in
  Meta's webhook setup; the `GET` handshake echoes `hub.challenge` only when it
  matches. `WHATSAPP_TEMPLATE_DAILY` — approved utility template name; it must have
  0 body variables (a fixed generic notice like push, with no counterparty names or
  amounts) and exist in both `nl` and `en` under the same name.
  `WHATSAPP_NUMBER_DISPLAY` — the number users send their link code to. The
  webhook URL is `https://<host>/api/whatsapp/webhook`; subscribe to `messages`.
  The GET handshake answers 403 both when `WHATSAPP_VERIFY_TOKEN` is unset and when
  it does not match. Full steps: `docs/runbooks/whatsapp-go-live.md`.
- `RESEND_API_KEY`, `AUTH_EMAIL_FROM` — send the account mail: email
  confirmation, password reset, password changed, and welcome. Each goes out in
  Dutch or English, chosen by the `lavega_locale` cookie, then
  `Accept-Language`. Both are required in production. `AUTH_EMAIL_FROM` is a
  verified Resend sender, for example `LaVega <accounts@lavega.dev>`. The
  sending domain needs SPF, DKIM, and DMARC records, or Gmail and Outlook file
  the mail as spam.
- `AGENT_EMAIL_FROM` — optional sender for the instinct agent's email channel
  (a verified Resend sender, for example `LaVega <meldingen@lavega.dev>`). Falls
  back to `AUTH_EMAIL_FROM`; uses the same `RESEND_API_KEY`.
- `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` — web push for the
  instinct agent. Generate the pair once with `npx web-push generate-vapid-keys`;
  `VAPID_SUBJECT` is a `mailto:` or `https:` contact. Without all three the push
  channel reports `failed` and sends nothing. Never rotate the pair casually:
  existing browser subscriptions are tied to the public key.
- `CRON_SECRET` — bearer secret that Vercel sends to the cron routes. It
  guards `/api/cron/investing-sync` (daily, `0 4 * * *`) and the instinct
  agent's `/api/cron/instinct` (daily, `0 7 * * *` UTC, which is 08:00 in
  Amsterdam in winter and 09:00 in summer). Vercel sends the bearer on both
  crons when `CRON_SECRET` is set. The daily instinct run also runs the
  retention sweep (issue #417, `apps/server/src/agent/retentionSweep.ts`), so
  `CRON_SECRET` guards the job that deletes expired bank links and old agent
  rows. The GitHub workflow
  `.github/workflows/instinct-cron.yml` is a manual trigger only (it sends the
  same secret as a bearer token). The route and its guard are unchanged.
- `LAVEGA_ALLOW_UNAUTHENTICATED` — set to `1` ONLY for a run with no
  authentication at all (local dev, single-user self-host). Never in production
  or preview: it opens every `/api/*` route to anyone.
- `CRON_SECRET` — bearer secret for the machine routes: the daily
  `/api/cron/investing-sync` pass, the external scheduler's
  `/api/cron/investing-drain`, and the run's internal `/api/sync/drive` and
  `/api/sync/continue`. Use a long random value. The same value is a GitHub
  repository secret for the investing sync workflow (below); without it the
  external scheduler cannot authenticate and a server-owned run cannot resume.
- `INVESTING_SYNC_SCHEDULER` — optional. Set to `off` to disable the external
  scheduler's drain route without touching the workflow (it then answers
  `{ "enabled": false }`). Unset means on.
- `MISTRAL_API_KEY` — enables `/api/agent/*` (invoice extraction, chat, AI
  categorization). Obtained from console.mistral.ai (La Plateforme). Absent
  means `/api/agent/status` answers `configured: false` and the agent routes
  answer `503`. The instinct agent's WhatsApp answers also need it: without it
  a linked user's question gets no reply.
- `AI_DAILY_BUDGET_CENTS` — daily cap on AI spend per account, in euro cents.
  Default `400` (€4). The agent routes refuse with 429 once that account's
  recorded spend for today meets or exceeds this.
- `AI_MONTHLY_BUDGET_CENTS` — monthly cap on AI spend per account, in euro cents.
  Default `2000` (€20). Same refusal behaviour, evaluated against the calendar month.
- Sentry error reporting. The Vercel Sentry integration provisions this
  automatically (Preview + Production): `SENTRY_DSN` reaches the server's Hono
  `onError` (flushed before the function returns) and is forwarded to the
  browser bundles of `apps/web` and `apps/investing-web` as `VITE_SENTRY_DSN` at
  build time by `scripts/vercel-build.mjs` — set `VITE_SENTRY_DSN` directly only
  to override, or for a standalone/local build with no integration. `SENTRY_ORG`,
  `SENTRY_PROJECT` and `SENTRY_AUTH_TOKEN` enable source-map upload; when all
  three are present the maps are emitted hidden, uploaded, then deleted from
  `dist` so the served bundle never exposes original source. All of it is
  optional: with no `SENTRY_DSN` the SDK is not initialised and no request is
  made. Reports are errors only (no tracing, replay, user, request bodies,
  cookies or query strings; IBANs, emails and long digit runs are scrubbed in
  `packages/core/src/sentryScrub.ts`). Events are tagged `app`
  (`web`, `server`, `investing-web`) and `environment` (`VERCEL_ENV` / Vite mode).
- `PORT` — local server only. Vercel assigns its own runtime port.
- (Enable Banking, next phase) `EB_APPLICATION_ID`, and the private key. Never
  commit the `.pem` — add it as a Vercel secret or a mounted local file.
  `config.json`, `*.pem`, `.env*` are git-ignored.

## Owner actions for the Instinct agent

Nothing below is done by code. Do the steps in this order. The code is on
`master` since the 2026-11-16 merge; the agent stays off until these steps are
done and its environment variables are set.

Done (11 Nov 2026): the five tips are reviewed (`packages/core/src/instinct/tips.ts`;
a NEW tip starts with `reviewedAt: null` and is never sent until reviewed), and
the consent wording is decided (`CONSENT_VERSION` now "2026-12-v5", changed 1 Dec 2026 because the last sentence said turning the daily message off deletes "alles", but only the agent tables go and the bank link stays, so it now says what is deleted and that the bank link stays; previously v4 on 27 Nov 2026 because the daily WhatsApp template is now generic like push with 0 variables; previously v3 on 18 Nov 2026 because the daily run no longer follows a chosen hour and the sentence names what is stored, the channels and that push/daily WhatsApp say only "new message"; sentences in
`apps/server/src/instinctConsent.ts`; users on v1–v4 must consent again, and the
cron and WhatsApp answers skip them until they do). The
WhatsApp bank read is authorised by the separate WhatsApp AI consent line
(`whatsappAiConsent`, which now names the read and the cap of 3 a day); a WhatsApp
link made under the old line should be unlinked and linked again. Push
notifications and daily WhatsApp templates carry a fixed generic text ("Je hebt een nieuwe melding.") — push opens
`/app/meldingen`; the e-mail and the feed keep the full text. The personal-data
reset (Back-up card) now deletes the seven Instinct tables too. The cron lists
due users rotated by the Amsterdam day, so the same tail users are not always the
ones skipped when the 240 s budget ends, and it logs one `instinct.run_done` line
(due, failed, skipped).

Still open for the owner, in this order:

1. **Preview database.** Migrations 0039 to 0041 (named 0027 to 0029 until the merge with master, then 0038 to 0040 on the branch; the runner will apply them again under the new names, all statements are rerunnable) were applied on 11 Nov 2026 to
   a throwaway Neon branch `instinct-preview` (created from `preview`) for
   local preview. Delete that branch after the preview.
2. **Apply the migrations** `0039_instinct_agent.sql`, `0040_agent_due_users.sql`,
   `0041_whatsapp_links.sql` and `0045_retention_sweep.sql` on `preview` AND
   `main` (none of them is migrated yet). Connect as the schema owner, using a
   role with `BYPASSRLS` (or superuser): 0040, 0041 and 0045 refuse to apply
   otherwise, because their functions run as the owner and must see past forced
   row-level security. If
   the SQL editor says "Failed transaction", run `ROLLBACK;` first. Then
   `bun run db:migrate:check`.
3. **Set the env vars** on Vercel (Production and Preview):
   - `AGENT_DEDUPE_HMAC_KEY` — 64 hex characters (`openssl rand -hex 32`).
   - `AGENT_PHONE_HMAC_KEY` — 64 hex characters (`openssl rand -hex 32`).
   - `LAVEGA_ENCRYPTION_KEY` — already set; the same value in both environments.
   - `CRON_SECRET` — a long random string.
   - `AGENT_EMAIL_FROM` — optional verified Resend sender; falls back to
     `AUTH_EMAIL_FROM`. `RESEND_API_KEY` must be set.
   - `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (from
     `npx web-push generate-vapid-keys`) and `VAPID_SUBJECT` (`mailto:` or
     `https:` contact).
   - `MISTRAL_API_KEY` — also needed for WhatsApp answers.
   - `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`,
     `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_TEMPLATE_DAILY`,
     `WHATSAPP_NUMBER_DISPLAY` (see the variable list above and
     `apps/server/.env.example`).
4. **Set up Meta** (WhatsApp Cloud API): follow
   `docs/runbooks/whatsapp-go-live.md`. It has the ordered Meta steps, the exact
   `nl` and `en` template text (0 body variables), the variable list, the smoke test
   and how to switch the channel off. Check the environment with
   `bun run whatsapp:preflight -- --from=<pulled env file>` (names and status
   only, no network). The code sends language codes `nl` and `en`; a template
   approved only as `en_US` is not found.
5. **Legal review.** `apps/server/src/legal.ts` carries one marker, `DRAFT:
owner legal review pending`, above the privacy policy. Review together: the
   whole policy (controller identity, legal bases, retention, transfers and the
   processor table, including PostHog, OpenRouter and TypeSafe), the consent
   sentence (`apps/server/src/instinctConsent.ts`), and the labels in the web app
   (the WhatsApp link-panel checkbox, which is the separate consent for sending
   WhatsApp questions to Mistral, and the AI-toggle consent copy in
   `apps/web/src/copy/money.ts`). The text covers what both scrubbing filters
   remove and leave, that link codes expire after 15 minutes, that unlinking
   keeps conversations until the user deletes them or 90 days pass, that copies
   already delivered by e-mail, push or WhatsApp are outside LaVega's control,
   and that the investing chat, letter, judgment and cash-flow suggestions send
   the portfolio summary to OpenRouter and TypeSafe. Since 1 Dec 2026 the text
   also names the stored bank link (sealed session and account list; it works
   while the bank consent lasts and is not deleted at a fixed time, only on a new
   linking, when the app finds the consent ended or refused, or by a delete
   action), Neon in Frankfurt, Resend and the push
   services in the transfer section, which button deletes what ("Servergegevens
   verwijderen" also deletes the login; "Persoonlijke gegevens wissen" keeps it),
   that giving data is optional, the suggestion statement and the one-month
   term for rights requests. Still open for the owner: controller entity, legal
   form, KvK, postal address, a privacy contact address, the PostHog and
   TypeSafe regions, and every processor agreement. The packet for the lawyer is
   `docs/reviews/2026-12-01-privacy-lawyer-packet.md`. Remove the marker when
   the review is done.
6. **Review the phrase lists** in `apps/server/src/whatsapp/copy.ts`
   (`FRAMING_PHRASES`, NL and EN): the fixed greetings and closings that
   WhatsApp answers can use.
7. **The scheduler is the Vercel daily cron** (`/api/cron/instinct`, `0 7 * * *`
   UTC, registered in `scripts/vercel-build.mjs`; 08:00 Amsterdam in winter, 09:00
   in summer). One run a day sends to every opted-in user without today's
   message, whatever send hour they stored (the hour is still stored, not used).
   Vercel sends `Authorization: Bearer $CRON_SECRET`; set `CRON_SECRET` on Vercel.
   The plan must allow a second cron (Hobby: 2 crons, daily only; Pro: 40).
   Practical limit: the function stops starting users after 80 percent of
   `maxDuration` (300 s, so 240 s); at roughly 5 to 8 s per user that is about
   30 to 50 users per run. The rest log `skipped` and wait until the next day;
   the list is rotated by the Amsterdam day, so a different tail is skipped each
   day. Revisit before that many users opt in. The GitHub workflow
   `.github/workflows/instinct-cron.yml` has no schedule now: "Run workflow" for
   a manual test only. Its repository variable `INSTINCT_CRON_URL` (production:
   `https://www.lavega.dev/api/cron/instinct`) and secret `CRON_SECRET` are used
   by that manual run only. A manual run after the daily one sends nothing (the
   day claim).
   **The same daily run is the retention sweep (issue #417).** Before it lists
   anybody it deletes, for every user whether or not that user is listed:
   bank links past their consent end (`personal.eb_purge_expired_sessions`,
   stored `expires_at` or `created_at` + 180 days for a legacy row), agent
   events older than 90 days (`personal.agent_purge_events`) and sent-keys
   entries older than 30 days (`pruneSentKeys`, per user from
   `personal.list_agent_state_users`). Migration `0045_retention_sweep.sql`
   adds the three functions and must be applied with the others below. No new
   cron was added: Vercel Hobby allows two, and both are taken by
   `/api/cron/investing-sync` and `/api/cron/instinct`. The answer carries a
   `retention` object with the counts; a failing step logs
   `retention.*_failed` with the error name and the other steps still run.
8. **Verify on the preview deployment**: turn the agent on for a test account
   with a sandbox bank, call
   `curl -H "Authorization: Bearer $CRON_SECRET" https://<preview>/api/cron/instinct`,
   and check that one event appears in the feed. Real push and WhatsApp
   delivery are checked by hand.

## Enable Banking (flow is built — needs credentials)

The `/api/eb/*` flow (aspsps → auth → callback → accounts) and the frontend
"Koppel bank" button are implemented. To switch it on, register the EB app and
set these Vercel **Environment Variables**:

- `EB_APPLICATION_ID` — your Enable Banking application id
- `EB_PRIVATE_KEY` — the PEM private key, inline (paste the whole key; literal
  `\n` is accepted). Alternatively `EB_PRIVATE_KEY_FILE` pointing at a mounted file.
- `EB_REDIRECT_URL` — `https://lavega.dev/api/eb/callback`
- `EB_PSU_TYPE` — default type of account; the bank picker lets the user pick business or personal per connection

In the Enable Banking dashboard, register the app (start in **Sandbox**) with:

- Redirect URL: `https://lavega.dev/api/eb/callback`
- Privacy: `https://lavega.dev/privacy`
- Terms: `https://lavega.dev/terms`

Until configured, the EB endpoints return `503 "nog niet geconfigureerd"` and
the app still works with file imports. Never commit the `.pem` — use the env var.

**Two things to check before the first live connection:**

- Apply `0003_eb_flow.sql` and `0004_eb_grants.sql`. Without a `DATABASE_URL`
  the EB routes are not registered at all; without the tables the flow fails
  at `/auth`; without the grants in `0004` every EB statement fails
  `permission denied` once the app connects as `lavega_runtime` rather than
  the schema owner.
- `lavega.dev` now 308-redirects to `www.lavega.dev`. Register the redirect URL
  against whichever hostname is canonical and test that leg deliberately — an
  OAuth callback is a bad place to discover an extra hop.

## Local production test

```
bun run build      # builds apps/web/dist
bun run start      # Hono serves web + API on http://localhost:8787
```

`bun run start` runs production semantics, so without `DATABASE_URL` +
`BETTER_AUTH_SECRET` in `apps/server/.env` the API answers `401` — that is the
guard working, not a broken build. Prefix with `LAVEGA_ALLOW_UNAUTHENTICATED=1`
to test the build without auth.
(For day-to-day dev keep using `bun run dev`.)
