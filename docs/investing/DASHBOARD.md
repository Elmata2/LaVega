# LaVega investing dashboard

_This specification defines the investing dashboard in `apps/investing-web`, its read model in `packages/core`, and the supporting API and sync behavior in `apps/investing-server`. Read `docs/CONTEXT.md`, `docs/investing/STACK.md`, and `docs/investing/CONNECTORS.md` first._

The [Interactive investing dashboard](https://github.com/Elmata2/LaVega/issues/68) map produced this specification. Each section links to the ticket that made the decision. UI text is Dutch. Code, API names, and documentation are English. The dashboard presents one merged portfolio across entities in EUR.

## Scope

The dashboard answers four questions:

1. What is the portfolio worth?
2. How did it perform after deposits and withdrawals are removed from the return?
3. What does the portfolio hold now?
4. What produced the return for one position?

The app is a full-window shell with tabs in a top bar (Overview, and whichever of Positions, Net worth and Agents the owner has switched on) and a profile page for brokers, tabs and cards. The shell's module and widget model lives in `apps/investing-web/src`; Overview itself is a grid of independently hideable cards:

- A portfolio chart in EUR value mode or indexed-return mode.
- A compact allocation donut.
- Key figures, risk & composition, and sector allocation.
- A portfolio agent card.

The positions table and the stacked net-worth chart moved to their own tabs (`/positions`, `/net-worth`); they are no longer part of Overview.

All market charts use daily end-of-day data. Do not add candlesticks, OHLC controls, or intraday behavior. The dashboard does not change the personal-finance dashboard.

## Money and portfolio records

Broker snapshots remain authoritative for current positions. Trade history reconstructs historical holdings. Cash uses broker-reported balances as anchors and dated cash movements as history ([Model cash and cash flows](https://github.com/Elmata2/LaVega/issues/71)).

Add these records to the investing model:

```ts
type CashBalance = {
  tenantId: string;
  entity: string;
  broker: string;
  currency: string;
  amount: number;
  asOf: string;
};

type CashFlowKind = "deposit" | "withdrawal" | "interest" | "fee" | "other";

type CashFlow = {
  id: string;
  tenantId: string;
  entity: string;
  broker: string;
  date: string;
  currency: string;
  amount: number;
  kind: CashFlowKind;
  description?: string;
  brokerFlowId?: string;
};
```

`CashFlow.amount` is positive for cash in and negative for cash out. Each broker adapter normalizes its source values to this convention. Trades and dividends remain separate record types. Add `broker` to `Dividend` so cash reconstruction can attribute a dividend to the correct broker and currency.

Treat a dividend as positive cash in its recorded currency. Match it to cash by `tenantId`, `entity`, `broker`, and `currency`. Deduplicate cash flows by `brokerFlowId` when present and by `id` otherwise. Deduplicate dividends by their existing identity contract before the cash walk. If required FX is unavailable, mark that broker-currency cash leg unknown; do not use an unconverted amount in the EUR total.

Store `cashBalances` and `cashFlows` in each broker's `RuntimeBrokerDataSnapshot`. Do not add a cash-specific storage seam. The encrypted broker snapshot already owns broker facts and persists the whole snapshot ([ADR 0002](../adr/0002-encrypted-local-broker-snapshots.md)).

Broker coverage differs ([Research: broker cash and cash-flow reporting](https://github.com/Elmata2/LaVega/issues/70)):

- IBKR Cash Report supplies balance anchors. Statement of Funds supplies dated deposits, withdrawals, fees, and dividends. Users can add both sections to their existing Flex query without changing the token and Query ID setup.
- Trading 212 `/api/v0/equity/account/summary` supplies current available cash. `/history/transactions` and `/history/dividends` supply dated activity. Official documentation now exposes these schemas. Sanitized live-response verification remains required for provider sign behavior, `TRANSFER` direction, and account-specific history retention. Until verified, ambiguous transfers become explicit problems and non-zero `inPies` or `reservedForOrders` prevents an unsafe total-cash anchor.
- If flow history cannot reach a requested date, return unknown. Never fabricate an opening cash balance.
- Flow history reaches a date only inside the window the adapter proves complete (`CashHistoryCoverage`, see `CONNECTORS.md`). IBKR proves its Flex statement period. Trading 212 proves nothing yet, so its cash is known from its latest balance date onwards and unknown before it.

## Historical portfolio value

Reconstruct daily value from trades and prices, not from today's open-position set ([Rebuild the portfolio value series from trades](https://github.com/Elmata2/LaVega/issues/73)).

Implementation status: core and investing-server expose this cash-aware read model. IBKR and Trading 212 adapters ingest cash anchors and activity into encrypted broker snapshots. If an adapter cannot prove an anchor or complete available history, `cashValue` stays unknown instead of defaulting to zero.

Use the union of symbols in trades and current positions. For each date, calculate quantity as the running sum of signed trades through that date. A buy adds quantity. A sell removes quantity. This rule includes closed positions only while they were held. The series starts on the first trade date.

Build the date axis from a shared Monday-to-Friday calendar plus all price-bar dates, from the first trade through today. Do not add an exchange-holiday table. A holiday or exchange-specific closure is a missing price day and follows the same forward-fill rule as any other gap.

For a held symbol with no close on a business day:

- Reuse its last close for at most five consecutive business days.
- Add the symbol to `forwardFilled` only while no later close exists yet (a session still settling). A gap followed by a later close was a closed market, and the reused close is the true value.
- After five business days, exclude the symbol from `positionsValue` and add it to `unpriced`.
- A bar date that is not a strict `YYYY-MM-DD` calendar day is never fresh, so it can never back a value. No parse failure may read as a zero-day-old quote.
- Never replace missing value with zero.

Compute cash on each date by walking from each `CashBalance` anchor through signed `CashFlow` and dividend records. Return `null` when the recorded history cannot reach that date. Add the affected `broker:currency` keys to `cashUnknown`.

The portfolio series has this contract:

```ts
type PortfolioValuePoint = {
  date: string;
  positionsValue: number | null;
  cashValue: number | null;
  value: number | null;
  unpriced: string[];
  forwardFilled: string[];
  cashUnknown: string[];
};
```

`value` is `positionsValue + cashValue`. It is `null` only when neither leg is reachable. Convert each monetary value to EUR with the latest FX rate on or before the point date.

## Return definitions

Portfolio comparison uses time-weighted return (TWR), not deposits or a benchmark price rescaled to portfolio euros ([Define deposit-neutral portfolio return](https://github.com/Elmata2/LaVega/issues/72)).

For each subperiod bounded by external cash flows, calculate:

```text
subperiod return = (end value - start value - net external flow) / start value
cumulative TWR = product(1 + subperiod return) - 1
```

Apply deposits and withdrawals at end of day. Calculate that day's market return first. Fold the flow into value after the return, then start the next subperiod from post-flow value. A deposit-only day therefore returns 0%.

Net all deposits and withdrawals on the same date into one end-of-day external flow. The first reachable positive portfolio value establishes cumulative return at 0%. A subperiod with a zero or negative start value returns `null`, because its percentage return is undefined. Resume only from a later positive start value; do not chain across the undefined subperiod.

Treat dividends, interest, fees, trades, and other internal movements as portfolio performance or internal allocation changes, not owner-contributed capital. A dividend already increases cash value. Do not also subtract it as an external TWR flow.

Return `null` before cash history becomes reachable. Keep gaps visible. Do not shorten the series by silently moving its start.

Trading 212 reports no statement period, so its cash window is proven by arithmetic. A dated balance must equal every reported movement after it: the transactions, the dividends, and each trade's settlement, with a foreign movement converted at that day's rate (as the engine's own wallet fold does). A `TRANSFER` with no stated direction is resolved from the balance as an inflow, an outflow, or an exclusion when it is a move between the account's own pockets. The window is proven when the residual is within one cent per movement or half a percent of the moved volume, whichever is larger; the second absorbs conversion-rate drift between the provider and the engine's daily rates while a discrete missing movement stays unproven. When a section's pagination is unfinished the window stays unknown, because a short read can still conspire to reconcile. Read the proof on the dashboard read, where every resumed page has merged; the adapter sees one page-set and cannot reconcile.

The crosshair also reports money-weighted return as XIRR. Calculate XIRR from the start of the selected visible window through the hovered date:

- Add a synthetic outflow equal to portfolio value on the window's first date.
- Include real `deposit` and `withdrawal` cash flows inside the window.
- Add portfolio value on the hovered date as the terminal inflow.
- Exclude trades, dividends, interest, fees, and `other` flows.
- Return `null` when start or terminal value is unknown or the solver does not converge.

Calculate benchmark XIRR with the same dated owner flows as if each flow had bought the benchmark at its price on that date. This makes the comparison answer: “What if this money had bought the benchmark instead?”

Benchmark XIRR is `null` when a required flow-date price or terminal-date price is missing. Do not skip a flow, move it to another date, or substitute a price beyond the shared five-business-day forward-fill rule.

Use these result shapes:

```ts
type ReturnPoint = { date: string; cumulativeReturn: number | null };
type MwrPoint = { date: string; xirr: number | null };
```

## Price backfill and dashboard refresh

Since issue #307 prices live once per instrument for the whole installation: `investing.instrument_price_bars` / `instrument_price_coverage`, keyed by `isin:<ISIN>:<CUR>` or `sym:<ticker>:<CUR>`. The numbers below describe one user's own history under the old per-user tables (358,756 rows for 144 symbols), which issue #310 dropped in migration `0037`; the shared store stores that shape once for any number of users. The first sync after the switch adopts the `sym:` rows an earlier release stored when an `isin:` key appears (alias move), so a symbol upgraded to ISIN identity is not refetched. A per-key claim (120 s) makes two concurrent syncs for one instrument fetch it once; the loser reports the key as pending and completes on its next slice.

Price backfill runs on the server, separate from broker sync ([Backfill set and sync orchestration](https://github.com/Elmata2/LaVega/issues/74)). Remove the browser's page-open `POST /api/prices/sync` call and the hardcoded S&P 500 request.

After broker sync completes, start the price orchestrator. Its symbol set is every traded symbol, including closed positions, plus the selected benchmarks. Backfill a position symbol from its first trade. Backfill a benchmark from the portfolio's first trade.

**App open sends one refresh intent and reads one state.** The browser posts `POST /api/sync/refresh` once (with `force` when the user asked for one) and then polls `GET /api/sync/state` every 2 s while `active` is true; it no longer holds the sync request open and no longer loops `/api/prices/sync`. The server runs the lanes in order — holdings (two Trading 212 requests, 60 s gate), history (tail-only, 15 min gate) and prices — inside one leased run that continues after the response, so closing the tab does not stop it. The dashboard refreshes when a lane's `syncedAt` changes. [[#304](https://github.com/Elmata2/LaVega/issues/304)] [[#306](https://github.com/Elmata2/LaVega/issues/306)]

Run at most one price orchestration per tenant. A trigger received during an active run joins that run instead of starting overlapping Yahoo requests. The browser waits for that run to settle, then starts a fresh discovery so a benchmark chosen during the run is included. A paused slice also includes selected benchmarks, including ones chosen since the previous slice. Trigger after broker sync returns, including a partial or empty result, so existing symbols still receive their daily top-up. Per-broker problems do not suppress price sync for cached symbols.

Fetch in this order:

1. Selected benchmarks.
2. Current holdings.
3. Closed holdings.

Wait 300 ms between symbol requests. Keep the existing Yahoo request retry and exponential-backoff behavior. Do not cap the number of symbols in one run.

Trading 212 tickers ending in `_EQ` retain their broker ticker and ISIN during price synchronization. They bypass the preliminary OpenFIGI price mapping because Yahoo already decodes the broker ticker and searches the ISIN. Replacing the broker ticker with OpenFIGI's first listing can lose the venue hint or introduce a ticker that Yahoo does not recognize. Plain tickers still use the existing OpenFIGI mapping.

Decoded Trading 212 tickers use only their encoded venue. They do not try the same ticker on unrelated exchanges. During preview verification, the old suffix sweep mapped Masimo (`MASI_US_EQ`) to Masi Agricola (`MASI.MI`) and Skechers (`SKX_US_EQ`) to Skylark (`SKX.F`). Nonempty price history does not establish security identity. Yahoo's ISIN lookup remains a separate candidate source.

After a genuine listing-not-found result, the default price provider can ask OpenFIGI for an alternate listing of the same ISIN. The returned ISIN must match, and its exchange must have a known Yahoo suffix. Unknown exchanges, invalid tickers, and conflicting suffixes are rejected. The alternate is one explicit symbol, not another suffix sweep. Successful lookup and transport failures do not call this fallback. For example, `TSFAd_EQ` has TSMC ADR ISIN `US8740391003`; OpenFIGI maps that ISIN to US `TSM`, whose Yahoo prices are in USD. The stored broker symbol remains `TSFAd_EQ`.

Yahoo price lookup tries another candidate only after a confirmed listing-not-found response or a chart with no closes. Transport failures stop the candidate loop after the HTTP client's retries; changing the symbol cannot repair an outage or a rate limit. Sector lookup continues after a missing listing, but stops on other request failures. An unresolved listing is not proof that an instrument was delisted, except for one case: a closed (fully sold) position's every candidate confirmed not found. That position will never trade again, so the outcome cannot change; `PriceCoverage.delistedSince` (migration 0021) records the date and price sync stops asking, rather than reporting a problem on every run. A held position with the same confirmed-not-found result still reports a problem, because it is still owed forward price data. `SKX_US_EQ` and `CPRX_US_EQ` above are examples of positions this covers once fully sold.

Each price provider reuses one Yahoo HTTP client for all symbols and explicit fallback requests. Cookie and crumb negotiation happens once per provider session instead of once per symbol, reducing authentication traffic during a large backfill.

Remaining limits: Yahoo ISIN search selects its first symbol and does not return an ISIN equality check or verify the broker venue. Plain tickers with unknown exchanges still have suffix fallbacks. A shared, validated listing resolver for prices, sectors, and fundamentals remains separate work. A delisted security can also require another historical-data source. Previously mismatched cached series need targeted repair; a failed lookup retains cached bars, and complete coverage can skip the provider entirely. Do not purge valid alternate listings merely because their venue differs from the broker venue.

Each symbol's cache records its coverage: the dates the provider answered, and the listing and currency it quoted them in. A sync asks only for the dates before and after that coverage. A day inside it without a bar is a closed market, so it is never asked for again. A failed request keeps the cached bars and coverage, and a failed earlier range does not stop the later range from being stored.

The broker's currency is not evidence of a stale cache, because a listing can quote in another currency. When the provider quotes another listing or currency than the coverage records, or reports a split after it, refetch the whole covered history and make the answer the only rows in that window. A cached session the new answer lacks is deleted, so a holiday on the old listing cannot mark the cache stale on every later sync. This repairs historic GBX-versus-GBP mistakes on the next sync without a manual cache purge. Caches written before coverage existed take it from their bars once.

Expose price progress separately from broker progress at `GET /api/prices/sync/status`. Use the same status vocabulary as `BrokerSyncProgress`. Show remaining symbols and running or waiting state in the dashboard right rail.

Render cached partial data while backfill continues. A failed symbol retries on the next orchestrator run because it has no completed cache range. Benchmark lines appear and extend as their own histories arrive. They never block the portfolio line.

`GET /api/investing/dashboard` returns a valid empty dashboard with a problem message when the read model cannot be assembled. It must not return 503 for broker, snapshot, price-cache, FX, or benchmark-read failures, because the dashboard shell also contains reconnect and resync controls. A DeGiro import also adds `degiro: { importedAt, coversFrom, coversTo, positionsAsOf }` and, when the holdings or cash are older than 30 days, a stale-data problem; the rule is recomputed on every read, so a cached payload warns on the day it becomes stale (see `DEGIRO.md`). The server logs the redacted failure under `investing.dashboard_read.problems`; the browser keeps the dashboard open and shows the problem banner.

Maintain an in-memory `dataVersion`. Increment it after broker data is applied and after a price-store upsert completes. Cache the last `InvestingDashboardData` with its version. Recompute only when the version changes.

Risk is a projection of the read model, not a per-request computation. `buildInvestingDashboard` calls `buildHistoricalRisk` once for every configured benchmark symbol and each risk range (`6M`, `1Y`, `All`) over the series it has already built, and stores the results on `InvestingDashboardData.risk` as `byBenchmark[symbol][range]` plus a `defaultBenchmark`. `/api/investing/summary` returns the projection entry for its range and benchmark, and the portfolio chat's `get_risk` reads the same entry; neither calls `buildHistoricalRisk` on the request path. The projection travels in the dashboard snapshot, so it is version-keyed with the rest of the read model and rebuilt only when `dataVersion` changes.

Composition is the second projection. `buildInvestingDashboard` also stores `InvestingDashboardData.composition` — the five largest priced positions (weighted against the priced total, `positionsByMarketValueDesc` owns the one ordering the portfolio-agent snapshot shares) and the priced / missing / estimated holding counts (`buildCompositionProjection`). It is a pure function of `positions`, travels in the same version-keyed snapshot, and the Overview reads it from the shared dashboard instead of a second summary request; `/api/investing/summary` now returns its `topPositions` and counts from the projection too.

Sectors are not a projection of the dashboard. They come from tenant stores (market-data consent, corrections, the inference setting) whose writes are not keyed to `dataVersion`. `apps/investing-server/src/sectorRead.ts` is a tenant-scoped Effect read — a sibling of `portfolioRead.ts` — returning `{ sectors, sectorCoverage, revision }`. It caches its per-symbol resolution on a sector-store revision (`sectorRevision.ts`) raised by any write to the correction store or the inference setting, plus the consent/inference visibility flag; a correction therefore appears on the very next read, while a broker or price write re-weights the exposure over the current positions and keeps the resolution. `GET /api/investing/sectors` exposes it, and the Overview reads it only while a sector widget is on screen. The consent gate, the inference-setting gate and the correction precedence (`correction` > `provider` > `inferred` > `unknown`) are identical to the summary route's.

A sector read may call the provider (Yahoo) for a symbol. Three rules in `apps/investing-server/src/sectorResolution.ts` limit that (#309):

1. **Attempt memory.** When a provider fetch returns no profile (or throws), the store records the time of the attempt for that symbol. The provider is not asked again for that symbol for `PROVIDER_RETRY_HOURS` (24 hours). A timeout (rule 3) is not an answer and records nothing. The time lives in the existing JSON row of `investing.sector_profiles` as the key `providerAttemptedAt`. A symbol with no profile gets a row `{"kind": "none", "providerAttemptedAt": ...}`, which `get` reads as no profile; migration `0032_sector_profiles_attempt_rows.sql` allows `kind: "none"` in the table check. Writing a non-provider profile (an inference) keeps the attempt time; writing a provider profile replaces the row. Apply the migration before you deploy this code.
2. **One freshness rule.** `needsProviderFetch(profile, lastAttempt, now)` is the only test that decides if a symbol needs a provider fetch. A fresh provider profile never needs one (a fund is fresh for `FUND_PROFILE_REFRESH_DAYS`, 90 days). A symbol with no profile, an inferred profile, or a stale or undated provider fund needs one only if the last attempt is missing, unparseable, or older than 24 hours.
3. **Time budget.** One read spends at most `SECTOR_FETCH_BUDGET_MS` (8 seconds) on provider fetches. Each provider call is raced against the time that is left. After the budget, the remaining symbols resolve from stored data only.

`GET /api/investing/summary` never calls the provider: it resolves sectors from stored profiles only. `GET /api/investing/sectors` still fetches, within these rules. To roll back, revert the change. Rows with `kind: "none"` break the old reader, so also run `DELETE FROM investing.sector_profiles WHERE profile->>'kind' = 'none'; UPDATE investing.sector_profiles SET profile = profile - 'providerAttemptedAt';` (the old table check allows only `stock` and `fund`, so delete the `none` rows before you restore it).

The web app holds one shared dashboard read model per query identity. `apps/investing-web/src/lib/dashboardResource.ts` keeps one entry per identity (the optional position symbol) behind a `useSyncExternalStore`-shaped subscribe function. Every consumer of the same identity subscribes to that one entry: a second widget starts no second request, the refresh event fans out once, only the newest request for an identity may write it, and navigating between Overview, Positions and a position detail reuses the model already held. Overview reads risk from `InvestingDashboardData.risk` and composition from `InvestingDashboardData.composition` in that model, so switching the risk range or benchmark is a client-side view, not a fetch, and the Overview makes one dashboard read. Sectors come from their own `apps/investing-web/src/lib/sectorResource.ts` read (`GET /api/investing/sectors`), which the page makes only while a sector widget is on screen and which never re-fetches the dashboard. `/api/investing/summary` stays server-side for one release but no component calls it.

### Dashboard latency and resumed history

The Neon dashboard reads all requested price histories in one tenant-scoped transaction.
File and in-memory stores retain the bounded per-symbol reader. A failed bulk read returns
the existing degraded-data warning rather than issuing a second wave of individual queries.
Dashboard cache entries expire after 15 seconds. Hosted workers keep only tenant-keyed
dashboard data across requests. Each request still creates and closes its own Neon pool.
Broker and price writes invalidate cached data. Concurrent identical dashboard reads share
one build.
Frankfurter latest and historical FX calls have a five-second limit. On expiry the dashboard
uses its cached/fallback FX data and reports the FX problem; it never delays broker positions.

Trading 212 resumed history batches are incremental, including the final batch. Completion
does not make that final page a full snapshot: earlier trades, dividends, and cash flows
must remain present. A fresh, complete sync still replaces historical collections. Data
already lost by the old final-page replacement requires a fresh complete broker sync.

The September 6, 2026 production probe measured a dashboard response at 34.8 seconds before
these changes. A direct tenant-scoped database read found 358,756 price rows for 144 symbols.
Broker history also has provider rate limits; rewriting calculation code in Rust does not
remove those limits. These are baseline measurements, not post-deployment speed claims.
Production verification requires an authenticated session.

A read-only comparison against those same 358,756 live rows took 24,541 ms with the
three-worker per-symbol reader and 2,549 ms with the bulk reader (about 9.6 times faster).
This measures the database read from the development machine, not total browser latency.
The report is stored at `/tmp/lavega-verify-investing/evidence/price-read-benchmark.json`.
Broker snapshots are saved before resume cursors advance; failed saves leave the previous
cursor available for retry. Sync merges the latest persisted snapshot rather than a warm
instance's older copy. Concurrent broker syncs across server instances still lack a shared
lease; serial syncs are covered by these changes.

## Overview layout

The chart-and-right-rail layout from the dashboard prototype ([Dashboard layout](https://github.com/Elmata2/LaVega/issues/78)) shaped the original widget choices; the investing shell superseded it with an independently hideable widget grid.

Implementation status: refresh failures keep the last valid dashboard payload visible.

Overview's card order and column placement (left/right/full-width) are owned by the widget registry in `apps/investing-web/src`, not by this document. The positions table and the net-worth chart are on their own tabs and are laid out by those tabs' own pages, each full width.

Prototype reference: [`prototype-layout-78`](https://github.com/Elmata2/LaVega/tree/prototype-layout-78).

The per-tenant module and widget toggles persist in `investing.preferences.layout` (migration
`db/migrations/0016_investing_layout.sql`). Apply it with `bun run db:migrate` before deploying
this shell; without it, `GET`/`PUT /api/investing/layout` fail against that tenant's row.

## Proactive portfolio alerts

Overview shows one dismissible alert strip directly under the status line ([Proactive portfolio drift and catalyst alerts](https://github.com/Elmata2/LaVega/issues/394)). Six deterministic rules live in `packages/core/src/investing/portfolioAlerts.ts`:

| Kind                      | Severity | Rule                                                                                   |
| ------------------------- | -------- | -------------------------------------------------------------------------------------- |
| `concentration_holding`   | warning  | One open holding's weight is above `maxHoldingWeight` (20%).                           |
| `concentration_sector`    | warning  | A named sector's weight is above `maxSectorWeight` (35%). `Unknown` is never an alert. |
| `upcoming_earnings`       | info     | A held symbol reports within `earningsWindowDays` (14), counting from today in UTC.    |
| `thesis_missing`          | info     | A held symbol has no active written thesis.                                            |
| `thesis_drift`            | warning  | Price moved more than `thesisDriftThreshold` (20%) from the thesis reference price.    |
| `dividend_sustainability` | warning  | Payout ratio is above `maxPayoutRatio` (1.0) while a dividend is still paid.           |

The alert strip is read-only. A position action opens the holding; an agent action opens a Charlie thread with a prompt. Nothing in the strip suggests buying, selling, or executing an order.

Honest numbers only: a rule whose price, sector, thesis, or fundamentals input is absent is skipped, never filled with a default. Sector resolution uses stored profiles and the owner's corrections, not a provider fetch. Fundamentals come from the warm cache (`peek`), gated on market-data consent, so the dashboard read never fetches.

The read model carries `alerts` as an optional array on `InvestingDashboardDataSchema`, sorted by severity, then rule order, then metric magnitude, then id. `apps/investing-server` enriches the dashboard through an optional `alertEvaluator`; a failed evaluator falls back to the dashboard's stored alerts. Dismissed ids persist per owner in `localStorage` under `lavega.investing.dismissedAlerts.<owner>` and are never sent to the server.

A new warning alert joins the letter's snapshot hash, so Charlie writes once when the warning appears; unchanged alerts do not generate another letter. Dashboards without alerts keep the old hash.

## Portfolio chart modes

Derive chart mode from benchmark selection ([Chart modes: euros or indexed return](https://github.com/Elmata2/LaVega/issues/75)):

- No selected benchmark: show portfolio value in EUR.
- One or more selected benchmarks: show portfolio and benchmarks as indexed returns rebased to 0% at the first date of the visible window.

Do not add a manual mode switch. A benchmark price and portfolio euros cannot share one meaningful Y axis.

EUR mode uses an autoscaled euro axis without a forced zero line. Indexed mode uses an autoscaled percentage axis with a visually emphasized 0% line. Show the persistent mode label `Portefeuillewaarde` or `Geïndexeerd rendement`. When mode changes, cross-fade axis labels. Respect reduced-motion settings and use an immediate state change when requested.

In indexed mode, the tooltip shows each visible series as a percentage and adds one supplementary portfolio-value row in EUR. Do not present a benchmark price as if it were portfolio money.

Remove `PortfolioBenchmarkPoint` and `normalizeBenchmarkSeries`. Derive return from already-windowed values:

```ts
type ChartMode = "euros" | "indexed";

function deriveChartMode(benchmarkIds: string[]): ChartMode;

function computeReturnSeries(points: { date: string; value: number | null }[]): ReturnPoint[];

type IndexedSeriesPoint = {
  date: string;
  portfolioReturn: number | null;
  benchmarkReturns: Record<string, number | null>;
  portfolioValue: number | null;
  benchmarkValues: Record<string, number | null>;
  portfolioXirr: number | null;
  benchmarkXirr: Record<string, number | null>;
  unpriced: string[];
  cashUnknown: string[];
};
```

If the visible window starts with unknown portfolio value, return `null` until the original start anchor becomes valid. Do not move the anchor forward.

## Benchmark selection

Allow zero to three stored benchmarks ([Benchmark selection](https://github.com/Elmata2/LaVega/issues/76)). An empty selection is not "compare with nothing": every benchmark read resolves it to MSCI World (`IWDA.AS`, EUR), so beta and alpha are available before the owner has chosen. The default is applied on read and is never written to the store, so removing every benchmark returns the account to it. Put a chip row under the portfolio-chart header. `+ Vergelijk` opens an inline combobox. Each selection becomes a removable chip. Hide `+ Vergelijk` when three benchmarks are selected and show it again after removal.

Implementation status: selection store contract now has one-row-per-tenant IndexedDB storage plus file-backed Docker storage at `.lavega/benchmarks.json` (or `INVESTING_BENCHMARK_STORE_FILE`). Runtime exposes get and replace-whole APIs, searches Yahoo with curated European fallback, includes selected symbols in server price orchestration, and renders EUR or indexed chart mode from selection. Hosted database storage remains a hosted-runtime implementation of same contract. Every read that needs benchmarks (dashboard risk projection, `GET /api/investing/benchmarks`, price-sync target discovery) resolves an empty selection to MSCI World. The Risk card also carries a `Choose benchmark` action beside an unavailable beta and writes the selection through the same replace-whole API.

Search Yahoo through `GET https://query1.finance.yahoo.com/v1/finance/search`, using the existing `YahooHttpClient` crumb, cookie, retry, and backoff behavior ([Research: Yahoo Finance instrument search](https://github.com/Elmata2/LaVega/issues/69)). Use live search first and the curated European benchmark list as fallback. Search results do not include currency. Confirm EUR denomination with a quote or chart request when required. Update Yahoo consent disclosure to say that accepted use includes interactive search; do not add a second consent gate.

Persist order-preserving selection in a dedicated seam:

```ts
type BenchmarkSelection = { tenantId: string; symbols: string[] };

interface BenchmarkSelectionStore {
  get(tenantId: string): Promise<BenchmarkSelection>;
  set(selection: BenchmarkSelection): Promise<void>;
}
```

Enforce the three-symbol cap in `set`, not only in the UI. Local storage uses one IndexedDB row. Hosted storage uses one database row. Expose `GET /api/investing/benchmarks` and idempotent replace-whole `PUT /api/investing/benchmarks`.

The store is authoritative across reloads. Do not mirror benchmark selection in the URL. URL-backed state applies to positions-table sorting, not benchmark selection.

Assign benchmark colors by current selection order: `chart-blue`, `chart-purple`, then `chart-teal`. Reflow colors when a selection is removed. Keep coral unused because it conflicts with the negative color. The legend shows name and color for the portfolio and each benchmark. A legend entry toggles line visibility. Wrap only when horizontal space is insufficient.

Render missing benchmark history as `null` with disconnected line segments. Keep its legend entry visible while its backfill progresses.
Price sync requests selected benchmarks before holdings, including when a paused run resumes, so a large portfolio backfill does not leave the comparison line last in the queue.

## Portfolio chart interaction

Implementation status: core calculates gap-safe TWR and since-window portfolio and benchmark XIRR. Dashboard uses one visible-window state for range presets, pointer drag, chart-local wheel zoom, and typed dates. Crosshair, keyboard navigation, exact-value list, unknown-value announcements, zoom clearing, multi-benchmark outperformance readout, and reduced-motion behavior follow this section.

The chart supports direct drag-to-zoom, scroll-wheel zoom, and typed date input ([Interaction model for the portfolio chart](https://github.com/Elmata2/LaVega/issues/77)). This decision deliberately overturns the earlier “no zoom, pan, or brush” ruling.

- Drag horizontally on the plot to select a zoom window.
- While the pointer is over the chart, scroll to zoom by about 5% of the current window per wheel tick. Wheel events outside the chart keep normal page scrolling.
- Provide `from` and `to` date inputs beside the range controls.
- Store all three inputs in one zoom state.
- Show a zoom-state pill. Escape clears zoom regardless of its source.
- Do not add a separate brush strip.

Direct manipulation must respond during the gesture. Capture the pointer so dragging continues outside plot bounds. Keep the interaction interruptible. Range or zoom changes update the visible window and indexed-return anchor together.

Window transitions follow these rules. `chartWindowReducer` in `useChartWindow.ts` owns them, and each chart keeps its own instance.

- Zooming out never narrows the window. It stops at full history and stays there; it does not jump back to the preset.
- The wheel ignores a chart that has fewer points than its wheel minimum.
- Escape and the zoom pill restore the preset the custom window started from.
- One pointer owns a drag. A second pointer cannot take it over. Pointer cancel and lost pointer capture end the drag without zooming.
- A drag holds dates, not indices. If the chart data is replaced during a drag, the drag ends without zooming.

The tooltip flips before it reaches the right card edge. Trade markers use click or keyboard activation for drilldown. Hover never performs navigation.

Keyboard behavior:

- Tab moves focus into the chart.
- Left Arrow and Right Arrow move the crosshair by one point.
- Home and End move to the first and last visible point.
- Escape clears zoom.
- Typed dates provide equivalent zoom control without a pointer.

Keep an accessible chart name and a screen-reader-only list of exact values. Announce data gaps as unknown, not zero. Prototype reference: [`prototype-interaction-77`](https://github.com/Elmata2/LaVega/tree/prototype-interaction-77/apps/investing-chart-prototype).

## Crosshair return readout

Lead with outperformance, not six equally weighted raw values ([Prototype: TWR/MWR crosshair readout](https://github.com/Elmata2/LaVega/issues/84)).

For each visible benchmark, show portfolio minus benchmark spread in percentage points for TWR and XIRR. Keep an always-visible summary above the chart. It follows the active crosshair date and falls back to the latest visible date when no point is active.

Use a blue `TWR` badge and an amber `XIRR p.j.` badge. Keep number color for positive or negative meaning. Cap displayed XIRR above `+999%` and below `-99%`. Keep raw portfolio value, benchmark value, portfolio and benchmark TWR, and portfolio and benchmark XIRR as smaller secondary rows. Preserve raw values for every visible benchmark even when headline space requires wrapping or progressive disclosure.

Prototype reference: [`prototype-crosshair-84`](https://github.com/Elmata2/LaVega/tree/prototype-crosshair-84/apps/investing-chart-prototype).

## Allocation donut

Show current allocation by instrument, by entity, and by platform. Keep it compact in the right rail. The platform split groups by `Position.broker` and names each bucket through the shared `BROKERS` table, so DeGiro, Interactive Brokers and Trading 212 read the same here as in settings. A snapshot written before broker provenance has no platform and reads `Unknown platform`; a holding reported by more than one broker reads `Multiple platforms`.

Use priced portfolio value as denominator. Make unpriced positions visible as incomplete data instead of silently treating them as zero.

Build slices from the same current EUR values as the positions table: use current closes, permit forward-fill through five business days, and reject prices after that cap. Omit unpriced positions from donut slices and percentage denominator. Show their symbols in an adjacent `Waarde onbekend` warning. Do not fall back to broker snapshot market values and do not create a zero-sized or estimated `Onbekend` slice.

## Positions table

Implementation status: current-holding rows now use Yahoo-derived EUR values, explicit price-quality states, URL-backed sorting, and the weighted-average dividend-inclusive return model described below.

Show current open holdings only ([Positions table: columns, sorting, grouping](https://github.com/Elmata2/LaVega/issues/79)). Closed positions remain in portfolio history and can still be opened through a direct detail route.

Use these columns:

- `Instrument`: name or ticker, plus platform (broker label) and entity as the fallback.
- `Waarde`: current value in EUR.
- `% portefeuille`: weight against priced portfolio value.
- `Totaal rendement`: `+€X (+Y%)` from the position-return model.

Default to `Waarde` descending. Numeric columns sort numerically. `Instrument` sorts alphabetically. Store sort column and direction in the URL so back navigation restores the table.

Do not add grouping in v1. The whole row links to `/positions/:symbol`, is keyboard focusable, and has visible hover and focus states.

Use these data-quality states:

- A close forward-filled within five business days remains usable and shows `Geschatte koers`.
- After the cap, show `Waarde onbekend`; do not show weight.
- When cost basis is missing, keep value and quantity and show `Rendement niet beschikbaar` with the import action defined below.
- When every held broker leg has a denominated current cost but trade history is incomplete, show `Ongerealiseerd rendement` only. Do not show total return, realized gain, or return percentage.

## Position return

Calculate each position in EUR with weighted-average cost ([Position return: average cost, euros and percent](https://github.com/Elmata2/LaVega/issues/80)).

- A buy adds gross trade value and commission, converted at trade-date FX.
- A sell removes the current average cost per share from remaining basis.
- Sell commission reduces realized gain.
- `unrealizedGain` is current market value minus remaining cost basis.
- `realizedGain` is sale proceeds minus removed basis and sell commission.
- `dividendsReceived` is dividends for the symbol, converted at dividend-date FX.
- `totalReturn` is unrealized gain plus realized gain plus dividends received.

Broker cost supports current unrealized gain only when every nonzero holding has an explicitly denominated cost. A missing or legacy denomination makes all basis-dependent facts unavailable. Broker cost never establishes realized gain or lifetime total return.

Show `+€X (+Y%) totaal rendement`. Use `remainingCostBasis + realizedCostBasisRemoved` as percentage denominator. This equals cost assigned to all bought shares under the weighted-average model and remains defined after partial sells. Return percentage is unavailable when that denominator is zero. Keep `Sinds eerste aankoop: +Z% vanaf YYYY-MM-DD` separate because it answers a different question.

Calculate `Sinds eerste aankoop` as cumulative money-weighted return. Use dated EUR cash flows: buys are negative gross value plus commission, sells are positive gross value minus commission, dividends are positive, and an open position's current value is the terminal positive flow. Solve XIRR, then convert the annual rate to the elapsed first-buy-to-valuation period with `(1 + xirr) ^ elapsedYears - 1`. Use the latest close as an open-position valuation date and the final activity date for a closed position. Show `Niet beschikbaar` when no valid root exists.

For incomplete trade history, do not estimate. Show `Niet beschikbaar` and `Importeer eerdere transacties of koppel je andere brokers om rendement te berekenen.`

## Position detail page

The route `/positions/:symbol` supports open and closed positions ([Position detail page](https://github.com/Elmata2/LaVega/issues/81)).

Implementation status: detail lookup resolves symbols from current snapshots, trades, dividends, and loaded price history. Open and closed pages expose EUR statistics, weighted-average return components, quantity history, daily-price interaction, full marker payloads, and newest-first activity. Incomplete cost or FX history remains explicit and never becomes an estimate.

Show current value, daily change, and total return in EUR as primary values. Show quantity, average cost, current price, unrealized gain in EUR and percent, realized gain, dividends received, and first-buy date as secondary values.

Detail values follow the same valuation freshness policy as the positions table, so one symbol never shows a value on one surface and none on the other ([Apply one valuation freshness policy to list and detail](https://github.com/Elmata2/LaVega/issues/111)).

- Only closes dated at or before today can back a value. A future-dated bar never becomes the current price.
- A close forward-filled within five business days stays usable and shows its quote date. After the cap, current value, current price, and daily change are all unavailable, while the chart keeps its full history.
- Daily change needs a prior close that is itself within five business days of the backing close. A multiweek gap between observations yields no daily change rather than a fabricated one-day move.
- Both closes convert at today's FX rate, so daily change reports price movement rather than same-day FX revaluation.

Quantity expands to a dated history of quantity changes and their reason. Use an explicit control with `aria-expanded`; do not make plain text the only affordance.

The chart shows daily end-of-day price only. Reuse the portfolio chart's range controls, crosshair, zoom model, keyboard behavior, and accessible exact-value list. Do not add position-value or position-return chart modes. Do not compare a position with the portfolio or a benchmark in v1.

Show buy, sell, and dividend markers. One date-level tooltip lists the close and every event on that date. Include available quantity, execution price, amount, commission, dividend amount, and currency. Multiple events remain separate rows.

Below the chart, show newest-first activity grouped by date. Columns are date, type, quantity, execution price, amount, commission, and currency. Use timestamps for same-date ordering when available. Otherwise preserve stable broker or import order.

`Trade.date` remains an ISO day for daily grouping. `Trade.executionAt` is optional. Trading 212 values use UTC instants. IBKR values preserve broker-local clock time because Flex does not provide an offset. Date-only trades keep their source slots; LaVega does not invent execution times or order events across incomparable time bases.

A closed position shows closed state, realized gain, dividends, first-buy date, chart, and activity history. Omit current value or show zero only where the label makes that meaning explicit.

Provide `← Terug naar posities`. Browser Back and this link return to the URL-backed positions sort state. Missing cost basis and incomplete history use the explicit import prompt. Never generate an estimated return.

## Net-worth chart

Put a separate full-width stacked-area card below the positions table ([Design stacked/layered net-worth chart layout](https://github.com/Elmata2/LaVega/issues/85)). Stack `positionsValue` below `cashValue` and draw a `Totaal` overlay line.

Implementation status: production net-worth card reads the existing range-specific `PortfolioValuePoint` series directly. It preserves null position, cash, and total legs; textures forward-filled position dates; exposes excluded symbols and unknown cash; and owns range, typed-date, wheel, drag, crosshair, and keyboard state independently from the performance chart.

Apply a hatched or dashed texture to the positions area on dates where `forwardFilled` is non-empty. List `unpriced` symbols in the tooltip so excluded value is visible. Do not silently absorb missing positions into the total.

The net-worth chart has its own range, crosshair, and zoom state. Do not synchronize these controls with the portfolio-return chart.

Prototype reference: [`prototype-networth-85`](https://github.com/Elmata2/LaVega/tree/prototype-networth-85/apps/investing-chart-prototype).

### Personal's share (owner's own bank money, on by default)

Personal (`apps/web`) shares the owner's Personal bank position into this chart. The figure is
`positionSeries` (`apps/web/src/totalePositie.ts`) over the accounts that are
NOT investment accounts: a `Beleggingsrekening` (or an explicitly crypto-typed
account) is the Investing portfolio's own figure, so adding its Personal
balance too would count the same euro twice. This is a deliberate difference
from SaldoBlock (inside Home's chart slot), which still sums every account for the Personal
card; the shared total is the bank half only, and `personalShareAccounts`
(`@lavega/core`) is the one rule both the share and the transfer
classification use. A confirmed contribution from a bank account into an
investment account therefore lowers the shared total and raises the portfolio
by the same cents, leaving the combined net worth unchanged. On by default since
16 Nov 2026 (owner decision): a stored `lavega.shareNetWorth` of `0` is the
owner's explicit off and always wins; only a never-set key reads as on. Nothing
crosses the network without a signed-in account (a device-only vault never
sends), and the switch plus a plain explanation sit in Profiel. The reset keeps
this choice. The switch is **per device**: it only shares totals from visits on that browser,
and a total already shared stays with Investing until the switch is turned off
again on a device where it is on.

What crosses the boundary, and nothing else: while the switch is on, the owner
is signed in and the Personal vault is unlocked, after every sync/import and on unlock, Personal
computes the current day's total (read fresh at send time, not memoized from
when the tab loaded) in EUR and sends `PUT /api/personal/net-worth-total` with
exactly `{ date, totalCents, currency: "EUR" }`. No transaction, account,
balance breakdown or entity name ever leaves the browser. A day with at least
one known balance still sends the partial sum, exactly like the card; only a
day with zero known balances sends nothing. Turning the switch off queues a
`DELETE /api/personal/net-worth-total`, which removes every total the account
ever shared; the underlying preference only flips off once that delete
actually succeeds, retrying on the next unlock or app start otherwise, so a
failed delete never leaves stale totals behind silently.

The number is stored server-side, in the clear (not end-to-end encrypted like
the vault backup), in `personal.net_worth_totals` — Personal owns every write;
Investing only reads. Investing's read side is `GET
/api/investing/personal-net-worth`, a small per-tenant list kept deliberately
outside `InvestingDashboardData`'s cache/version machinery (that cache is
built for the much larger broker/price read model, and folding a second,
independently-written source into it would risk serving a stale total). The
net-worth-web client (`NetWorthPage.tsx`) fetches it separately and folds it
into each range's portfolio series with `mergeInPersonalNetWorth`
(`@lavega/core`): the latest total on or before a date is carried forward,
a date before the owner's first shared total gets no Personal part, and the
chart's own "Total" line and headline figure become portfolio value plus
Personal value. Because the shared total excludes investment accounts, that
sum counts each euro once and a confirmed contribution does not change it.
Returns, risk, and allocation elsewhere keep reading the unmerged,
portfolio-only series and never include Personal money.

Personal's total always arrives in EUR (the PUT body is hardcoded
`currency: "EUR"`), so `NetWorthPage.tsx` only performs this merge while
`presentationCurrency` is `"EUR"`; any other presentation currency skips it,
the same no-op path an owner who has never shared anything gets — adding raw
EUR cents onto a converted total would be silently wrong.

When a total exists, the chart adds a third stacked band, "Bank accounts
(Personal, as of {latest shared date})", alongside Investments and Cash. When
nothing has ever been shared, `mergeInPersonalNetWorth` and the chart's own
optional fields make this a no-op: the chart renders exactly as it did before
this existed.

## Loading, empty, and error states

Keep broker sync, price sync, vault, cache, market-data, and incomplete-history states distinct. One failed broker or symbol must not hide valid cached data from other sources. Sync-status polling runs only while broker or price sync is active; idle, completed, and problem states must not keep a serverless function warm with one request per second.

One module, `apps/investing-web/src/lib/syncSession.ts`, owns the sync session for the web app. Every start path (app open, manual **Start sync**, credential save, vault unlock, benchmark selection) calls the ONE intent, `requestRefresh(force)`, which posts `POST /api/sync/refresh`; every status reader subscribes to the same snapshot. The server owns the run, so the module keeps these rules:

- At most one state read is in flight. A wake during a read queues one rerun; a wake while a timer waits replaces the timer. Repeated wakes never start parallel loops.
- While a run is active (`active: true` in the state body), the module reads `GET /api/sync/state` every 2 seconds. That is one request per 2 s and none to the old broker/price status routes. A failed read while a run was active retries with backoff (4, 8, 16, then 30 seconds) and the status rail shows **Connection: Reconnecting**. The next good read returns to the two-second rhythm without a reload.
- An inactive state stops polling; the module never polls a paused or completed row on its own. A failed read with no run stops and shows **Connection: Offline** until the next wake (a new subscriber or a refresh intent).
- The dashboard is invalidated once when each lane finishes a read, proven by a changed `holdings.syncedAt`, `history.syncedAt` or `prices.syncedAt`, and nowhere else. A failed read or a recovery does not invalidate.
- One subscriber that unmounts removes only its listener. Polling stops when the last subscriber leaves.
- The browser no longer posts price rounds and has no round limit. If the server cannot continue the run, `GET /api/sync/state` keeps reporting the stored lane state and the next refresh intent or scheduled pass resumes it from the durable cursors: the external scheduler calls `POST /api/cron/investing-drain` every 15 minutes, and the daily Vercel cron is the backstop (issue #311).

- Loading: preserve card geometry where practical and expose `role="status"`.
- No broker data: show broker connection or import action.
- Price backfill running: show progress and cached partial charts.
- Unpriced or unknown cash: label affected values as unknown and expose symbols or broker-currency keys.
- Failed request: show a concise Dutch problem message and keep any valid stale data visible.
- Yahoo consent missing: request consent before the first search or price call. Persist the tenant decision in local server storage, version it with the disclosure, and require a new decision when disclosure changes. Search and price endpoints return HTTP 428 until consent is accepted.

Status changes must not depend on animation. Pressable controls respond immediately. Honor `prefers-reduced-motion`. Preserve visible focus, adequate touch targets, and keyboard equivalence for pointer actions.

## Portfolio agent conversation

The overview agent panel links each investor persona to `/agents/:agentId`. The route keeps a
conversation on the left and shows the current account positions on the right. Each user message
calls `POST /api/agents/portfolio/conversation` with selected `agentId`, `prompt`, and recent
browser-memory history. Server rebuilds tenant-scoped dashboard snapshot, runs TypeSafe System One
judgment for all six personas, and passes selected typed judgment with full compact position list to
OpenRouter text model. Response returns written answer with source snapshot hash and model metadata.
Messages remain in browser memory.

Typed System One `no_view` means no judgment signal. It never replaces written chat answer.

## Future work

Map-wide future work:

- A dashboard-wide USD presentation toggle. EUR remains the only presentation currency.
- More than three selected benchmarks. The current cap is three.
- Intraday quotes and intraday charts. Daily end-of-day data remains the source.

v1 deferrals:

- Position-versus-benchmark or position-versus-portfolio comparison.
- A separate closed-position history or transaction browser.
