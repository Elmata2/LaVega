import { expect, test, vi } from "vitest";
import { Effect, ManagedRuntime } from "effect";
import { TestClock } from "effect/testing";
import {
  createBrokerDataCache,
  createInMemorySharedPriceStore,
  type BrokerDataSnapshot,
  type PriceKey,
  type SharedPriceStore,
} from "@lavega/adapters";
import { emptyInvestingDashboard, priceInstrumentKey } from "@lavega/core";
import type { AccountWrapperEntry, InvestingDashboardData } from "@lavega/core";
import {
  PortfolioRead,
  PortfolioReadError,
  portfolioReadLayer,
  type PortfolioReadSources,
} from "./portfolioRead.js";
import { createBrokerSnapshotReader } from "./brokerSnapshotReader.js";
import { createDashboardCache, type DashboardCache } from "./dashboardCache.js";
import type { ServerTiming } from "./serverTiming.js";
import type { BrokerSyncState, BrokerSyncProgressRecord } from "@lavega/adapters";

const TENANT = "tenant";
const DASHBOARD_CACHE_TTL_MS = 15_000;

function snapshot(quantity = 1): BrokerDataSnapshot {
  return {
    trading212: {
      positions: [
        {
          symbol: "AAPL",
          quantity,
          averagePrice: 100,
          marketPrice: 100,
          marketValue: quantity * 100,
          currency: "EUR",
          entity: "personal",
          asOf: "2026-09-06",
        },
      ],
      trades: [],
      dividends: [],
    },
  };
}

type Snapshots = {
  get(key: string): Promise<{
    version: number;
    dashboard: unknown;
    priceKeys: string[];
    updatedAt: string | null;
  }>;
  put(
    key: string,
    version: number,
    dashboard: unknown,
    priceKeys?: readonly string[],
  ): Promise<void>;
};

type SyncStateReader = Pick<
  {
    get(broker: string): Promise<BrokerSyncState>;
    progress(broker: string): Promise<BrokerSyncProgressRecord | null>;
  },
  "get" | "progress"
>;

function syncState(
  state: BrokerSyncState = { lastSyncedAt: null, resume: null },
  progress: BrokerSyncProgressRecord | null = null,
): SyncStateReader {
  return { get: async () => state, progress: async () => progress };
}

const healthyFx = {
  getLatestRate: async () => ({ rate: undefined, problems: [] as string[] }),
  getHistoricalRates: async () => ({ rates: [], problems: [] as string[] }),
} as unknown as PortfolioReadSources["fxProvider"];

function makeSources(
  input: {
    data?: BrokerDataSnapshot;
    loadBrokerData?: () => Promise<void>;
    snapshots?: Snapshots | null;
    dashboardCache?: DashboardCache;
    sync?: SyncStateReader;
    priceStore?: SharedPriceStore;
    priceDataVersion?: () => number;
    benchmarks?: readonly string[];
    accountWrappers?: readonly import("@lavega/core").AccountWrapperEntry[];
  } = {},
): PortfolioReadSources {
  const brokerData = createBrokerDataCache(input.data ?? {});
  const brokerSnapshot = createBrokerSnapshotReader({
    cache: brokerData,
    load: async () => ({}),
    hosted: false,
    isSyncing: () => false,
    ttlMs: DASHBOARD_CACHE_TTL_MS,
  });
  return {
    priceStore: input.priceStore ?? createInMemorySharedPriceStore(),
    loadBrokerData: input.loadBrokerData ?? (async () => undefined),
    brokerData,
    brokerSnapshot,
    dashboardSnapshots: input.snapshots ?? null,
    dashboardCache: input.dashboardCache ?? createDashboardCache(),
    syncState: input.sync ?? syncState(),
    fxProvider: healthyFx,
    benchmarks: () => input.benchmarks ?? [],
    accountWrappers: async () => input.accountWrappers ?? [],
    priceDataVersion: input.priceDataVersion ?? (() => 0),
  };
}

async function runRead(
  sources: PortfolioReadSources,
  input: { symbol?: string; timing?: ServerTiming } = {},
): Promise<InvestingDashboardData> {
  const runtime = ManagedRuntime.make(portfolioReadLayer(sources));
  return runtime.runPromise(PortfolioRead.use((read) => read.read({ tenantId: TENANT, ...input })));
}

function phaseRecorder(): { timing: ServerTiming; phases: string[] } {
  const phases: string[] = [];
  return {
    phases,
    timing: {
      measure: async (name, run) => {
        phases.push(name);
        return run();
      },
      header: () => phases.join(", "),
    },
  };
}

test("a current stored dashboard is served without reading the vault", async () => {
  const stored = { ...emptyInvestingDashboard(), dataVersion: 7, problems: ["from the store"] };
  const loadBrokerData = vi.fn(async () => undefined);
  const snapshots: Snapshots = {
    get: async () => ({ version: 1, dashboard: stored, priceKeys: [], updatedAt: null }),
    put: vi.fn(async () => undefined),
  };
  const priceStore = createInMemorySharedPriceStore();
  const priceRead = vi.spyOn(priceStore, "getRange");

  const result = await runRead(
    makeSources({ data: snapshot(), loadBrokerData, snapshots, priceStore }),
  );

  expect(result).toBe(stored);
  expect(loadBrokerData).not.toHaveBeenCalled();
  expect(priceRead).not.toHaveBeenCalled();
});

test("criterion 8: a shared price write to a key the build read rebuilds it", async () => {
  const stored = { ...emptyInvestingDashboard(), dataVersion: 7 };
  const loadBrokerData = vi.fn(async () => undefined);
  const put = vi.fn(async () => undefined);
  const priceStore = createInMemorySharedPriceStore();
  // The stored build read AAPL, and its series changed after that build.
  await priceStore.putCoverage("sym:AAPL:EUR", {
    from: "2026-01-01",
    to: "2026-01-02",
    listing: "AAPL.AS",
    currency: "EUR",
    provider: "yahoo",
  });
  const snapshots: Snapshots = {
    get: async () => ({
      version: 1,
      dashboard: stored,
      priceKeys: ["sym:AAPL:EUR"],
      updatedAt: "2020-01-01T00:00:00.000Z",
    }),
    put,
  };

  const result = await runRead(
    makeSources({ data: snapshot(), loadBrokerData, snapshots, priceStore }),
  );

  expect(result).not.toBe(stored);
  expect(loadBrokerData).toHaveBeenCalledTimes(1);
  expect(put).toHaveBeenCalledWith("", 1, result, expect.arrayContaining(["sym:AAPL:EUR"]));
});

test("criterion 8: a write to a key the build never read serves the stored dashboard", async () => {
  const stored = { ...emptyInvestingDashboard(), dataVersion: 7 };
  const loadBrokerData = vi.fn(async () => undefined);
  const priceStore = createInMemorySharedPriceStore();
  // MSFT changed, but the stored build never read it.
  await priceStore.putCoverage("sym:MSFT:EUR", {
    from: "2026-01-01",
    to: "2026-01-02",
    listing: "MSFT.AS",
    currency: "EUR",
    provider: "yahoo",
  });
  const snapshots: Snapshots = {
    get: async () => ({
      version: 1,
      dashboard: stored,
      priceKeys: ["sym:AAPL:EUR"],
      updatedAt: "2020-01-01T00:00:00.000Z",
    }),
    put: vi.fn(async () => undefined),
  };

  const result = await runRead(
    makeSources({ data: snapshot(), loadBrokerData, snapshots, priceStore }),
  );
  expect(result).toBe(stored);
  expect(loadBrokerData).not.toHaveBeenCalled();
});

test("a dashboard stored before risk carried its basis is rebuilt and stored again", async () => {
  const stale = {
    ...emptyInvestingDashboard(),
    dataVersion: 7,
    risk: {
      byBenchmark: { "": { "1Y": { metrics: {}, risk: { status: "unavailable", reasons: [] } } } },
      defaultBenchmark: null,
    },
  } as unknown as InvestingDashboardData;
  const loadBrokerData = vi.fn(async () => undefined);
  const put = vi.fn(async () => undefined);
  const snapshots: Snapshots = {
    get: async () => ({ version: 1, dashboard: stale, priceKeys: [], updatedAt: null }),
    put,
  };

  const result = await runRead(makeSources({ data: snapshot(), loadBrokerData, snapshots }));

  expect(result).not.toBe(stale);
  expect(result.positions[0]?.symbol).toBe("AAPL");
  expect(loadBrokerData).toHaveBeenCalledTimes(1);
  expect(put).toHaveBeenCalledWith("", 1, result, expect.arrayContaining(["sym:AAPL:EUR"]));
});

test("a failed price read returns a dashboard plus a problem and stores nothing", async () => {
  const snapshots: Snapshots = {
    get: async () => ({ version: 5, dashboard: null, priceKeys: [], updatedAt: null }),
    put: vi.fn(async () => undefined),
  };
  const priceStore = createInMemorySharedPriceStore();
  vi.spyOn(priceStore, "getRange").mockRejectedValue(new Error("timeout exceeded"));

  const result = await runRead(makeSources({ data: snapshot(), snapshots, priceStore }));

  expect(result.positions.length).toBeGreaterThan(0);
  expect(result.problems).toContain("Price data could not be fully loaded");
  expect(snapshots.put).not.toHaveBeenCalled();
});

test("a dashboard a sync replaced mid-build is stored under the version it was built against and never served", async () => {
  const store = new Map<string, { version: number; dashboard: unknown; priceKeys: string[] }>();
  let sourceVersion = 1;
  const snapshots: Snapshots = {
    get: async (key) => {
      const held = store.get(key);
      return {
        version: sourceVersion,
        dashboard: held?.version === sourceVersion ? held.dashboard : null,
        priceKeys: [],
        updatedAt: null,
      };
    },
    put: async (key, version, dashboard, priceKeys) => {
      store.set(key, { version, dashboard, priceKeys: [...(priceKeys ?? [])] });
    },
  };
  const loadBrokerData = vi.fn(async () => undefined);
  const priceStore = createInMemorySharedPriceStore();
  vi.spyOn(priceStore, "getRanges").mockImplementation(async () => {
    // The price read moves the source version while the dashboard is building.
    sourceVersion += 1;
    return new Map();
  });
  const sources = makeSources({ data: snapshot(), loadBrokerData, snapshots, priceStore });

  await runRead(sources);
  // The build stored under the version it read before the source moved on.
  expect(store.get("")?.version).toBe(1);
  expect(sourceVersion).toBe(2);
  // The repository stops serving that blob once the source version moved past it.
  expect((await snapshots.get("")).dashboard).toBeNull();

  sources.dashboardCache.invalidate();
  await runRead(sources);
  expect(loadBrokerData).toHaveBeenCalledTimes(2);
});

test("Trading 212 cash is reconciled from the merged history and its proof is surfaced", async () => {
  const data: BrokerDataSnapshot = {
    trading212: {
      positions: [],
      trades: [],
      dividends: [],
      cashBalances: [
        {
          entity: "personal",
          broker: "trading212",
          currency: "EUR",
          amount: 100,
          asOf: "2026-09-06",
        },
      ],
      cashFlows: [
        {
          id: "deposit-1",
          entity: "personal",
          broker: "trading212",
          date: "2026-09-05",
          currency: "EUR",
          amount: 100,
          kind: "deposit",
        },
      ],
    },
  };

  const proven = await runRead(
    makeSources({
      data,
      sync: syncState({ lastSyncedAt: "2026-09-06T00:00:00.000Z", resume: null }),
    }),
  );
  expect(
    proven.problems.some((problem) => problem.startsWith("Trading 212 cash history unproven")),
  ).toBe(false);

  const unproven = await runRead(
    makeSources({
      data,
      sync: syncState({ lastSyncedAt: null, resume: { ordersNextPagePath: "/next" } }),
    }),
  );
  expect(unproven.problems).toContain(
    "Trading 212 cash history unproven: Trading 212 cash history is not complete: pagination is unfinished",
  );
});

test("a symbol selects its detail and an unseen symbol returns no detail", async () => {
  const sources = makeSources({ data: snapshot() });
  const selected = await runRead(sources, { symbol: "aapl" });
  const unknown = await runRead(sources, { symbol: "closed-unknown" });

  expect(selected.position).toMatchObject({ symbol: "AAPL", status: "open" });
  expect(unknown.position).toBeNull();
});

test("a configured benchmark keeps its curated display name", async () => {
  const result = await runRead(makeSources({ data: snapshot(), benchmarks: ["^GDAXI"] }));
  expect(result.benchmarks[0]?.name).toBe("DAX");
});

test("a durable sync problem reaches the dashboard even though this read did not run the sync", async () => {
  const result = await runRead(
    makeSources({
      data: snapshot(),
      sync: syncState(
        { lastSyncedAt: null, resume: null },
        {
          status: "problem",
          message: "trading212: a synchronization is already running",
          updatedAt: "2026-09-06T00:00:00.000Z",
          leaseId: null,
        },
      ),
    }),
  );
  expect(result.problems).toContain("trading212: a synchronization is already running");
});

test("Server-Timing names a built dashboard's phases and a stored one's, and nothing else", async () => {
  const built = phaseRecorder();
  const snapshots: Snapshots = {
    get: async () => ({ version: 1, dashboard: null, priceKeys: [], updatedAt: null }),
    put: async () => undefined,
  };
  await runRead(makeSources({ data: snapshot(), snapshots }), { timing: built.timing });
  expect(built.phases).toEqual(["stored", "broker", "prices", "fx", "build", "store"]);

  const storedDashboard = { ...emptyInvestingDashboard(), dataVersion: 3 };
  const stored = phaseRecorder();
  await runRead(
    makeSources({
      data: snapshot(),
      snapshots: {
        get: async () => ({
          version: 1,
          dashboard: storedDashboard,
          priceKeys: [],
          updatedAt: null,
        }),
        put: async () => undefined,
      },
    }),
    { timing: stored.timing },
  );
  expect(stored.phases).toEqual(["stored"]);
});

test("the read never hands Postgres a year-zero date", async () => {
  const priceStore = createInMemorySharedPriceStore();
  const getRange = vi
    .spyOn(priceStore, "getRanges")
    .mockImplementation(async (_keys: readonly PriceKey[]) => new Map());

  const result = await runRead(
    makeSources({ data: snapshot(), priceStore, benchmarks: ["^GSPC"] }),
  );

  expect(getRange).toHaveBeenCalled();
  expect(result.problems.join("\n")).not.toContain("date/time field value out of range");
});

test("the read fails with a typed error when there is no broker data at all", async () => {
  const runtime = ManagedRuntime.make(
    portfolioReadLayer(
      makeSources({
        loadBrokerData: async () => {
          throw new Error("credential vault is locked");
        },
      }),
    ),
  );

  const error = await runtime
    .runPromise(PortfolioRead.use((read) => read.read({ tenantId: TENANT })))
    .then(
      () => null,
      (cause: unknown) => cause,
    );

  expect(error).toBeInstanceOf(PortfolioReadError);
  expect((error as PortfolioReadError).message).toBe("credential vault is locked");
});

test("the read builds the realised report and groups it by the injected account labels", async () => {
  const data: BrokerDataSnapshot = {
    trading212: {
      positions: [
        {
          symbol: "AAPL",
          broker: "trading212",
          account: "ISA",
          quantity: 5,
          averagePrice: 100,
          marketPrice: 120,
          marketValue: 600,
          currency: "EUR",
          entity: "personal",
          asOf: "2026-04-01",
          brokerCost: { status: "known", amount: 500, currency: "EUR" },
        },
      ],
      trades: [
        {
          id: "buy-1",
          entity: "personal",
          broker: "trading212",
          account: "ISA",
          date: "2026-03-02",
          symbol: "AAPL",
          side: "buy",
          quantity: 10,
          price: 100,
          amount: 1000,
          currency: "EUR",
          commission: 1,
        },
        {
          id: "sell-1",
          entity: "personal",
          broker: "trading212",
          account: "ISA",
          date: "2026-04-01",
          symbol: "AAPL",
          side: "sell",
          quantity: 5,
          price: 120,
          amount: 600,
          currency: "EUR",
          commission: 1,
          settlement: { currency: "EUR", amount: 599 },
        },
      ],
      dividends: [],
    },
  };
  const result = await runRead(
    makeSources({
      data,
      accountWrappers: [{ broker: "trading212", account: "ISA", wrapper: "isa" }],
    }),
  );

  expect(result.realized?.disposals).toHaveLength(1);
  expect(result.realized?.disposals[0]?.reconciliation).toMatchObject({
    status: "reconciled",
    brokerCashCents: 59_900,
    netProceedsCents: 59_900,
  });
  expect(result.realized?.byTreatment.map((group) => group.treatment)).toEqual(["tax-exempt"]);
  expect(result.realized?.accounts).toEqual([
    expect.objectContaining({ broker: "trading212", account: "ISA", treatment: "tax-exempt" }),
  ]);
});

/** Issue #325: the stale rule reads Effect's clock, so the acceptance boundary
 *  is set, not waited for. */
async function runReadAt(
  sources: PortfolioReadSources,
  instant: string,
): Promise<InvestingDashboardData> {
  const runtime = ManagedRuntime.make(portfolioReadLayer(sources));
  const effect = Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse(instant));
    const read = yield* PortfolioRead;
    return yield* read.read({ tenantId: TENANT });
  }).pipe(Effect.provide(TestClock.layer()));
  return runtime.runPromise(effect);
}

function degiroData(day: string): BrokerDataSnapshot {
  return {
    degiro: {
      positions: [
        {
          entity: "personal",
          broker: "degiro",
          symbol: "XS00PF000003",
          description: "VOORBEELD GLOBAL EQUITY ETF",
          quantity: 3,
          averagePrice: null,
          marketPrice: 100,
          marketValue: 300,
          currency: "EUR",
          asOf: day,
        },
      ],
      trades: [],
      dividends: [],
      cashHistory: {
        entity: "personal",
        broker: "degiro",
        tradeCash: "cash-flows",
        status: "complete",
        from: "2026-09-01",
        to: day,
      },
      lastImport: {
        importedAt: `${day}T09:00:00.000Z`,
        files: [{ filename: "Account.csv", sha256: "a".repeat(64) }],
      },
    },
  };
}

test("a 31-day-old DeGiro import is stale and a 29-day-old one is quiet", async () => {
  const result = await runReadAt(
    makeSources({ data: degiroData("2026-10-01") }),
    "2026-11-01T12:00:00Z",
  );
  expect(result.degiro).toEqual({
    importedAt: "2026-10-01T09:00:00.000Z",
    coversFrom: "2026-09-01",
    coversTo: "2026-10-01",
    positionsAsOf: "2026-10-01",
  });
  expect(result.problems).toContain(
    "DeGiro-gegevens zijn 31 dagen oud. Importeer een nieuw rekeningoverzicht.",
  );
});

test("a 29-day-old DeGiro import carries the ages without the stale problem", async () => {
  const result = await runReadAt(
    makeSources({ data: degiroData("2026-10-03") }),
    "2026-11-01T12:00:00Z",
  );
  expect(result.degiro?.positionsAsOf).toBe("2026-10-03");
  expect(result.problems.some((problem) => problem.startsWith("DeGiro-gegevens zijn"))).toBe(false);
});

test("a cached dashboard gets the stale problem on the day it becomes stale, not when it was built", async () => {
  const day = "2026-10-01";
  const stored = {
    ...emptyInvestingDashboard(),
    degiro: {
      importedAt: `${day}T09:00:00.000Z`,
      coversFrom: "2026-09-01",
      coversTo: day,
      positionsAsOf: day,
    },
  };
  const sources = makeSources({
    snapshots: {
      get: async () => ({ version: 1, dashboard: stored, priceKeys: [], updatedAt: null }),
      put: async () => undefined,
    },
  });
  const freshEnough = await runReadAt(sources, "2026-10-30T12:00:00Z");
  expect(freshEnough.problems).not.toContain(
    "DeGiro-gegevens zijn 29 dagen oud. Importeer een nieuw rekeningoverzicht.",
  );
  const stale = await runReadAt(sources, "2026-11-01T12:00:00Z");
  expect(stale.problems).toContain(
    "DeGiro-gegevens zijn 31 dagen oud. Importeer een nieuw rekeningoverzicht.",
  );
});

test("one bulk price read serves the positions and the benchmarks", async () => {
  const priceStore = createInMemorySharedPriceStore();
  const getRanges = vi.spyOn(priceStore, "getRanges");

  const result = await runRead(
    makeSources({ data: snapshot(), priceStore, benchmarks: ["^GSPC"] }),
  );

  expect(result.benchmarks.map((series) => series.symbol)).toContain("^GSPC");
  expect(getRanges).toHaveBeenCalledTimes(1);
  expect(getRanges.mock.calls[0]?.[0]?.map((key) => key.key)).toEqual(
    expect.arrayContaining([
      priceInstrumentKey({ symbol: "AAPL", currency: "EUR" }),
      priceInstrumentKey({ symbol: "^GSPC", currency: "EUR" }),
    ]),
  );
});

/* Regression: a freshness query that threw used to read as "nothing changed",
 * so a database error served a stored build that may have been stale. */
test("a failed freshness query rebuilds instead of trusting a stored build", async () => {
  const stored = { ...emptyInvestingDashboard(), dataVersion: 7 };
  const loadBrokerData = vi.fn(async () => undefined);
  const priceStore = createInMemorySharedPriceStore();
  vi.spyOn(priceStore, "latestChange").mockRejectedValue(new Error("database unavailable"));
  const snapshots: Snapshots = {
    get: async () => ({
      version: 1,
      dashboard: stored,
      priceKeys: ["sym:AAPL:EUR"],
      updatedAt: "2030-01-01T00:00:00.000Z",
    }),
    put: vi.fn(async () => undefined),
  };

  const result = await runRead(
    makeSources({ data: snapshot(), loadBrokerData, snapshots, priceStore }),
  );

  expect(result).not.toBe(stored);
  expect(loadBrokerData).toHaveBeenCalledTimes(1);
});

test("a stored build that is current enters the cache so the next read skips Neon", async () => {
  const stored = { ...emptyInvestingDashboard(), dataVersion: 7 };
  const loadBrokerData = vi.fn(async () => undefined);
  const get = vi.fn(async () => ({
    version: 1,
    dashboard: stored,
    priceKeys: [],
    updatedAt: null,
  }));
  const sources = makeSources({
    data: snapshot(),
    loadBrokerData,
    snapshots: { get, put: vi.fn(async () => undefined) },
  });

  expect(await runRead(sources)).toBe(stored);
  expect(await runRead(sources)).toBe(stored);
  expect(get).toHaveBeenCalledTimes(1);
  expect(loadBrokerData).not.toHaveBeenCalled();
});

/* The wrapper map is part of the read model: a warm build for one grouping must
 * never answer for another. */
test("an account-label change is not served from the cached build", async () => {
  const loadBrokerData = vi.fn(async () => undefined);
  const snapshots: Snapshots = {
    get: async () => ({ version: 1, dashboard: null, priceKeys: [], updatedAt: null }),
    put: async () => undefined,
  };
  let wrappers: readonly AccountWrapperEntry[] = [];
  const sources = makeSources({ data: snapshot(), loadBrokerData, snapshots });
  sources.accountWrappers = async () => wrappers;

  await runRead(sources);
  expect(loadBrokerData).toHaveBeenCalledTimes(1);
  await runRead(sources);
  expect(loadBrokerData).toHaveBeenCalledTimes(1);

  wrappers = [{ broker: "trading212", account: "ISA", wrapper: "isa" }];
  await runRead(sources);
  expect(loadBrokerData).toHaveBeenCalledTimes(2);
});

/* Regression: the stored hit passed `null` instead of the build's own DeGiro
 * dates, so a dashboard stored with them could lose its stale warning. */
test("a stored build's own DeGiro dates drive its stale problem", async () => {
  const day = "2026-10-01";
  const stored = {
    ...emptyInvestingDashboard(),
    dataVersion: 7,
    degiro: {
      importedAt: `${day}T09:00:00.000Z`,
      coversFrom: "2026-09-01",
      coversTo: day,
      positionsAsOf: day,
    },
  };
  const sources = makeSources({
    snapshots: {
      get: async () => ({ version: 1, dashboard: stored, priceKeys: [], updatedAt: null }),
      put: async () => undefined,
    },
  });

  const stale = await runReadAt(sources, "2026-11-01T12:00:00Z");

  expect(stale.degiro).toEqual(stored.degiro);
  expect(stale.problems).toContain(
    "DeGiro-gegevens zijn 31 dagen oud. Importeer een nieuw rekeningoverzicht.",
  );
});
