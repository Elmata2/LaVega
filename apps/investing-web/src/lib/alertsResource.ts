import { useCallback, useSyncExternalStore } from "react";

/* The alert ids this owner has dismissed. Dismissal is a presentation choice,
 * not portfolio data: it lives in localStorage per signed-in account, exactly
 * like the dashboard and layout caches, and no server row is written. */
const STORAGE_PREFIX = "lavega.investing.dismissedAlerts.";

let owner: string | null = null;
let dismissed: ReadonlySet<string> = new Set<string>();
const listeners = new Set<() => void>();

function storageKey(userId: string): string {
  return STORAGE_PREFIX + userId;
}

function readDismissed(userId: string | null): ReadonlySet<string> {
  if (!userId) return new Set<string>();
  try {
    const raw = localStorage.getItem(storageKey(userId));
    if (!raw) return new Set<string>();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set<string>();
    return new Set(parsed.filter((value): value is string => typeof value === "string"));
  } catch {
    // Unreadable storage costs the dismissals, never the page.
    return new Set<string>();
  }
}

function persist(userId: string, ids: ReadonlySet<string>): void {
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify([...ids]));
  } catch {
    // Full or disabled storage: the in-memory choice still applies this session.
  }
}

function publish(): void {
  for (const listener of listeners) listener();
}

/** Scopes dismissals to the signed-in account. Called once the session
 *  resolves, so another account never inherits this one's hidden alerts. */
export function setAlertsOwner(userId: string | null): void {
  if (userId === owner) return;
  owner = userId;
  dismissed = readDismissed(userId);
  publish();
}

export function dismissAlert(id: string): void {
  if (!owner || !id || dismissed.has(id)) return;
  const next = new Set(dismissed);
  next.add(id);
  dismissed = next;
  persist(owner, next);
  publish();
}

export function clearDismissedAlerts(): void {
  dismissed = new Set<string>();
  if (owner) persist(owner, dismissed);
  publish();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): ReadonlySet<string> {
  return dismissed;
}

/** The dismissed ids for the current owner. A dismiss re-renders every strip
 *  that reads this, so one strip cannot keep showing an alert another hid. */
export function useDismissedAlerts(): ReadonlySet<string> {
  const get = useCallback(() => getSnapshot(), []);
  return useSyncExternalStore(subscribe, get, get);
}
