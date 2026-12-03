# LaVega — Broker Connectors

_The spec for the investing proposition's broker integrations. Read `docs/CONTEXT.md` first — this file assumes it._

Charted via the [Investing connector strategy](https://github.com/Elmata2/LaVega/issues/1) wayfinder map. Every decision below links to the ticket that made it.

## Scope

Three brokers in v1 — **DeGiro**, **Interactive Brokers**, **Trading 212** — no priority order among them ([#3](https://github.com/Elmata2/LaVega/issues/3)). Each gets one adapter behind a shared `BrokerAccessAdapter` seam, mirroring how `BankAccessAdapter` sits behind bank access on the personal side.

Adapters pull **positions and trade history**. They do not enrich instruments (industry, sector, fundamentals) — that's a separate future layer, see [Future work](#future-work).

Read-only throughout. No order placement, no PIS — the whole-app hard constraint from `docs/CONTEXT.md` holds here, and each adapter's client surface is deliberately locked to read endpoints even where the upstream API exposes more ([#10](https://github.com/Elmata2/LaVega/issues/10)).

## Where the code lives

```
apps/
├── investing-web/                      # investing dashboard (Vite + React)
└── investing-server/                   # investing API (Hono)
packages/
├── core/investing/                     # investing domain module
└── adapters/src/brokers/
    ├── BrokerAccessAdapter.ts          # the contract
    ├── degiro/
    ├── ibkr/
    └── trading212/
```

`apps/web` and `apps/server` (the personal side) are **not renamed** — the `investing-` prefix keeps the two trees unambiguous for search and avoids merge conflicts with Alexander's work ([#2](https://github.com/Elmata2/LaVega/issues/2)).

Adapters nest under `packages/adapters/src/`, matching the existing `banking/`, `rates/`, `crypto/`, `storage/` convention ([#11](https://github.com/Elmata2/LaVega/issues/11)).

## The `BrokerAccessAdapter` contract

Narrow, and shaped exactly like `BankAccessAdapter` ([#4](https://github.com/Elmata2/LaVega/issues/4)):

```ts
export type BrokerResult = {
  positions: Position[];
  trades: Omit<Trade, "id">[];
  source: string;
  problems: string[];
};

export interface BrokerAccessAdapter {
  sync(input: { entity: string }): Promise<BrokerResult>;
}
```

`sync()` rather than `load()` because most broker paths here are API-driven, not file-driven — there is no `{filename, text}` to pass. DeGiro is the exception: it goes through `FileImport`, the same seam `BankAccessAdapter` already uses for its statement profiles, not through `BrokerAccessAdapter.sync()`. See [DeGiro](#degiro).

Per-broker failures go in `problems` so one broken connection doesn't block the rest, exactly as `BankAccessAdapter` does it. `BrokerResult.sections` contains one `{status, rows}` value per replaceable data section. `complete` includes successful empty results, `partial` includes usable rows with known gaps, and `unavailable` preserves last-good cache rows. An adapter that can't reach its broker marks every section `unavailable`; it does not throw.

**Cash-history coverage** ([FIN-08, #113](https://github.com/Elmata2/LaVega/issues/113)). `BrokerResult.cashHistory` is a `CashHistoryCoverage`: what the returned cash sections prove about past cash. `complete` carries `from` and `to`, the first and last dates between which every cash movement is in the returned records, and `tradeCash`, the one stream that records what a trade moved: `trade-settlement` (the trade's own `settlement`) or `cash-flows` (ledger rows among the cash flows). The core cash walk counts trade cash from that stream only, so a broker that books both is never counted twice. `unknown` carries a reason, and so does an absent value. Outside a complete window the core does not walk cash flows. A broker balance date is known, and the last known balance (the latest broker balance, or the balance walked to `to` when that is later) carries forward to later dates, including a balance dated on a weekend or on an earlier UTC day than today. It stops at the first cash flow, dividend or trade of the same entity and broker dated after it: from that date on, cash is in `cashUnknown` until a newer broker balance. A trade stops every currency wallet of that broker, because its settlement currency is not proven. When the history does not close and the trade-cash stream is settled, a date before a broker balance is walked back from it as an estimate until the wallet would be overdrawn. Every other date before or between broker balances is reported in `cashUnknown`. The first retained cash event is not evidence that nothing moved before it. The encrypted snapshot stores coverage beside the cash it describes: a sync that read any cash section replaces it, a sync that read none keeps it, and snapshots written before coverage existed restore as unknown.

| Broker      | Coverage                                                                                                                                                                                                                                                                                                                                             | Evidence                                                                                                                                                                                                                                                                                                  |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| IBKR        | `complete` from the `FlexStatement` `fromDate` to its `toDate`, `tradeCash: "cash-flows"`, when Cash Report and Statement of Funds are both complete. With several account statements, every statement must carry both sections and cover the same period, because Cash Report rows merge across accounts by currency and date. Otherwise `unknown`. | Checked-in synthetic Flex fixtures (`flexParser.test.ts`, `cashHistory.test.ts`) book trade cash and commissions as Statement of Funds rows beside the `Trade` rows, so trades do not settle a second time.                                                                                               |
| Trading 212 | Always `unknown`.                                                                                                                                                                                                                                                                                                                                    | No sanitized live payload is checked in. Fixtures show `walletImpact.netValue` on fills (account currency, net of taxes) and deposit, withdrawal, fee and interest rows on `/history/transactions`. They do not show whether transactions also book execution cash, or how far either stream is retained. |

To make Trading 212 `complete`, check in a sanitized `/history/orders` and `/history/transactions` pair for the same period with at least one buy, one sell, a foreign-currency fill and a fee. Record which stream books execution cash, in which currency, and the earliest date both streams return. Then set `from` and `tradeCash` from that evidence.

`Position` and `Trade` land in `packages/core/src/investing/`. Positions carry the broker symbol, quantity, average/market price, market value, currency, and statement date. Trades carry ISO date, symbol, buy/sell side, quantity, price, amount, currency, commission, and an optional broker trade ID. Monetary values use the instrument/trade currency; quantities use broker units. `Trade` carries an `id` computed by `assignTradeIds` using the same hash and occurrence-counter pattern as bank transactions. Adapters return `Omit<Trade, "id">[]`; core stamps IDs after combining adapter results.

Broker symbols stay as the portfolio identity. Market-data requests may use a provider-specific ticker, but returned `PriceBar.symbol` must remain the broker symbol so dashboard joins do not depend on Yahoo naming. Trading 212 symbols such as `AMD_US_EQ`, `ASMLa_EQ`, `BY6_CORP_DE_EQ`, and `BRK_B_US_EQ` are bridged at the Yahoo market-data boundary. OpenFIGI ISIN resolution remains the preferred path when it succeeds; if it is rate-limited or cannot resolve an instrument, price sync falls back to the broker-symbol bridge instead of skipping that instrument.

## Credentials & secrets

Local-first by default, inherited unchanged from the personal side ([#5](https://github.com/Elmata2/LaVega/issues/5)): the user brings their own broker credentials, nothing routes through LaVega-run infrastructure, and no secret ever enters the repo. No broker in v1 needs an exception to this.

Hosted credential storage is tenant-bound. The same signed-in user id must reach the credential write, the scheduled sync preflight, and the credential-aware adapter lookup; falling back to `local` inside one of those steps makes Neon reject the vault as belonging to another tenant. Each tenant may store its own IBKR and Trading 212 credentials independently.

If a hosted credential row cannot be decrypted with the configured server key, the dashboard and reconnect form must still load. Sync can report the unreadable row as a broker problem, but status reads treat it as reconnectable state so a user can save fresh broker credentials.

The credential status API reports `brokers.ibkr` and `brokers.trading212` as `empty`, `readable`, or `unreadable`. Dashboard responses also name unreadable brokers in `problems`; overview shows a reconnect link while retaining data from readable brokers. If the status check fails after dashboard data loads, overview reports the check failure and keeps available data. Database failures remain status API errors. Saving new credentials clears that broker's snapshot and sync cursor, and increments its credential generation; old account data cannot carry into the new connection.

**Whether credentials are persisted differs per broker, and the reason is lockout risk, not convenience:**

| Broker              | Persisted?   | Why                                                                                                                                                                                                                                             |
| ------------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DeGiro              | N/A          | No login. Manual CSV import (D1–D14): the user exports the account statement, transactions and portfolio files from DeGiro's web app and uploads them. No credentials touch LaVega at all ([#25](https://github.com/Elmata2/LaVega/issues/25)). |
| Interactive Brokers | Yes, locally | Flex token + Query ID only fetch a pre-defined report. There is no login they can trigger, so DeGiro's reasoning doesn't transfer ([#11](https://github.com/Elmata2/LaVega/issues/11)).                                                         |
| Trading 212         | Yes, locally | API key, no lockout mechanism. Same reasoning as IBKR ([#12](https://github.com/Elmata2/LaVega/issues/12)).                                                                                                                                     |

## Risk-disclosure gates

One of the three adapters ships behind a **one-time consent checkbox** shown before the first sync, persisted locally so it doesn't re-nag. The UI gate is the one that matters; the same text is mirrored here for self-hosting users reading the docs.

- **Trading 212** — "This key may be able to place trades if its scope isn't read-only. Verify the scope in the Trading 212 app before granting."
- **Interactive Brokers** — no gate. Official API, no lockout risk. Setup instructions only.
- **DeGiro** — no gate. No login, no API call, nothing to consent to — the user is just uploading a file they exported themselves ([#25](https://github.com/Elmata2/LaVega/issues/25)).

---

## DeGiro

**Status: manual CSV import, implemented (D1–D14). No login, no API, no automation in v1** ([#25](https://github.com/Elmata2/LaVega/issues/25)).

DeGiro has **no official API** — its own helpdesk states third-party scripts and API wrappers violate its terms ([#7](https://github.com/Elmata2/LaVega/issues/7)), and driving DeGiro's UI (local Playwright or otherwise) has its own account-lockout and credential-custody problems ([#19](https://github.com/Elmata2/LaVega/issues/19)). v1 sidesteps all of that: the user exports their own data from DeGiro's web app and uploads it.

**Approach:** the `FileImport` seam, not `BrokerAccessAdapter.sync()`. `packages/core/src/parsers/degiro/` reads three exports and detects each by exact header signature and language (NL, EN); the filename is never trusted. The account statement (`Rekeningoverzicht`) is primary and alone proves cash history: trades, cash flows, dividends, cash balances and coverage. `Transactions.csv` enriches executions with venue, FX rate and price; `Portfolio.csv` supplies dated positions and its cash row. `mergeDeGiroFiles` is the multi-file seam. The tenant-bound route `POST /api/investing/brokers/degiro/import` previews (`?mode=preview`) or merges under the broker lease (`?mode=commit`), and `GET` returns the stored import status. Positions key on ISIN, and prices resolve through the OpenFIGI ISIN path. Re-imports replace only their own window. The dashboard publishes the import dates and warns when the holdings or cash pass 30 days. Quantity and same-day cash disagreements between files are report-only problems; portfolio quantities win.

**Auth:** none. There is no login step in this adapter at all.

**Sync model: manual, user-triggered file upload.** No scheduling, no polling — there's no session to keep alive or lock out. An import older than 30 days raises a dashboard problem.

**Data:** positions, trades, dividends, cash balances, cash flows and cash coverage, from the user's own DeGiro exports.

The verified headers, mapping rules, fixtures and issue graph are in [`DEGIRO.md`](./DEGIRO.md).

**Hosted/cloud tier:** DeGiro's CSV import works there too — file upload has no custody problem the way credentials would, so this isn't local-only ([#25](https://github.com/Elmata2/LaVega/issues/25)).

**Deferred:** driving DeGiro's real web UI (local Playwright) to get live, scheduled sync without a manual export step is real future work, not part of v1. See [Future work](#future-work).

**A browser-extension export helper is not deferred; it is decided no** ([ADR 0015](../adr/0015-no-degiro-export-helper-in-the-extension.md), [#328](https://github.com/Elmata2/LaVega/issues/328)). Manual import costs two files at most: the account statement proves the cash history and the portfolio export supplies positions.

## Interactive Brokers

**Status: official API, no local gateway.**

The obvious retail paths — Client Portal Web API and the TWS API — both require a persistently-running local process plus manual daily or weekly browser re-auth, with no supported automation ([#8](https://github.com/Elmata2/LaVega/issues/8)). **This adapter sidesteps both** ([#11](https://github.com/Elmata2/LaVega/issues/11)).

**Approach:** IBKR's official **Flex Web Service** — token + numeric Query ID, no browser session login, no always-on local process, no re-auth ritual. The trade-off is near-real-time data for a report that refreshes daily server-side, which is fine given the sync cadence below.

**Query shape:** one combined Flex Query with **Open Positions**, **Trades**, **Cash Report**, and **Statement of Funds** sections under a single Query ID. One token and one fetch now supply positions, trades, per-currency ending-cash anchors, deposits, withdrawals, interest, fees, other cash movements, and dividends. Existing token and Query ID setup stays unchanged.

**Sync model: scheduled, automatic, daily (end of day).** No lockout to protect against, and the report's own refresh cadence is a daily ceiling regardless, so manual-only would add friction for no benefit.

**Fetch flow:** Flex is two-step — `SendRequest` returns a reference code, then `GetStatement` must be polled with that code until the report is ready. The adapter polls synchronously with backoff inside `sync()`, timing out at ~30–60s; a timeout surfaces via `problems[]`. Blocking is acceptable because this runs on a schedule, not behind a user-facing click.

**Dependency:** none. Flex reports used by the adapter are flat, attribute-based rows (`<OpenPosition symbol="..." position="..." />` and `<Trade ... />`). A small parser handles those rows, XML entities, IBKR's `YYYYMMDD;HHMMSS` date format, and per-row problems without adding an XML runtime dependency.

**Setup (user-facing):** in IBKR's Client Portal, create a Flex Query containing the Open Positions, Trades, Cash Report, and Statement of Funds sections, then generate a Flex Web Service token. LaVega needs the token and the Query ID. Statement duplicates use IBKR transaction identities when available. Dividend rows remain dividend records and are not also emitted as cash flows. The statement period (`fromDate` to `toDate`) is the proven cash history window; see [Cash-history coverage](#the-brokeraccessadapter-contract).

## Trading 212

**Status: official API, in beta.**

Trading 212 does have an official public API (`https://docs.trading212.com/api`), self-service key generation from inside the app, no waitlist ([#9](https://github.com/Elmata2/LaVega/issues/9)). Scoped to Invest and Stocks ISA accounts; multi-currency accounts unsupported, values come back in the primary account currency.

**This corrects a line in `docs/CONTEXT.md`:** "Trading 212 = cashflows only, not securities trades" is true of Trading 212's **CSV export**, but _not_ of its API, which exposes real order history via `GET /api/v0/equity/history/orders` (cursor-paginated via `nextPagePath`, similar in shape to the Enable Banking `continuation_key` pattern already in this codebase).

**Auth:** HTTP Basic, `API_KEY:API_SECRET` base64-encoded. Optional IP restriction on the key. Confirmed against the published spec.

**Rate limits: confirmed, per endpoint, and tight.** Taken from Trading 212's OpenAPI description ([`api.json`](https://docs.trading212.com/_spec/api.json)); limits apply per account _and_ per IP.

| Endpoint                                  | Limit       |
| ----------------------------------------- | ----------- |
| `GET /api/v0/equity/history/orders`       | 20 req / 1m |
| `GET /api/v0/equity/history/dividends`    | 20 req / 1m |
| `GET /api/v0/equity/history/transactions` | 20 req / 1m |
| `GET /api/v0/equity/positions`            | 1 req / 1s  |
| `GET /api/v0/equity/account/summary`      | 1 req / 5s  |
| `GET /api/v0/equity/metadata/instruments` | 1 req / 50s |

The three history endpoints were listed here as 6 req / 1m. The public OpenAPI read on 2026-11-10 says 20 req / 1m, so the budget table below uses 3 s between requests, and the response headers give the real spacing for each account.

Every response carries `x-ratelimit-limit`, `-period`, `-remaining`, `-reset` (Unix seconds) and `-used`. **Trading 212 does not send `Retry-After`**, so `x-ratelimit-reset` is the only header that says when a window reopens — an adapter that backs off exponentially instead gives up seconds into a 60-second window. The adapter takes a slot of the shared request budget (see [Partner request budget](#partner-request-budget)) before every request and reports these headers back, so the pacing holds across invocations and instances and not only inside one `sync()` call. It waits for its slot **unless** that slot falls after the host deadline (`INVESTING_SYNC_BUDGET_MS`); then it stops and resumes. A real HTTP 429 is recorded in the budget before the adapter retries or gives up, so the next run starts after the cooldown. Repeated 429 responses still produce `retryAfter` so the scheduler can stop rejected requests. Runtime exposes pages, orders read, positions read, and current provider wait through broker-sync status API for UI progress.

**Paging:** `limit` defaults to 20 and maxes at 50. Always request 50 — the default costs 2.5x the requests for the same history against a 20-per-minute budget.

**Two freshness lanes:** broker sync is split so the cheap, current data is never as old as the expensive history permits ([#304](https://github.com/Elmata2/LaVega/issues/304)). `BrokerSyncRequest.lanes` states what a call reads: `["holdings"]` reads positions and the account summary only (two requests, 60 s gate, 5 s floor on `force`); `["history"]` reads the three history streams only (15 min gate) and never reads holdings. An omitted `lanes` is a type error, and `POST /api/brokers/sync` defaults to both lanes only when the caller sends no `lane` query parameter.

The history lane is **tail-first**. The caller passes `knownHistory` (the row ids already stored: `stableTradeId` for trades, `stableId` for cash flows and dividends) and `fullReadStreams`; a stream that is not listed reads as a tail and stops on the first page that adds no new row. A stream is read in full when it has no stored read yet, when its last full read is older than 30 days, or when the caller asks for a rebuild. `BrokerResult.fullStreams` names the streams a run read to their last page, and the encrypted snapshot replaces only those collections; every other read merges by row id, so a tail never drops stored rows and never duplicates one. A resume cursor continues where the last run stopped and keeps priority over the full/tail decision for that stream.

The tail read assumes the history endpoints return newest first. Trading 212's OpenAPI description does not state the order, so `bun apps/investing-server/scripts/t212-verify.ts --sort-order` checks the first two pages of each stream against the owner's account and prints a verdict per stream. That check had not been run when this landed (the broker credentials are not available to the implementing agent), so `TAIL_READ_STREAMS` in `trading212/adapter.ts` lists all three streams provisionally: if the check reports an oldest-first stream, remove that entry and the stream falls back to a full read at most once per 24 h.

A first history is tens of pages. On Vercel the function `maxDuration` is 300s and the adapter stops ~60s before that (`INVESTING_SYNC_BUDGET_MS`, default 240s on the hosted tier, 45s when `VERCEL` is set without a budget). The route creates this absolute deadline once and passes it unchanged through broker orchestration and price synchronization. Local calls without a deadline remain unlimited. Trading 212 does **not** sleep a 60s provider window that would overrun the host; it returns the pages already read, a `resume` cursor (`ordersNextPagePath`), and `retryAfter`. The next invocation continues from that cursor instead of restarting page one. Positions and account summary run first so a cut-off run still persists live holdings and cash. Unavailable holdings or cash sections do not replace last-good rows with empty arrays. Partial history merges rows by stable broker identity until complete.

IBKR uses the same request deadline and five-second persistence margin. It checks before requesting a Flex statement, before the initial generation wait, before each poll request, and before each poll sleep. When time is short, the adapter returns an unavailable problem result. The scheduler can persist other completed broker results, and the next sync retries IBKR.

**Cash history:** `GET /api/v0/equity/account/summary` anchors available cash. Transaction and dividend endpoints follow every returned `nextPagePath` without date assumptions, deduplicate stable `reference` values, and persist normalized records in encrypted broker snapshots. They start only after order history is complete, so a resumed run does not spend the request budget on a second stream while trades are still incomplete. Malformed rows and incomplete pagination become visible problems. A partial sync merges the pages it did read into the last snapshot and does not replace a complete history with a truncated one. `TRANSFER` direction, provider sign behavior, and account-specific retention still require one sanitized live-response check. Until then, ambiguous transfers are not invented, and non-zero `inPies` or `reservedForOrders` prevents treating `availableToTrade` as total cash. Complete pagination does not prove complete cash history. The adapter reports `cashHistory` as `unknown`, so historical Trading 212 cash stays unknown instead of being walked through fills and transactions that may overlap. The latest account summary balance still values every date from its sync day onwards. Earlier dates are walked back from it through the reported movements and marked `cashEstimated`, until the walk would overdraw the wallet; from that date back cash is unknown and `cashShortfall` names the gap. A sync dates the balance after the last market day, so without this the chart's latest point read as cash unknown.

**Price synchronization: budgeted slices, driven by the caller or cron.** Yahoo price history runs inside the request that asks for it, never after the response — work detached with `void` after a serverless function replies is not guaranteed to run at all, and for months it did not, leaving 48 symbols without a current bar while every call still returned 200. One call syncs as many symbols as `INVESTING_PRICE_SYNC_BUDGET_MS` (falling back to `INVESTING_SYNC_BUDGET_MS`, then 45s under `VERCEL`, then unlimited locally) allows, counted from where the request started, so a broker sync that already spent the host budget leaves a deadline that has passed and the price run pauses instead of overrunning `maxDuration`. The hosted price slice is 45s (`HOSTED_SLICE_BUDGET_MS`) rather than the broker's 240s cron budget, because a proxy closes a request at ~100s and a round that never answers cannot be read. A paused run answers `202` with `status: "paused"` and the symbols it did not reach; the browser no longer posts that route in a loop: it sends one `POST /api/sync/refresh` intent and reads `GET /api/sync/state` while the run is active, and the server's run drives the price lane until it is completed or problem (the old `/api/prices/sync` route stays for the CLI and cron compatibility). If a run cannot continue itself, the next refresh intent or the daily cron resumes it from the stored price row. The status poll only reads the row; it never resumes a paused run, so the web app polls a paused row only while it is posting the next round itself. A round is shorter when symbols are already stored, and a symbol cached through today costs no provider request, no budget slot, and two store reads (`getRange` and `getCoverage`, in parallel) — one range read, not two, because the cache-hit path returns the bars it already read instead of re-reading the same range. Progress writes are counted by symbol (the first update for a tenant, every 5th after that, and every terminal state) rather than gated on a wall-clock heartbeat: a clock gate never throttled anything here, because one Neon round trip outlasts the window it was being measured against, so every symbol wrote. Measured 2026-10-15 on a preview deploy against the preview Neon branch, 215 symbols: cold (8 days of suffix fetches, real Yahoo, 300ms pace; the pace is now the `yahoo:any` slot of the request budget) reached 100 and 110 symbols per ~50s slice; warm (every symbol already priced for today) finished all 215 in one slice in ~4.1s, ~48 symbols/s. Reproduce with `prices sync --wait`, whose JSON reports per-round `symbols`/`ms` and a `throughput` summary. Progress lives in `investing.sync_state` under the key `prices`, so the status poll is answered from the row rather than from one instance's memory, and a run interrupted by the host has something to resume from. The row also carries a `leaseId`; the database claim is atomic, and later progress writes only succeed for the current lease. A fresh `running` or `waiting` row blocks duplicate provider traffic; a stale one can be claimed by the next invocation.

**Hosted cron driver:** the Vercel build output registers `GET /api/cron/investing-sync` at `0 4 * * *` UTC. The route requires `Authorization: Bearer $CRON_SECRET`. With authentication enabled it drives every user with a connected broker, found through `investing.list_broker_sync_tenants()` (migration 0022, a SECURITY DEFINER function that returns user ids only); without authentication it falls back to the single local tenant. Tenants run one after another, least recently started first, never-synced first. The pass clock starts before the tenant listing. Each tenant gets one awaited `POST /api/sync/drive` inside its runtime, which claims or resumes the server-owned run and drives holdings, history, price slice and letter under the deadline passed in the body; it starts only if a price slice still fits inside `INVESTING_SYNC_BUDGET_MS` (minus the persistence margin), otherwise the pass stops. A drive that returns `"continue"` counts as processed: the run resumes from its durable cursors on the next trigger. Self-continuation is off by default: Vercel answers the fifth self-request with 508 `INFINITE_LOOP_DETECTED` (spike, issue #306). `INVESTING_SYNC_CHAIN=on` re-enables the cron `?after=<last tenant id>&hop=<n>` chain (cap 40) on a platform that allows it. If not even one tenant fits (slice >= cron budget) the route answers 500. A tenant that throws is logged server-side (redacted) and reported as failed; the response carries tenant ids and results only, no symbols. Manual dashboard-open sync still exists and resumes the same run.

**External scheduler (#311):** a daily pass cannot finish a run that needs more than one 240 s budget, and a server cannot continue its own chain (Vercel answers the fifth self-request with 508, #306). `.github/workflows/investing-sync.yml` runs **every 15 minutes** outside the request chain and calls `POST /api/cron/investing-drain` (a `GET` answers too) with `Authorization: Bearer $CRON_SECRET`. One call drives the head of the same fairness queue (`investing.list_broker_sync_tenants()`, least recently started first) through one awaited `POST /api/sync/drive` under the pass budget, then continues down the queue if time remains. It never self-fetches and stores no cursor: the durable `investing.sync_state` run row is the cursor, so the next tick resumes a run that returned `"continue"`. Every broker and price call inside the drive takes its slot from the durable partner budget, so the extra trigger does not raise the partner request rate above its limits, and the run lease refuses a second worker for the same tenant. The daily Vercel cron remains a backstop. **Kill switch:** repository variable `INVESTING_SYNC_SCHEDULER=off` stops the workflow; the Vercel environment variable `INVESTING_SYNC_SCHEDULER=off` makes the drain route answer `{ "enabled": false }` and drive nothing. `INVESTING_SYNC_CHAIN` stays off. Configure repository secret `CRON_SECRET` and, when the deployment is not `https://www.lavega.dev`, repository variable `INVESTING_SYNC_URL`.

**Sync model: scheduled, automatic, daily.** Deliberately coarse and paced by confirmed limits above. Sync state (`lastSyncedAt`, rate-limit cooldown, and any unfinished `resume` cursor) is persisted, so a restart or a Vercel invocation boundary does not turn into a fresh full sync.

**Order-history repair:** Authenticated `POST /api/brokers/sync?force=true&rebuildOrders=true` starts the Trading 212 order stream at its first page when no earlier cursor is pending. Subsequent `POST /api/brokers/sync?force=true` calls resume saved cursors until order history completes. This repairs older snapshots after wallet-settlement mapping changes without replaying transactions or dividends. Production rebuild on 2026-09-23 populated settlements for all 545 trades after 2025-09-23; it reduced negative historical cash by EUR 11.13 but did not resolve the remaining gap. See `RISK.md`.

**Relationship to file import: complement, not replace.** The Trading 212 CSV path stays available (cashflows-only, always offline, per `docs/CONTEXT.md`'s file-import conventions). The API adapter sits alongside it — strictly more capable, since it adds real trade history — but nothing forces migration off CSV. The user picks the source.

**Open items carried into implementation.**

- ~~per-endpoint numeric rate limits~~ — confirmed, see the table above.
- ~~exact positions/holdings endpoint name~~ — confirmed as `GET /api/v0/equity/positions`, returning a bare `Position[]`.
- ~~response field names and trade granularity~~ — mapped against the published schemas. `GET /api/v0/equity/history/orders` emits one LaVega trade per `HistoricalOrder.fill`, because fills are the executed units and carry execution price/time; `amount` is `fill.price * fill.quantity`, not `order.filledValue`, so partial fills are not double-counted. `GET /api/v0/equity/positions` maps `averagePricePaid` and `walletImpact.currentValue`; schema mismatches become `problems[]` entries.
- sanitized live-response verification for transaction signs, transfer direction, and retained history depth.
- whether a read-only key scope exists (drives the risk-disclosure gate above — the key format looks trade-capable). The spec does show per-scope 403s (`history:orders`, `portfolio`), so scopes exist; whether a read-only set can be granted is still unconfirmed.

---

## Aggregators: SnapTrade evaluated, deferred

A third-party aggregator would replace hand-rolled connectors with one integration covering 40+
brokerages. [ADR 0017](../adr/0017-snaptrade-deferred-opt-in-aggregator.md) evaluated SnapTrade for
[#398](https://github.com/Elmata2/LaVega/issues/398) and decided **Defer** — no adapter, no
credential type, no migration, and `BrokerAccessAdapter` unchanged.

The five findings, from live docs on 2026-12-03:

- **Local-first does not survive it.** The brokerage login is entered on SnapTrade's own Connection
  Portal, SnapTrade logs in as the user for credential brokers, and holdings, activities and
  balances are cached and refreshed on SnapTrade's servers. Opt-in is possible; local-only is not.
- **Read-only is enforceable.** Connections default to `read`, and the connection object reports
  `connectionType` as `read` or `trade`, so an adapter can refuse a trade-enabled connection instead
  of trusting a scope the user checked by hand (the Trading 212 gate).
- **Cash history lands on `unknown`, like Trading 212.** `/accounts/{accountId}/activities` returns
  dated rows whose `amount` is the cash effect, with trade cash and cash flows in the same stream
  (`tradeCash: "cash-flows"`). There is no dated cash balance — the only historical endpoint is beta,
  disabled by default, capped at one year and returns estimated total value — so a `complete` window
  needs a balance anchor plus a walked-back ledger, and per-broker retention is unpublished.
- **EU coverage adds nothing for the big three.** DeGiro (credential login, read), Trading 212 (API
  credentials, read + trade) and IBKR (API credentials, read) all have integration pages; Saxo,
  Lynx, Trade Republic, Scalable Capital, flatex, Revolut, Lightyear and Swissquote have none. The
  only new EU brokers are BUX, eToro and AJ Bell — already the second wave listed under
  [Future work](#future-work).
- **Pricing and keys fit one user, not a distribution.** Free up to 5 connections; $100/month plus $2
  per connected user; SnapTrade Personal free to 20 connections for one person's own accounts. Rate
  limits are per `clientId` (250/min) and per account (10/min), which fits `PartnerBudget`. The
  Developer Terms forbid sublicensing the API and redistributing market data, so no LaVega-wide key
  can ship: every self-hoster needs their own `clientId` + `consumerKey`.

**DeGiro stays on CSV import.** Routing it through a party that holds the user's DeGiro login re-opens
[#7](https://github.com/Elmata2/LaVega/issues/7) and [#19](https://github.com/Elmata2/LaVega/issues/19)
for a broker the manual path already covers.

**Adoption trigger:** a named user needs a broker that has a SnapTrade integration page and no
official API of its own, or the big-three maintenance cost is measured as the bottleneck. Adoption
then carries opt-in consent naming SnapTrade as a data processor, a user-supplied Personal key, a
hard `connectionType === "read"` assertion, `cashHistory: unknown` until a sanitized activities
fixture proves coverage, and its own ADR.

## Partner request budget

Partners count requests per account and per source IP, across all users. A guard that lives in one request cannot see the requests that other invocations, instances and users sent a second ago, and on the hosted tier the investing runtime is built again for each request. So every outbound partner request asks one durable module, `PartnerBudget` ([#305](https://github.com/Elmata2/LaVega/issues/305)), for a slot first, and reports back what the partner said.

```
caller -- reserve(key, notAfter?) --> PartnerBudget --> slot time (now, or a later instant), granted or not
caller waits until the slot, or pauses if the slot is after its deadline
caller -- request --> partner
caller -- observe(key, headers) / reject(key, until) --> PartnerBudget
```

One table holds every limit (`packages/adapters/src/partnerBudget/limits.ts`). The key builder accepts only these eight keys:

| Key `partner:endpoint`            | Scope   | Minimum interval | Source                                                                                               |
| --------------------------------- | ------- | ---------------- | ---------------------------------------------------------------------------------------------------- |
| `trading212:positions`            | account | 1,000 ms         | Trading 212 OpenAPI                                                                                  |
| `trading212:account-summary`      | account | 5,000 ms         | Trading 212 OpenAPI                                                                                  |
| `trading212:history-orders`       | account | 3,000 ms         | Trading 212 OpenAPI (20 per minute)                                                                  |
| `trading212:history-transactions` | account | 3,000 ms         | Trading 212 OpenAPI (20 per minute)                                                                  |
| `trading212:history-dividends`    | account | 3,000 ms         | Trading 212 OpenAPI (20 per minute)                                                                  |
| `ibkr:flex`                       | account | 6,000 ms         | Conservative seed. Not verified against IBKR documentation.                                          |
| `yahoo:any`                       | shared  | 300 ms           | The old per-run pace, now global. Chart, search, quoteSummary and crumb requests share this one key. |
| `openfigi:mapping`                | shared  | 2,500 ms         | 25 per minute without a key                                                                          |

- **Scope.** `account` means one broker credential. The scope id is the first 16 hex characters of the SHA-256 of the Trading 212 API key or the IBKR Flex token (`accountScopeId`); no credential is stored or sent. `shared` keys use the literal `shared`.
- **Slots.** Each `reserve` takes the next free slot for the key and returns its instant. A granted slot is consumed even when the caller does not use it. A caller with a deadline asks with `notAfter = deadline - 1 s` (`reserveBefore`): when the slot it would get is later, the store does **not** advance `next_at` and answers "not granted" with the slot it offered, so callers that give up do not push the shared queue into the future, and the next caller gets that same slot. Concurrent callers get distinct slots, at least one interval apart. After a block that ends at `T`, the first slot is exactly `T`.
- **Trading 212 headers override the table.** Two independent pairs are read from every response that is not a 429. `x-ratelimit-limit` (a count) and `x-ratelimit-period` (seconds), both positive numbers, set the spacing for that key to `ceil(period * 1000 / limit)` ms. `x-ratelimit-remaining` and `x-ratelimit-reset` (Unix seconds), when `remaining` is 0, block the key until `reset + 1 s`. A pair with a missing, non-numeric or invalid part is ignored; the other pair still counts. A spacing outside 1 to 600,000 ms is ignored.
- **Rejections.** A Trading 212 429 reports the instant the existing wait rule gives. Yahoo 429, 401 and 403 report the instant the retry loop already computed (`min(30 s, 1.5 s * 2^attempt)`). OpenFIGI 429 and server errors report `min(60 s, 5 s * attempt)`. A `Retry-After` header (seconds or an HTTP date), when present, replaces that value and is capped at 120 s. Yahoo and OpenFIGI no longer sleep the backoff themselves for a rejection: the next slot waits for it, for every user. Other retryable Yahoo errors (5xx, network) still back off locally.
- **Block re-check.** A caller that slept reads `blockedUntil(key)` once on waking, because a 429 may have blocked the key while it slept. If the block is past `deadlineMs - 1,000 ms` it fails with `PartnerWait(until = blockedUntil)`; otherwise it sleeps until the block ends and proceeds, with no second check and no loop. A caller that did not sleep makes no extra read.
- **Request-path deadlines.** Every Yahoo client used inside an HTTP GET carries a deadline, so a long block cannot hold the request. A sector read passes its own deadline (read start plus `SECTOR_FETCH_BUDGET_MS`, 8 s) to the profile fetch. Fundamentals (stock research, chat) and benchmark search get 10 s from the call. A budget stop on fundamentals answers the route's "no company financials" 404, never a 500; on benchmark search it returns the curated fallback with a problem line. The shared Yahoo crumb and cookie negotiation has its own fixed 10 s bound from its start, not the deadline of the caller that started it. Each caller waits for it raced against its own deadline and gets `PartnerWait` for itself only.
- **Deadline.** A slot later than `deadlineMs - 1,000 ms` sends no request. Trading 212 pauses with `retryAfter` set to the wait. IBKR Flex reports its existing deadline problem and no `retryAfter`. A Yahoo price run ends the slice as `paused` and leaves the symbol for the next slice; a sector read resolves that symbol from stored data and records no provider attempt (a budget stop is no answer about the symbol, so the 24 h attempt memory is untouched); OpenFIGI rethrows the stop, so a closed position is never marked delisted on the strength of a queue, and `GET /api/market-data/identifier` answers 503 with `problems`. With no deadline the caller always waits for its slot.
- **A broken budget never means "send anyway".** When the store cannot be reached, no partner request is sent and each caller reports the pause it already has for its stream (Trading 212 and IBKR sync paused, price run `paused` with the reason, OpenFIGI stop rethrown). Trading 212 pauses with the problem line "Trading 212 sync paused: the request budget store is unavailable", keeps its resume cursor and sets no `retryAfter`: a `retryAfter` is a broker cooldown that outranks `force`, and a store outage is our own. When recording a 2xx response's headers fails, the response is kept and the failure goes to the diagnostics callback.
- **Where the state lives.** Hosted: `investing.partner_budgets` in Neon (migration 0033), one statement and one round trip per slot (two on the first use of a key with a deadline), on the request's own pool. **Deploy order:** apply migrations 0032 (sector attempt rows) and 0033 (`partner_budgets`) before the code that uses them; the budget code fails closed (callers pause) on a missing table. Docker, local runs and tests: a memory budget in the process. The Neon layer uses database time, the memory layer uses the Effect clock. The table has no `user_id` and no row-level security, because it holds timing only and shared keys must be visible to every tenant; see [ADR 0004](../adr/0004-neon-data-boundaries.md).
- **Not covered.** Frankfurter (the `fx_rates` cache is enough), inbound limits (`personal.rate_limit_buckets` is a different, per-window counter), and a per-IP limit for Trading 212 beyond the per-account keys, because that number is not published.

## Future work

Deliberately **not** specified here. Named so the next effort knows where the edges are:

- **Instrument enrichment layer** — industry, sub-industry, company size, fundamentals, fed by a market-data provider. Feeds the intended intelligent-agent portfolio-analysis layer. Explicitly split out of the broker adapter ([#4](https://github.com/Elmata2/LaVega/issues/4)); a broker is not a market-data source.
- **Additional brokers** — Revolut Invest, Bux, eToro and others are wanted, deferred until the big-three adapters prove the interface ([#3](https://github.com/Elmata2/LaVega/issues/3)). An aggregator instead of per-broker adapters was evaluated and deferred ([ADR 0017](../adr/0017-snaptrade-deferred-opt-in-aggregator.md), [#398](https://github.com/Elmata2/LaVega/issues/398)).
- **Sync scheduling mechanism** — resolved: one shared Cron Trigger on the hosted tier, app-open sync (gated by `lastSyncedAt`) on the local tier. See `docs/investing/STACK.md`'s Hosting & runtime section ([#31](https://github.com/Elmata2/LaVega/issues/31)).
- **DeGiro local-Playwright automation** — live, scheduled sync driving DeGiro's real web UI instead of manual CSV export, deferred out of v1 ([#33](https://github.com/Elmata2/LaVega/issues/33)).
- **`apps/investing-web` UI/UX** — this spec is connectors only.
- **Hosted/cloud tier** — a standing directional constraint (any hosted tier is additive, never required), not a decision this spec makes.
