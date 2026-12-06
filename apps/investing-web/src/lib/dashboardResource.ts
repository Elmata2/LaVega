import { useCallback, useSyncExternalStore } from "react";
import { Predicate, Result, Schema } from "effect";
import {
  InvestingDashboardDataSchema,
  PORTFOLIO_RANGES,
  type Allocation,
  type InvestingDashboardData,
  type PortfolioRange,
} from "@lavega/core";
import { DASHBOARD_REFRESH_EVENT } from "./syncSession";

export type DashboardState =
  | { status: "loading" }
  | { status: "ready"; data: InvestingDashboardData; refreshError?: string }
  | { status: "error"; message: string };

function isAllocationBucket(value: unknown): value is Allocation["buckets"][number] {
  return (
    Predicate.isObject(value) &&
    typeof value.key === "string" &&
    typeof value.label === "string" &&
    (typeof value.value === "number" || value.value === null) &&
    typeof value.unpriced === "boolean"
  );
}

/** The trusted shape of a dashboard payload: every required top-level field is
 *  present and typed. The shared schema is stricter (it validates each entry of
 *  every array), so this only backs the repair path a malformed entry falls
 *  through to, exactly as the hand-written guard did. */
function hasDashboardShape(value: unknown): value is InvestingDashboardData {
  if (!Predicate.isObject(value)) return false;
  if (typeof value.presentationCurrency !== "string") return false;
  if (typeof value.dataVersion !== "number") return false;
  if (!Predicate.isObject(value.portfolio)) return false;
  const portfolio = value.portfolio;
  if (!PORTFOLIO_RANGES.every((range) => Array.isArray(portfolio[range]))) return false;
  if (!Predicate.isObject(value.allocation)) return false;
  const allocation = value.allocation;
  const isAllocation = (entry: unknown) =>
    Predicate.isObject(entry) && Array.isArray(entry.buckets) && Array.isArray(entry.unpriced);
  if (!isAllocation(allocation.instrument) || !isAllocation(allocation.entity)) return false;
  if (!Array.isArray(value.benchmarks)) return false;
  if (!Array.isArray(value.externalCashFlows)) return false;
  if (!Array.isArray(value.positions)) return false;
  if (!Array.isArray(value.problems)) return false;
  if (
    !Predicate.isObject(value.composition) ||
    !Array.isArray(value.composition.topPositions) ||
    typeof value.composition.pricedHoldings !== "number" ||
    typeof value.composition.missingHoldings !== "number" ||
    typeof value.composition.estimatedHoldings !== "number"
  )
    return false;
  if (value.position !== null && !Predicate.isObject(value.position)) return false;
  return true;
}

/** Drops entries a decoded array is not required to keep: genuinely optional
 * contract fields stay as-is, but a non-object entry inside an array field
 * can never render and is normalized away instead of crashing the page. */
function normalizeDashboardData(data: InvestingDashboardData): InvestingDashboardData {
  const portfolio = {} as Record<
    PortfolioRange,
    InvestingDashboardData["portfolio"][PortfolioRange]
  >;
  for (const range of PORTFOLIO_RANGES)
    portfolio[range] = data.portfolio[range].filter(Predicate.isObject);
  const normalizeAllocation = (allocation: {
    buckets: unknown[];
    unpriced: unknown[];
  }): Allocation => ({
    buckets: allocation.buckets.filter(isAllocationBucket),
    unpriced: allocation.unpriced.filter((entry): entry is string => typeof entry === "string"),
  });
  return {
    ...data,
    portfolio,
    benchmarks: data.benchmarks.filter(Predicate.isObject),
    positions: data.positions.filter(Predicate.isObject),
    ...(data.alerts ? { alerts: data.alerts } : {}),
    allocation: {
      instrument: normalizeAllocation(data.allocation.instrument),
      entity: normalizeAllocation(data.allocation.entity),
      /* Additive sections: a decode that dropped one would silently hide it. */
      ...(data.allocation.broker ? { broker: normalizeAllocation(data.allocation.broker) } : {}),
      ...(data.allocation.ladder ? { ladder: data.allocation.ladder } : {}),
    },
  };
}

/** Decodes the shared contract, then repairs an array entry the schema rejects
 *  through the envelope guard, so a malformed entry still renders. */
function decodeDashboardData(payload: unknown): InvestingDashboardData | null {
  const decoded = Schema.decodeUnknownResult(InvestingDashboardDataSchema)(payload);
  if (Result.isSuccess(decoded))
    return normalizeDashboardData(decoded.success as InvestingDashboardData);
  return hasDashboardShape(payload) ? normalizeDashboardData(payload) : null;
}

async function fetchDashboard(
  symbol: string | undefined,
  signal: AbortSignal,
): Promise<InvestingDashboardData> {
  const query = symbol ? `?symbol=${encodeURIComponent(symbol)}` : "";
  const response = await fetch(`/api/investing/dashboard${query}`, { signal });
  if (!response.ok) throw new Error(`Failed to load dashboard: ${response.status}`);
  const payload: unknown = await response.json();
  const data = decodeDashboardData(payload);
  if (!data) throw new Error("Dashboard data has an invalid format.");
  return data;
}

const STORAGE_PREFIX = "lavega.investing.dashboard.";
/** Stored payloads carry this envelope so the restore path can tell a cache it
 *  wrote itself (cheap shape check) from a legacy raw payload (full schema). */
const STORAGE_VERSION = 1;

type DashboardEnvelope = { v: typeof STORAGE_VERSION; data: InvestingDashboardData };

/** A cache this module wrote. Cheap on purpose: a trusted self-written body
 *  must not pay for the Effect Schema walk over every array entry on boot. */
function isDashboardEnvelope(value: unknown): value is DashboardEnvelope {
  return Predicate.isObject(value) && value.v === STORAGE_VERSION && "data" in value;
}

/** Restores one stored dashboard. A body this module wrote only needs the cheap
 *  shape check and the array repair; a legacy raw entry (written before the
 *  envelope existed) still goes through the full schema walk. */
function readStoredDashboard(value: unknown): InvestingDashboardData | null {
  if (isDashboardEnvelope(value))
    return hasDashboardShape(value.data) ? normalizeDashboardData(value.data) : null;
  return decodeDashboardData(value);
}

/* The last dashboard each query showed, so a page opened again renders it at
 * once while its request refreshes it. It belongs to one signed-in user: a new
 * owner starts empty, and only that owner's overview is kept across reloads. */
const lastShown = new Map<string, InvestingDashboardData>();
let owner: string | null = null;
/* Bumped whenever the signed-in account changes. Every request captures it, so
 * a response that lands after the switch can neither reach the UI nor be stored
 * under the next account's key. */
let ownerGeneration = 0;

/* The persisted copy is a convenience for the next page load, not part of the
 * render, so it is written in an idle slot: `JSON.stringify` plus `setItem`
 * over a full portfolio array is a main-thread stall right after a response
 * lands. Exactly one write is ever pending; a newer write, an owner switch or
 * a sign-out cancels it, and the generation re-check inside the callback makes
 * a stale write impossible even if a cancellation were ever missed. */
let pendingWrite: (() => void) | null = null;

function cancelPendingDashboardWrite(): void {
  pendingWrite?.();
  pendingWrite = null;
}

function writeDashboard(ownerId: string, data: InvestingDashboardData): void {
  try {
    localStorage.setItem(
      STORAGE_PREFIX + ownerId,
      JSON.stringify({ v: STORAGE_VERSION, data } satisfies DashboardEnvelope),
    );
  } catch {
    // Full or disabled storage: the in-memory copy still serves navigation.
  }
}

function scheduleDashboardWrite(ownerId: string, data: InvestingDashboardData): void {
  cancelPendingDashboardWrite();
  const generation = ownerGeneration;
  const flush = () => {
    pendingWrite = null;
    /* Every owner change bumps the generation, so this covers an owner switch
     * and a sign-out alike; the owner comparison keeps a same-generation
     * remount from writing under a key that is no longer the signed-in one. */
    if (generation !== ownerGeneration || owner !== ownerId) return;
    writeDashboard(ownerId, data);
  };
  if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
    const handle = window.requestIdleCallback(flush, { timeout: 1_000 });
    pendingWrite = () => window.cancelIdleCallback(handle);
    return;
  }
  const handle = setTimeout(flush, 0);
  pendingWrite = () => clearTimeout(handle);
}

const queryKey = (symbol: string | undefined) => symbol ?? "";

function shownOrLoading(symbol: string | undefined): DashboardState {
  const data = lastShown.get(queryKey(symbol));
  return data ? { status: "ready", data } : { status: "loading" };
}

/* One read model per query identity (the optional position symbol). Every
 * consumer of the same identity reads this one entry, so mounting a second
 * consumer starts no second request and every subscriber sees the same
 * payload. The cancellation/generation rules from #121 live here now: each
 * identity has one controller and one generation, and only the newest request
 * for that identity may write the entry. */
type DashboardEntry = {
  state: DashboardState;
  controller: AbortController | null;
  generation: number;
  symbol: string | undefined;
};

const entries = new Map<string, DashboardEntry>();
const listeners = new Map<string, Set<() => void>>();

function entryFor(symbol: string | undefined): DashboardEntry {
  const key = queryKey(symbol);
  let entry = entries.get(key);
  if (!entry) {
    entry = { state: shownOrLoading(symbol), controller: null, generation: 0, symbol };
    entries.set(key, entry);
  }
  return entry;
}

function notify(key: string): void {
  const set = listeners.get(key);
  if (!set) return;
  for (const listener of set) listener();
}

function isAbortError(reason: unknown): boolean {
  return reason instanceof DOMException && reason.name === "AbortError";
}

function load(symbol: string | undefined): void {
  const entry = entryFor(symbol);
  entry.controller?.abort();
  const controller = new AbortController();
  entry.controller = controller;
  const generation = (entry.generation += 1);
  const ownerAtLoad = ownerGeneration;
  if (entry.state.status === "error") entry.state = shownOrLoading(symbol);
  notify(queryKey(symbol));
  void fetchDashboard(symbol, controller.signal)
    .then((data) => {
      /* The account changed while this request was in flight: the answer belongs
       * to nobody signed in now, so it is dropped rather than stored or shown. */
      if (ownerAtLoad !== ownerGeneration) return;
      if (controller.signal.aborted || generation !== entry.generation) return;
      remember(symbol, data, ownerAtLoad);
      entry.state = { status: "ready", data };
      notify(queryKey(symbol));
    })
    .catch((reason: unknown) => {
      if (ownerAtLoad !== ownerGeneration) return;
      if (controller.signal.aborted || generation !== entry.generation || isAbortError(reason))
        return;
      const message = reason instanceof Error ? reason.message : "Failed to load dashboard";
      entry.state =
        entry.state.status === "ready"
          ? { ...entry.state, refreshError: message }
          : { status: "error", message };
      notify(queryKey(symbol));
    });
}

/** Subscribe one consumer to one query identity. The first subscriber for an
 * identity starts its read; the last one to leave aborts the request in flight
 * so a late completion cannot populate the next mount. This is the function
 * `useSyncExternalStore` drives. */
export function subscribeToDashboard(symbol: string | undefined, listener: () => void): () => void {
  const key = queryKey(symbol);
  let set = listeners.get(key);
  if (!set) {
    set = new Set();
    listeners.set(key, set);
  }
  set.add(listener);
  if (set.size === 1) load(symbol);
  return () => {
    const current = listeners.get(key);
    if (!current) return;
    current.delete(listener);
    if (current.size > 0) return;
    listeners.delete(key);
    entries.get(key)?.controller?.abort();
    entries.delete(key);
  };
}

/** The read action: reload the query identity from the network. A refresh
 * fired for the whole app reloads each identity that has a subscriber once,
 * not once per mount. */
export function readDashboard(symbol?: string): void {
  load(symbol);
}

function refreshAll(): void {
  for (const [key, set] of listeners) {
    if (set.size === 0) continue;
    load(key === "" ? undefined : key);
  }
}

if (typeof window !== "undefined")
  window.addEventListener(DASHBOARD_REFRESH_EVENT, () => refreshAll());

/* Drops every cached read and every request in flight for the account that is
 * leaving. Nothing the old owner's requests still hold can be written afterwards:
 * the generation moves first, so their completions are dropped on arrival. */
function dropOwnerData(): string[] {
  ownerGeneration += 1;
  cancelPendingDashboardWrite();
  for (const entry of entries.values()) entry.controller?.abort();
  entries.clear();
  lastShown.clear();
  return [...listeners.keys()].filter((key) => (listeners.get(key)?.size ?? 0) > 0);
}

/** Scopes the cached reads to the signed-in account. A switch aborts every
 *  request in flight, empties every cached read, and re-reads each identity a
 *  mounted consumer is still watching under the new account — so a page cannot
 *  keep rendering the last account's portfolio, and a late response from that
 *  account cannot be stored under this one's key. */
export function setDashboardOwner(userId: string | null): void {
  if (userId === owner) return;
  owner = userId;
  const activeKeys = dropOwnerData();
  if (!userId) {
    /* Signed out: every subscriber reads as loading/empty rather than as the
     * previous owner's portfolio. */
    for (const key of activeKeys) notify(key);
    return;
  }
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_PREFIX + userId) ?? "null");
    const data = readStoredDashboard(stored);
    if (data) lastShown.set("", data);
  } catch {
    // Unreadable storage only costs the head start; the request still loads the page.
  }
  for (const key of activeKeys) load(key === "" ? undefined : key);
}

/** Drops every in-memory dashboard read, aborts requests in flight, and removes
 *  persisted `localStorage` caches except for `keepOwner` (when provided).
 *  Signing out passes nothing (purges all keys); scoping to an incoming account
 *  passes that account's id so another account's persisted portfolio is wiped
 *  while the incoming account keeps its instant first paint. */
export function forgetDashboards(keepOwner?: string | null): void {
  owner = null;
  const activeKeys = dropOwnerData();
  const keepKey = keepOwner ? STORAGE_PREFIX + keepOwner : null;
  try {
    for (const key of Object.keys(localStorage))
      if (key.startsWith(STORAGE_PREFIX) && key !== keepKey) localStorage.removeItem(key);
  } catch {
    // Storage that cannot be listed cannot hold a dashboard either.
  }
  for (const key of activeKeys) notify(key);
}

/* Stores one owner's overview. The generation check is what makes a deferred
 * write safe: a request that started under another account returns before this
 * runs, so no payload is ever written under the wrong owner's key. */
function remember(symbol: string | undefined, data: InvestingDashboardData, ownerAtWrite: number) {
  if (ownerAtWrite !== ownerGeneration) return;
  lastShown.set(queryKey(symbol), data);
  if (!owner || symbol) return;
  scheduleDashboardWrite(owner, data);
}

function snapshotFor(symbol: string | undefined): DashboardState {
  return entryFor(symbol).state;
}

/** Reads one query identity's shared read model. Every consumer of the same
 * symbol subscribes to the same entry: two of them share one request and one
 * cached model. */
export function useDashboard(symbol?: string): DashboardState {
  const subscribe = useCallback(
    (listener: () => void) => subscribeToDashboard(symbol, listener),
    [symbol],
  );
  const getSnapshot = useCallback(() => snapshotFor(symbol), [symbol]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
