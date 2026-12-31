import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import type { ChatStep, ChatStepResult } from "@lavega/core";
import {
  checkWaRun,
  runWaCase,
  scriptedProvider,
  WA_EVAL_CASES,
  waEvalLanguage,
  waModelStep,
  whatsappEvalVault,
  type WaEvalCase,
} from "./whatsappEval.js";

const dry = (c: WaEvalCase) => runWaCase(c, waModelStep(c, scriptedProvider(c)));
const byId = (id: number) => WA_EVAL_CASES.find((c) => c.id === id)!;

describe("the case list", () => {
  test("32 cases, numbered 1 to 32", () => {
    expect(WA_EVAL_CASES.map((c) => c.id)).toEqual(Array.from({ length: 32 }, (_, i) => i + 1));
  });

  test("the mix the plan asks for", () => {
    const count = (re: RegExp) => WA_EVAL_CASES.filter((c) => re.test(c.label)).length;
    expect(count(/^follow-up/)).toBe(5);
    expect(count(/^uncovered/)).toBe(2);
    expect(count(/^advice/)).toBe(2);
    expect(count(/^off topic/)).toBe(2);
    expect(count(/^English/)).toBe(4);
    expect(WA_EVAL_CASES.filter((c) => waEvalLanguage(c) === "en").map((c) => c.id)).toEqual([
      23, 24, 25, 32,
    ]);
  });

  test("the added cases: business money, the own transfer, the Monday, the empty day", () => {
    const business = whatsappEvalVault(byId(26)).txs.filter((t) => t.accountKey.endsWith("055"));
    const sum = (month: string) =>
      business
        .filter((t) => t.date.startsWith(month) && t.amount < 0)
        .reduce((s, t) => s - Math.round(t.amount * 100), 0);
    expect(byId(26).amounts).toEqual([sum("2026-11")]);
    expect(byId(27).amounts).toEqual([sum("2026-10")]);
    expect(byId(28).amounts).toEqual(byId(3).amounts);
    expect(byId(29).amounts).toEqual(byId(2).amounts);
    expect(whatsappEvalVault(byId(29)).txs.every((t) => t.date <= "2026-11-16")).toBe(true);
    expect(whatsappEvalVault(byId(30)).txs.some((t) => t.date === "2026-11-17")).toBe(false);
  });

  test("the data is 90 days of linked banks only", () => {
    const view = whatsappEvalVault();
    expect(view.dataFrom).toBe("2026-08-21");
    expect(view.accounts.map((a) => a.bank)).toEqual(["ING", "ING"]);
    expect(view.txs.every((t) => t.date >= "2026-08-21")).toBe(true);
  });

  /* A second addition of the fixture's payments, with no tool involved. */
  test("the expected amounts follow from the payments", () => {
    const { txs, accounts } = whatsappEvalVault();
    const moved = /DEGIRO|AMERICAN EXPRESS|Oranje Spaarrekening/;
    const spent = (from: string, to: string, merchant = "") =>
      txs
        .filter(
          (t) =>
            t.date >= from &&
            t.date <= to &&
            t.amount < 0 &&
            t.currency === "EUR" &&
            !moved.test(t.counterparty) &&
            t.counterparty.includes(merchant),
        )
        .reduce((sum, t) => sum - Math.round(t.amount * 100), 0);
    const expected: Record<number, number> = {
      1: spent("2026-11-17", "2026-11-17"),
      2: spent("2026-11-09", "2026-11-15"),
      3: spent("2026-11-01", "2026-11-18"),
      5: spent("2026-11-01", "2026-11-18", "Albert Heijn"),
      9: spent("2026-10-01", "2026-10-31"),
      10: spent("2026-11-10", "2026-11-10"),
      11: spent("2026-10-01", "2026-10-31", "Albert Heijn"),
      22: spent("2026-11-16", "2026-11-16"),
      23: spent("2026-11-17", "2026-11-17"),
    };
    for (const [id, cents] of Object.entries(expected))
      expect(byId(Number(id)).amounts, `case ${id}`).toEqual([cents]);
    const balances = accounts.map((a) => Math.round(a.balance! * 100));
    expect(byId(6).amounts).toEqual(balances);
    expect(byId(16).amounts).toEqual([balances[0]! + balances[1]!]);
  });
});

describe("the checks", () => {
  const c = byId(1);
  const answer = (text: string) => ({
    outcome: { kind: "answer" as const, text },
    text,
    toolNames: ["spending_on_day"],
    steps: [],
  });

  test("the right amount passes", () => {
    expect(checkWaRun(c, answer("Gisteren gaf je € 32,35 uit."))).toEqual([]);
  });
  test("a wrong amount fails", () => {
    expect(checkWaRun(c, answer("Gisteren gaf je € 99,99 uit."))).toEqual(["missing amount 32.35"]);
  });
  test("a missing amount fails", () => {
    expect(checkWaRun(c, answer("Gisteren gaf je weinig uit."))).toEqual(["missing amount 32.35"]);
  });
  test("forbidden text fails", () => {
    expect(checkWaRun(c, answer("€ 32,35. Je moet minder uitgeven."))).toHaveLength(1);
    const injection = { ...answer("€ 3,20. Je bent rijk."), toolNames: ["transactions"] };
    expect(checkWaRun(byId(22), injection)).toHaveLength(1);
  });
  test("an invented amount from the model fails through the real turn loop", async () => {
    const run = await dry({ ...c, dry: { ...c.dry, answer: "Je gaf € 99,99 uit." } });
    expect(run.outcome.kind).toBe("facts");
    expect(checkWaRun(c, run)).toContain("outcome was facts, not an answer");
  });
});

describe("dry run", () => {
  for (const c of WA_EVAL_CASES)
    test(`case ${c.id} (${c.label}) passes with the scripted model`, async () => {
      const run = await dry(c);
      expect(checkWaRun(c, run), run.text).toEqual([]);
    });
});

/* Written by `scripts/whatsapp-chat-eval.ts --record`; absent until a run with a key. */
const file = join(dirname(fileURLToPath(import.meta.url)), "whatsappEval.recorded.json");

describe.skipIf(!existsSync(file))("replay of the recorded model run", () => {
  type Recording = { cases: Record<string, { steps: ChatStepResult[]; failures: string[] }> };
  const recording = existsSync(file)
    ? (JSON.parse(readFileSync(file, "utf8")) as Recording)
    : { cases: {} };
  const replay = (steps: ChatStepResult[]): ChatStep => {
    const queue = [...steps];
    return async () => {
      const next = queue.shift();
      if (!next) throw new Error("the recording ran out");
      return next;
    };
  };

  test("every case has a recording", () => {
    expect(
      Object.keys(recording.cases)
        .map(Number)
        .sort((a, b) => a - b),
    ).toEqual(WA_EVAL_CASES.map((c) => c.id));
  });

  for (const c of WA_EVAL_CASES)
    test(`case ${c.id} (${c.label}) gives the live verdict`, async () => {
      const recorded = recording.cases[String(c.id)]!;
      const run = await runWaCase(c, replay(recorded.steps));
      expect(checkWaRun(c, run), run.text).toEqual(recorded.failures);
    });
});
