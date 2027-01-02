import { describe, expect, it } from "vitest";
import { syntheticChatVault } from "./fixture.js";
import { createChatTools } from "./tools.js";
import type { VaultView } from "./view.js";

const run = async (view: VaultView, name: string, args: Record<string, unknown> = {}) =>
  (await createChatTools(view)
    .find((t) => t.name === name)!
    .handler(args)) as { coverage: { to: string } | null; data: any };

describe("view options for a second channel", () => {
  it("monthly_totals names the months it returns", async () => {
    const { data } = await run(syntheticChatVault(), "monthly_totals", { months: 2 });
    expect(data).toMatchObject({ firstMonth: "2026-10", lastMonth: "2026-11" });
  });

  it("dataTo extends the coverage past the last row; without it the last row ends it", async () => {
    const base = syntheticChatVault();
    const view = { ...base, txs: base.txs.filter((t) => t.date < "2026-11-10") };
    expect((await run(view, "balances")).coverage!.to < "2026-11-10").toBe(true);
    expect((await run({ ...view, dataTo: view.asOf }, "balances")).coverage!.to).toBe(view.asOf);
  });

  it("wholeWindowRead: coverage is the read window, not the rows of the account", async () => {
    const base = syntheticChatVault();
    const late = { ...base, txs: base.txs.filter((t) => t.date >= "2026-10-05") };
    const view = { ...late, dataFrom: "2026-08-21", dataTo: base.asOf };
    const coverage = async (v: VaultView) => (await run(v, "balances")).coverage;
    expect(await coverage(view)).toMatchObject({ from: "2026-10-05" });
    const read = { ...view, wholeWindowRead: true };
    expect(await coverage(read)).toEqual({ from: "2026-08-21", to: base.asOf });
    expect(await coverage({ ...read, txs: [] })).toEqual({ from: "2026-08-21", to: base.asOf });
  });

  it("notIncluded is on balances only when the view says so", async () => {
    const view = syntheticChatVault();
    expect((await run(view, "balances")).data.notIncluded).toBeUndefined();
    const note = "Imported files are not included.";
    expect((await run({ ...view, notIncluded: note }, "balances")).data.notIncluded).toBe(note);
  });

  it("a cut account narrows the coverage of every question it is part of, and no other", async () => {
    const base = syntheticChatVault();
    const [first, second] = base.accounts;
    const read = { ...base, dataFrom: "2026-08-21", dataTo: base.asOf, wholeWindowRead: true };
    const spend = (view: VaultView, from: string, to: string, account?: string) =>
      run(view, "spending_in_range", { from, to, ...(account ? { account } : {}) });

    const view = {
      ...read,
      cuts: [
        { accountKey: first!.key, from: "2026-10-01" },
        { accountKey: second!.key, from: "2026-11-01" },
      ],
    };
    const all = await spend(view, "2026-10-01", "2026-10-31");
    expect(all.coverage).toEqual({ from: "2026-11-01", to: base.asOf });
    expect(all.data).toEqual({ from: "2026-10-01", to: "2026-10-31", dataCovers: "none" });
    expect((await spend(view, "2026-10-01", "2026-11-18")).data.dataCovers).toBe("partial");
    expect((await spend(view, "2026-10-01", "2026-10-31", "a1")).data.dataCovers).toBe("full");
    expect(
      (await spend({ ...read, cuts: [view.cuts[1]!] }, "2026-09-01", "2026-09-30", "a1")).data
        .dataCovers,
    ).toBe("full");
  });

  it("a cut that misses recent payments ends the coverage, without the usual grace days", async () => {
    const base = syntheticChatVault();
    const read = { ...base, dataFrom: "2026-08-21", dataTo: base.asOf, wholeWindowRead: true };
    const accountKey = base.accounts[0]!.key;
    const view = { ...read, cuts: [{ accountKey, to: "2026-10-15" }] };
    const covers = async (v: VaultView, from: string, to: string) =>
      (await run(v, "spending_in_range", { from, to })).data.dataCovers;
    expect(await covers(view, "2026-10-01", "2026-10-15")).toBe("full");
    expect(await covers(view, "2026-10-01", "2026-10-16")).toBe("partial");
    expect(await covers(view, "2026-11-01", "2026-11-18")).toBe("none");
    for (const cuts of [
      [{ accountKey, unread: true }],
      [
        { accountKey, to: "2026-09-01" },
        { accountKey: base.accounts[1]!.key, from: "2026-10-01" },
      ],
    ])
      expect(await covers({ ...read, cuts }, "2026-08-21", "2026-11-18")).toBe("none");
  });
});

describe("a read of an earlier day saw only part of that day", () => {
  const base = syntheticChatVault();
  const DAY = "2026-11-10";
  const view: VaultView = {
    ...base,
    dataFrom: "2026-08-21",
    dataTo: "2026-11-09",
    partlyReadDay: DAY,
    wholeWindowRead: true,
    txs: [
      ...base.txs.filter((t) => t.date < DAY),
      { ...base.txs[0]!, id: "read-day", date: DAY, amount: -12.34, counterparty: "Bakker" },
    ],
  };
  const spend = async (from: string, to: string, v = view) =>
    (await run(v, "spending_in_range", { from, to })) as Awaited<ReturnType<typeof run>> & {
      partlyReadDay?: string;
    };

  it.each([
    ["the day before", "2026-11-09", "2026-11-09", "full"],
    ["the read day", DAY, DAY, "partial"],
    ["a range that ends on it", "2026-11-04", DAY, "partial"],
    ["a range that ends after it", "2026-11-04", "2026-11-12", "partial"],
    ["the day after", "2026-11-11", "2026-11-11", "none"],
  ])("%s is %s..%s: %s", async (_name, from, to, covers) => {
    expect((await spend(from, to)).data.dataCovers).toBe(covers);
  });

  it("names the payments of that day, and says which day it is", async () => {
    const result = await spend(DAY, DAY);
    expect(result.data.total.cents).toBe(1234);
    expect(result.partlyReadDay).toBe(DAY);
    expect(result.coverage!.to).toBe("2026-11-09");
    const rows = await run(view, "transactions", { from: DAY, to: DAY, sort: "date_desc" });
    expect(rows.data.matched).toBe(1);
  });

  it("a cut that ends earlier still wins", async () => {
    const cuts = [{ accountKey: base.accounts[0]!.key, to: "2026-10-15" }];
    expect((await spend(DAY, DAY, { ...view, cuts })).data.dataCovers).toBe("none");
  });
});
