import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  addSnapshot,
  computePlan,
  decodePlanState,
  changeBaseline,
  diffSnapshots,
  emptyPlanPreferences,
  encodePlanState,
  goalAnchorsOf,
  mergeEvents,
  planEventOf,
  planProfileOf,
  refreshDecision,
  snapshotOf,
  type Account,
  type VatSettings,
  isSpendable,
  personalView,
  type AdvisorProfileStore,
  type CatalogueEntryLike,
  type ConversionMode,
  type EntityProfile,
  type LearnedFact,
  type OwnAccounts,
  setBudgetLineAllocation,
  type BudgetPeriod,
  type CategoryGroup,
  type ChangeBaseline,
  type PlanDiff,
  type PlanEvent,
  type PlanInput,
  type PlanPreferences,
  type PlanResult,
  type PlanSection,
  type PlanSnapshot,
  type RateBenchmark,
  type RefreshTrigger,
  type RewardsBalance,
  type Rule,
  type Tx,
  type Valuation,
  type VaultEvent,
} from "@lavega/core";
import type { VaultStorage } from "@lavega/adapters";
import { MOVED_CATEGORIES } from "../components/blocks/statistics";
import { getCashbackAssumptionEnabled } from "../settings";
import { nowIso, todayIso } from "./clock";
import { buildHeldCards } from "./heldCards";
import { linkedDebitCards, withLinkedDebitCards } from "./ownCards";

/** The vault calls the plan needs; a full VaultStorage satisfies it. The three
 *  budget calls are optional so a test double (and an adapter from before
 *  WS2.9) still works: without them the plan reads the legacy `categoryLimits`
 *  and stores no budget. */
export type PlanStorage = Pick<VaultStorage, "getSection" | "putSection" | "appendEvents"> &
  Partial<Pick<VaultStorage, "getBudgetPeriods" | "putBudgetPeriods" | "getCategoryGroups">>;

export type UsePlanInput = {
  store: AdvisorProfileStore | null;
  storage: PlanStorage;
  /** UNSCOPED: the plan applies the personal scope itself. */
  accounts: Account[];
  txs: Tx[];
  entityProfiles: EntityProfile[];
  rules: Rule[];
  own: OwnAccounts;
  rewards: RewardsBalance[];
  facts: readonly LearnedFact[];
  catalogue: readonly CatalogueEntryLike[];
  rates: readonly RateBenchmark[];
  mode: ConversionMode;
  fxHistory: Record<string, Record<string, number>>;
  /** The saved tax setups; the filing frequency of the person's own entity is read from them. */
  vatSettings?: readonly VatSettings[];
  /** Dated absolute valuations (WS3.1); the reports read them. */
  valuations?: readonly Valuation[];
  /** ISO day, fixed at app mount. */
  asOf: string;
  /** False while the app is still loading the data the plan reads; nothing is
   *  stored until it is true (a snapshot of half-loaded data would be wrong). */
  ready?: boolean;
  /** Compute and return the plan, but write nothing to the vault: no snapshot,
   *  no preference, limit or event write. For a screen that only reads the plan's
   *  answer (Optimalisatie). Default false. */
  readOnly?: boolean;
};

export type UsePlan = {
  result: PlanResult;
  preferences: PlanPreferences;
  /** Every event in the vault log, including kinds that are not the plan's. */
  events: VaultEvent[];
  /** The live plan against the change-log baseline (see `changesSince`). */
  changes: PlanDiff;
  /** What `changes` is compared with: the newest earlier month's snapshot, else
   *  the first snapshot of this month. Null when nothing is stored yet. */
  changesSince: ChangesSince;
  /** The stored plan state has been read; writes before this would be dropped. */
  loaded: boolean;
  /** The stored plan section could not be decoded: it is left untouched and
   *  nothing new is written to it. */
  stateError: boolean;
  /** The last write failed; the state was rolled back to what is stored. */
  writeError: boolean;
  recompute(): Promise<void>;
  /** A function patch is applied to the preferences as they are when the write
   *  runs, so it can merge into a map without a lost update. */
  setPreference(
    patch: Partial<PlanPreferences> | ((current: PlanPreferences) => Partial<PlanPreferences>),
  ): Promise<void>;
  /** Save one category's monthly envelope for `asOf`'s month. Writes the
   *  budget period's line and keeps the legacy `categoryLimits` record in step,
   *  so an older build still reads the same limit. `null` clears both. */
  setLimit(category: string, cents: number | null): Promise<void>;
  appendPlanEvent(e: PlanEvent): Promise<void>;
};

export type ChangesSince =
  | { kind: "earlier-month"; month: string }
  | { kind: "first-this-month" }
  | null;

const NO_CHANGES: PlanDiff = { changes: [], statusChanges: [], material: false, baseline: true };
const MOVED = new Set(MOVED_CATEGORIES.map((m) => m.category));

/** The budget the plan reads and edits. Empty until the vault stores periods;
 *  the legacy limits still become the first period on read. */
type BudgetState = { periods: BudgetPeriod[]; groups: CategoryGroup[] };
const NO_BUDGET: BudgetState = { periods: [], groups: [] };

type Stored = {
  preferences: PlanPreferences;
  budget: BudgetState;
  /** When the vault last stamped the preferences; null = it never held any. */
  prefsAt: string | null;
  snapshots: PlanSnapshot[];
  events: VaultEvent[];
  /** The stored plan section could not be decoded. */
  error: boolean;
};

/** The filing frequency saved for the entity that holds the person's personal
 *  accounts; null when none is saved (the pack's default applies). */
export function vatFrequencyOf(
  settings: readonly VatSettings[],
  accounts: readonly Account[],
  entityProfiles: readonly EntityProfile[],
): VatSettings["frequency"] | null {
  const personal = new Set(
    personalView(accounts, [], entityProfiles).accounts.map((a) => a.entity),
  );
  return settings.find((s) => personal.has(s.entity))?.frequency ?? null;
}

export function usePlan(i: UsePlanInput): UsePlan {
  const { storage } = i;
  const readOnly = i.readOnly ?? false;
  const ready = (i.ready ?? true) && !readOnly;
  type VaultPlanState =
    | { status: "loading"; storage: PlanStorage }
    | { status: "ready"; storage: PlanStorage; value: Stored }
    | { status: "blocked"; storage: PlanStorage; value: Stored };
  const [vaultState, setVaultState] = useState<VaultPlanState>({ status: "loading", storage });
  const vaultStateRef = useRef<VaultPlanState>(vaultState);
  const stored =
    vaultState.storage === storage && vaultState.status !== "loading" ? vaultState.value : null;
  const [clockDay, setClockDay] = useState<string | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const [writeErrorStorage, setWriteErrorStorage] = useState<PlanStorage | null>(null);
  const writeError = writeErrorStorage === storage;

  const commitState = useCallback((next: VaultPlanState) => {
    vaultStateRef.current = next;
    setVaultState(next);
  }, []);

  const commit = useCallback(
    (next: Stored, status: "ready" | "blocked" = next.error ? "blocked" : "ready") => {
      commitState({ status, storage, value: next });
    },
    [commitState, storage],
  );

  useEffect(() => {
    let alive = true;
    vaultStateRef.current = { status: "loading", storage };
    void (async () => {
      let section: PlanSection;
      let events: VaultEvent[];
      let budget: BudgetState = NO_BUDGET;
      try {
        [section, events] = (await Promise.all([
          storage.getSection("plan"),
          storage.getSection("events"),
        ])) as [PlanSection, VaultEvent[]];
      } catch {
        if (!alive) return;
        commit(
          {
            preferences: emptyPlanPreferences(),
            budget: NO_BUDGET,
            prefsAt: null,
            snapshots: [],
            events: [],
            error: true,
          },
          "blocked",
        );
        return;
      }
      if (!alive) return;
      // The budget is additive: a read that fails leaves the legacy limits to
      // speak, it does not block the plan.
      try {
        const [periods, groups] = await Promise.all([
          storage.getBudgetPeriods?.() ?? Promise.resolve([]),
          storage.getCategoryGroups?.() ?? Promise.resolve([]),
        ]);
        budget = { periods, groups };
      } catch {
        budget = NO_BUDGET;
      }
      if (!alive) return;
      try {
        const state = decodePlanState(section);
        commit(
          {
            preferences: state.preferences,
            budget,
            prefsAt: section.preferences?.at ?? null,
            snapshots: state.snapshots,
            events,
            error: false,
          },
          "ready",
        );
      } catch {
        commit(
          {
            preferences: emptyPlanPreferences(),
            budget,
            prefsAt: null,
            snapshots: [],
            events,
            error: true,
          },
          "blocked",
        );
      }
    })();
    return () => {
      alive = false;
    };
  }, [storage, commit, commitState]);

  /** Every write goes through this one queue. An op reads the current state
   *  only after its clock stamp is taken and commits with no await in between,
   *  so concurrent callers cannot overwrite each other. The state moves first;
   *  if the write fails it goes back to what was stored and `writeError` is set. */
  const run = useCallback(
    (
      op: (s: Stored, at: string) => { next: Stored; write: () => Promise<void> } | null,
      touchesPlan: boolean,
    ): Promise<void> => {
      const owner = storage;
      if (readOnly)
        return Promise.reject(new Error("the plan is read-only here; nothing was saved"));
      const p = queue.current.then(async () => {
        const at = await nowIso();
        const cur = vaultStateRef.current;
        if (cur.storage !== owner) throw new Error("the vault changed; the write was dropped");
        if (cur.status === "loading") throw new Error("plan state is not loaded");
        if (touchesPlan && cur.status === "blocked") {
          throw new Error("the stored plan cannot be read; nothing was saved");
        }
        const s = cur.value;
        const status = cur.status;
        const r = op(s, at);
        if (r === null) return;
        commit(r.next, status);
        try {
          await r.write();
          if (vaultStateRef.current.storage === owner) setWriteErrorStorage(null);
        } catch (e) {
          if (vaultStateRef.current.storage === owner) {
            commit(s, status);
            setWriteErrorStorage(owner);
          }
          throw e;
        }
      });
      queue.current = p.catch(() => {});
      return p;
    },
    [commit, storage, readOnly],
  );

  /** The plan section as stored. The preferences keep the vault's own stamp
   *  unless the user changed them, so a device that only stored a snapshot never
   *  wins a preferences merge. */
  const planWrite = useCallback(
    (next: Stored, at: string) => () => {
      const section = encodePlanState(
        { preferences: next.preferences, snapshots: next.snapshots },
        next.prefsAt ?? at,
      );
      return storage.putSection("plan", {
        ...section,
        preferences: next.prefsAt === null ? null : section.preferences,
      });
    },
    [storage],
  );

  const asOf = clockDay !== null && clockDay > i.asOf ? clockDay : i.asOf;
  const preferences = stored?.preferences ?? emptyPlanPreferences();
  const budget = stored?.budget ?? NO_BUDGET;
  const anchors = useMemo(() => goalAnchorsOf(stored?.events ?? []), [stored?.events]);
  const profile = useMemo(() => planProfileOf(i.store, anchors), [i.store, anchors]);
  const assumptionOn = useMemo(() => getCashbackAssumptionEnabled(), []);
  const events = stored?.events;
  const planEvents = useMemo(() => (events ?? []).flatMap((e) => planEventOf(e) ?? []), [events]);
  const statedCreditIds = i.store?.current.statedCards?.value;
  const statedDebit = i.store?.current.statedDebitCards?.value;
  const heldCards = useMemo(() => {
    // Only the person's own accounts can be a stated debit card, as on Optimalisatie.
    const own = personalView(i.accounts, [], i.entityProfiles).accounts;
    const link = linkedDebitCards({
      accounts: own.filter(isSpendable),
      entries: i.catalogue,
      statedDebit: statedDebit ?? [],
    });
    return buildHeldCards({
      accounts: withLinkedDebitCards(i.accounts, link),
      facts: i.facts,
      entries: i.catalogue,
      rewards: i.rewards,
      assumptionOn,
      statedCreditIds,
    });
  }, [
    i.accounts,
    i.entityProfiles,
    i.facts,
    i.catalogue,
    i.rewards,
    assumptionOn,
    statedCreditIds,
    statedDebit,
  ]);

  const vatFrequency = useMemo(
    () => vatFrequencyOf(i.vatSettings ?? [], i.accounts, i.entityProfiles),
    [i.vatSettings, i.accounts, i.entityProfiles],
  );

  const inputAt = useCallback(
    (day: string): PlanInput => ({
      profile,
      txs: i.txs,
      accounts: i.accounts,
      entityProfiles: i.entityProfiles,
      rules: i.rules,
      own: i.own,
      rewards: i.rewards,
      catalogue: i.catalogue,
      rates: i.rates,
      heldCards,
      preferences,
      budgetPeriods: budget.periods,
      categoryGroups: budget.groups,
      events: planEvents,
      mode: i.mode,
      fxHistory: i.fxHistory,
      movedCategories: MOVED,
      vatFrequency,
      valuations: i.valuations,
      asOf: day,
    }),
    [
      profile,
      i.txs,
      i.accounts,
      i.entityProfiles,
      i.rules,
      i.own,
      i.rewards,
      i.catalogue,
      i.rates,
      heldCards,
      preferences,
      budget,
      planEvents,
      i.mode,
      i.fxHistory,
      vatFrequency,
      i.valuations,
    ],
  );
  const result = useMemo(() => computePlan(inputAt(asOf)), [inputAt, asOf]);

  /** Queue a snapshot of `r`. `when` is re-checked inside the queue against the
   *  state then current, so a repeated effect run cannot store twice. A month
   *  keeps its first snapshot: later ones in it store nothing. */
  const store = useCallback(
    (r: PlanResult, when: RefreshTrigger | "decide"): Promise<void> =>
      run((s, at) => {
        const prev = s.snapshots.at(-1) ?? null;
        let trigger: RefreshTrigger;
        if (when === "decide") {
          const why = refreshDecision(prev, r.asOf);
          if (why === null) return null;
          trigger = why;
        } else trigger = when;
        const snap = snapshotOf(r, trigger, profile.profileHash);
        const snapshots = addSnapshot(s.snapshots, snap);
        // This month already has its first snapshot, or the clock is behind
        // the newest one: nothing is stored.
        if (!snapshots.includes(snap)) return null;
        const next = { ...s, snapshots };
        return { next, write: planWrite(next, at) };
      }, true),
    [run, planWrite, profile.profileHash],
  );

  // On open and whenever the inputs move: queue a snapshot; the queue decides
  // whether the refresh rules ask for one.
  const vaultReady = vaultState.storage === storage && vaultState.status === "ready";
  useEffect(() => {
    if (!ready || !vaultReady || stored === null) return;
    store(result, "decide").catch(() => {});
  }, [ready, vaultReady, stored, result, store]);

  const recompute = useCallback(async () => {
    const today = await todayIso();
    const day = today > i.asOf ? today : i.asOf;
    setClockDay(day);
    await store(computePlan(inputAt(day)), "manual");
  }, [i.asOf, inputAt, store]);

  const setPreference = useCallback(
    (patch: Partial<PlanPreferences> | ((current: PlanPreferences) => Partial<PlanPreferences>)) =>
      run((s, at) => {
        const change = typeof patch === "function" ? patch(s.preferences) : patch;
        if (Object.keys(change).length === 0) return null;
        const next = { ...s, preferences: { ...s.preferences, ...change }, prefsAt: at };
        return { next, write: planWrite(next, at) };
      }, true),
    [run, planWrite],
  );

  const setLimit = useCallback(
    (category: string, cents: number | null) =>
      run((s, at) => {
        const limits = { ...s.preferences.categoryLimits };
        if (cents === null) delete limits[category];
        else limits[category] = { cents, at };
        const periods = setBudgetLineAllocation(s.budget.periods, at, category, cents);
        const next = {
          ...s,
          preferences: { ...s.preferences, categoryLimits: limits },
          budget: { ...s.budget, periods: [...periods] },
          prefsAt: at,
        };
        return {
          next,
          write: async () => {
            await planWrite(next, at)();
            if (storage.putBudgetPeriods !== undefined) {
              try {
                await storage.putBudgetPeriods([...periods]);
              } catch (err) {
                try {
                  await planWrite(s, s.prefsAt ?? at)();
                } catch {
                  /* best-effort rollback */
                }
                throw err;
              }
            }
          },
        };
      }, true),
    [run, planWrite, storage],
  );

  const appendPlanEvent = useCallback(
    (e: PlanEvent) =>
      run((s) => {
        const next = { ...s, events: mergeEvents(s.events, [e]) };
        return { next, write: () => storage.appendEvents([e]) };
      }, false),
    [run, storage],
  );

  // The live plan against the baseline: what the change log shows. Derived, so
  // the moment of editing and a reload read the same.
  const { changes, changesSince } = useMemo((): {
    changes: PlanDiff;
    changesSince: ChangesSince;
  } => {
    if (stored === null || stored.error) return { changes: NO_CHANGES, changesSince: null };
    const base: ChangeBaseline | null = changeBaseline(stored.snapshots, result.asOf);
    if (base === null) return { changes: NO_CHANGES, changesSince: null };
    const diff = diffSnapshots(base.snapshot, snapshotOf(result, "manual", profile.profileHash));
    const alone =
      base.kind === "first-this-month" && stored.snapshots.length === 1 && !diff.material;
    return {
      // The only stored plan is this month's first and nothing differs: it is
      // still the first plan, not "nothing changed".
      changes: alone ? { ...diff, baseline: true } : diff,
      changesSince:
        base.kind === "earlier-month"
          ? { kind: "earlier-month", month: base.snapshot.asOf.slice(0, 7) }
          : { kind: "first-this-month" },
    };
  }, [stored, result, profile.profileHash]);

  return {
    result,
    preferences,
    events: stored?.events ?? [],
    changes,
    changesSince,
    loaded: stored !== null,
    stateError: stored?.error ?? false,
    writeError,
    recompute,
    setPreference,
    setLimit,
    appendPlanEvent,
  };
}
