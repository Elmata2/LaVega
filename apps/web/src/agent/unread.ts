import { useCallback, useEffect, useState } from "react";
import type { FeedStore } from "./feedStore.js";

/* Unread count for the Meldingen nav item. There is no read state on the
 * server, so the browser keeps one: the createdAt of the newest message the user
 * had on screen when they opened Meldingen (`lavega.meldingen.seen.<account>`).
 * Unread = feed messages created after it. No stored mark yet: those of the last 7 days. The
 * count comes from the first page of the shared feed store, so there is no extra
 * request and no polling. */

const KEY_PREFIX = "lavega.meldingen.seen.";

export function seenKey(accountId: string): string {
  return `${KEY_PREFIX}${accountId}`;
}

export function readSeen(accountId: string): string | null {
  try {
    return window.localStorage.getItem(seenKey(accountId));
  } catch {
    return null;
  }
}

export function writeSeen(accountId: string, createdAt: string): void {
  try {
    window.localStorage.setItem(seenKey(accountId), createdAt);
  } catch {
    /* Storage blocked: the count then resets on reload. */
  }
}

/** First visit, no mark yet: only messages from the last week count. */
export const FIRST_VISIT_DAYS = 7;

/** ISO timestamps from the server compare as strings. */
export function countUnread(
  createdAts: readonly string[],
  seen: string | null,
  nowMs: number = Date.now(),
): number {
  const since = seen ?? new Date(nowMs - FIRST_VISIT_DAYS * 86_400_000).toISOString();
  return createdAts.filter((at) => at > since).length;
}

export function newestOf(createdAts: readonly string[]): string | null {
  return createdAts.reduce<string | null>((max, at) => (max === null || at > max ? at : max), null);
}

/** Badge text: a number up to 9, then "9+". */
export function badgeText(count: number): string {
  return count > 9 ? "9+" : String(count);
}

export function useUnreadMeldingen(i: {
  store: FeedStore | null;
  accountId: string | null;
  /** The daily message is on; off or unknown means nothing to count. */
  enabled: boolean;
  /** The Meldingen view is open: what is on screen counts as seen. */
  viewing: boolean;
}): number {
  const { store, accountId, enabled, viewing } = i;
  const active = store !== null && accountId !== null && enabled;
  const [loaded, setLoaded] = useState<{ accountId: string; createdAts: string[] } | null>(null);
  const [seenState, setSeenState] = useState<{ accountId: string; seen: string | null } | null>(
    null,
  );

  const load = useCallback(async () => {
    if (!store || accountId === null) return;
    try {
      const res = await store.firstPage();
      setLoaded({
        accountId,
        createdAts: res.kind === "ok" ? res.events.map((e) => e.createdAt) : [],
      });
    } catch {
      setLoaded({ accountId, createdAts: [] });
    }
  }, [store, accountId]);

  useEffect(() => {
    if (!active || !store) return;
    void Promise.resolve().then(load);
    return store.subscribe(() => void load());
  }, [active, store, load]);

  const createdAts = active && loaded?.accountId === accountId ? loaded.createdAts : [];
  const seen =
    accountId === null
      ? null
      : seenState?.accountId === accountId
        ? seenState.seen
        : readSeen(accountId);

  const newest = newestOf(createdAts);
  useEffect(() => {
    if (!viewing || accountId === null || newest === null) return;
    if (seen !== null && seen >= newest) return;
    writeSeen(accountId, newest);
    void Promise.resolve().then(() => setSeenState({ accountId, seen: newest }));
  }, [viewing, accountId, newest, seen]);

  return active ? countUnread(createdAts, seen) : 0;
}
