import {
  app,
  createApp,
  type BrokerCredentialInput,
  type BrokerHistoryProgress,
  type BrokerSyncProgress,
  type InvestingHealth,
  type InvestingDashboardReader,
} from "./app.js";
import {
  createFileAgentRunStore,
  discardPlaintextAgentRun,
  migratePlaintextAgentRun,
  type AgentRunRecord,
  type AgentRunStore,
} from "./fileAgentRunStore.js";
import {
  isPortfolioAgentId,
  listPortfolioAgents,
  runPortfolioAgent,
  type PortfolioJudgmentRun,
  type RunPortfolioAgentOptions,
} from "./portfolioAgent.js";
import { createProblemReporter } from "./observability.js";
import {
  CASH_FLOW_SUGGESTION_ROUTE,
  createCashFlowSuggestionService,
  createMemoryCashFlowStore,
  type CashFlowStore,
} from "./cashFlowSuggestions.js";
import { parseSyncRunRow, type SyncRunStore } from "./syncRun.js";
import { attributeHistory, findMentions } from "./agentMentions.js";
import { createPortfolioChatAgent, type PortfolioChatContext } from "./portfolioChat.js";
import { createCachedFundamentalsProvider } from "./fundamentalsCache.js";
import { evaluateTenantPortfolioAlerts } from "./portfolioAlerts.js";
import { attachStockResearchRoutes } from "./stockResearchRoutes.js";
import { resolvePortfolioSectors, resolveSectorListing } from "./sectorResolution.js";
import { createAgentUIStreamResponse, type LanguageModel, type UIMessage } from "ai";
import {
  cashFlowSuggestionContexts,
  suggestionSample,
  resolveSecurityIdentities,
  type CashFlowRule,
  sentryOptions,
  type AccountWrapperStore,
  type FundamentalsProvider,
  type BenchmarkSelectionStore,
  type DisposalLabelStore,
  type InvestingDashboardData,
  type InvestingLayoutStore,
  type PortfolioAlert,
  type SignalsProviderService,
  unavailableSignalsProvider,
} from "@lavega/core";
import {
  createBrokerDataCache,
  createCredentialsAwareBrokerAdapters,
  createFrankfurterFxProvider,
  createPartnerBudgetClient,
  createYahooFundamentalsProvider,
  createSecEdgarSignalsProvider,
  createInMemoryBenchmarkSelectionStore,
  createInMemoryInvestingLayoutStore,
  SCHEDULED_BROKERS,
  syncScheduledBrokers,
  PartnerBudget,
  YahooHttpClient,
  type BrokerSyncLane,
  type BrokerSyncOperationStore,
  type PartnerBudgetClient,
  type SharedPriceStore,
  type ScheduledSyncResult,
  type Trading212DiagnosticEvent,
} from "@lavega/adapters";
import type { PriceBar } from "@lavega/core";
import { createFileCredentialStore } from "./fileCredentialStore.js";
import {
  createRuntimeCredentialStore,
  credentialsArePerTenant,
  runtimeDatabase,
  type RuntimeCredentialStore as RuntimeCredentialStoreType,
} from "./credentialStore.js";
import {
  createNeonAgentRunStore,
  createNeonBrokerSyncStateStore,
  createNeonPriceSyncProgressStore,
} from "./neonStores.js";
import { createInMemoryAccountWrapperStore } from "./accountWrapperStore.js";
import { createInMemoryDisposalLabelStore } from "./disposalLabelStore.js";
import {
  createFileBrokerSyncStateStore,
  runtimeBrokerSyncStateFile,
} from "./fileBrokerSyncStateStore.js";
import {
  createInMemoryMarketDataConsentStore,
  type MarketDataConsentStore,
} from "./marketDataConsent.js";
import {
  createInMemoryPersonalNetWorthStore,
  type PersonalNetWorthStore,
} from "./personalNetWorthStore.js";
import { createFileSectorProfileStore, runtimeSectorStoreFile } from "./fileSectorProfileStore.js";
import type { SectorProfileStore } from "./inMemorySectorProfileStore.js";
import {
  createInMemorySectorCorrectionStore,
  type SectorCorrectionStore,
} from "./sectorCorrectionStore.js";
import {
  createInMemorySectorInferenceSettingStore,
  type SectorInferenceSettingStore,
} from "./sectorInferenceSetting.js";
import { createSystemOneSectorClassifier } from "./sectorClassifier.js";
import {
  createSystemOneIdentifierSelector,
  IDENTIFIER_SELECTION_WORST_CASE_CENTS,
} from "./identifierSelector.js";
import { createSystemOneProvider } from "./systemOne.js";
import { checkSystemOneBudget, useDatabaseSource } from "./systemOneUsage.js";
import {
  createInMemoryIdentifierOverrideStore,
  createInMemoryIdentifierSelectionSettingStore,
  type IdentifierOverrideStore,
  type IdentifierSelectionSettingStore,
} from "./identifierSelectionStore.js";
import {
  createDevFixtureBrokerData,
  createDevFixtureFxProvider,
  createDevFixturePriceBars,
} from "./devFixture.js";
import {
  createInMemoryPriceSyncProgressStore,
  discoverPriceSyncTargets,
  instrumentKeys,
  priceReadKeys,
} from "./priceOrchestrator.js";
import { createDashboardCache, type DashboardCache } from "./dashboardCache.js";
import {
  createAgentMemoryRepository,
  createDashboardSnapshotRepository,
  createFxRateRepository,
  createSyncRunRepository,
  type AgentMemoryRepository,
} from "@lavega/database";
import { attachMemoryRoutes, isUuid } from "./memoryRoutes.js";
import { trimToolHistory, type ToolLoopTurnStatus } from "./toolLoop.js";
import { attachMcpReadRoutes } from "./tools/readRoutes.js";
import { attachLetterRoutes } from "./letterRoutes.js";
import { createLetterGenerator, type LetterGenerator } from "./portfolioLetter.js";
import { createStoredFxProvider } from "./storedFxProvider.js";
import { effectiveBenchmarkSymbols } from "./defaultBenchmark.js";
import { untimed } from "./serverTiming.js";
import { createBrokerSnapshotReader } from "./brokerSnapshotReader.js";
import { createDeGiroImportHandler } from "./degiroImport.js";
import { PortfolioRead, portfolioReadLayer } from "./portfolioRead.js";
import { DateTime, ManagedRuntime, type Layer } from "effect";
import { createAgentRunController } from "./agentRun.js";

export { app };
export { createDashboardCache } from "./dashboardCache.js";

const LOCAL_TENANT_ID = "local";
const THREAD_TITLE_LENGTH = 80;
const DASHBOARD_CACHE_TTL_MS = 15_000;
const TRADING212_HEALTH_MAX_AGE_MS = 26 * 60 * 60 * 1_000;

function environment(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value || undefined;
}

function trading212SyncHealth(
  lastSyncedAt: string | null,
  problem: boolean,
): InvestingHealth["checks"]["trading212Sync"] {
  if (problem) return "problem";
  if (!lastSyncedAt) return "never";
  const syncedAt = Date.parse(lastSyncedAt);
  if (!Number.isFinite(syncedAt) || Date.now() - syncedAt > TRADING212_HEALTH_MAX_AGE_MS)
    return "stale";
  return "fresh";
}

type RuntimeCredentialStore = RuntimeCredentialStoreType;

export function createRuntimeBrokerCredentialSetup(
  credentials: RuntimeCredentialStore,
  onStored?: (broker: BrokerCredentialInput["broker"]) => void | Promise<void>,
  tenantId: string = LOCAL_TENANT_ID,
) {
  return async (input: BrokerCredentialInput): Promise<void> => {
    const status = await credentials.status();
    if (status === "empty") await credentials.setup(input.passphrase ?? "");
    else if (!(await credentials.unlock(input.passphrase ?? "")))
      throw new Error("Vault passphrase is incorrect");
    if (input.broker === "ibkr") {
      await credentials.putCredentials({
        broker: "ibkr",
        tenantId,
        token: input.token,
        queryId: input.queryId!,
      });
    } else {
      await credentials.putCredentials({
        broker: "trading212",
        tenantId,
        token: input.token,
        secret: input.secret!,
      });
    }
    await onStored?.(input.broker);
  };
}

/* No process-local dedupe: the claim in the store is what stops two runs, and
 * it holds across instances and restarts, which a promise in one process never
 * did. */
export function createRuntimeBrokerSync(
  onCompleted?: (result: ScheduledSyncResult) => void | Promise<void>,
  credentials: RuntimeCredentialStore = createFileCredentialStore(),
  operations: BrokerSyncOperationStore = createFileBrokerSyncStateStore(),
  onTrading212Diagnostic?: (event: Trading212DiagnosticEvent) => void,
  tenantId: string = LOCAL_TENANT_ID,
  partnerBudget?: PartnerBudgetClient,
  loadCashFlowRules?: () => Promise<readonly CashFlowRule[]>,
): (
  force: boolean,
  lanes: readonly BrokerSyncLane[],
  deadlineMs?: number,
  rebuildOrders?: boolean,
) => Promise<ScheduledSyncResult> {
  const entity = environment("LAVEGA_INVESTING_ENTITY") ?? "personal";
  const adapters = createCredentialsAwareBrokerAdapters({
    credentials,
    tenantId,
    onTrading212Diagnostic,
    partnerBudget,
  });
  return async (force, lanes, deadlineMs, rebuildOrders) => {
    const cashFlowKindRules = loadCashFlowRules ? await loadCashFlowRules() : [];
    const result = await syncScheduledBrokers({
      adapters,
      credentials,
      operations,
      tenantId,
      entity,
      lanes,
      force,
      rebuildOrders,
      deadlineMs,
      cashFlowKindRules,
    });
    await onCompleted?.(result);
    return result;
  };
}

export type PortfolioAgentRunner = (
  options: RunPortfolioAgentOptions,
) => Promise<PortfolioJudgmentRun>;
export type RuntimeAppOptions = {
  /** The shared, instrument-keyed price store (#307). */
  priceStore: SharedPriceStore;
  /** True when that store is the shared database one: the cache route answers
   *  405 instead of letting one account delete data every account reads. */
  sharedPriceStore?: boolean;
  /** Clears a local (file) shared store; the database store has no such
   *  operation. */
  clearPriceCache?: () => Promise<void>;
  resolveTenantId?: () => string | Promise<string>;
  benchmarkSelectionStore?: BenchmarkSelectionStore;
  investingLayoutStore?: InvestingLayoutStore;
  /** Account tax-treatment labels (WS4.4, #296). Defaults to Neon with a
   *  database, in-memory without one. */
  accountWrapperStore?: AccountWrapperStore;
  disposalLabelStore?: DisposalLabelStore;
  benchmarkSymbols?: (tenantId: string) => Promise<string[]> | string[];
  marketDataConsentStore?: MarketDataConsentStore;
  personalNetWorthStore?: PersonalNetWorthStore;
  sectorStore?: SectorProfileStore;
  sectorCorrectionStore?: SectorCorrectionStore;
  sectorInferenceSettingStore?: SectorInferenceSettingStore;
  /** Identifier candidate selection (Jev-03, #136): the owner's switch and the
   *  owner's symbol overrides. In-memory without an injected store. */
  identifierSelectionSettingStore?: IdentifierSelectionSettingStore;
  identifierOverrideStore?: IdentifierOverrideStore;
  /** Single-tenant injection only. Multi-tenant runtimes must use agentRunStoreForTenant. */
  agentRunStore?: AgentRunStore;
  agentRunStoreForTenant?: (tenantId: string) => AgentRunStore;
  runAgent?: PortfolioAgentRunner;
  chatModel?: LanguageModel;
  /** Defaults to a Munger call on the chat model. */
  letterGenerator?: LetterGenerator;
  fundamentalsProvider?: FundamentalsProvider;
  /** Catalyst and insider-flow feeds. Defaults to the free SEC EDGAR and
   *  Yahoo earnings adapter. */
  signalsProvider?: SignalsProviderService;
  dashboardCache?: DashboardCache;
  /** Defaults to Neon when DATABASE_URL is set; without it agents have no memory. */
  agentMemory?: (tenantId: string) => AgentMemoryRepository;
  /** Where partner request slots come from. Built into one runtime per app.
   *  Defaults to a memory budget. */
  partnerBudget?: Layer.Layer<PartnerBudget>;
  /** A budget the caller already bridged, for a runtime that outlives the app. */
  partnerBudgetClient?: PartnerBudgetClient;
  /** Owner-confirmed cash-flow rules + suggestions (issue #137). Defaults to an
   *  in-memory store; the mounted app passes Neon or the file store. */
  cashFlowStore?: CashFlowStore;
};

export type RuntimeApp = ReturnType<typeof createApp> & {
  runPortfolioAgentOnce: (model?: string) => Promise<AgentRunRecord>;
  portfolioChatContext: () => Promise<PortfolioChatContext>;
};

/* The merge rules and the snapshot shape live with the sync that produces
 * them. The runtime keeps the name it has always exported. */
export { createBrokerDataCache as createRuntimeBrokerDataCache };

export async function createRuntimeApp(options: RuntimeAppOptions) {
  const dsn = process.env.SENTRY_DSN;
  /* One budget for every partner call of this runtime: the broker adapters, the
   * price and sector reads and the fundamentals. Hosted, it is Neon's. */
  const partnerBudget =
    options.partnerBudgetClient ??
    createPartnerBudgetClient(options.partnerBudget ?? PartnerBudget.memoryLayer);
  const priceStore = options.priceStore;
  const benchmarkSelectionStore =
    options.benchmarkSelectionStore ?? createInMemoryBenchmarkSelectionStore();
  const investingLayoutStore = options.investingLayoutStore ?? createInMemoryInvestingLayoutStore();
  const marketDataConsentStore =
    options.marketDataConsentStore ?? createInMemoryMarketDataConsentStore();
  const personalNetWorthStore =
    options.personalNetWorthStore ?? createInMemoryPersonalNetWorthStore();
  const devFixtureEnabled = environment("INVESTING_DEV_FIXTURE") === "1";
  const database = runtimeDatabase();
  const fxProvider = devFixtureEnabled
    ? createDevFixtureFxProvider()
    : database
      ? createStoredFxProvider(createFxRateRepository(database), createFrankfurterFxProvider())
      : createFrankfurterFxProvider();
  const dashboardCache = options.dashboardCache ?? createDashboardCache();
  /* Wrapper labels are account metadata with no data path of their own: a
   * runtime that can persist them injects its store (Neon when a database
   * exists, a file locally). The default is in-memory so a bare runtime and a
   * test still answer the same empty map instead of reaching for a database
   * it may not have. */
  const accountWrapperStore = options.accountWrapperStore ?? createInMemoryAccountWrapperStore();
  const disposalLabelStore = options.disposalLabelStore ?? createInMemoryDisposalLabelStore();
  let priceDataVersion = 0;
  const onPriceDataChanged = () => {
    priceDataVersion += 1;
    dashboardCache.invalidate();
  };
  /* A tenant's own metadata write evicts that tenant's builds only.
   * `onPriceDataChanged` bumps a process-wide version and clears every tenant,
   * which is the right blast radius for a shared price write and the wrong one
   * for relabelling one account. */
  const invalidateTenantDashboard = (tenantId: string) => dashboardCache.invalidate(tenantId);
  const resolveTenantId = options.resolveTenantId ?? (() => LOCAL_TENANT_ID);
  /* Cash-flow rules and suggestions are injected as one store for the whole
   * runtime, so it has to resolve its tenant per call: the runtime is reused
   * across requests and one cron pass drives several tenants through it. The
   * mount injects Neon's (which resolves per call); this default is the
   * in-memory one a bare runtime and a test get. */
  const cashFlowStore = options.cashFlowStore ?? createMemoryCashFlowStore();
  /* The request path must not import node:async_hooks, so systemOneUsage is
   * handed its database source here rather than importing it. See its comment. */
  useDatabaseSource(runtimeDatabase);
  /* Progress belongs next to the data on a hosted deployment, where the status
   * poll and the run that answers it are different instances. A local process
   * is both, so memory is the whole truth there. */
  const priceSyncProgressStore = database
    ? createNeonPriceSyncProgressStore(database)
    : createInMemoryPriceSyncProgressStore();
  const tenantSyncStateFile = (tenantId: string) => {
    const base = runtimeBrokerSyncStateFile();
    return tenantId === LOCAL_TENANT_ID
      ? base
      : base.replace(/\.json$/, `.${encodeURIComponent(tenantId)}.json`);
  };

  /* Everything below used to be built once per process. That was correct while
   * there was one vault on disk and one user in front of it. Now the credential
   * store is per user, so the caches over it have to be too: a shared broker
   * data cache would serve the first signed-in user's positions to the second. */
  const buildTenantRuntime = async (tenantId: string) => {
    let syncProgress: BrokerSyncProgress = {
      status: "idle",
      pages: 0,
      ordersRead: 0,
      positionsRead: 0,
      waitUntil: null,
      remaining: null,
      updatedAt: null,
      message: null,
      history: null,
    };
    const credentials = createRuntimeCredentialStore(tenantId);
    if (options.agentRunStore && tenantId !== LOCAL_TENANT_ID)
      throw new Error(
        "Shared agent run store is single-tenant only; supply agentRunStoreForTenant",
      );
    const agentRunStore =
      options.agentRunStoreForTenant?.(tenantId) ??
      options.agentRunStore ??
      (database
        ? createNeonAgentRunStore(database, tenantId)
        : createFileAgentRunStore(credentials as ReturnType<typeof createFileCredentialStore>));
    const agentRuns = createAgentRunController(agentRunStore, tenantId);
    const startupPassphrase = environment("LAVEGA_VAULT_PASSPHRASE");
    if (startupPassphrase && (await credentials.status()) === "locked")
      await credentials.unlock(startupPassphrase);
    if (!database && !options.agentRunStore && !options.agentRunStoreForTenant) {
      if ((await credentials.status()) === "unlocked")
        await migratePlaintextAgentRun(agentRunStore);
      else await discardPlaintextAgentRun();
    }
    const brokerData = createBrokerDataCache({});
    const dashboardSnapshots =
      database && !devFixtureEnabled ? createDashboardSnapshotRepository(database, tenantId) : null;
    if (devFixtureEnabled) {
      brokerData.restore(createDevFixtureBrokerData());
      /* The fixture quotes by symbol; the shared store keys by instrument, and
       * the read computes the key from the position (ISIN first), so the seed
       * uses the same identity or the fixture would read unpriced. */
      const fixtureData = brokerData.read();
      const isinBySymbol = new Map(
        [...fixtureData.positions, ...fixtureData.trades]
          .filter((row) => row.isin)
          .map((row) => [row.symbol.toUpperCase(), row.isin!.trim().toUpperCase()]),
      );
      const byKey = new Map<string, PriceBar[]>();
      for (const bar of createDevFixturePriceBars()) {
        const key = instrumentKeys({
          symbol: bar.symbol,
          ...(isinBySymbol.has(bar.symbol.toUpperCase())
            ? { isin: isinBySymbol.get(bar.symbol.toUpperCase()) }
            : {}),
          currency: bar.currency,
        }).key;
        byKey.set(key, [...(byKey.get(key) ?? []), bar]);
      }
      for (const [key, bars] of byKey) {
        await priceStore.upsert(
          key,
          bars.map(({ symbol: _symbol, ...rest }) => rest),
        );
      }
      onPriceDataChanged();
    }
    const brokerSnapshot = createBrokerSnapshotReader({
      cache: brokerData,
      load: async () => (await credentials.getBrokerData()) ?? {},
      hosted: Boolean(database) && !devFixtureEnabled,
      isSyncing: () => syncProgress.status === "running" || syncProgress.status === "waiting",
      ttlMs: DASHBOARD_CACHE_TTL_MS,
    });
    /* The runtime is built per request (docs/investing/STACK.md), and most
     * requests never read positions, so the vault's snapshots are read on first
     * use rather than here. */
    let brokerDataLoad: Promise<void> | null = devFixtureEnabled ? Promise.resolve() : null;
    const restoreBrokerData = async () => {
      const snapshot = await credentials.getBrokerData();
      if (snapshot) brokerSnapshot.restore(snapshot);
      brokerDataLoad = Promise.resolve();
    };
    const loadBrokerData = () =>
      (brokerDataLoad ??= restoreBrokerData().catch((error: unknown) => {
        brokerDataLoad = null;
        throw error;
      }));
    const updateProgress = (event: Trading212DiagnosticEvent) => {
      const updatedAt = new Date().toISOString();
      if (event.type === "history-page") {
        syncProgress = {
          ...syncProgress,
          status: "running",
          pages: event.page,
          ordersRead: event.ordersRead,
          waitUntil: null,
          updatedAt,
          message: event.hasNext ? "Order history is loading" : "Order history is complete",
        };
      } else if (event.type === "cash-history-page") {
        syncProgress = {
          ...syncProgress,
          status: "running",
          updatedAt,
          message: `${event.history === "transactions" ? "Cash transaction" : "Dividend"} history ${event.hasNext ? "is loading" : "is complete"}`,
        };
      } else if (event.type === "wait") {
        syncProgress = {
          ...syncProgress,
          status: "waiting",
          waitUntil: new Date(Date.now() + event.waitMs).toISOString(),
          remaining: 0,
          updatedAt,
          message: "Waiting for new Trading 212 API capacity",
        };
      } else if (event.type === "positions") {
        syncProgress = {
          ...syncProgress,
          status: "running",
          positionsRead: event.count,
          updatedAt,
          message: "Positions are loaded",
        };
      } else if (event.type === "response") {
        syncProgress = {
          ...syncProgress,
          status: "running",
          remaining: event.remaining,
          updatedAt,
          message:
            event.status === 429
              ? "Trading 212 rate limit response received"
              : syncProgress.message,
        };
      }
    };
    /* Sync state is per tenant even though it holds no personal data: one
     * shared store would let one user's run clear another's rate-limit cooldown. */
    const syncStateStore = database
      ? createNeonBrokerSyncStateStore(database, tenantId)
      : createFileBrokerSyncStateStore(tenantSyncStateFile(tenantId), {
          read: async () => {
            const snapshot = await credentials.getBrokerData();
            if (!snapshot) throw new Error("credential vault is locked");
            return snapshot;
          },
          write: (snapshot) => credentials.putBrokerData(snapshot),
        });
    /* DeGiro files land in the same encrypted vault an API sync writes. The
     * handler is built per tenant, so its lease, snapshot write and cache
     * invalidation can never reach another user. */
    const deGiroImportRequest = createDeGiroImportHandler({
      vault: {
        getBrokerData: () => credentials.getBrokerData(),
        putBrokerSnapshot: (broker, snapshot) => credentials.putBrokerSnapshot(broker, snapshot),
        ensureWritable: async () => {
          if (credentialsArePerTenant()) return;
          const status = await credentials.status();
          if (status === "empty") await credentials.setup("");
          else if (status === "locked") throw new Error("credential vault is locked");
        },
      },
      operations: syncStateStore,
      entity: environment("LAVEGA_INVESTING_ENTITY") ?? "personal",
      now: () => DateTime.formatIso(DateTime.nowUnsafe()),
      onCommitted: async (snapshot) => {
        await loadBrokerData().catch(() => undefined);
        brokerData.restore({ ...brokerData.snapshot(), degiro: snapshot });
        brokerSnapshot.markCurrent();
        dashboardCache.invalidate(tenantId);
      },
    });
    const readHistoryProgress = async (): Promise<BrokerHistoryProgress> => {
      const entries = await Promise.all(
        SCHEDULED_BROKERS.map(async (broker) => {
          const state = await syncStateStore.get(broker);
          const resume = state.resume ?? {};
          return [
            broker,
            {
              lastSyncedAt: state.lastSyncedAt,
              retryAfter: state.retryAfter ?? null,
              /* No resume cursor at all means nothing is half-read: either the last
               * run finished every page or none has run yet, and lastSyncedAt tells
               * those apart. */
              ordersComplete: resume.ordersComplete ?? resume.ordersNextPagePath == null,
              transactionsComplete:
                resume.transactionsComplete ?? resume.transactionsNextPagePath == null,
              dividendsComplete: resume.dividendsComplete ?? resume.dividendsNextPagePath == null,
            },
          ] as const;
        }),
      );
      return Object.fromEntries(entries) as BrokerHistoryProgress;
    };
    const scheduledBrokerSync = createRuntimeBrokerSync(
      /* The run stored what it read, so this only mirrors the stored data into
       * the cache. Reading, merging and writing it here is what let two
       * instances overwrite each other. */
      async (result) => {
        brokerData.apply({ outcomes: [], problems: result.problems });
        if (Object.keys(result.committed).length === 0) return;
        await loadBrokerData().catch(() => undefined);
        brokerData.restore({ ...brokerData.snapshot(), ...result.committed });
        brokerSnapshot.markCurrent();
      },
      credentials,
      syncStateStore,
      updateProgress,
      tenantId,
      partnerBudget,
      () => cashFlowStore.listRules(),
    );
    /* Jev-04: suggestions run OFF the sync path. A model that is down, slow or
     * disabled leaves today's state exactly as it is. */
    const suggestCashFlows = async (result: ScheduledSyncResult) => {
      try {
        if (!(await cashFlowStore.suggestionsEnabled())) return;
        if (!process.env.TYPESAFE_API_KEY?.trim()) return;
        const [rules, suggestions] = await Promise.all([
          cashFlowStore.listRules(),
          cashFlowStore.listSuggestions(),
        ]);
        const candidates = [];
        for (const [broker, snapshot] of Object.entries(result.committed)) {
          const flows = snapshot.cashFlows ?? [];
          for (const context of cashFlowSuggestionContexts({
            broker,
            flows,
            problems: result.problems,
            rules,
            suggestions,
          })) {
            candidates.push({
              context,
              sample: suggestionSample(broker, context.typeKey, flows, result.problems),
            });
          }
        }
        if (candidates.length === 0) return;
        const provider = createSystemOneProvider({
          userId: tenantId,
          route: CASH_FLOW_SUGGESTION_ROUTE as never,
        });
        await createCashFlowSuggestionService({
          store: cashFlowStore,
          provider: () => provider,
          reportProblem: (message, error) =>
            syncRunReporter({
              source: "broker-sync",
              problems: [message, ...(error instanceof Error ? [error.message] : [])],
            }),
        }).request(candidates);
      } catch (error) {
        syncRunReporter({
          source: "broker-sync",
          problems: [
            "Cash-flow suggestions failed",
            ...(error instanceof Error ? [error.message] : []),
          ],
        });
      }
    };
    let activeBrokerSyncs = 0;
    const brokerSync = async (
      force: boolean,
      lanes: readonly BrokerSyncLane[],
      deadlineMs?: number,
      rebuildOrders?: boolean,
    ) => {
      if (devFixtureEnabled) {
        syncProgress = {
          status: "completed",
          pages: 0,
          ordersRead: 0,
          positionsRead: 0,
          waitUntil: null,
          remaining: null,
          updatedAt: new Date().toISOString(),
          message: "Dev fixture data active — real broker sync skipped",
          history: syncProgress.history,
        };
        return { outcomes: [], problems: [], committed: {} };
      }
      activeBrokerSyncs += 1;
      if (syncProgress.status !== "running" && syncProgress.status !== "waiting") {
        syncProgress = {
          status: "running",
          pages: 0,
          ordersRead: 0,
          positionsRead: 0,
          waitUntil: null,
          remaining: null,
          updatedAt: new Date().toISOString(),
          message: "Broker synchronization started",
          history: syncProgress.history,
        };
      }
      try {
        const result = await scheduledBrokerSync(force, lanes, deadlineMs, rebuildOrders);
        const trading212Problem = result.problems.find((problem) =>
          problem.startsWith("trading212:"),
        );
        const trading212Outcome = result.outcomes.find(
          (outcome) => outcome.broker === "trading212",
        );
        if (trading212Problem) {
          syncProgress = {
            ...syncProgress,
            status: "problem",
            waitUntil: null,
            updatedAt: new Date().toISOString(),
            message: trading212Problem,
          };
        } else if (activeBrokerSyncs === 1) {
          if (trading212Outcome?.status === "skipped") {
            const durable = await syncStateStore.progress("trading212").catch(() => null);
            if (
              durable &&
              (durable.status === "running" ||
                durable.status === "waiting" ||
                durable.status === "problem")
            ) {
              syncProgress = {
                ...syncProgress,
                status: durable.status,
                updatedAt: durable.updatedAt ?? new Date().toISOString(),
                message: durable.message,
              };
            } else {
              syncProgress = {
                ...syncProgress,
                status: "completed",
                waitUntil: null,
                updatedAt: new Date().toISOString(),
                message: "Trading 212 synchronization completed",
              };
            }
          } else {
            syncProgress = {
              ...syncProgress,
              status: "completed",
              waitUntil: null,
              updatedAt: new Date().toISOString(),
              message: "Trading 212 synchronization completed",
            };
          }
        }
        /* Fire and forget: never awaited by the sync, never able to fail it. */
        void suggestCashFlows(result);
        return result;
      } catch (error) {
        if (activeBrokerSyncs === 1) {
          syncProgress = {
            ...syncProgress,
            status: "problem",
            waitUntil: null,
            updatedAt: new Date().toISOString(),
            message: error instanceof Error ? error.message : "Broker synchronization failed",
          };
        }
        throw error;
      } finally {
        activeBrokerSyncs -= 1;
      }
    };
    const benchmarkSymbols = options.benchmarkSymbols;
    const portfolioRead = ManagedRuntime.make(
      portfolioReadLayer({
        priceStore,
        loadBrokerData,
        brokerData,
        brokerSnapshot,
        dashboardSnapshots,
        dashboardCache,
        syncState: syncStateStore,
        fxProvider,
        benchmarks: benchmarkSymbols
          ? (id) => Promise.resolve(benchmarkSymbols(id))
          : (id) => effectiveBenchmarkSymbols(benchmarkSelectionStore, id),
        accountWrappers: (id) => accountWrapperStore.get(id),
        priceDataVersion: () => priceDataVersion,
      }),
    );
    /* The dashboard read is one module with one method (portfolioRead.ts). This
     * adapter only resolves the tenant and runs the read; it holds no behaviour
     * of its own, so the read is testable without HTTP and this stays wiring. */
    const dashboardReader: InvestingDashboardReader = ({ symbol, timing = untimed }) =>
      portfolioRead.runPromise(
        PortfolioRead.use((read) => read.read({ tenantId, symbol, timing })),
      );
    const healthCheck = async (): Promise<InvestingHealth> => {
      const checks: InvestingHealth["checks"] = {
        database: database ? "ok" : "not-configured",
        migrationLedger: database ? "ok" : "not-applicable",
        tenantIsolation: database ? "enforced" : "not-applicable",
        vault: "empty",
        trading212Credentials: "missing",
        trading212Sync: "never",
        snapshot: "empty",
      };
      const trading212 = { lastSyncedAt: null as string | null, positions: 0 };

      if (database) {
        try {
          const ledger = await database.query<{ ledger: string | null }>(
            "SELECT to_regclass('public.schema_migrations') AS ledger",
          );
          if (!ledger.rows[0]?.ledger) checks.migrationLedger = "down";
          const role = await database.query<{ bypasses: boolean }>(
            "SELECT rolsuper OR rolbypassrls AS bypasses FROM pg_roles WHERE rolname = current_user",
          );
          if (role.rows[0]?.bypasses !== false) checks.tenantIsolation = "down";
        } catch {
          return {
            status: "down",
            storage: "neon",
            checks: {
              ...checks,
              database: "down",
              migrationLedger: "down",
              tenantIsolation: "down",
              vault: "down",
              trading212Credentials: "down",
              trading212Sync: "down",
              snapshot: "down",
            },
            trading212,
          };
        }
      }

      try {
        const vaultStatus = await credentials.status();
        checks.vault = vaultStatus === "unlocked" ? "ok" : vaultStatus;
        const configured =
          vaultStatus === "unlocked" &&
          (await credentials.getCredentials(tenantId, "trading212")) !== null;
        checks.trading212Credentials = configured ? "configured" : "missing";
        if (configured) {
          await restoreBrokerData();
          const snapshot = brokerData.snapshot().trading212;
          trading212.positions = snapshot?.positions.length ?? 0;
          checks.snapshot = snapshot ? "loaded" : "empty";
          const state = await syncStateStore.get("trading212");
          const progress = await syncStateStore.progress("trading212");
          trading212.lastSyncedAt = state.lastSyncedAt;
          checks.trading212Sync = trading212SyncHealth(
            state.lastSyncedAt,
            progress?.status === "problem",
          );
        }
      } catch {
        checks.vault = "down";
        checks.trading212Credentials = "down";
        checks.trading212Sync = "down";
        checks.snapshot = "down";
      }

      const status = Object.values(checks).some((value) => value === "down")
        ? "down"
        : checks.trading212Credentials === "configured" &&
            checks.trading212Sync === "fresh" &&
            checks.snapshot === "loaded" &&
            checks.migrationLedger !== "down"
          ? "ok"
          : "degraded";
      return { status, storage: database ? "neon" : "file", checks, trading212 };
    };
    const runPortfolioAgentOnce = async (model?: string): Promise<AgentRunRecord> => {
      return agentRuns.run(model, async () => {
        await restoreBrokerData();
        const dashboard = await dashboardReader({});
        return options.runAgent
          ? await options.runAgent({ dashboard, model })
          : await runPortfolioAgent({ dashboard, model, userId: tenantId });
      });
    };
    const portfolioChatData = async () => {
      await restoreBrokerData();
      return {
        dashboard: await dashboardReader({}),
        trades: () => brokerData.read().trades,
        price: async (symbol: string, date?: string) => {
          /* A chat price question names a symbol; the shared store answers by
           * instrument key, so the key is resolved the same way the dashboard
           * resolves it (issue #307). Unknown symbols fall back to a `sym:` key,
           * which is what an ISIN-less series uses anyway. */
          const { positions, trades } = brokerData.read();
          const match = priceReadKeys({ positions, trades }).find(
            (entry) => entry.symbol.toUpperCase() === symbol.toUpperCase(),
          );
          const key = match?.key ?? instrumentKeys({ symbol, currency: "EUR" }).key;
          const alias = match?.alias;
          const bars = await priceStore.getRange(alias ? { key, alias } : { key }, undefined, date);
          const bar = bars.at(-1);
          return bar ? { symbol, date: bar.date, close: bar.close, currency: bar.currency } : null;
        },
      };
    };
    return {
      brokerSync,
      brokerSyncStatus: async () => {
        /* The counters above live in this invocation only. A problem the last
         * run stored (a revoked key above all) must reach whichever invocation
         * answers next — even a warm instance whose in-memory status is
         * "completed" from an earlier run. */
        const stored =
          syncProgress.status !== "running" && syncProgress.status !== "waiting"
            ? await syncStateStore.progress("trading212")
            : null;
        const storedProblemWins =
          stored?.status === "problem" &&
          (syncProgress.updatedAt === null ||
            stored.updatedAt === null ||
            Date.parse(stored.updatedAt) >= Date.parse(syncProgress.updatedAt));
        return {
          ...syncProgress,
          ...(storedProblemWins
            ? { status: "problem" as const, message: stored.message, updatedAt: stored.updatedAt }
            : {}),
          history: await readHistoryProgress(),
        };
      },
      configureBroker: createRuntimeBrokerCredentialSetup(
        credentials,
        async (broker) => {
          if (!database && !options.agentRunStore && !options.agentRunStoreForTenant)
            await migratePlaintextAgentRun(agentRunStore);
          if (!database)
            await (syncStateStore as ReturnType<typeof createFileBrokerSyncStateStore>).reset(
              broker,
            );
          await restoreBrokerData();
        },
        tenantId,
      ),
      credentialStatus: () => credentials.status(),
      brokerReadability: () => credentials.brokerReadability?.(),
      unlockCredentials: async (passphrase: string) => {
        const unlocked = await credentials.unlock(passphrase);
        if (unlocked) {
          if (!database && !options.agentRunStore && !options.agentRunStoreForTenant)
            await migratePlaintextAgentRun(agentRunStore);
          await restoreBrokerData();
        }
        return unlocked;
      },
      dashboardReader,
      deGiroImportRequest,
      healthCheck,
      priceSyncTargets: async () => {
        await loadBrokerData();
        const { positions, trades } = await brokerSnapshot.read("fresh");
        const benchmarkSymbols = options.benchmarkSymbols
          ? await options.benchmarkSymbols(tenantId)
          : await effectiveBenchmarkSymbols(benchmarkSelectionStore, tenantId);
        return discoverPriceSyncTargets({ positions, trades, benchmarkSymbols });
      },
      runPortfolioAgentOnce,
      portfolioChatData,
    };
  };

  /* The tenant context is the only per-request thing left: the app, the routes
   * and everything stateless are built once. What genuinely holds one tenant's
   * state — the vault reader, the broker data cache, sync progress, the
   * dashboard snapshot repository, the Effect runtime over them — is built per
   * tenant and keyed here, never shared between tenants.
   *
   * Bounded on purpose: a process that serves many users must not keep a
   * runtime (and its broker snapshot cache) for every tenant it has ever seen.
   * Entries are least-recently-used evicted, and dropping one only loses an
   * in-memory cache — its durable state lives in the vault and in Neon, so the
   * next request rebuilds it from there. */
  const MAX_TENANT_RUNTIMES = 64;
  const tenantRuntimes = new Map<string, Promise<Awaited<ReturnType<typeof buildTenantRuntime>>>>();
  const tenantRuntime = (tenantId: string) => {
    const cached = tenantRuntimes.get(tenantId);
    if (cached) {
      // Re-insert so the map's order stays a least-recently-used order.
      tenantRuntimes.delete(tenantId);
      tenantRuntimes.set(tenantId, cached);
      return cached;
    }
    const runtime = buildTenantRuntime(tenantId);
    tenantRuntimes.set(tenantId, runtime);
    // A build that fails must not be cached as this tenant's runtime forever.
    void runtime.catch(() => {
      if (tenantRuntimes.get(tenantId) === runtime) tenantRuntimes.delete(tenantId);
    });
    while (tenantRuntimes.size > MAX_TENANT_RUNTIMES) {
      const oldest = tenantRuntimes.keys().next().value;
      if (oldest === undefined || oldest === tenantId) break;
      tenantRuntimes.delete(oldest);
    }
    return runtime;
  };
  const currentRuntime = async () => tenantRuntime(await resolveTenantId());

  /* Built eagerly so a single-tenant runtime still fails loudly at startup
   * rather than on the first request, exactly as it did before. */
  if (!credentialsArePerTenant()) await tenantRuntime(LOCAL_TENANT_ID);

  const credentialDependencies = {
    configureBroker: async (input: BrokerCredentialInput) =>
      (await currentRuntime()).configureBroker(input),
    credentialStatus: async () => (await currentRuntime()).credentialStatus(),
    brokerReadability: async () => (await currentRuntime()).brokerReadability(),
    unlockCredentials: async (passphrase: string) =>
      (await currentRuntime()).unlockCredentials(passphrase),
    brokerSyncStatus: async () => (await currentRuntime()).brokerSyncStatus(),
    healthCheck: async () => (await currentRuntime()).healthCheck(),
    passphraseMode: () => (credentialsArePerTenant() ? ("unused" as const) : ("required" as const)),
    priceSyncTargets: async (tenantId: string) =>
      (await tenantRuntime(tenantId)).priceSyncTargets(),
  };
  const brokerSync = async (
    force: boolean,
    lanes: readonly BrokerSyncLane[],
    deadlineMs?: number,
    rebuildOrders?: boolean,
  ) => {
    const tenantId = await resolveTenantId();
    const result = await (
      await tenantRuntime(tenantId)
    ).brokerSync(force, lanes, deadlineMs, rebuildOrders);
    dashboardCache.invalidate(tenantId);
    return result;
  };
  const dashboardReader: InvestingDashboardReader = async ({ symbol, timing = untimed }) =>
    (await timing.measure("runtime", currentRuntime)).dashboardReader({ symbol, timing });
  const deGiroImportRequest = async (request: Request): Promise<Response> =>
    (await currentRuntime()).deGiroImportRequest(request);
  const runPortfolioAgentOnce = async (model?: string): Promise<AgentRunRecord> =>
    (await currentRuntime()).runPortfolioAgentOnce(model);
  const freshFundamentals =
    options.fundamentalsProvider ??
    createYahooFundamentalsProvider(
      new YahooHttpClient(undefined, undefined, undefined, { partnerBudget }),
      // Awaited by a request (stock research, chat): no partner slot past 10 s.
      { budgetMs: 10_000 },
    );
  const fundamentals = createCachedFundamentalsProvider(freshFundamentals);
  const secUserAgent = process.env.LAVEGA_SEC_USER_AGENT?.trim();
  const freshSignals =
    options.signalsProvider ??
    createSecEdgarSignalsProvider(secUserAgent ? { userAgent: secUserAgent } : {});
  const unavailableFundamentals: FundamentalsProvider = {
    fetch: async () => {
      throw new Error("Market data consent is not given");
    },
  };
  /* Sectors resolve read-only, as for the Analyse card: stored profiles and
   * the owner's corrections, never a provider fetch on the chat path.
   * resolveListing is still wired in — it's a local PriceStore read, not a
   * provider fetch — so the chat sees a renamed holding under the same
   * listing the summary route already cached it under. */
  const portfolioChatContext = async (): Promise<PortfolioChatContext> => {
    const tenantId = await resolveTenantId();
    const [data, consent, corrections, inferenceEnabled] = await Promise.all([
      (await tenantRuntime(tenantId)).portfolioChatData(),
      marketDataConsentStore.get(tenantId),
      sectorDependencies.sectorCorrectionStore.getAll(tenantId),
      sectorDependencies.sectorInferenceSettingStore.get(tenantId),
    ]);
    const { exposure } = await resolvePortfolioSectors(data.dashboard.positions, {
      store: sectorDependencies.sectorStore,
      correction: async (symbol) => corrections[symbol.toUpperCase()] ?? null,
      showInferred: consent.accepted && inferenceEnabled,
      resolveListing: (position) => {
        const keys = instrumentKeys({
          symbol: position.symbol,
          ...(position.isin ? { isin: position.isin } : {}),
          currency: position.currency ?? "EUR",
        });
        return resolveSectorListing(priceStore, { key: keys.key });
      },
    }).catch(() => ({ exposure: null }));
    return {
      ...data,
      sectors: exposure,
      fundamentals: consent.accepted ? fundamentals : unavailableFundamentals,
      signals: consent.accepted
        ? freshSignals
        : unavailableSignalsProvider("Market-data consent is not given"),
    };
  };

  const agentMemory =
    options.agentMemory ??
    (database ? (tenantId: string) => createAgentMemoryRepository(database, tenantId) : null);

  /* The dashboard's alert strip is a deterministic projection of the read
   * model plus three read-only sources: sectors (stored profiles and
   * corrections, never a provider fetch), the owner's theses, and the warm
   * fundamentals cache. Missing consent or a failed source leaves the rule
   * dark; it never turns into a guessed alert. */
  const alertEvaluator = async (dashboard: InvestingDashboardData): Promise<PortfolioAlert[]> => {
    const tenantId = await resolveTenantId();
    const [consent, corrections, inferenceEnabled] = await Promise.all([
      marketDataConsentStore.get(tenantId),
      sectorDependencies.sectorCorrectionStore.getAll(tenantId),
      sectorDependencies.sectorInferenceSettingStore.get(tenantId),
    ]);
    const { exposure } = await resolvePortfolioSectors(dashboard.positions, {
      store: sectorDependencies.sectorStore,
      correction: async (symbol) => corrections[symbol.toUpperCase()] ?? null,
      showInferred: consent.accepted && inferenceEnabled,
      resolveListing: (position) => {
        const keys = instrumentKeys({
          symbol: position.symbol,
          ...(position.isin ? { isin: position.isin } : {}),
          currency: position.currency ?? "EUR",
        });
        return resolveSectorListing(priceStore, { key: keys.key });
      },
    }).catch(() => ({ exposure: null }));
    const memory = agentMemory?.(tenantId) ?? null;
    const theses = memory ? await memory.listTheses().catch(() => null) : null;
    return evaluateTenantPortfolioAlerts({
      dashboard,
      sectors: exposure,
      theses,
      fundamentalsPeek: (symbol) => (consent.accepted ? fundamentals.peek(symbol) : undefined),
      today: new Date().toISOString().slice(0, 10),
      earnings: null,
    });
  };

  const withPortfolioAgentRoute = (honoApp: ReturnType<typeof createApp>): RuntimeApp => {
    attachMemoryRoutes(honoApp, {
      resolveTenantId: async () => resolveTenantId(),
      memory: (tenantId) => agentMemory?.(tenantId) ?? null,
      /* The thesis migration's identity source (WS4.5, #297): the current
       * broker snapshot's holdings and trades, grouped by ISIN first. */
      instrumentKeys: async () => {
        const tenantId = await resolveTenantId();
        const data = await (await tenantRuntime(tenantId)).portfolioChatData();
        const rows = [
          ...data.dashboard.positions.map((position) => ({
            symbol: position.symbol,
            ...(position.isin ? { isin: position.isin } : {}),
          })),
          ...data.trades().map((trade) => ({
            symbol: trade.symbol,
            ...(trade.isin ? { isin: trade.isin } : {}),
            ...(trade.broker ? { broker: trade.broker } : {}),
          })),
        ];
        return resolveSecurityIdentities(rows).bySymbol;
      },
    });
    attachLetterRoutes(honoApp, {
      resolveTenantId: async () => resolveTenantId(),
      memory: (tenantId) => agentMemory?.(tenantId) ?? null,
      context: portfolioChatContext,
      alerts: alertEvaluator,
      generate: options.letterGenerator ?? createLetterGenerator(options.chatModel),
    });
    attachStockResearchRoutes(honoApp, {
      resolveTenantId: async () => resolveTenantId(),
      consent: marketDataConsentStore,
      fundamentals: freshFundamentals,
      signals: freshSignals,
      chatModel: options.chatModel,
    });
    /* The reads the external MCP tools call (#285). Projected from the same
     * tenant-scoped context the chat uses, so the dashboard and `/mcp` cannot
     * disagree about a position, a trade or a price. */
    attachMcpReadRoutes(honoApp, {
      resolveTenantId: async () => resolveTenantId(),
      context: portfolioChatContext,
      consent: async () => (await marketDataConsentStore.get(await resolveTenantId())).accepted,
    });
    honoApp.get("/api/agents/portfolio", (c) =>
      c.json({
        agents: listPortfolioAgents().map(
          ({ instructions: _instructions, criteria: _criteria, ...agent }) => agent,
        ),
      }),
    );
    honoApp.post("/api/agents/portfolio/run", async (c) => {
      const body: { model?: unknown } = await c.req.json<{ model?: unknown }>().catch(() => ({}));
      const model =
        typeof body.model === "string" && body.model.trim() ? body.model.trim() : undefined;
      try {
        const run = await runPortfolioAgentOnce(model);
        return c.json({ result: run.result ?? null });
      } catch (error) {
        return c.json(
          { problems: [error instanceof Error ? error.message : "Portfolio agent run failed"] },
          502,
        );
      }
    });
    honoApp.post("/api/agents/portfolio/conversation", async (c) => {
      const body: { agentId?: unknown; id?: unknown; messages?: unknown } = await c.req
        .json()
        .catch(() => ({}));
      if (!isPortfolioAgentId(body.agentId))
        return c.json({ problems: ["Unknown portfolio agent"] }, 400);
      /* Pair-safe trim: never hand the model a tool result whose assistant
       * call was cut off (WS5.6). */
      const messages = Array.isArray(body.messages)
        ? trimToolHistory(body.messages as UIMessage[], 12)
        : [];
      const last = messages.at(-1);
      const message =
        last?.role === "user" && Array.isArray(last.parts)
          ? last.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n")
          : "";
      if (!message.trim()) return c.json({ problems: ["Conversation message is required"] }, 400);
      const host = body.agentId;
      /* The first tagged agent answers inside the host's thread. Storage
       * stays under the host, and a guest turn reads and writes no memory. */
      const responder = findMentions(message)[0] ?? host;
      /* The chat id is the thread id. The client's copy of the history feeds
       * the model; only this turn's user message and the reply are stored. */
      const repository = agentMemory?.(await resolveTenantId()) ?? null;
      const threadId = isUuid(body.id) ? body.id : null;
      if (repository && !threadId)
        return c.json({ problems: ["Conversation thread id is required"] }, 400);
      const title = message.trim().replace(/\s+/g, " ").slice(0, THREAD_TITLE_LENGTH);
      try {
        /* The hardened turn status (WS5.6): a turn that ran out of rounds
         * without text, errored or was aborted is persisted as FAILED, never as
         * a completed answer. */
        let turnStatus: ToolLoopTurnStatus | null = null;
        let streamError = false;
        const persistFailedTurn = async (reason: string) => {
          if (!repository || !threadId) return;
          await repository
            .appendMessages(threadId, host, title, [
              {
                id: crypto.randomUUID(),
                role: "assistant",
                parts: [
                  {
                    type: "text",
                    text: "The agent could not finish this answer. Try again.",
                  },
                ],
                metadata: { failed: true, reason },
              },
            ])
            .catch((error: unknown) => console.error("[memory] failed turn not saved", error));
        };
        const [agent] = await Promise.all([
          portfolioChatContext().then((context) =>
            createPortfolioChatAgent({
              agentId: responder,
              host,
              message,
              context,
              ...(repository && threadId && responder === host
                ? { memory: { repository, agentId: host, threadId } }
                : {}),
              ...(options.chatModel ? { model: options.chatModel } : {}),
              abortSignal: c.req.raw.signal,
              onTurnStatus: (status) => {
                turnStatus = status;
              },
            }),
          ),
          repository && threadId
            ? repository.appendMessages(threadId, host, title, [last])
            : undefined,
        ]);
        return await createAgentUIStreamResponse({
          agent,
          uiMessages: attributeHistory(messages, responder, host),
          messageMetadata: () => ({ agentId: responder }),
          abortSignal: c.req.raw.signal,
          onError: () => {
            /* Remembered, not persisted here: a provider can error after
             * producing usable text, and onEnd decides what the turn was. */
            streamError = true;
            return "The agent could not answer. Try again.";
          },
          generateMessageId: () => crypto.randomUUID(),
          onEnd: async ({ responseMessage }) => {
            if (!repository || !threadId) return;
            const status = turnStatus as ToolLoopTurnStatus | null;
            const aborted = c.req.raw.signal.aborted;
            const failedTurn = status?.status === "failed" || streamError || aborted;
            const hasText = responseMessage.parts.some((part) => part.type === "text");
            /* A turn with no usable text is persisted as FAILED, never as an
             * empty completed answer (WS5.6). A turn that produced text but
             * ended on an error keeps the text and is marked failed. */
            if (failedTurn && !hasText) {
              await persistFailedTurn(
                status?.status === "failed" ? status.reason : aborted ? "aborted" : "error",
              );
              return;
            }
            if (responseMessage.parts.length === 0) return;
            await repository
              .appendMessages(threadId, host, title, [
                failedTurn
                  ? {
                      ...responseMessage,
                      metadata: { ...responseMessage.metadata, failed: true },
                    }
                  : responseMessage,
              ])
              .catch((error: unknown) => console.error("[memory] reply not saved", error));
          },
        });
      } catch (error) {
        return c.json(
          { problems: [error instanceof Error ? error.message : "Portfolio conversation failed"] },
          502,
        );
      }
    });
    return Object.assign(honoApp, { runPortfolioAgentOnce, portfolioChatContext });
  };
  const sectorDependencies = {
    identifierSelectionSettingStore:
      options.identifierSelectionSettingStore ?? createInMemoryIdentifierSelectionSettingStore(),
    identifierOverrideStore:
      options.identifierOverrideStore ?? createInMemoryIdentifierOverrideStore(),
    sectorStore: options.sectorStore ?? createFileSectorProfileStore(runtimeSectorStoreFile()),
    sectorCorrectionStore: options.sectorCorrectionStore ?? createInMemorySectorCorrectionStore(),
    sectorInferenceSettingStore:
      options.sectorInferenceSettingStore ?? createInMemorySectorInferenceSettingStore(),
    /* Gated only on whether a System One client is configured — never on a
     * per-account setting, since that's checked per request at the route
     * (POST /api/investing/sectors/infer). resolveSystemOneConfig() throws
     * when TYPESAFE_API_KEY is unset, so this must stay lazy: a set
     * TYPESAFE_API_KEY builds a classifier, an unset one leaves inference
     * dark instead of crashing the runtime at startup — the same mistake
     * this app already made once with ANTHROPIC_API_KEY. userId is resolved
     * fresh per call so System One usage is billed to the tenant asking. */
    ...(process.env.TYPESAFE_API_KEY?.trim()
      ? {
          sectorClassifier: async (instrument: { symbol: string; description?: string }) =>
            createSystemOneSectorClassifier(
              createSystemOneProvider({
                userId: await resolveTenantId(),
                route: "sector-inference",
                failedRequestInputTokens: 500,
              }),
            )(instrument),
          /* The identifier selector is per tenant because its usage row is
           * billed to the account asking; the provider only calls it on
           * ambiguity and only when the request carries consent + the owner's
           * enable setting (#136). */
          identifierSelectorForTenant: (tenantId: string) =>
            createSystemOneIdentifierSelector(
              createSystemOneProvider({
                userId: tenantId,
                route: "identifier-selection",
                failedRequestInputTokens: 2_000,
                checkBudget: () =>
                  checkSystemOneBudget(tenantId, IDENTIFIER_SELECTION_WORST_CASE_CENTS),
              }),
            ),
        }
      : {}),
  };
  if (!dsn)
    return withPortfolioAgentRoute(
      createApp({
        brokerSync,
        partnerBudgetClient: partnerBudget,
        cashFlowStore,
        ...credentialDependencies,
        ...sectorDependencies,
        resolveTenantId: options.resolveTenantId,
        store: priceStore,
        sharedPriceStore: options.sharedPriceStore ?? Boolean(database),
        ...(options.clearPriceCache ? { clearPriceCache: options.clearPriceCache } : {}),
        fxProvider,
        benchmarkSelectionStore,
        investingLayoutStore,
        accountWrapperStore,
        disposalLabelStore,
        marketDataConsentStore,
        personalNetWorthStore,
        dashboardReader,
        alertEvaluator,
        deGiroImportRequest,
        onPriceDataChanged,
        onAccountWrappersChanged: invalidateTenantDashboard,
        invalidateDashboard: invalidateTenantDashboard,
        priceSyncProgressStore,
      }),
    );
  const sentry = await import("@sentry/node");
  const sentryConfig = sentryOptions({
    dsn,
    environment: process.env.VERCEL_ENV ?? process.env.NODE_ENV,
    app: "investing-server",
  });
  if (sentryConfig && !sentry.getClient()) sentry.init(sentryConfig);
  const syncRunStore: SyncRunStore | undefined = database
    ? {
        async get() {
          const repository = createSyncRunRepository(database, await resolveTenantId());
          return parseSyncRunRow(await repository.get());
        },
        async claim(candidate, staleBefore) {
          const repository = createSyncRunRepository(database, await resolveTenantId());
          const held = await repository.claim(candidate, "running", staleBefore);
          return held === null ? null : parseSyncRunRow(held);
        },
        async put(row, leaseId) {
          const repository = createSyncRunRepository(database, await resolveTenantId());
          const status =
            row.phase === "terminal"
              ? row.outcome
              : row.phase === "paused"
                ? "paused"
                : row.phase === "idle"
                  ? "idle"
                  : "running";
          return repository.put(row, status, leaseId);
        },
      }
    : undefined;
  const syncRunReporter = createProblemReporter({ dsn, sentry });
  const syncRunBackground = async (work: Promise<unknown>) => {
    if (process.env.VERCEL !== undefined) {
      const { waitUntil } = await import("@vercel/functions");
      waitUntil(work);
      return;
    }
    void work.catch((error: unknown) => {
      syncRunReporter({
        source: "broker-sync",
        problems: [error instanceof Error ? error.message : "Background sync run failed"],
      });
    });
  };
  return withPortfolioAgentRoute(
    createApp({
      syncRunStore,
      syncRunBackground,
      brokerSync,
      cashFlowStore,
      partnerBudgetClient: partnerBudget,
      ...credentialDependencies,
      ...sectorDependencies,
      resolveTenantId: options.resolveTenantId,
      store: priceStore,
      sharedPriceStore: options.sharedPriceStore ?? Boolean(database),
      ...(options.clearPriceCache ? { clearPriceCache: options.clearPriceCache } : {}),
      fxProvider,
      benchmarkSelectionStore,
      investingLayoutStore,
      accountWrapperStore,
      disposalLabelStore,
      marketDataConsentStore,
      personalNetWorthStore,
      dashboardReader,
      alertEvaluator,
      deGiroImportRequest,
      onPriceDataChanged,
      onAccountWrappersChanged: invalidateTenantDashboard,
      invalidateDashboard: invalidateTenantDashboard,
      priceSyncProgressStore,
      problemReporter: createProblemReporter({ dsn, sentry }),
    }),
  );
}
