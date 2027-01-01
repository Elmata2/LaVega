import { describe, expect, it } from "vitest";
import { syntheticChatVault } from "./fixture.js";
import { createChatTools, runChatTool } from "./tools.js";

const RANGE = { from: "2026-11-01", to: "2026-11-18" };
const run = (account: string, scope: string | undefined, accountScopeWords = true) =>
  runChatTool(
    createChatTools({ ...syntheticChatVault(), scope }, { accountScopeWords }),
    "spending_in_range",
    { ...RANGE, account },
  );
const plain = async (scope: string | undefined) =>
  (
    await runChatTool(
      createChatTools({ ...syntheticChatVault(), scope }),
      "spending_in_range",
      RANGE,
    )
  ).content;

describe("a scope word as the account", () => {
  it.each([
    ["zakelijk", "zakelijk"],
    ["Business", "zakelijk"],
    ["persoonlijk", "persoonlijk"],
    ["prive", "persoonlijk"],
    ["privé", "persoonlijk"],
    ["personal", "persoonlijk"],
    ["personal", undefined],
    ["alle", "zakelijk"],
    ["all", "persoonlijk"],
  ])("%s with scope %s is no account filter", async (word, scope) => {
    const r = await run(word, scope);
    expect(r).toMatchObject({ ok: true, content: await plain(scope) });
  });

  it.each([
    ["zakelijk", "persoonlijk"],
    ["zakelijk", undefined],
    ["privé", "zakelijk"],
  ])("%s with scope %s says what to do", async (word, scope) => {
    const r = await run(word, scope);
    expect(r.ok).toBe(false);
    expect((r.result as { hint: string }).hint).toMatch(/already limited.*Leave `account` out/s);
  });

  it("stays an unknown account without the option", async () => {
    expect((await run("zakelijk", "zakelijk", false)).ok).toBe(false);
  });
});
