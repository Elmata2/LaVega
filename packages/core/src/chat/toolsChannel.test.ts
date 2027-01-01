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
