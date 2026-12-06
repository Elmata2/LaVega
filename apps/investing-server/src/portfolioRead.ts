import { Context, DateTime, Effect, Layer, Schema } from "effect";
import {
  benchmarkDisplayName,
  buildCompositionProjection,
  buildInvestingDashboard,
  type AccountWrapperEntry,
  type InvestingDashboardData,
} from "@lavega/core";
import {
  resolveTrading212CashHistory,
  SCHEDULED_BROKERS,
  type BrokerSyncOperationStore,
  type PriceKey,
  type SharedPriceStore,
} from "@lavega/adapters";
import type { FrankfurterFxProvider } from "@lavega/adapters";
import type { DashboardSnapshotRepository } from "@lavega/database";
import type { DashboardCache } from "./dashboardCache.js";
import { readPriceBarsByGroup } from "./priceReader.js";
import { priceReadKeys } from "./priceOrchestrator.js";
import { untimed, type ServerTiming } from "./serverTiming.js";
import type { createBrokerSnapshotReader } from "./brokerSnapshotReader.js";
import type { createBrokerDataCache } from "@lavega/adapters";
import { deGiroDataState, withDeGiroFreshness } from "./degiroFreshness.js";

type BrokerDataCache = ReturnType<typeof createBrokerDataCache>;
type BrokerSnapshotReader = ReturnType<typeof createBrokerSnapshotReader>;
type FxProvider = Pick<FrankfurterFxProvider, "getLatestRate" | "getHistoricalRates">;
type SyncStateReader = Pick<BrokerSyncOperationStore, "get" | "progress">;

/** The whole input one dashboard read takes. `tenantId` names whose data the
 *  read is for; the module never guesses it from a module-level value. */
export type PortfolioReadInput = {
  tenantId: string;
  symbol?: string;
  timing?: ServerTiming;
};

export class PortfolioReadError extends Schema.TaggedError<PortfolioReadError>()(
  "PortfolioReadError",
  {
    message: Schema.String,
    cause: Schema.Defect(),
  },
) {}

/**
 * What the read needs from its runtime. Every one of these is injected, so the
 * module holds no Neon pool and no runtime of its own: the loader and the
 * snapshot reader are the runtime's, built per request (see
 * docs/investing/STACK.md "Neon request lifecycle").
 */
export type PortfolioReadSources = {
  /** The shared, instrument-keyed price store (issue #307). A dashboard stores
   *  the keys it read so a shared write can invalidate it. */
  priceStore: SharedPriceStore;
  /** The runtime's lazy vault load, shared with the health check and the
   *  agent paths so one request reads the vault at most once. */
  loadBrokerData: () => Promise<void>;
  brokerData: BrokerDataCache;
  brokerSnapshot: Pick<BrokerSnapshotReader, "read" | "restore">;
  dashboardSnapshots: Pick<DashboardSnapshotRepository, "get" | "put"> | null;
  dashboardCache: DashboardCache;
  syncState: SyncStateReader;
  fxProvider: FxProvider;
  benchmarks: (tenantId: string) => Promise<readonly string[]> | readonly string[];
  /** Account tax-treatment labels, read per tenant (WS4.4, #296). */
  accountWrappers: (tenantId: string) => Promise<readonly AccountWrapperEntry[]>;
  priceDataVersion: () => number;
};

export class PortfolioReadPriceStore extends Context.Service<
  PortfolioReadPriceStore,
  SharedPriceStore
>()("lavega/investing/PortfolioRead/PriceStore") {}

export class PortfolioReadLoader extends Context.Service<
  PortfolioReadLoader,
  () => Promise<void>
>()("lavega/investing/PortfolioRead/Loader") {}

export class PortfolioReadBrokerData extends Context.Service<
  PortfolioReadBrokerData,
  BrokerDataCache
>()("lavega/investing/PortfolioRead/BrokerData") {}

export class PortfolioReadBrokerSnapshot extends Context.Service<
  PortfolioReadBrokerSnapshot,
  Pick<BrokerSnapshotReader, "read" | "restore">
>()("lavega/investing/PortfolioRead/BrokerSnapshot") {}

export class PortfolioReadDashboardSnapshots extends Context.Service<
  PortfolioReadDashboardSnapshots,
  Pick<DashboardSnapshotRepository, "get" | "put"> | null
>()("lavega/investing/PortfolioRead/DashboardSnapshots") {}

export class PortfolioReadDashboardCache extends Context.Service<
  PortfolioReadDashboardCache,
  DashboardCache
>()("lavega/investing/PortfolioRead/DashboardCache") {}

export class PortfolioReadSyncState extends Context.Service<
  PortfolioReadSyncState,
  SyncStateReader
>()("lavega/investing/PortfolioRead/SyncState") {}

export class PortfolioReadFx extends Context.Service<PortfolioReadFx, FxProvider>()(
  "lavega/investing/PortfolioRead/Fx",
) {}

export class PortfolioReadBenchmarks extends Context.Service<
  PortfolioReadBenchmarks,
  (tenantId: string) => Promise<readonly string[]> | readonly string[]
>()("lavega/investing/PortfolioRead/Benchmarks") {}

export class PortfolioReadPriceVersion extends Context.Service<
  PortfolioReadPriceVersion,
  () => number
>()("lavega/investing/PortfolioRead/PriceVersion") {}

export class PortfolioReadAccountWrappers extends Context.Service<
  PortfolioReadAccountWrappers,
  (tenantId: string) => Promise<readonly AccountWrapperEntry[]>
>()("lavega/investing/PortfolioRead/AccountWrappers") {}

type PortfolioReadRequirements =
  | PortfolioReadPriceStore
  | PortfolioReadLoader
  | PortfolioReadBrokerData
  | PortfolioReadBrokerSnapshot
  | PortfolioReadDashboardSnapshots
  | PortfolioReadDashboardCache
  | PortfolioReadSyncState
  | PortfolioReadFx
  | PortfolioReadBenchmarks
  | PortfolioReadAccountWrappers
  | PortfolioReadPriceVersion;

/** A dashboard stored before the composition projection existed still carries
 *  the fields the web app now requires. Returns the same reference when the
 *  projection is already there, so a current snapshot is not rebuilt. */
function withComposition(dashboard: InvestingDashboardData): InvestingDashboardData {
  if (dashboard.composition) return dashboard;
  return { ...dashboard, composition: buildCompositionProjection(dashboard.positions) };
}

/** Risk reports carry the basis they were measured on. A dashboard stored
 *  before that existed has portfolio dates without `holdingsReturn`, so its risk
 *  cannot be repaired in place: the read rebuilds it from the sources. A
 *  dashboard with no risk reports at all has nothing to disagree with. */
function hasRiskBasis(dashboard: InvestingDashboardData): boolean {
  const byBenchmark = dashboard.risk?.byBenchmark;
  if (byBenchmark === undefined) return false;
  return Object.values(byBenchmark).every((perRange) =>
    Object.values(perRange).every((report) => report?.risk.basis !== undefined),
  );
}

/**
 * The investing dashboard read, as one module with one method.
 *
 * Everything the per-request closure used to inline lives here: the stored
 * snapshot lookup and its version check, the vault load, the Trading 212 cash
 * reconciliation, the price and FX reads, the symbol dedupe, the build, the
 * snapshot write-back and the in-process cache. Callers cross one seam, and so
 * do tests, which is why the read is unit-tested from fixtures and the HTTP
 * tests only keep route wiring (docs/CONTEXT.md "One contract, one test owner").
 */
export class PortfolioRead extends Context.Service<
  PortfolioRead,
  {
    readonly read: (
      input: PortfolioReadInput,
    ) => Effect.Effect<InvestingDashboardData, PortfolioReadError>;
  }
>()("lavega/investing/PortfolioRead") {
  static readonly layer: Layer.Layer<PortfolioRead, never, PortfolioReadRequirements> =
    Layer.effect(
      PortfolioRead,
      Effect.gen(function* () {
        const priceStore = yield* PortfolioReadPriceStore;
        const loadBrokerData = yield* PortfolioReadLoader;
        const brokerData = yield* PortfolioReadBrokerData;
        const brokerSnapshot = yield* PortfolioReadBrokerSnapshot;
        const dashboardSnapshots = yield* PortfolioReadDashboardSnapshots;
        const dashboardCache = yield* PortfolioReadDashboardCache;
        const syncState = yield* PortfolioReadSyncState;
        const fxProvider = yield* PortfolioReadFx;
        const benchmarks = yield* PortfolioReadBenchmarks;
        const accountWrappers = yield* PortfolioReadAccountWrappers;
        const priceDataVersion = yield* PortfolioReadPriceVersion;

        /**
         * Issue #307: the per-user version trigger cannot see a write to the
         * shared store, so a stored build is only current while no series it
         * read changed after it was stored. `latestChange` is the newest
         * `updated_at` over exactly those keys; the repository already proved
         * the version and the UTC day.
         */
        const storedPriceDataIsCurrent = async (stored: {
          priceKeys: string[];
          updatedAt: string | null;
        }): Promise<boolean> => {
          if (stored.priceKeys.length === 0) return true;
          let latest: string | null;
          try {
            latest = await priceStore.latestChange(stored.priceKeys);
          } catch {
            /* A freshness query that failed proved nothing. Serving the stored
             * build here would hide a database error behind a maybe-stale
             * snapshot, so the read falls through and rebuilds instead. */
            return false;
          }
          /* No rows for those keys is a real answer: nothing was ever written
           * for them, so nothing can have changed since the build. */
          if (latest === null || stored.updatedAt === null) return true;
          return Date.parse(latest) <= Date.parse(stored.updatedAt);
        };

        const executeRead = async (
          { tenantId, symbol, timing = untimed }: PortfolioReadInput,
          today: string,
        ): Promise<InvestingDashboardData> => {
          const storedKey = symbol?.trim().toUpperCase() ?? "";
          /* The cache identity needs only the selected benchmarks and the
           * account labels — both cheap store reads — so the in-process cache
           * is checked before the dashboard snapshot row: a warm read must not
           * pay for the vault load, the snapshot row, or the price read. A
           * sync, a DeGiro import, a shared price write, and an account-label
           * write all invalidate the entry, and the DeGiro stale problem is
           * recomputed per day below, so a cached build cannot go stale. */
          const [selectedBenchmarks, wrappers] = await Promise.all([
            benchmarks(tenantId),
            accountWrappers(tenantId),
          ]);
          const cacheKey = `${storedKey}\u0000${selectedBenchmarks.join("\u0000")}\u0000${JSON.stringify(wrappers)}`;
          const cached = dashboardCache.get({ tenantId, key: cacheKey });
          if (cached) return withDeGiroFreshness(cached, cached.degiro ?? null, today);
          const stored = await timing.measure("stored", () =>
            dashboardSnapshots?.get(storedKey).catch(() => null),
          );
          if (
            stored?.dashboard &&
            hasRiskBasis(stored.dashboard as InvestingDashboardData) &&
            (await storedPriceDataIsCurrent(stored))
          ) {
            const storedDashboard = withComposition(stored.dashboard as InvestingDashboardData);
            /* A stored build that is current is exactly what a build would
             * produce, so it enters the same cache a build does: the next
             * reads in this process skip Neon too. */
            dashboardCache.set({ tenantId, key: cacheKey }, storedDashboard);
            return withDeGiroFreshness(storedDashboard, storedDashboard.degiro ?? null, today);
          }
          const refreshProblems: string[] = [];
          const brokerRead = timing.measure("broker", async () => {
            try {
              await loadBrokerData();
              await brokerSnapshot.read("cached");
            } catch (error) {
              const snapshot = brokerData.read();
              if (
                snapshot.positions.length +
                  snapshot.trades.length +
                  snapshot.dividends.length +
                  snapshot.cashBalances.length +
                  snapshot.cashFlows.length ===
                0
              )
                throw error;
              refreshProblems.push(
                "Broker data could not be refreshed. Showing the last loaded data.",
              );
            }
          });
          // `problems` below lives only in this invocation's in-memory cache: a sync's
          // row-level problem (an unclassifiable transaction, say) never reaches a
          // later invocation that did not run that sync. The sync's own durable
          // progress record does survive, so a stored "problem" status is read back
          // here the same way `/api/brokers/sync/status` already reads it.
          const [storedBrokerProgress] = await Promise.all([
            Promise.all(SCHEDULED_BROKERS.map((broker) => syncState.progress(broker))),
            brokerRead,
          ]);
          const {
            positions,
            trades,
            dividends,
            cashBalances,
            cashFlows,
            cashCoverage,
            lastImports,
            problems,
            dataVersion,
          } = brokerData.read();
          const deGiroPositions = positions.filter((position) => position.broker === "degiro");
          const deGiroCoverage = cashCoverage.find((entry) => entry.broker === "degiro");
          const deGiroLastImport = lastImports.degiro;
          const deGiro =
            deGiroPositions.length > 0 ||
            deGiroCoverage !== undefined ||
            deGiroLastImport !== undefined
              ? deGiroDataState({
                  positions: deGiroPositions,
                  ...(deGiroCoverage ? { cashHistory: deGiroCoverage } : {}),
                  ...(deGiroLastImport ? { lastImport: deGiroLastImport } : {}),
                })
              : null;
          const storedBrokerProblems = storedBrokerProgress.flatMap((entry) =>
            entry?.status === "problem" && entry.message ? [entry.message] : [],
          );
          const version = dataVersion + priceDataVersion();
          const buildDashboard = async () => {
            /* One key per instrument for this read (issue #307): the shared
             * store answers by key, and a key shared by two broker codes keeps
             * both symbols, because the read model still works in symbols. */
            const readKeys = priceReadKeys({
              positions,
              trades,
              benchmarkSymbols: selectedBenchmarks,
            });
            const symbolsForKey = new Map<string, string[]>();
            for (const entry of readKeys) {
              const list = symbolsForKey.get(entry.key) ?? [];
              list.push(entry.symbol);
              symbolsForKey.set(entry.key, list);
            }
            const allKeys: PriceKey[] = [...symbolsForKey.keys()].map((key) => {
              const found = readKeys.find((entry) => entry.key === key);
              return found?.alias ? { key, alias: found.alias } : { key };
            });
            const positionKeys = readKeys.filter((entry) =>
              [
                ...positions.map((position) => position.symbol),
                ...trades.map((trade) => trade.symbol),
              ]
                .map((value) => value.toUpperCase())
                .includes(entry.symbol.toUpperCase()),
            );
            const benchmarkKeys = readKeys.filter((entry) =>
              selectedBenchmarks
                .map((value) => value.toUpperCase())
                .includes(entry.symbol.toUpperCase()),
            );
            const latestFxPromise = fxProvider
              .getLatestRate()
              .catch(() => ({ rate: undefined, problems: ["FX rate could not be loaded"] }));
            const trading212SyncPromise = syncState.get("trading212");
            /* One bulk read for the positions and the benchmarks together:
             * they share a store, and two reads would take two pool slots for
             * one answer. `allKeys` is the deduplicated union, so a key that is
             * both a holding and a benchmark is still read once. */
            const [prices, benches] = await timing.measure("prices", async () => {
              const reads = await readPriceBarsByGroup(
                priceStore,
                allKeys,
                [positionKeys, benchmarkKeys],
                (key) => symbolsForKey.get(key) ?? [],
              );
              return [reads[0] ?? { bars: [], failed: 0 }, reads[1] ?? { bars: [], failed: 0 }];
            });
            const keysRead = [...new Set(allKeys.map((key) => key.key))];
            const priceProblems =
              prices.failed + benches.failed > 0 ? ["Price data could not be fully loaded"] : [];
            const historyDates = [
              ...positions.map((position) => position.asOf),
              ...trades.map((trade) => trade.date),
              ...dividends.map((dividend) => dividend.date),
              ...cashBalances.map((balance) => balance.asOf),
              ...cashFlows.map((flow) => flow.date),
              ...prices.bars.map((bar) => bar.date),
            ].filter((date) => date <= today);
            const historyFrom = historyDates.sort()[0] ?? today;
            const [latestFx, historicalFx, trading212SyncState] = await timing.measure("fx", () =>
              Promise.all([
                latestFxPromise,
                fxProvider
                  .getHistoricalRates(historyFrom, today)
                  .catch(() => ({ rates: [], problems: ["Historical FX could not be loaded"] })),
                trading212SyncPromise,
              ]),
            );
            /* Trading 212 reports no statement period, so its cash window is proven
             * from the merged history here, where every resumed page has landed.
             * The adapter sees one page-set per invocation and cannot reconcile.
             * Only a finished pagination may prove: a short read can look complete. */
            const trading212Balances = cashBalances.filter(
              (balance) => balance.broker === "trading212",
            );
            const trading212Flows = cashFlows.filter((flow) => flow.broker === "trading212");
            const trading212Dividends = dividends.filter(
              (dividend) => dividend.broker === "trading212",
            );
            const trading212Trades = trades.filter((trade) => trade.broker === "trading212");
            const trading212 =
              trading212Balances.length +
                trading212Flows.length +
                trading212Dividends.length +
                trading212Trades.length ===
              0
                ? null
                : resolveTrading212CashHistory({
                    entity:
                      trading212Balances[0]?.entity ??
                      trading212Flows[0]?.entity ??
                      trading212Dividends[0]?.entity ??
                      trading212Trades[0]!.entity,
                    historyComplete:
                      trading212SyncState.lastSyncedAt != null &&
                      trading212SyncState.resume == null,
                    balance: trading212Balances[0] ?? null,
                    cashFlows: trading212Flows,
                    dividends: trading212Dividends,
                    trades: trading212Trades,
                    fxRates: [...historicalFx.rates, ...(latestFx.rate ? [latestFx.rate] : [])],
                  });
            const effectiveCashFlows = trading212
              ? [
                  ...cashFlows.filter((flow) => flow.broker !== "trading212"),
                  ...trading212.cashFlows,
                ]
              : cashFlows;
            const effectiveCashCoverage = trading212
              ? [
                  ...cashCoverage.filter((entry) => entry.broker !== "trading212"),
                  trading212.coverage,
                ]
              : cashCoverage;
            const dashboard = await timing.measure("build", () =>
              buildInvestingDashboard({
                positions,
                trades,
                dividends,
                cashBalances,
                cashFlows: effectiveCashFlows,
                cashCoverage: effectiveCashCoverage,
                priceBars: prices.bars,
                benchmarkBars: benches.bars,
                benchmarkInstruments: selectedBenchmarks.map((benchmark) => ({
                  symbol: benchmark,
                  name: benchmarkDisplayName(benchmark),
                  exchange: "Yahoo Finance",
                  currency: benches.bars.find((bar) => bar.symbol === benchmark)?.currency ?? "EUR",
                })),
                presentationCurrency: "EUR",
                fxRates: [...historicalFx.rates, ...(latestFx.rate ? [latestFx.rate] : [])],
                accountWrappers: wrappers,
                selectedSymbol: symbol,
                problems: [
                  ...new Set([...problems, ...storedBrokerProblems]),
                  ...(trading212?.coverage.status === "unknown"
                    ? [`Trading 212 cash history unproven: ${trading212.coverage.reason}`]
                    : []),
                  ...refreshProblems,
                  ...priceProblems,
                  ...latestFx.problems,
                  ...historicalFx.problems,
                ],
                dataVersion: version,
                ...(deGiro ? { degiro: deGiro } : {}),
              }),
            );
            /* A failed price or FX read is a problem of this moment, not of the
             * data; storing it would show it until the next sync. */
            const transientProblems =
              refreshProblems.length +
              priceProblems.length +
              latestFx.problems.length +
              historicalFx.problems.length;
            if (stored && transientProblems === 0)
              await timing.measure("store", () =>
                dashboardSnapshots
                  ?.put(storedKey, stored.version, dashboard, keysRead)
                  .catch(() => undefined),
              );
            return dashboard;
          };
          const served =
            refreshProblems.length > 0
              ? await buildDashboard()
              : await dashboardCache.load({ tenantId, key: cacheKey }, buildDashboard);
          return withDeGiroFreshness(served, deGiro, today);
        };

        const read = Effect.fn("PortfolioRead.read")(function* (input: PortfolioReadInput) {
          /* The read's day comes from Effect's clock, not from `Date.now` at
           * the call site: the stale DeGiro rule is red on a TestClock, so the
           * acceptance boundary (29 vs 31 days) is a test, not a wait. */
          const today = DateTime.formatIso(yield* DateTime.now).slice(0, 10);
          return yield* Effect.tryPromise({
            try: () => executeRead(input, today),
            catch: (cause) =>
              new PortfolioReadError({
                message:
                  cause instanceof Error ? cause.message : "Dashboard data could not be loaded",
                cause,
              }),
          });
        });

        return PortfolioRead.of({ read });
      }),
    );
}

/** Provide the module's layer for one runtime's already-built sources. */
export function portfolioReadLayer(
  sources: PortfolioReadSources,
): Layer.Layer<PortfolioRead, never, never> {
  return PortfolioRead.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(PortfolioReadPriceStore, sources.priceStore),
        Layer.succeed(PortfolioReadLoader, sources.loadBrokerData),
        Layer.succeed(PortfolioReadBrokerData, sources.brokerData),
        Layer.succeed(PortfolioReadBrokerSnapshot, sources.brokerSnapshot),
        Layer.succeed(PortfolioReadDashboardSnapshots, sources.dashboardSnapshots),
        Layer.succeed(PortfolioReadDashboardCache, sources.dashboardCache),
        Layer.succeed(PortfolioReadSyncState, sources.syncState),
        Layer.succeed(PortfolioReadFx, sources.fxProvider),
        Layer.succeed(PortfolioReadBenchmarks, sources.benchmarks),
        Layer.succeed(PortfolioReadAccountWrappers, sources.accountWrappers),
        Layer.succeed(PortfolioReadPriceVersion, sources.priceDataVersion),
      ),
    ),
  );
}
