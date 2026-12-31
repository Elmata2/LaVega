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

  it("notIncluded is on balances only when the view says so", async () => {
    const view = syntheticChatVault();
    expect((await run(view, "balances")).data.notIncluded).toBeUndefined();
    const note = "Imported files are not included.";
    expect((await run({ ...view, notIncluded: note }, "balances")).data.notIncluded).toBe(note);
  });
});
