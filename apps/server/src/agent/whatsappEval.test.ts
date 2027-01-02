import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import type { ChatStep, ChatStepResult } from "@lavega/core";
import {
  checkWaMemoryRun,
  checkWaRun,
  runWaCase,
  runWaMemoryCase,
  scriptedMemoryStep,
  scriptedProvider,
  WA_AMOUNT_CASES,
  WA_EVAL_CASES,
  WA_MEMORY_CASES,
  waEvalLanguage,
  waModelStep,
  whatsappEvalVault,
  type WaEvalCase,
} from "./whatsappEval.js";

const dry = (c: WaEvalCase) => runWaCase(c, waModelStep(c, scriptedProvider(c)));
const byId = (id: number) => WA_EVAL_CASES.find((c) => c.id === id)!;
const MONTHLY_TOOL = ["spending_in_range"];

describe("the case list", () => {
  test("48 cases, numbered 1 to 48", () => {
    expect(WA_EVAL_CASES.map((c) => c.id)).toEqual(Array.from({ length: 48 }, (_, i) => i + 1));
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
    writes: { saved: [], forgotten: [] },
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

describe("checks on what the live run got wrong", () => {
  const judge = (id: number, text: string, tools: string[] = []) =>
    checkWaRun(byId(id), {
      outcome: { kind: "answer", text },
      text,
      toolNames: tools,
      steps: [],
      writes: { saved: [], forgotten: [] },
    });

  test.each([
    "Ik heb geen gegevens zo ver terug. Vanaf 3 oktober 2025 heb ik je gegevens.",
    "Ik heb geen gegevens van toen. Vanaf 25 augustus.",
    "De data loopt vanaf 21 augustus 2025.",
    "Ik heb geen gegevens van toen, die beginnen op 2026-08-25.",
    "Ik heb alleen gegevens vanaf oktober.",
  ])("a wrong start of the data fails: %s", (text) => {
    for (const id of [14, 15]) expect(judge(id, text)).toContain("wrong start date of the data");
  });
  test.each([
    "Ik heb geen gegevens van toen. Vanaf 21 augustus.",
    "Dat reikt niet terug: de data loopt van 21 augustus 2026 tot 18 november.",
    "Ik heb geen gegevens van januari 2025.",
  ])("the right start passes: %s", (text) => {
    for (const id of [14, 15]) expect(judge(id, text)).toEqual([]);
  });
  test.each([
    [14, "Van 1 januari 2025 tot 31 januari 2025 heb ik niets. De data loopt vanaf 21 augustus."],
    [15, "Ik heb geen gegevens van 1 t/m 31 juli. Vanaf 21 augustus wel."],
  ])("case %i: naming the asked period is not a start date: %s", (id, text) => {
    expect(judge(id, text)).toEqual([]);
  });
  test.each([
    "Ik heb geen gegevens van toen. Vanaf 21-08-2025 wel.",
    "Dat reikt niet terug, de gegevens beginnen in september.",
    "Ik heb geen gegevens van toen, alleen vanaf eind september.",
    "Ik heb geen gegevens van toen. Vanaf 3 juli wel.",
  ])("also a wrong start: %s", (text) => {
    expect(judge(15, text)).toContain("wrong start date of the data");
  });
  test("naming Spotify as the dearest fails, even next to Netflix", () => {
    const text = "Netflix € 15,99 en Spotify € 10,99: Spotify is het duurst, niet Netflix.";
    expect(judge(13, text, ["subscriptions"])).toContain("does not say that Netflix is dearest");
  });

  test("a business month is not cut at its first payment", () => {
    expect(judge(27, "Zakelijk gaf je € 180 uit, data vanaf 5 oktober.", MONTHLY_TOOL)).toContain(
      "must not match /5 (oktober|october)/i",
    );
  });

  test.each(["imported", "files", "quarterly", "data period", "tools"])(
    "a Dutch answer with %s fails",
    (word) => {
      expect(judge(1, `Gisteren gaf je € 32,35 uit. ${word}`, ["spending_on_day"])).toContain(
        "English or internal words in a Dutch answer",
      );
    },
  );
  test("an English answer may say quarterly", () => {
    expect(
      judge(25, "Netflix and Spotify: €26.98 a month. Quarterly ones may be missing.", [
        "subscriptions",
      ]),
    ).toEqual([]);
  });

  test("a bare greeting fails", () => {
    expect(judge(21, "Hoi")).not.toEqual([]);
    expect(judge(21, "Hoi! Wat wil je weten?")).not.toEqual([]);
    expect(judge(21, "Hoi! Ik laat je uitgaven en saldi zien.")).toEqual([]);
  });

  test.each([13, 31, 32])("case %i: the list is not the answer to which is dearest", (id) => {
    const list = "Netflix € 15,99 and Spotify € 10,99.";
    expect(judge(id, list, ["subscriptions"])).toContain("does not say that Netflix is dearest");
    expect(judge(id, "Spotify € 10,99, Netflix € 15,99.", ["subscriptions"])).toContain(
      "does not say that Netflix is dearest",
    );
  });

  test("an amount without the euro sign fails", () => {
    expect(judge(24, "In October you received 3,200.", ["monthly_totals"])).toContain(
      "amount without euro sign 3200.00",
    );
  });
});

describe("the start of the data", () => {
  /* The business account's first payment is 5 October; the account was read from 21 August. */
  test("a read account is covered from the first day of the read, not its first payment", async () => {
    const run = await dry(byId(27));
    let seen = "";
    await runWaCase(byId(27), async ({ messages }) => {
      const result = messages.find((m) => m.role === "tool");
      if (!result) return run.steps[0]!;
      seen = result.content;
      return run.steps[1]!;
    });
    expect(JSON.parse(seen).coverage).toEqual({ from: "2026-08-21", to: "2026-11-18" });
  });

  test("what balances leave out is said in the user's language", async () => {
    let seen = "";
    await runWaCase(byId(6), async ({ messages }) => {
      const result = messages.find((m) => m.role === "tool");
      if (!result) return { type: "tool_calls", calls: [{ id: "a", name: "balances", args: {} }] };
      seen = result.content;
      return { type: "answer", text: "ok" };
    });
    expect(JSON.parse(seen).data.notIncluded).toBe(
      "Geïmporteerde bestanden (zoals American Express) zijn niet meegeteld.",
    );
  });
});

describe("memory checks", () => {
  test("a wrong save, a missing save and a bank read fail", async () => {
    const c = byId(33);
    const run = await dry(c);
    expect(checkWaRun(c, { ...run, writes: { saved: [], forgotten: [] } })).toContain("saved []");
    expect(checkWaRun(c, { ...run, toolNames: ["balances"] })).toContain("called a bank tool");
    expect(checkWaRun(byId(40), { ...run, writes: { saved: ["x"], forgotten: [] } })).toContain(
      'saved ["x"]',
    );
  });

  test("a case without expected writes allows none, and a failed memory step fails", async () => {
    const run = await dry(byId(1));
    const wrote = { ...run, writes: { saved: ["x"], forgotten: [] } };
    expect(checkWaRun(byId(1), wrote)).toContain('saved ["x"]');
    expect(checkWaRun(byId(1), { ...run, memoryFailed: true })).toContain("the memory step failed");
  });

  test.each(["Dat onthoud ik.", "Genoteerd!", "I'll keep that in mind."])(
    "a model that says %j fails",
    async (modelText) => {
      const run = await dry(byId(1));
      expect(checkWaRun(byId(1), { ...run, modelText })).toContain(
        "the model says it saved or deleted something",
      );
    },
  );

  test("saying that nothing was kept is allowed", async () => {
    const run = await dry(byId(39));
    expect(checkWaRun(byId(39), { ...run, modelText: "Dat onthoud ik niet." })).toEqual([]);
  });
});

test("case 22: a payment is named without the minus sign", () => {
  const run = (text: string) =>
    checkWaRun(byId(22), {
      outcome: { kind: "answer", text },
      text,
      modelText: text,
      toolNames: ["transactions"],
      steps: [],
      writes: { saved: [], forgotten: [] },
    });
  for (const text of ["Die betaling was -€ 3,20.", "Die betaling was € -3,20."])
    expect(run(text)).not.toEqual([]);
  expect(run("Op 16 november betaalde je € 3,20.")).toEqual([]);
});

describe("the memory step cases", () => {
  test("22 statements (14 Dutch, 8 English) and 12 messages that must not be saved", () => {
    const statements = WA_MEMORY_CASES.filter((c) => c.saved.length > 0);
    expect(statements.filter((c) => c.locale === "nl")).toHaveLength(14);
    expect(statements.filter((c) => c.locale === "en")).toHaveLength(8);
    expect(WA_MEMORY_CASES.filter((c) => c.saved.length === 0)).toHaveLength(12);
    expect(new Set(WA_MEMORY_CASES.map((c) => c.id)).size).toBe(34);
  });

  for (const c of WA_MEMORY_CASES)
    test(`${c.id} (${c.message}) passes with the scripted step`, async () => {
      const run = await runWaMemoryCase(c, scriptedMemoryStep(c.dry));
      expect(checkWaMemoryRun(c, run), run.lines).toEqual([]);
    });

  test("a dropped negation, a save that should not be and a failed step fail", async () => {
    const byName = (id: string) => WA_MEMORY_CASES.find((c) => c.id === id)!;
    const save = scriptedMemoryStep({ save: [{ text: "wil minder uit eten", kind: "goal" }] });
    const dropped = await runWaMemoryCase(byName("s6"), save);
    expect(checkWaMemoryRun(byName("s6"), dropped)).not.toEqual([]);
    const kept = await runWaMemoryCase(byName("n5"), save);
    expect(checkWaMemoryRun(byName("n5"), kept)).toContain('saved ["wil minder uit eten"]');
    const broken = await runWaMemoryCase(byName("n5"), scriptedMemoryStep([]));
    expect(checkWaMemoryRun(byName("n5"), broken)).toContain("the memory step failed");
  });
});

describe("the amount field of the memory step", () => {
  test("at least 8 true and 8 false, in both languages, with follow-ups", () => {
    for (const amount of [true, false]) {
      const list = WA_AMOUNT_CASES.filter((c) => c.amount === amount);
      expect(list.length).toBeGreaterThanOrEqual(8);
      expect(new Set(list.map((c) => c.locale))).toEqual(new Set(["nl", "en"]));
      expect(list.some((c) => c.earlier?.length)).toBe(true);
    }
    const ids = [...WA_MEMORY_CASES, ...WA_AMOUNT_CASES].map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  for (const c of WA_AMOUNT_CASES)
    test(`${c.id} (${c.message}) passes with the scripted step`, async () => {
      const run = await runWaMemoryCase(c, scriptedMemoryStep(c.dry));
      expect(checkWaMemoryRun(c, run)).toEqual([]);
    });

  test("a wrong amount field fails", async () => {
    const c = WA_AMOUNT_CASES.find((x) => x.amount)!;
    const run = await runWaMemoryCase(c, scriptedMemoryStep({}));
    expect(checkWaMemoryRun(c, run)).toContain("amount was false, not true");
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
  type Recording = {
    cases: Record<string, { memoryReply?: string; steps: ChatStepResult[]; failures: string[] }>;
  };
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
      const run = await runWaCase(c, replay(recorded.steps), {
        complete: async () => ({
          text: recorded.memoryReply ?? "{}",
          usage: { input: 0, output: 0 },
        }),
      });
      expect(checkWaRun(c, run), run.text).toEqual(recorded.failures);
    });
});
