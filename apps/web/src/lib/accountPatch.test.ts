import { expect, test } from "vitest";
import type { Account } from "@lavega/core";
import { createAccountEditor, mergePatch, patchAccount } from "./accountPatch";

const acc = (key: string, over: Partial<Account> = {}): Account => ({
  key,
  iban: "",
  name: "Card",
  bank: "Bank",
  entity: "P",
  currency: "EUR",
  balance: null,
  ...over,
});

test("#369-7: two edits made before any re-render both survive", () => {
  const ref = { current: [acc("a"), acc("b")] };
  const first = patchAccount(ref, "a", { type: "Creditcard" });
  const second = patchAccount(ref, "a", { statedCardId: "ing-creditcard" });
  expect(first).toMatchObject({ type: "Creditcard" });
  expect(second).toMatchObject({ type: "Creditcard", statedCardId: "ing-creditcard" });
  expect(ref.current.find((x) => x.key === "a")).toEqual(second);
  expect(ref.current.find((x) => x.key === "b")).toEqual(acc("b"));
});

test("an unknown key changes nothing", () => {
  const ref = { current: [acc("a")] };
  expect(patchAccount(ref, "zzz", { type: "x" })).toBeNull();
  expect(ref.current).toEqual([acc("a")]);
});

test("#369-7: the state update merges only the patched fields into the current account", () => {
  const ref = { current: [acc("a")] };
  patchAccount(ref, "a", { type: "Creditcard" });
  const afterBalanceSave = [acc("a", { balance: 42 })];
  const next = mergePatch("a", { type: "Creditcard" })(afterBalanceSave);
  expect(next[0]).toMatchObject({ type: "Creditcard", balance: 42 });
});

const deferred = () => {
  let resolve!: () => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const rig = (accounts: Account[]) => {
  const ref = { current: accounts as readonly Account[] };
  let state = accounts;
  const writes: Account[] = [];
  const batchWrites: Account[][] = [];
  const pending: ReturnType<typeof deferred>[] = [];
  const removed: string[] = [];
  const pendingRemovals: ReturnType<typeof deferred>[] = [];
  const editor = createAccountEditor({
    ref,
    setState: (u) => {
      state = u(state);
    },
    put: (a) => {
      writes.push(...a);
      batchWrites.push(a);
      const d = deferred();
      pending.push(d);
      return d.promise;
    },
    remove: (key) => {
      removed.push(key);
      const d = deferred();
      pendingRemovals.push(d);
      return d.promise;
    },
  });
  return {
    editor,
    writes,
    batchWrites,
    pending,
    removed,
    pendingRemovals,
    state: () => state,
    ref,
  };
};
const tick = () => new Promise((r) => setTimeout(r, 0));

test("#369-7: two edits of different fields while the first write is pending: both in state and in the last write", async () => {
  const r = rig([acc("a")]);
  const first = r.editor.edit("a", { type: "Creditcard" }, { persist: true });
  const second = r.editor.edit("a", { statedCardId: "ing-creditcard" }, { persist: true });
  await tick();
  r.pending[0]!.resolve();
  await tick();
  r.pending[1]!.resolve();
  await Promise.all([first, second]);
  expect(r.state()[0]).toMatchObject({ type: "Creditcard", statedCardId: "ing-creditcard" });
  expect(r.writes.at(-1)).toMatchObject({ type: "Creditcard", statedCardId: "ing-creditcard" });
  expect(r.writes).toHaveLength(2);
});

test("#369-7: a balance edit pending while a type edit lands: neither is lost in state or storage", async () => {
  const r = rig([acc("a")]);
  const balance = r.editor.edit(
    "a",
    { balance: -250, balanceDate: "2026-11-25" },
    { persist: true },
  );
  const type = r.editor.edit("a", { type: "Creditcard" }, { persist: true });
  await tick();
  r.pending[0]!.resolve();
  await tick();
  r.pending[1]!.resolve();
  await Promise.all([balance, type]);
  expect(r.state()[0]).toMatchObject({ balance: -250, type: "Creditcard" });
  expect(r.writes.at(-1)).toMatchObject({ balance: -250, type: "Creditcard" });
});

test("#369-7: a failed write undoes only its own field and keeps a newer edit of the same field", async () => {
  const r = rig([acc("a", { statedCardId: "old" })]);
  const failing = r.editor.edit("a", { statedCardId: "x", type: "Creditcard" }, { persist: true });
  const failed = failing.catch((e: Error) => e.message);
  const newer = r.editor.edit("a", { statedCardId: "y" }, { persist: true });
  await tick();
  r.pending[0]!.reject(new Error("boom"));
  expect(await failed).toBe("boom");
  await tick();
  r.pending[1]!.resolve();
  await newer;
  expect(r.state()[0]).toMatchObject({ statedCardId: "y" });
  expect(r.state()[0]!.type).toBeUndefined();
  expect(r.writes.at(-1)).toMatchObject({ statedCardId: "y" });
});

test("#369-7: a failed write with no newer edit restores the old value", async () => {
  const r = rig([acc("a", { statedCardId: "old" })]);
  const p = r.editor.edit("a", { statedCardId: "x" }, { persist: true }).catch(() => "failed");
  await tick();
  r.pending[0]!.reject(new Error("boom"));
  expect(await p).toBe("failed");
  expect(r.state()[0]!.statedCardId).toBe("old");
  expect(r.ref.current[0]!.statedCardId).toBe("old");
});

test("#369-7: edits to two different accounts do not wait for each other", async () => {
  const r = rig([acc("a"), acc("b")]);
  void r.editor.edit("a", { type: "x" }, { persist: true });
  void r.editor.edit("b", { type: "y" }, { persist: true });
  await tick();
  expect(r.writes.map((w) => w.key).sort()).toEqual(["a", "b"]);
});

test("#369-7: the generic field change goes through the same path, without a write", async () => {
  const r = rig([acc("a")]);
  await r.editor.edit("a", { name: "Typing" });
  expect(r.state()[0]!.name).toBe("Typing");
  expect(r.ref.current[0]!.name).toBe("Typing");
  expect(r.writes).toHaveLength(0);
});

test("#369-7: two edits of one field that both fail end on the stored old value", async () => {
  const r = rig([acc("a", { type: "Old" })]);
  const one = r.editor.edit("a", { type: "X" }, { persist: true }).catch(() => "f1");
  const two = r.editor.edit("a", { type: "Y" }, { persist: true }).catch(() => "f2");
  await tick();
  r.pending[0]!.reject(new Error("boom"));
  await tick();
  r.pending[1]!.reject(new Error("boom"));
  expect([await one, await two]).toEqual(["f1", "f2"]);
  expect(r.state()[0]!.type).toBe("Old");
  expect(r.ref.current[0]!.type).toBe("Old");
});

test("#369-7: a queued edit of the same value as a failed one still writes it", async () => {
  const r = rig([acc("a", { type: "Old" })]);
  const one = r.editor.edit("a", { type: "C" }, { persist: true }).catch(() => "f1");
  const two = r.editor.edit("a", { type: "C" }, { persist: true });
  await tick();
  r.pending[0]!.reject(new Error("boom"));
  await one;
  await tick();
  r.pending[1]!.resolve();
  await two;
  expect(r.state()[0]!.type).toBe("C");
  expect(r.writes.at(-1)!.type).toBe("C");
});

test("#369-7: three edits, the middle write fails, the last succeeds: state and storage hold the last value", async () => {
  const r = rig([acc("a", { type: "Old" })]);
  const one = r.editor.edit("a", { type: "X" }, { persist: true });
  const two = r.editor.edit("a", { type: "Y" }, { persist: true }).catch(() => "f2");
  const three = r.editor.edit("a", { type: "Z" }, { persist: true });
  await tick();
  r.pending[0]!.resolve();
  await tick();
  r.pending[1]!.reject(new Error("boom"));
  await tick();
  r.pending[2]!.resolve();
  await Promise.all([one, two, three]);
  expect(r.state()[0]!.type).toBe("Z");
  expect(r.writes.at(-1)!.type).toBe("Z");
});

test("#369-7: a failed edit of field A does not disturb a pending edit of field B", async () => {
  const r = rig([acc("a", { type: "Old" })]);
  const a = r.editor.edit("a", { type: "X" }, { persist: true }).catch(() => "fa");
  const b = r.editor.edit("a", { statedCardId: "card" }, { persist: true });
  await tick();
  r.pending[0]!.reject(new Error("boom"));
  await a;
  expect(r.state()[0]).toMatchObject({ type: "Old", statedCardId: "card" });
  await tick();
  r.pending[1]!.resolve();
  await b;
  expect(r.writes.at(-1)).toMatchObject({ type: "Old", statedCardId: "card" });
});

test("#369-7: an edit for an account that is gone rejects", async () => {
  const r = rig([acc("a")]);
  await expect(r.editor.edit("zzz", { type: "x" }, { persist: true })).rejects.toThrow(/zzz/);
  const p = r.editor.edit("a", { type: "x" }, { persist: true });
  r.ref.current = [];
  await expect(p).rejects.toThrow(/a/);
  expect(r.writes).toHaveLength(0);
});

test("#387: prior write success does not snapshot unpersisted newer optimistic edits into persisted", async () => {
  const r = rig([acc("a", { type: "Old", statedCardId: "init" })]);
  const first = r.editor.edit("a", { type: "NewType" }, { persist: true });
  const second = r.editor
    .edit("a", { statedCardId: "optimistic" }, { persist: true })
    .catch((e: Error) => e.message);
  await tick();
  r.pending[0]!.resolve();
  await first;
  await tick();
  r.pending[1]!.reject(new Error("second-failed"));
  expect(await second).toBe("second-failed");
  expect(r.state()[0]!.type).toBe("NewType");
  expect(r.state()[0]!.statedCardId).toBe("init");
});

test("#379: state-only edit is not clobbered when an earlier persisted write of the same field rejects", async () => {
  const r = rig([acc("a", { name: "Old", type: "Betaal" })]);
  const persisted = r.editor
    .edit("a", { name: "Persisted", type: "Creditcard" }, { persist: true })
    .catch((e: Error) => e.message);
  await r.editor.edit("a", { name: "Typed" });
  await tick();
  r.pending[0]!.reject(new Error("disk-full"));
  expect(await persisted).toBe("disk-full");
  expect(r.state()[0]!.name).toBe("Typed");
  expect(r.ref.current[0]!.name).toBe("Typed");
  // The other field from the failed write still rolls back.
  expect(r.state()[0]!.type).toBe("Betaal");
  expect(r.ref.current[0]!.type).toBe("Betaal");
});

test("#379: blur flush edit(key, {}, { persist: true }) writes latest state-only edits serialized with concurrent persisted edits", async () => {
  const r = rig([acc("a", { name: "Old", balance: null })]);
  const bal = r.editor.edit("a", { balance: -120, balanceDate: "2026-11-28" }, { persist: true });
  await r.editor.edit("a", { name: "Renamed", renamed: true });
  const flush = r.editor.edit("a", {}, { persist: true });
  await tick();
  r.pending[0]!.resolve();
  await tick();
  r.pending[1]!.resolve();
  await Promise.all([bal, flush]);
  expect(r.state()[0]).toMatchObject({ name: "Renamed", renamed: true, balance: -120 });
  expect(r.writes.at(-1)).toMatchObject({ name: "Renamed", renamed: true, balance: -120 });
});

test("#379: replace synchronously updates ref and state and invalidates stale pre-replace rollbacks", async () => {
  const r = rig([acc("a", { type: "Old" })]);
  const stale = r.editor
    .edit("a", { type: "Stale" }, { persist: true })
    .catch((e: Error) => e.message);
  await tick();
  r.editor.replace([acc("a", { type: "Fresh" }), acc("b")]);
  expect(r.ref.current.map((x) => `${x.key}:${x.type}`)).toEqual(["a:Fresh", "b:undefined"]);
  expect(r.state().map((x) => `${x.key}:${x.type}`)).toEqual(["a:Fresh", "b:undefined"]);
  r.pending[0]!.reject(new Error("old-vault-failed"));
  expect(await stale).toBe("old-vault-failed");
  expect(r.state()[0]!.type).toBe("Fresh");
  expect(r.ref.current[0]!.type).toBe("Fresh");
});

test("#379: balance edit during in-flight upsertMany (sync/import) keeps both user edit and sync changes", async () => {
  const r = rig([
    acc("a", { bank: "OldBank", balance: null, type: "Betaal" }),
    acc("other", { balance: 10 }),
  ]);
  const sync = r.editor.upsertMany(
    [acc("a", { bank: "ING", balanceFetchedAt: "2026-11-28" }), acc("new-acc")],
    {
      merge: (cur, inc) => ({ ...cur, bank: inc.bank, balanceFetchedAt: inc.balanceFetchedAt }),
    },
  );
  await tick();
  // User edits balance while sync's put is still in flight.
  const balanceEdit = r.editor.edit(
    "a",
    { balance: -250, balanceDate: "2026-11-28" },
    { persist: true },
  );
  r.pending[0]!.resolve();
  await tick();
  r.pending[1]!.resolve();
  const res = await sync;
  await balanceEdit;
  expect(r.state().find((x) => x.key === "a")).toMatchObject({
    bank: "ING",
    balanceFetchedAt: "2026-11-28",
    balance: -250,
    balanceDate: "2026-11-28",
    type: "Betaal",
  });
  expect(r.state().find((x) => x.key === "other")).toMatchObject({ balance: 10 });
  expect(r.state().find((x) => x.key === "new-acc")).toBeDefined();
  expect(r.writes.at(-1)).toMatchObject({
    key: "a",
    bank: "ING",
    balanceFetchedAt: "2026-11-28",
    balance: -250,
    balanceDate: "2026-11-28",
  });
  expect(res.find((x) => x.key === "a")).toMatchObject({ bank: "ING", balance: -250 });
});

test("#379: balance edit started before upsertMany is seen by upsertMany and both survive", async () => {
  const r = rig([acc("a", { bank: "OldBank", balance: null })]);
  const balanceEdit = r.editor.edit(
    "a",
    { balance: -250, balanceDate: "2026-11-28" },
    { persist: true },
  );
  const sync = r.editor.upsertMany((cur) => ({
    upsert: cur.map((a) =>
      a.key === "a" ? { ...a, bank: "ING", balanceFetchedAt: "2026-11-28" } : a,
    ),
  }));
  await tick();
  r.pending[0]!.resolve();
  await tick();
  r.pending[1]!.resolve();
  await Promise.all([balanceEdit, sync]);
  expect(r.state()[0]).toMatchObject({
    bank: "ING",
    balanceFetchedAt: "2026-11-28",
    balance: -250,
    balanceDate: "2026-11-28",
  });
  expect(r.writes.at(-1)).toMatchObject({
    bank: "ING",
    balanceFetchedAt: "2026-11-28",
    balance: -250,
    balanceDate: "2026-11-28",
  });
});

test("#379: newer edit arriving while upsertMany is queued behind an earlier write wins over stale incoming field", async () => {
  const r = rig([acc("a", { bank: "OldBank", balance: 10 })]);
  const first = r.editor.edit("a", { type: "Creditcard" }, { persist: true });
  // Static incoming array carries stale balance: 10 alongside fresh bank: "ING".
  const sync = r.editor.upsertMany([acc("a", { bank: "ING", balance: 10 })]);
  // User edits balance after sync was queued but before sync runs.
  const newerBal = r.editor.edit("a", { balance: -500 }, { persist: true });
  await tick();
  r.pending[0]!.resolve();
  await tick();
  r.pending[1]!.resolve();
  await tick();
  r.pending[2]!.resolve();
  await Promise.all([first, sync, newerBal]);
  expect(r.state()[0]).toMatchObject({ type: "Creditcard", bank: "ING", balance: -500 });
  expect(r.writes.at(-1)).toMatchObject({ type: "Creditcard", bank: "ING", balance: -500 });
});

test("#379: failed upsertMany rolls back only its own fields and additions, keeping newer user edits", async () => {
  const r = rig([acc("a", { bank: "OldBank", balance: 10 })]);
  const sync = r.editor
    .upsertMany([acc("a", { bank: "ING", balance: 10 }), acc("new-acc")])
    .catch((e: Error) => e.message);
  await tick();
  const userEdit = r.editor.edit("a", { balance: -300 }, { persist: true });
  r.pending[0]!.reject(new Error("sync-failed"));
  expect(await sync).toBe("sync-failed");
  await tick();
  r.pending[1]!.resolve();
  await userEdit;
  expect(r.state().map((x) => x.key)).toEqual(["a"]);
  expect(r.state()[0]).toMatchObject({ bank: "OldBank", balance: -300 });
  expect(r.writes.at(-1)).toMatchObject({ bank: "OldBank", balance: -300 });
});

test("#379: upsertMany with plan removeKeys persists upserts then deletes removed accounts", async () => {
  const r = rig([acc("keep", { balance: 10 }), acc("dup", { balance: 20 })]);
  const p = r.editor.upsertMany((cur) => ({
    upsert: [
      {
        ...cur.find((a) => a.key === "keep")!,
        balance: 30,
      },
    ],
    removeKeys: ["dup"],
  }));
  await tick();
  expect(r.removed).toEqual([]);
  r.pending[0]!.resolve();
  await tick();
  expect(r.removed).toEqual(["dup"]);
  r.pendingRemovals[0]!.resolve();
  await p;
  expect(r.state().map((x) => x.key)).toEqual(["keep"]);
  expect(r.state()[0]!.balance).toBe(30);
});

test("#379: remove serializes after in-flight edit and prevents resurrection", async () => {
  const r = rig([acc("a", { type: "Old" }), acc("b", { type: "Keep" })]);
  const editing = r.editor.edit("a", { type: "New" }, { persist: true });
  const removing = r.editor.remove("a");
  const afterDelete = r.editor
    .edit("a", { type: "Ghost" }, { persist: true })
    .catch((e: Error) => e.message);
  // Concurrent edit to unrelated account b must survive.
  const otherEdit = r.editor.edit("b", { balance: 99 }, { persist: true });
  await tick();
  expect(r.removed).toEqual([]);
  r.pending[0]!.resolve(); // edit("a") finishes
  r.pending[1]!.resolve(); // edit("b") finishes
  await tick();
  expect(r.removed).toEqual(["a"]);
  r.pendingRemovals[0]!.resolve();
  await Promise.all([editing, removing, otherEdit]);
  expect(await afterDelete).toMatch(/a/);
  expect(r.state().map((x) => x.key)).toEqual(["b"]);
  expect(r.state()[0]!.balance).toBe(99);
});

test("#379: reconcile updates base from storage snapshot while preserving in-flight edits", async () => {
  const r = rig([acc("a", { bank: "Old", balance: 10 }), acc("b", { bank: "B1" })]);
  const inFlight = r.editor
    .edit("a", { balance: -400 }, { persist: true })
    .catch((e: Error) => e.message);
  await tick();
  // Storage snapshot reflects a partial write that changed bank on a and b.
  r.editor.reconcile([acc("a", { bank: "FromDisk", balance: 50 }), acc("b", { bank: "B2" })]);
  expect(r.state().find((x) => x.key === "a")).toMatchObject({ bank: "FromDisk", balance: -400 });
  expect(r.state().find((x) => x.key === "b")).toMatchObject({ bank: "B2" });
  // If the in-flight balance edit now rejects, it rolls back to the reconciled disk value (50).
  r.pending[0]!.reject(new Error("boom"));
  expect(await inFlight).toBe("boom");
  expect(r.state().find((x) => x.key === "a")).toMatchObject({ bank: "FromDisk", balance: 50 });
});
