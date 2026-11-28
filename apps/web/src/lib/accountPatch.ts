import type { Account } from "@lavega/core";

/** Applies `patch` to one account in the latest list (the ref), not in the list a
 *  render closed over, so two edits in the same moment compose instead of the second
 *  overwriting the first. Returns the changed account, or null for an unknown key. */
export function patchAccount(
  ref: { current: readonly Account[] },
  key: string,
  patch: Partial<Account>,
): Account | null {
  const prev = ref.current.find((a) => a.key === key);
  if (prev === undefined) return null;
  const changed = { ...prev, ...patch };
  ref.current = ref.current.map((a) => (a.key === key ? changed : a));
  return changed;
}

/** The state updater for a patch: merges into the account as it is now, so a field
 *  saved by another path that has not rendered yet is kept. */
export const mergePatch =
  (key: string, patch: Partial<Account>) =>
  (cur: Account[]): Account[] =>
    cur.map((a) => (a.key === key ? { ...a, ...patch } : a));

export type AccountEditorStore = {
  /** The latest account list. The editor reads and writes it synchronously. */
  ref: { current: readonly Account[] };
  /** React state, set through a merging updater. */
  setState(update: (cur: Account[]) => Account[]): void;
  put(accounts: Account[]): Promise<void>;
  /** Optional delete hook for `remove(key)` and `upsertMany` `removeKeys`. */
  remove?(key: string): Promise<void>;
};

export type UpsertPlanResult = {
  upsert: readonly Account[];
  removeKeys?: readonly string[];
};

export type UpsertPlan = readonly Account[] | ((current: readonly Account[]) => UpsertPlanResult);

export type UpsertManyOptions = {
  merge?: (current: Account, incoming: Account) => Account;
  persist?: boolean;
  deleteAccount?: (key: string) => Promise<void>;
};

type Books = {
  /** Last value known to be in storage, per field that has a pending write. */
  persisted: Record<string, unknown>;
  /** The newest edit that set each field. */
  latest: Record<string, number>;
  pending: number;
};

/** The one path for account writes. Every edit, bulk upsert/sync, delete,
 *  reconcile, and full-list replacement goes through here so `store.ref.current`
 *  and React state stay synchronously aligned and concurrent writes serialize per
 *  account key. A failed write puts a field back to what storage holds, but only
 *  if no newer edit (persisted or state-only) set that field since. Errors are
 *  rethrown. */
export function createAccountEditor(store: AccountEditorStore) {
  const chains = new Map<string, Promise<unknown>>();
  const books = new Map<string, Books>();
  let batchChain: Promise<unknown> = Promise.resolve();
  let counter = 0;
  let generation = 0;
  const find = (key: string) => store.ref.current.find((a) => a.key === key);
  const gone = (key: string) => new Error(`Account ${key} no longer exists`);

  function getOrCreateBook(key: string): Books {
    let b = books.get(key);
    if (b === undefined) {
      b = { persisted: {}, latest: {}, pending: 0 };
      books.set(key, b);
    }
    return b;
  }

  function replace(accounts: readonly Account[]): void {
    generation++;
    books.clear();
    chains.clear();
    batchChain = Promise.resolve();
    const copy = [...accounts];
    store.ref.current = copy;
    store.setState(() => copy);
  }

  function reconcile(snapshot: readonly Account[]): void {
    const merged = snapshot.map((s) => {
      const book = books.get(s.key);
      if (book === undefined || book.pending === 0) return s;
      const cur = find(s.key);
      if (cur === undefined) return s;
      const next: Account = { ...s };
      for (const f of Object.keys(book.latest) as (keyof Account)[]) {
        book.persisted[f] = s[f];
        (next as Record<string, unknown>)[f] = cur[f];
      }
      return next;
    });
    store.ref.current = merged;
    store.setState(() => merged);
  }

  async function edit(
    key: string,
    patch: Partial<Account>,
    opts: { persist?: boolean } = {},
  ): Promise<void> {
    const prev = find(key);
    if (prev === undefined) {
      if (opts.persist === true) throw gone(key);
      return;
    }
    const fields = Object.keys(patch) as (keyof Account)[];
    const id = ++counter;
    const gen = generation;
    let b: Books | undefined;
    if (opts.persist === true) {
      b = getOrCreateBook(key);
      for (const f of fields) {
        if (!(f in b.persisted)) b.persisted[f] = prev[f];
        b.latest[f] = id;
      }
      b.pending++;
    } else {
      const active = books.get(key);
      if (active !== undefined) {
        for (const f of fields) active.latest[f] = id;
      }
    }
    if (fields.length > 0) {
      patchAccount(store.ref, key, patch);
      store.setState(mergePatch(key, patch));
    }
    if (b === undefined) return;
    const book = b;
    const run = async () => {
      if (gen !== generation) return;
      const current = find(key);
      if (current === undefined) throw gone(key);
      try {
        await store.put([current]);
        if (gen === generation) {
          for (const f of fields) book.persisted[f] = patch[f];
        }
      } catch (e) {
        if (gen === generation) {
          const undo: Partial<Account> = {};
          for (const f of fields)
            if (book.latest[f] === id) (undo as Record<string, unknown>)[f] = book.persisted[f];
          if (Object.keys(undo).length > 0 && find(key) !== undefined) {
            patchAccount(store.ref, key, undo);
            store.setState(mergePatch(key, undo));
          }
        }
        throw e;
      }
    };
    const task = (chains.get(key) ?? Promise.resolve()).catch(() => {}).then(run);
    chains.set(key, task);
    try {
      await task;
    } finally {
      if (gen === generation && --book.pending === 0) {
        books.delete(key);
        if (chains.get(key) === task) chains.delete(key);
      }
    }
  }

  async function upsertMany(plan: UpsertPlan, opts: UpsertManyOptions = {}): Promise<Account[]> {
    const persist = opts.persist !== false;
    const merge = opts.merge ?? ((cur: Account, inc: Account): Account => ({ ...cur, ...inc }));
    const deleteFn = opts.deleteAccount ?? store.remove;
    const startId = ++counter;
    const gen = generation;

    const isFn = typeof plan === "function";
    const keyBooks = new Map<string, Books>();
    const prevChains: Promise<unknown>[] = [];

    let staticDeduped: Map<string, Account> | undefined;
    if (!isFn) {
      if (plan.length === 0) return [];
      staticDeduped = new Map<string, Account>();
      for (const inc of plan) {
        const prev = staticDeduped.get(inc.key);
        staticDeduped.set(inc.key, prev === undefined ? inc : merge(prev, inc));
      }
      if (persist) {
        for (const k of staticDeduped.keys()) {
          const b = getOrCreateBook(k);
          b.pending++;
          keyBooks.set(k, b);
          const prev = chains.get(k);
          if (prev !== undefined) prevChains.push(prev.catch(() => {}));
        }
      }
    } else if (persist) {
      prevChains.push(batchChain.catch(() => {}));
      for (const prev of chains.values()) prevChains.push(prev.catch(() => {}));
    }

    let taskRef!: Promise<Account[]>;
    const run = async (): Promise<Account[]> => {
      if (gen !== generation) return [];
      const resolved: UpsertPlanResult = isFn ? plan(store.ref.current) : { upsert: plan };
      const deduped = staticDeduped ?? new Map<string, Account>();
      if (staticDeduped === undefined) {
        for (const inc of resolved.upsert) {
          const prev = deduped.get(inc.key);
          deduped.set(inc.key, prev === undefined ? inc : merge(prev, inc));
        }
      }
      const keys = [...deduped.keys()];
      const removeKeys = resolved.removeKeys ?? [];
      if (keys.length === 0 && removeKeys.length === 0) return [];

      // For function plans, register books and chain entries now (before any await)
      // so edits arriving while `store.put` / `deleteFn` are in flight serialize
      // behind this batch and are preserved on rollback.
      if (isFn && persist) {
        for (const k of keys) {
          if (!keyBooks.has(k)) {
            const b = getOrCreateBook(k);
            b.pending++;
            keyBooks.set(k, b);
          }
          chains.set(k, taskRef);
        }
        for (const rk of removeKeys) chains.set(rk, taskRef);
      }

      const patches = new Map<string, Partial<Account>>();
      const additions: Account[] = [];
      const addedKeys = new Set<string>();
      const toWrite: Account[] = [];

      for (const k of keys) {
        const inc = deduped.get(k)!;
        const current = find(k);
        const book = persist ? keyBooks.get(k) : books.get(k);
        if (current === undefined) {
          additions.push(inc);
          addedKeys.add(k);
          toWrite.push(inc);
        } else {
          const candidate = merge(current, inc);
          const merged: Account = { ...candidate };
          const patch: Partial<Account> = {};
          const allFields = new Set([
            ...(Object.keys(current) as (keyof Account)[]),
            ...(Object.keys(candidate) as (keyof Account)[]),
          ]);
          for (const f of allFields) {
            if (Object.is(candidate[f], current[f])) continue;
            if (book !== undefined && (book.latest[f] ?? 0) > startId) {
              // A newer user edit touched this field since upsertMany started; keep it.
              (merged as Record<string, unknown>)[f] = current[f];
              continue;
            }
            if (book !== undefined) {
              if (persist && !(f in book.persisted)) book.persisted[f] = current[f];
              book.latest[f] = startId;
            }
            (patch as Record<string, unknown>)[f] = candidate[f];
          }
          if (Object.keys(patch).length > 0) patches.set(k, patch);
          toWrite.push(merged);
        }
      }

      if (patches.size > 0 || additions.length > 0) {
        const applyList = (cur: readonly Account[]): Account[] => {
          const existingKeys = new Set(cur.map((a) => a.key));
          const next = cur.map((a) => {
            const p = patches.get(a.key);
            return p !== undefined ? { ...a, ...p } : a;
          });
          for (const added of additions) {
            if (!existingKeys.has(added.key)) next.push(added);
          }
          return next;
        };
        store.ref.current = applyList(store.ref.current);
        store.setState((cur) => applyList(cur));
      }

      if (!persist) {
        if (removeKeys.length > 0) {
          const removeSet = new Set(removeKeys);
          store.ref.current = store.ref.current.filter((a) => !removeSet.has(a.key));
          store.setState((cur) => cur.filter((a) => !removeSet.has(a.key)));
        }
        return toWrite.map((w) => find(w.key) ?? w);
      }

      let putDone = false;
      try {
        if (toWrite.length > 0) await store.put(toWrite);
        putDone = true;
        if (gen === generation) {
          for (const [k, patch] of patches) {
            const book = keyBooks.get(k);
            if (book === undefined) continue;
            for (const f of Object.keys(patch) as (keyof Account)[]) {
              book.persisted[f] = patch[f];
            }
          }
        }
        if (removeKeys.length > 0) {
          for (const rk of removeKeys) {
            if (gen !== generation) return [];
            if (deleteFn !== undefined) await deleteFn(rk);
            if (gen !== generation) return [];
            store.ref.current = store.ref.current.filter((a) => a.key !== rk);
            store.setState((cur) => cur.filter((a) => a.key !== rk));
            books.delete(rk);
          }
        }
        return toWrite.map((w) => find(w.key) ?? w);
      } catch (e) {
        if (gen === generation && !putDone) {
          const undos = new Map<string, Partial<Account>>();
          for (const [k, patch] of patches) {
            const book = keyBooks.get(k);
            if (book === undefined) continue;
            const undo: Partial<Account> = {};
            for (const f of Object.keys(patch) as (keyof Account)[]) {
              if (book.latest[f] === startId) {
                (undo as Record<string, unknown>)[f] = book.persisted[f];
              }
            }
            if (Object.keys(undo).length > 0) undos.set(k, undo);
          }
          if (undos.size > 0 || addedKeys.size > 0) {
            const revertList = (cur: readonly Account[]): Account[] =>
              cur
                .filter((a) => !addedKeys.has(a.key))
                .map((a) => {
                  const u = undos.get(a.key);
                  return u !== undefined ? { ...a, ...u } : a;
                });
            store.ref.current = revertList(store.ref.current);
            store.setState((cur) => revertList(cur));
          }
        }
        throw e;
      }
    };

    if (!persist) return run();

    const task = (prevChains.length > 0 ? Promise.all(prevChains) : Promise.resolve()).then(run);
    taskRef = task;
    if (isFn) batchChain = task.catch(() => {});
    if (staticDeduped !== undefined) {
      for (const k of staticDeduped.keys()) chains.set(k, task);
    }
    try {
      return await task;
    } finally {
      if (gen === generation) {
        for (const [k, book] of keyBooks) {
          if (--book.pending === 0) {
            books.delete(k);
            if (chains.get(k) === task) chains.delete(k);
          }
        }
        for (const [k, c] of chains) {
          if (c === task) chains.delete(k);
        }
      }
    }
  }

  async function remove(key: string, deleteAccount?: () => Promise<void>): Promise<void> {
    const gen = generation;
    const del = deleteAccount ?? (store.remove ? () => store.remove!(key) : undefined);
    const run = async () => {
      if (gen !== generation) return;
      if (del !== undefined) await del();
      if (gen !== generation) return;
      store.ref.current = store.ref.current.filter((a) => a.key !== key);
      store.setState((cur) => cur.filter((a) => a.key !== key));
      books.delete(key);
    };
    const task = (chains.get(key) ?? Promise.resolve()).catch(() => {}).then(run);
    chains.set(key, task);
    try {
      await task;
    } finally {
      if (gen === generation && chains.get(key) === task) chains.delete(key);
    }
  }

  return { edit, replace, upsertMany, remove, reconcile };
}

export type AccountEditor = ReturnType<typeof createAccountEditor>;
