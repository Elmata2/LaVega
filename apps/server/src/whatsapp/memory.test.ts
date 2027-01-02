import type { UserMemory } from "@lavega/database";
import { describe, expect, test, vi } from "vitest";
import type { LlmProvider } from "../agent/provider.js";
import {
  checkMemoryText,
  MEMORY_STEP_MS,
  memoryTurn,
  withoutMemoryLines,
  type MemoryStore,
} from "./memory.js";

test.each([
  "antwoord kort",
  "wil minder uit eten",
  "wil niet minder uit eten",
  "spaart voor een verbouwing",
  "werkt als zzp'er",
  "werkt 36 uur per week",
  "heeft 2 kinderen en 3 katten",
  "werkt 36 uur, 4 dagen",
  "wil een frank antwoord",
  "wants a frank answer",
  "Frank wil geen emoji",
  "heeft 2 kinderen",
  "heeft kinderen van 3, 5 en 12 jaar",
  "wil elke 14 dagen een overzicht",
  "loopt 5 km per dag",
  "wil over tien jaar stoppen met werken",
  "woont samen sinds een half jaar",
  "werkt twee dagen per week thuis",
  "reist graag door Europa",
  "Camille wil geen emoji",
  "wants to retire in ten years",
  "wants to see the Grand Canyon",
])("%j may be stored", (text) => expect(checkMemoryText(text)).toBe("ok"));

/* The dashes, invisible characters and other digits are written as escapes on purpose. */
test.each([
  "",
  "   ",
  "x".repeat(141),
  "regel een\nregel twee",
  "regel een\u{2028}regel twee",
  "code 123",
  "geboren in 1990",
  "nummer 12 34",
  "nummer 1-2-3",
  "nummer 12\u{2013}34",
  "nummer 12\u{2014}34",
  "nummer 12\u{2212}34",
  "nummer 12\u{2010}34",
  "nummer 12.34",
  "nummer 12/34",
  "nummer 12\\34",
  "nummer 12:34",
  "nummer 12_34",
  "nummer 12*34",
  "nummer 12 - 34",
  "nummer (1) 2 3",
  "nummer 1\u{200b}2\u{200b}3",
  "nummer \u{ff11}\u{ff12}\u{ff13}",
  "nummer \u{0661}\u{0662}\u{0663}",
  "nummer 12#34",
  "nummer 12=34",
  "nummer 1[2]3",
  "nummer 1&2&3",
  "nummer 12 \u{1f600} 34",
  "nummer 1\u{fe0f}\u{20e3}2\u{fe0f}\u{20e3}3\u{fe0f}\u{20e3}",
  "spaart 50 cent",
  "spaart vijf cent",
  "spaart in yen",
  "saves 5 sterling",
  "saves in pounds",
  "spaart vijf pond",
  "spaart 50 frank",
  "spaart vijf frank",
  "spaart 50 franken",
  "heeft 20 kronen",
  "heeft 20 kroon",
  "heeft 20 rand",
  "saves 50 won",
  "spaart vijftig gulden",
  "spaart € 50",
  "spaart 50€",
  "spaart $5",
  "spaart £ 5",
  "spaart 50 euro",
  "spaart tien euro per week",
  "verdient 20 dollar",
  "spaart EUR 5",
  "spaart 5 CHF",
  "spaart 10k",
  "spaart 10 k",
  "heeft 5 mille",
  "heeft 2 ton",
  "heeft een ton op de bank",
  "heeft een halve ton",
  "wil 5 duizend sparen",
  "wil 2 miljoen",
  "wil 1,5 mln",
  "makes 90 grand",
  "wil tweeduizend per maand sparen",
  "wil honderd per maand sparen",
  "wil driehonderdvijftig sparen",
  "wil anderhalfduizend sparen",
  "wil duizenden sparen",
  "droomt van een miljoen",
  "wil vijf mille opzij",
  "wants to save two thousand",
  "wants to save a hundred a month",
  "dreams of a million",
  "wants hundreds",
  "heeft twaalf ton",
  "heeft twintig mille",
  "heeft vijfentwintig ton",
  "wil tien k sparen",
  "heeft een kwart ton",
  "wants five grand",
  "makes twenty grand",
  "saves fifteen k",
  "bel 06 12 34 56 78",
  "bel +31\u{2013}6\u{2013}12\u{2013}34\u{2013}56\u{2013}78",
  "bel 06_12*34:56",
  "rekening NL01 INGB 0000 0000 01",
  "rekening NL01\u{2013}INGB\u{2013}0000\u{2013}0000\u{2013}01",
  "rekening NL01*INGB*00*00*00*00*01",
  "rekening NL01 INGB",
  "rekening [IBAN]",
  "mail naar a@b.nl",
  "mail naar a\u{ff20}b.nl",
])("%j is refused", (text) => expect(checkMemoryText(text)).toBe("refused"));

const mem = (id: string, text: string): UserMemory => ({
  id,
  kind: "preference",
  text,
  createdAt: "2026-11-01T00:00:00Z",
});

/** A store that keeps rows, so a list reads what was really written. */
function fakeStore(start: UserMemory[] = []) {
  let rows = [...start];
  let n = 0;
  const store = {
    listMemories: vi.fn(async () => [...rows]),
    saveMemory: vi.fn<MemoryStore["saveMemory"]>(async ({ kind, text, replaces }) => {
      const memory = { id: replaces ?? `n${++n}`, kind, text, createdAt: "" };
      rows = [...rows.filter((r) => r.id !== replaces), memory];
      return { status: "saved", memory };
    }),
    deleteMemory: vi.fn(async (id: string) => {
      const before = rows.length;
      rows = rows.filter((r) => r.id !== id);
      return rows.length < before;
    }),
    deleteAllMemories: vi.fn(async () => {
      const count = rows.length;
      rows = [];
      return count;
    }),
  } satisfies MemoryStore;
  return store;
}

const reply = (decision: unknown) =>
  vi.fn<LlmProvider["complete"]>(async () => ({
    text: typeof decision === "string" ? decision : JSON.stringify(decision),
    usage: { input: 7, output: 3 },
  }));

const turn = async (
  decision: unknown,
  opts: {
    message?: string;
    memories?: UserMemory[];
    locale?: "nl" | "en";
    store?: ReturnType<typeof fakeStore>;
  } = {},
) => {
  const store = opts.store ?? fakeStore(opts.memories);
  const complete = reply(decision);
  const out = await memoryTurn({
    llm: { complete },
    store,
    message: opts.message ?? "hoi",
    earlier: [],
    locale: opts.locale ?? "nl",
  });
  return { out, store, complete };
};
const save = (text: string, extra: object = {}) => ({ text, kind: "preference", ...extra });

describe("the memory step", () => {
  test("its input is the message, the user's earlier messages and the list, nothing else", async () => {
    const onUsage = vi.fn();
    const complete = reply({});
    await memoryTurn({
      llm: { complete },
      store: fakeStore([mem("m1", "wil korte antwoorden")]),
      message: "en nu? NL01INGB0000000001",
      earlier: ["mijn mail is geheim@example.com"],
      locale: "nl",
      signal: new AbortController().signal,
      onUsage,
    });
    expect(complete).toHaveBeenCalledTimes(1);
    const input = complete.mock.calls[0]![0];
    expect(input.json).toBe(true);
    expect(input.maxTokens).toBe(500);
    expect(input.signal).toBeInstanceOf(AbortSignal);
    expect(input.system).toContain("memory step");
    expect(JSON.parse(input.user)).toEqual({
      current_message: "en nu? [IBAN]",
      earlier_messages: ["mijn mail is [EMAIL]"],
      memories: [{ id: "m1", kind: "preference", text: "wil korte antwoorden" }],
    });
    expect(onUsage).toHaveBeenCalledWith({ inputTokens: 7, outputTokens: 3 });
  });

  test("it is skipped only for a message without a letter and an empty list", async () => {
    for (const message of ["", "👍", "123", "?!"])
      expect((await turn({}, { message })).complete).not.toHaveBeenCalled();
    expect((await turn({}, { message: "ok" })).complete).toHaveBeenCalled();
    const picked = await turn({}, { message: "2", memories: [mem("m1", "x")] });
    expect(picked.complete).toHaveBeenCalled();
  });

  test("the usage is reported also when the reply cannot be read", async () => {
    const onUsage = vi.fn();
    const out = await memoryTurn({
      llm: { complete: reply("not json") },
      store: fakeStore(),
      message: "hoi",
      earlier: [],
      locale: "nl",
      onUsage,
    });
    expect(out.failed).toBe(true);
    expect(onUsage).toHaveBeenCalledTimes(1);
  });

  test.each([
    "not json",
    "[]",
    "null",
    '{"save":"x"}',
    '{"save":[{"text":1,"kind":"goal"}]}',
    '{"save":[{"text":"a","kind":"health"}]}',
    '{"forget":"some"}',
    '{"forget":[1]}',
    '{"list":"yes"}',
    '{"question":"no"}',
    '{"unclear":[{}]}',
  ])("the reply %s writes nothing and counts as failed", async (text) => {
    const { out, store } = await turn(text, { memories: [mem("m1", "x")] });
    expect(out.failed).toBe(true);
    expect(out.question).toBe(true);
    expect(store.saveMemory).not.toHaveBeenCalled();
    expect(store.deleteMemory).not.toHaveBeenCalled();
    expect(store.deleteAllMemories).not.toHaveBeenCalled();
    expect(out.lines(0)).toBe("");
  });

  test.each([
    ["onthoud dat ik kort wil", "nl", "Onthouden of vergeten lukte nu niet."],
    ["vergeet dat maar", "nl", "Onthouden of vergeten lukte nu niet."],
    ["remember that I want it short", "en", "I could not save or delete anything just now."],
    ["forget that", "en", "I could not save or delete anything just now."],
    ["wis alles", "nl", "Onthouden of vergeten lukte nu niet."],
    ["verwijder dat maar", "nl", "Onthouden of vergeten lukte nu niet."],
    ["delete that", "en", "I could not save or delete anything just now."],
    ["erase everything", "en", "I could not save or delete anything just now."],
    ["wist je dat al?", "nl", ""],
    ["wat gaf ik uit?", "nl", ""],
  ] as const)("a failed step on %j says %j", async (message, locale, line) => {
    const { out } = await turn("not json", { message, locale });
    expect(out.lines(0)).toBe(line);
    expect(out.question).toBe(true);
  });

  test.each([
    [{ amount: true }, true],
    [{ amount: false }, false],
    [{}, false],
    [{ amount: "true" }, false],
    ["not json", false],
  ])("the step's amount field: %j gives %s", async (decision, amount) => {
    expect((await turn(decision)).out.amount).toBe(amount);
  });

  const all = { forget: "all", question: false };
  const two = [mem("m1", "a"), mem("m2", "b")];

  test.each([
    "wis mijn geheugen",
    "vergeet de hele lijst",
    "verwijder al mijn gegevens",
    "wis alle opgeslagen gegevens",
    "gooi alles maar weg",
    "vergeet wat je weet",
    "vergeet alles wat je over mij weet",
    "forget what you know about me",
    "clear your memory",
    "delete the whole list",
    "forget everything about me",
    "Vergeet alles, alsjeblieft!",
  ])("%j deletes everything", async (message) => {
    const { out, store } = await turn(all, { memories: two, message });
    expect(store.deleteAllMemories).toHaveBeenCalledTimes(1);
    expect(out.lines(0)).toBe("Ik ben alles vergeten.");
  });

  test.each([
    "vergeet niet alles",
    "vergeet niet dat ik alles wil zien",
    "don't forget everything",
    "do not delete all of it",
    "alles niet vergeten hè",
    "nooit iets wissen, alles bewaren",
    "vergeet alles over sport",
    "forget everything about sport",
    "wis alles behalve mijn doel",
    "vergeet al mijn doelen",
    "delete all my goals",
    "vergeet alles van sport",
    "wis dat",
    "vergeet dat allemaal",
    "forget all of it",
    "wis alles maar niet mijn doel",
    "forget everything but my goal",
    "delete everything apart from my goal",
    "vergeet alles wat ik net zei",
    "forget everything I said today",
    "vergeet mijn doel, dat heb ik al",
    "verwijder alles wat ik aan eten uitgaf uit het overzicht",
    "what happens if I delete everything",
    "verwijder Netflix uit alles",
    "delete everything older than a month",
    "ik ben er klaar mee. vergeet alles",
  ])("%j deletes nothing and says so", async (message) => {
    const { out, store } = await turn(all, { memories: two, message });
    expect(store.deleteAllMemories).not.toHaveBeenCalled();
    expect(store.deleteMemory).not.toHaveBeenCalled();
    expect(out.lines(0)).toBe("Ik heb niets gewist. Zeg 'vergeet alles' om alles te wissen.");
    expect(out.question).toBe(false);
  });

  test("the refusal is in English for an English user", async () => {
    const { out } = await turn(all, { memories: two, message: "delete that", locale: "en" });
    expect(out.lines(0)).toBe(
      "I have not deleted anything. Say 'forget everything' to delete everything.",
    );
  });

  test("without a delete word the question is answered and nothing is said", async () => {
    const { out, store } = await turn(all, { memories: two, message: "wat gaf ik in totaal uit?" });
    expect(store.deleteAllMemories).not.toHaveBeenCalled();
    expect(out.lines(0)).toBe("");
    expect(out.question).toBe(true);
  });

  test("an unusable reply is logged as an event name only", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      await turn("geheim", { message: "onthoud geheim" });
      expect(log.mock.calls).toEqual([['{"event":"whatsapp.memory_step_unusable"}']]);
    } finally {
      log.mockRestore();
    }
  });

  test.each([
    ["spaar ik genoeg? onthoud dat ik spaar", false, true],
    ["onthoud dat ik spaar", false, false],
    ["wat weet je van mij?", true, false],
  ] as const)("the question in %j (list %s) is answered: %s", async (message, list, question) => {
    const { out } = await turn({ save: [save("spaart")], list, question: false }, { message });
    expect(out.question).toBe(question);
  });

  test("a call that hangs is stopped after five seconds", async () => {
    vi.useFakeTimers();
    try {
      let seen: AbortSignal | undefined;
      const store = fakeStore();
      const pending = memoryTurn({
        llm: {
          complete: (input) => {
            seen = input.signal;
            return new Promise(() => undefined);
          },
        },
        store,
        message: "onthoud dat ik kort wil",
        earlier: [],
        locale: "nl",
      });
      expect(MEMORY_STEP_MS).toBe(5000);
      await vi.advanceTimersByTimeAsync(4999);
      expect(seen!.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect((await pending).failed).toBe(true);
      expect(seen!.aborted).toBe(true);
      expect(store.saveMemory).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  test("the turn's own deadline is not a failed step: it is thrown on", async () => {
    const stop = new AbortController();
    const pending = memoryTurn({
      llm: { complete: () => new Promise(() => undefined) },
      store: fakeStore(),
      message: "hoi",
      earlier: [],
      locale: "nl",
      signal: stop.signal,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    stop.abort(new Error("deadline"));
    await expect(pending).rejects.toThrow("deadline");
  });

  test("a list that cannot be read calls no model and writes nothing", async () => {
    const store = fakeStore();
    store.listMemories.mockRejectedValue(new Error("db"));
    const { out, complete } = await turn({}, { store, message: "onthoud dit" });
    expect(complete).not.toHaveBeenCalled();
    expect(out.failed).toBe(true);
    expect(out.lines(0)).toBe("Onthouden of vergeten lukte nu niet.");
  });
});

describe("saving", () => {
  test("a save is stored, said, and given to the answering model as done", async () => {
    const { out, store } = await turn({ save: [save("wil korte antwoorden.")], question: false });
    expect(store.saveMemory).toHaveBeenCalledWith({
      kind: "preference",
      text: "wil korte antwoorden.",
    });
    expect(out.question).toBe(false);
    expect(out.lines(0)).toBe("Dat onthoud ik: wil korte antwoorden.");
    expect(out.prompt).toContain('saved: "wil korte antwoorden."');
    expect(out.keepOutOfHistory).toBe(false);
  });

  test("a known replaces id is passed on, an unknown one is dropped", async () => {
    const memories = [mem("m1", "oud")];
    const known = await turn({ save: [save("nieuw", { replaces: "m1" })] }, { memories });
    expect(known.store.saveMemory).toHaveBeenCalledWith({
      kind: "preference",
      text: "nieuw",
      replaces: "m1",
    });
    const unknown = await turn({ save: [save("nieuw", { replaces: "nope" })] }, { memories });
    expect(unknown.store.saveMemory).toHaveBeenCalledWith({ kind: "preference", text: "nieuw" });
  });

  test.each([
    ["nl", "Dat onthoud ik: nieuw (in plaats van: oud)."],
    ["en", "I will remember: nieuw (instead of: oud)."],
  ] as const)("an overwritten memory is named in %s", async (locale, line) => {
    const { out } = await turn(
      { save: [save("nieuw.", { replaces: "m1" })] },
      { memories: [mem("m1", "oud.")], locale },
    );
    expect(out.lines(0)).toBe(line);
    expect(withoutMemoryLines(out.lines(0))).toBe("");
  });

  test("a third save in one message gives one line", async () => {
    const { out, store } = await turn({
      save: ["een", "twee", "drie", "vier"].map((t) => save(t)),
    });
    expect(store.saveMemory).toHaveBeenCalledTimes(2);
    expect(out.lines(0).split("\n")).toEqual([
      "Dat onthoud ik: een.",
      "Dat onthoud ik: twee.",
      "Ik onthoud hooguit twee dingen per bericht.",
    ]);
  });

  test("refused texts give one line, whether the user asked or not", async () => {
    const { out, store } = await turn({ save: [save("spaart 10k"), save("heeft 5 mille")] });
    expect(store.saveMemory).not.toHaveBeenCalled();
    expect(out.lines(0)).toBe("Dat onthoud ik niet.");
  });

  test.each([
    ["full", "Je lijst is vol. Verwijder eerst iets bij Meldingen."],
    ["duplicate", "Dat wist ik al."],
    ["skipped", "Dat kon ik niet onthouden."],
  ] as const)("a save that ends %s gives one line", async (status, line) => {
    const store = fakeStore();
    store.saveMemory.mockResolvedValue({ status });
    const { out } = await turn({ save: [save("een"), save("twee")] }, { store });
    expect(out.lines(0)).toBe(line);
  });

  test("a save that throws gives one honest line", async () => {
    const store = fakeStore();
    store.saveMemory.mockRejectedValue(new Error("db"));
    const { out } = await turn({ save: [save("een")] }, { store });
    expect(out.lines(0)).toBe("Dat kon ik niet onthouden.");
  });
});

describe("forgetting", () => {
  const memories = [mem("m1", "wil korte antwoorden"), mem("m2", "spaart voor een verbouwing")];

  test("only what was really deleted is confirmed", async () => {
    const { out, store } = await turn({ forget: ["m2", "nope"], question: false }, { memories });
    expect(store.deleteMemory.mock.calls.map((c) => c[0])).toEqual(["m2", "nope"]);
    expect(out.lines(0)).toBe(
      "Dat ben ik vergeten: spaart voor een verbouwing.\nDat kon ik niet vergeten.",
    );
    expect(out.prompt).not.toContain("spaart voor een verbouwing");
  });

  test("more than two deletions are counted", async () => {
    const three = [...memories, mem("m3", "drie")];
    const { out } = await turn({ forget: ["m1", "m2", "m3", "m3"] }, { memories: three });
    expect(out.lines(0)).toBe("Ik ben 3 dingen vergeten.");
  });

  test("a delete that throws is not confirmed", async () => {
    const store = fakeStore(memories);
    store.deleteMemory.mockRejectedValue(new Error("db"));
    const { out } = await turn({ forget: ["m1"] }, { store });
    expect(out.lines(0)).toBe("Dat kon ik niet vergeten.");
  });

  test("all deletes with one call and says so", async () => {
    const { out, store } = await turn({ forget: "all" }, { memories, message: "vergeet alles" });
    expect(store.deleteAllMemories).toHaveBeenCalledTimes(1);
    expect(store.deleteMemory).not.toHaveBeenCalled();
    expect(out.lines(0)).toBe("Ik ben alles vergeten.");
    expect(out.prompt).toContain("(empty)");
  });

  test.each([
    "vergeet alles",
    "Wis alle herinneringen",
    "verwijder het allemaal",
    "delete all of it",
    "forget everything",
    "erase all",
  ])("all is carried out for %j", async (message) => {
    const { store } = await turn({ forget: "all" }, { memories, message });
    expect(store.deleteAllMemories).toHaveBeenCalledTimes(1);
  });

  test.each([
    "ja",
    "wat gaf ik in totaal uit aan alles?",
    "show all my subscriptions",
    "wist je alles al?",
  ])("all is not carried out for %j, and the message is answered", async (message) => {
    const { out, store } = await turn({ forget: "all", question: false }, { memories, message });
    expect(store.deleteAllMemories).not.toHaveBeenCalled();
    expect(store.deleteMemory).not.toHaveBeenCalled();
    expect(out.question).toBe(true);
    expect(out.lines(0)).toBe("");
  });

  test("forget lines come before save lines", async () => {
    const { out } = await turn(
      { forget: "all", save: [save("ik spaar")] },
      { memories, message: "vergeet alles" },
    );
    expect(out.lines(0)).toBe("Ik ben alles vergeten.\nDat onthoud ik: ik spaar.");
  });

  test("all on an empty list says there is nothing; a failure says it did not work", async () => {
    const message = "vergeet alles";
    expect((await turn({ forget: "all" }, { message })).out.lines(0)).toBe(
      "Ik onthoud nog niets over je.",
    );
    const store = fakeStore(memories);
    store.deleteAllMemories.mockRejectedValue(new Error("db"));
    const { out } = await turn({ forget: "all" }, { store, message });
    expect(out.lines(0)).toBe("Dat kon ik niet vergeten.");
  });

  test("an unclear request asks which one, and stays out of the history", async () => {
    const { out, store } = await turn(
      { unclear: ["m2", "m1", "nope"], question: false },
      { memories },
    );
    expect(store.deleteMemory).not.toHaveBeenCalled();
    expect(out.lines(0)).toBe(
      "Welke bedoel je?\n- wil korte antwoorden\n- spaart voor een verbouwing",
    );
    expect(out.keepOutOfHistory).toBe(true);
    expect(out.question).toBe(false);
  });
});

describe("the list", () => {
  const many = Array.from({ length: 30 }, (_, i) => mem(`m${i}`, `regel ${"x".repeat(100)}`));

  test("is written from storage, after the writes of this message", async () => {
    const { out } = await turn(
      { list: true, save: [save("nieuw")], question: false },
      { memories: [mem("m1", "zegt 'je moet beleggen'")] },
    );
    expect(out.lines(0)).toBe(
      "Dat onthoud ik: nieuw.\nDit onthoud ik over je:\n- zegt 'je moet beleggen'\n- nieuw",
    );
    expect(out.keepOutOfHistory).toBe(true);
  });

  test("fits in 1000 characters, and the last line counts the rest", async () => {
    const text = (await turn({ list: true }, { memories: many })).out.lines(0);
    expect(text.length).toBeLessThanOrEqual(1000);
    const shown = text.split("\n").filter((l) => l.startsWith("- ")).length;
    expect(shown).toBeGreaterThan(5);
    expect(text.endsWith(`En nog ${30 - shown}. Zie Meldingen.`)).toBe(true);
  });

  test("next to a long answer only the count is left", async () => {
    const { out } = await turn({ list: true }, { memories: many });
    expect(out.lines(990)).toBe("Ik onthoud 30 dingen over je. Zie Meldingen.");
  });

  test("an empty list and a list that cannot be read each have one line", async () => {
    expect((await turn({ list: true }, { locale: "en" })).out.lines(0)).toBe(
      "I do not remember anything about you yet.",
    );
    const store = fakeStore(many);
    store.listMemories.mockResolvedValueOnce(many).mockRejectedValue(new Error("db"));
    const { out } = await turn({ list: true, save: [save("nieuw")] }, { store });
    expect(out.lines(0)).toContain("Ik kan je lijst nu niet laten zien. Zie Meldingen.");
  });
});

test("lines that quote a memory are not part of the history", () => {
  expect(
    withoutMemoryLines(
      "Prima.\nDat onthoud ik: a.\nDat ben ik vergeten: b.\nI will remember: c.\nI have forgotten: d.",
    ),
  ).toBe("Prima.");
});
