/* A single-flight writer for whole-document saves.
 *
 * The server endpoints that matter here replace a whole document with one PUT
 * (the account-wrapper map, the disposal-label list). Two edits made before the
 * first PUT comes back must therefore not each be built from the same stale
 * base and sent in parallel: the loser would erase the winner on the server.
 * This writer takes the newest desired document and sends it once the previous
 * PUT has settled, coalescing any number of edits made in between into a single
 * next write — the last edit always wins, and it wins on top of the earlier
 * ones. */

export type LatestWriter<T> = {
  /** Records `value` as the newest desired document and returns whether the
   *  server ended up holding it. Concurrent calls share one chain. */
  write: (value: T) => Promise<boolean>;
  /** The document the server is known to hold (the seed until a save lands). */
  confirmed: () => T | null;
  /** Establishes the baseline read from the server, before any edit. */
  seed: (value: T) => void;
  /** Whether a save is on the wire right now. */
  pending: () => boolean;
};

export function createLatestWriter<T>(
  save: (value: T) => Promise<boolean>,
  initial?: T,
): LatestWriter<T> {
  let confirmed: T | null = initial ?? null;
  let desired: T | null = null;
  let flight: Promise<boolean> | null = null;

  /** Sends the newest desired document, then again if a newer one arrived while
   *  the last PUT was outstanding. A rejected save drops the unsaved edit: the
   *  caller reports the failure and the next edit is built on what the server
   *  actually holds, not on a value it refused. */
  const drain = async (): Promise<boolean> => {
    while (desired !== null && desired !== confirmed) {
      const value = desired;
      let ok = false;
      try {
        ok = await save(value);
      } catch {
        ok = false;
      }
      if (!ok) {
        desired = confirmed;
        return false;
      }
      confirmed = value;
    }
    return true;
  };

  const start = (): Promise<boolean> => {
    if (flight) return flight;
    const running = drain().finally(() => {
      if (flight === running) flight = null;
      /* A write that arrived after `drain` last looked still has to go out. */
      if (desired !== null && desired !== confirmed) void start();
    });
    flight = running;
    return running;
  };

  return {
    write(value) {
      desired = value;
      const running = start();
      return (async () => {
        if (!(await running)) return false;
        /* Await the follow-up flights this write was folded into. */
        while (flight && !(await flight)) return false;
        return true;
      })();
    },
    confirmed: () => confirmed,
    seed(value) {
      if (desired === null && flight === null) confirmed = value;
    },
    pending: () => flight !== null,
  };
}
