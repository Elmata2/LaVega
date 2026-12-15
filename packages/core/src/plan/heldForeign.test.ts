import { describe, expect, test } from "vitest";
import { heldForeignAdvice, heldForeignState, type ForeignCard } from "./heldForeign.js";

const card = (cardKey: string, pct: number | null, o: Partial<ForeignCard> = {}): ForeignCard => ({
  cardKey,
  name: `Card ${cardKey}`,
  pct,
  conditional: false,
  disputed: false,
  foreignCents: 0,
  unnamed: false,
  ...o,
});
/** 12 measured months: the window total is the yearly figure. */
const MEASURED = { months: 12 } as const;

describe("heldForeignAdvice", () => {
  test("names the lowest held surcharge against the main card; the saving is priced on the spend that sits on dearer cards", () => {
    const r = heldForeignAdvice({
      cards: [
        card("a", 0.5),
        card("b", 1.4, { foreignCents: 300_000 }),
        card("c", 2, { foreignCents: 0 }),
      ],
      mainKey: "b",
      measured: MEASURED,
    });
    expect(r).toEqual({
      cheapest: { name: "Card a", pct: 0.5, conditional: false },
      main: { name: "Card b", pct: 1.4, conditional: false },
      unknownCount: 0,
      statedCount: 0,
      blocker: null,
      saving: { annualCents: 2700 },
      spendOnDearer: false,
      mainAmongMeasured: false,
    });
  });

  test("rates only when foreign spend is not measured", () => {
    const r = heldForeignAdvice({
      cards: [card("a", 0.5), card("b", 1.4, { foreignCents: 300_000 })],
      mainKey: "b",
      measured: null,
    });
    expect(r).toMatchObject({ cheapest: { pct: 0.5 }, main: { pct: 1.4 }, saving: null });
  });

  test("a measured year of 6 months is scaled to a year", () => {
    const r = heldForeignAdvice({
      cards: [card("a", 0), card("b", 1, { foreignCents: 50_000 })],
      mainKey: "b",
      measured: { months: 6 },
    });
    expect(r?.saving).toEqual({ annualCents: 1000 });
  });

  test("no saving when the foreign spend already sits on the cheapest card", () => {
    const r = heldForeignAdvice({
      cards: [card("a", 0, { foreignCents: 300_000 }), card("b", 1.4)],
      mainKey: "b",
      measured: MEASURED,
    });
    expect(r).toMatchObject({ cheapest: { pct: 0 }, saving: null });
  });

  test("no saving when foreign spend sits on a card whose surcharge is unknown, conditional, or not on this window", () => {
    const base = [card("a", 0), card("b", 1.4)];
    for (const spender of [
      card("c", null, { foreignCents: 100 }),
      card("c", 2, { foreignCents: 100, conditional: true }),
      card("c", 2, { foreignCents: null }),
    ])
      expect(
        heldForeignAdvice({ cards: [...base, spender], mainKey: "b", measured: MEASURED })?.saving,
      ).toBeNull();
  });

  test("a conditional cheapest or main card keeps its place, carries the flag and has no saving", () => {
    const cheapest = heldForeignAdvice({
      cards: [card("a", 0, { conditional: true }), card("b", 1.4, { foreignCents: 300_000 })],
      mainKey: "b",
      measured: MEASURED,
    });
    expect(cheapest).toMatchObject({
      cheapest: { name: "Card a", conditional: true },
      saving: null,
    });
    const main = heldForeignAdvice({
      cards: [card("a", 0.5), card("b", 1, { conditional: true, foreignCents: 300_000 })],
      mainKey: "b",
      measured: MEASURED,
    });
    expect(main).toMatchObject({ main: { conditional: true }, saving: null });
  });

  test("at the lowest rate an unconditional card is named before a conditional one", () => {
    const r = heldForeignAdvice({
      cards: [card("a", 0, { conditional: true }), card("z", 0), card("b", 1.4)],
      mainKey: "b",
      measured: null,
    });
    expect(r?.cheapest).toMatchObject({ name: "Card z", conditional: false });
  });

  test("a card with an unknown surcharge is not ranked, only counted", () => {
    const r = heldForeignAdvice({
      cards: [card("u", null), card("a", 1.4), card("b", 2)],
      mainKey: "b",
      measured: null,
    });
    expect(r).toMatchObject({ cheapest: { name: "Card a" }, unknownCount: 1 });
  });

  test("nothing: fewer than two known surcharges", () => {
    expect(
      heldForeignAdvice({ cards: [card("b", 2)], mainKey: "b", measured: MEASURED }),
    ).toBeNull();
    expect(
      heldForeignAdvice({
        cards: [card("b", 2), card("u", null)],
        mainKey: "b",
        measured: MEASURED,
      }),
    ).toBeNull();
    expect(heldForeignAdvice({ cards: [], mainKey: null, measured: null })).toBeNull();
  });

  test("nothing: all known surcharges equal", () => {
    expect(
      heldForeignAdvice({
        cards: [card("a", 1.4), card("b", 1.4)],
        mainKey: "a",
        measured: MEASURED,
      }),
    ).toBeNull();
  });

  test("nothing: no main card, its surcharge unknown, or the main card is already (tied) cheapest", () => {
    const cards = [card("a", 0), card("b", 1.4), card("u", null)];
    expect(heldForeignAdvice({ cards, mainKey: null, measured: null })).toBeNull();
    expect(heldForeignAdvice({ cards, mainKey: "u", measured: null })).toBeNull();
    expect(heldForeignAdvice({ cards, mainKey: "a", measured: null })).toBeNull();
    expect(
      heldForeignAdvice({
        cards: [card("a", 0), card("b", 0), card("c", 1)],
        mainKey: "b",
        measured: null,
      }),
    ).toBeNull();
  });

  test("a main card that is not among the held cards gives nothing", () => {
    expect(
      heldForeignAdvice({ cards: [card("a", 0), card("b", 1)], mainKey: "zz", measured: null }),
    ).toBeNull();
  });

  test("nothing when a learned fact for any held card disagrees with the catalogue figure: the other screens read the fact", () => {
    const cards = [card("a", 0), card("b", 1.4)];
    expect(heldForeignAdvice({ cards, mainKey: "b", measured: null })).not.toBeNull();
    for (const k of [0, 1])
      expect(
        heldForeignAdvice({
          cards: cards.map((c, n) => (n === k ? { ...c, disputed: true } : c)),
          mainKey: "b",
          measured: null,
        }),
      ).toBeNull();
    // An unknown-surcharge card carrying a fact is disputed too: the fact says it has one.
    expect(
      heldForeignAdvice({
        cards: [...cards, card("u", null, { disputed: true })],
        mainKey: "b",
        measured: null,
      }),
    ).toBeNull();
  });

  test("an unknown-surcharge card whose fact is not below the cheapest known rate no longer silences the line; it is counted", () => {
    const cards = [card("a", 0), card("b", 1.4), card("c", 2), card("d", 2.5)];
    const u = (factPct: number) => card("u", null, { disputed: true, factPct });
    const r = heldForeignAdvice({ cards: [...cards, u(1)], mainKey: "b", measured: null });
    expect(r).toEqual({
      cheapest: { name: "Card a", pct: 0, conditional: false },
      main: { name: "Card b", pct: 1.4, conditional: false },
      unknownCount: 0,
      statedCount: 1,
      blocker: { name: "Card u", pct: null, factPct: 1, unnamed: false },
      saving: null,
      spendOnDearer: false,
      mainAmongMeasured: false,
    });
    // A fact equal to the cheapest known rate cannot make the named card wrong.
    expect(
      heldForeignAdvice({ cards: [...cards, u(0)], mainKey: "b", measured: null }),
    ).not.toBeNull();
    // A fact below the cheapest known rate would make "cheapest" wrong: silent.
    expect(
      heldForeignAdvice({
        cards: [card("a", 0.5), card("b", 1.4), u(0.2)],
        mainKey: "b",
        measured: null,
      }),
    ).toBeNull();
  });

  test("a known-rate card in dispute silences the line only where it could change the answer", () => {
    const cards = [card("a", 0), card("b", 1.4)];
    const run = (extra: ForeignCard, mainKey = "b") =>
      heldForeignAdvice({ cards: [...cards, extra], mainKey, measured: null });
    // Dearer on both rates than the cheapest undisputed card: the named card stands.
    expect(run(card("c", 2, { disputed: true, factPct: 1.5 }))?.cheapest.name).toBe("Card a");
    // Its fact reaches the cheapest rate: it might be the cheapest card.
    expect(run(card("c", 2, { disputed: true, factPct: 0 }))).toBeNull();
    // Its catalogue rate is the cheapest: the cheapest card is the one in dispute.
    expect(
      heldForeignAdvice({
        cards: [card("a", 0, { disputed: true, factPct: 1 }), card("b", 1.4)],
        mainKey: "b",
        measured: null,
      }),
    ).toBeNull();
    // The main card in dispute: its shown rate is the contested one.
    expect(
      heldForeignAdvice({
        cards: [card("a", 0), card("b", 1.4, { disputed: true, factPct: 2 })],
        mainKey: "b",
        measured: null,
      }),
    ).toBeNull();
    // No fact value to compare: silent.
    expect(run(card("c", 2, { disputed: true }))).toBeNull();
  });

  test("a dearer card in dispute that carried foreign spend gives no saving", () => {
    const r = heldForeignAdvice({
      cards: [
        card("a", 0),
        card("b", 1.4),
        card("c", 2, { disputed: true, factPct: 1.5, foreignCents: 300_000 }),
      ],
      mainKey: "b",
      measured: MEASURED,
    });
    expect(r?.cheapest.name).toBe("Card a");
    expect(r?.saving).toBeNull();
  });

  test("a conditional main card gives no saving even when the spend sits on other dearer cards", () => {
    const r = heldForeignAdvice({
      cards: [
        card("a", 0),
        card("b", 1, { conditional: true }),
        card("c", 2, { foreignCents: 300_000 }),
      ],
      mainKey: "b",
      measured: MEASURED,
    });
    expect(r).toMatchObject({ main: { conditional: true }, saving: null });
  });

  describe("the main card is already the cheapest", () => {
    const cheap = card("a", 1.4, { name: "Debit" });
    test("measured foreign spend on a dearer held card: say so, with the measured difference", () => {
      const r = heldForeignAdvice({
        cards: [cheap, card("b", 2, { foreignCents: 300_000 })],
        mainKey: "a",
        measured: MEASURED,
      });
      expect(r).toMatchObject({
        cheapest: { name: "Debit", pct: 1.4 },
        main: { name: "Debit" },
        saving: { annualCents: 1800 },
        spendOnDearer: true,
        mainAmongMeasured: false,
      });
    });

    test("the same without measured spend: nothing (rates only, main not the cheapest)", () => {
      expect(
        heldForeignAdvice({
          cards: [cheap, card("b", 2, { foreignCents: 300_000 })],
          mainKey: "a",
          measured: null,
        }),
      ).toBeNull();
    });

    test("foreign spend only on the cheapest card: nothing", () => {
      expect(
        heldForeignAdvice({
          cards: [{ ...cheap, foreignCents: 300_000 }, card("b", 2)],
          mainKey: "a",
          measured: MEASURED,
        }),
      ).toBeNull();
    });

    test("one card, or all rates equal: nothing", () => {
      expect(
        heldForeignAdvice({
          cards: [{ ...cheap, foreignCents: 300_000 }],
          mainKey: "a",
          measured: MEASURED,
        }),
      ).toBeNull();
      expect(
        heldForeignAdvice({
          cards: [cheap, card("b", 1.4, { foreignCents: 300_000 })],
          mainKey: "a",
          measured: MEASURED,
        }),
      ).toBeNull();
    });

    test("a conditional cheapest card, a disputed fact or an unreadable spend: nothing", () => {
      const dear = card("b", 2, { foreignCents: 300_000 });
      const run = (cards: ForeignCard[]) =>
        heldForeignAdvice({ cards, mainKey: "a", measured: MEASURED });
      expect(run([{ ...cheap, conditional: true }, dear])).toBeNull();
      expect(run([cheap, { ...dear, disputed: true }])).toBeNull();
      expect(run([cheap, { ...dear, foreignCents: null }])).toBeNull();
    });
  });
});

describe("heldForeignAdvice: main card among the cards with enough history", () => {
  const card = (cardKey: string, pct: number): ForeignCard => ({
    cardKey,
    name: cardKey,
    pct,
    conditional: false,
    disputed: false,
    foreignCents: 0,
    unnamed: false,
  });
  test("amongMeasured is carried to the result", () => {
    const r = heldForeignAdvice({
      cards: [card("A", 1.4), card("B", 0.5)],
      mainKey: "A",
      measured: null,
      amongMeasured: true,
    });
    expect(r).toMatchObject({ mainAmongMeasured: true, saving: null });
  });

  test("a measured window with foreign spend gives no saving when the main card is among the measured", () => {
    const cards: ForeignCard[] = [{ ...card("A", 1.4), foreignCents: 300_000 }, card("B", 0.5)];
    const input = { cards, mainKey: "A", measured: { months: 12 } };
    expect(heldForeignAdvice(input)).toMatchObject({ saving: { annualCents: 2700 } });
    expect(heldForeignAdvice({ ...input, amongMeasured: true })).toMatchObject({
      saving: null,
      mainAmongMeasured: true,
    });
  });
});

describe("heldForeignState: why there is no advice", () => {
  const run = (cards: ForeignCard[], mainKey: string | null) =>
    heldForeignState({ cards, mainKey, measured: MEASURED });

  test("a main card that is the cheapest and has no priced saving is told apart from an unknown surcharge", () => {
    expect(run([card("a", 1), card("b", 2)], "a")).toEqual({
      kind: "main-cheapest",
      main: { name: "Card a", pct: 1, conditional: false },
      unknownCount: 0,
      statedCount: 0,
      blocker: null,
    });
    expect(run([card("a", null), card("b", 2)], "a")).toEqual({
      kind: "unknown",
      reason: "main-rate",
      card: { name: "Card a", pct: null, factPct: null, unnamed: false },
    });
    expect(run([card("a", null), card("b", null)], null)).toEqual({
      kind: "unknown",
      reason: "no-main",
    });
  });

  test("no main card: the cheapest known card is named, unpriced; a dispute still blocks", () => {
    expect(run([card("a", 1.4), card("b", 0)], null)).toEqual({
      kind: "cheapest-only",
      cheapest: { name: "Card b", pct: 0, conditional: false },
      unknownCount: 0,
      statedCount: 0,
      blocker: null,
    });
    expect(run([card("a", 1.4), card("b", 0), card("c", null)], "gone")).toMatchObject({
      kind: "cheapest-only",
      unknownCount: 1,
      blocker: { name: "Card c", pct: null, factPct: null, unnamed: false },
    });
    expect(run([card("a", 1.4), card("b", 0, { disputed: true })], null)).toEqual({
      kind: "unknown",
      reason: "disputed",
      card: { name: "Card b", pct: 0, factPct: null, unnamed: false },
    });
    expect(
      heldForeignAdvice({
        cards: [card("a", 1.4), card("b", 0)],
        mainKey: null,
        measured: MEASURED,
      }),
    ).toBeNull();
  });

  test("a disputed fact is its own reason; heldForeignAdvice still returns null for all three", () => {
    const disputed = [card("a", 1, { disputed: true }), card("b", 2)];
    expect(run(disputed, "a")).toEqual({
      kind: "unknown",
      reason: "disputed",
      card: { name: "Card a", pct: 1, factPct: null, unnamed: false },
    });
    // The first card matching the predicate is carried, with its learned fact.
    expect(
      run([card("a", 1), card("b", 2, { disputed: true, factPct: 0.3 }), card("c", 0.4)], "a"),
    ).toMatchObject({ reason: "disputed", card: { name: "Card b", pct: 2, factPct: 0.3 } });
    expect(heldForeignAdvice({ cards: disputed, mainKey: "a", measured: MEASURED })).toBeNull();
    expect(
      heldForeignAdvice({ cards: [card("a", 1), card("b", 2)], mainKey: "a", measured: MEASURED }),
    ).toBeNull();
  });

  test("main-cheapest carries the unranked counts so a role cannot call it cheapest while a card is unknown", () => {
    expect(
      run([card("a", 1), card("b", null), card("c", null, { factPct: 3 })], "a"),
    ).toMatchObject({
      kind: "main-cheapest",
      unknownCount: 1,
      statedCount: 1,
      blocker: { name: "Card b", pct: null, factPct: null, unnamed: false },
    });
    expect(run([card("a", 1), card("c", null, { factPct: 3 })], "a")).toMatchObject({
      blocker: { name: "Card c", pct: null, factPct: 3, unnamed: false },
    });
  });

  test("the blocker carries whether the card is unnamed", () => {
    const run = (unnamed: boolean) =>
      heldForeignState({
        cards: [card("a", 1), card("c", null, { unnamed })],
        mainKey: "a",
        measured: MEASURED,
      });
    expect(run(true)).toMatchObject({ blocker: { name: "Card c", unnamed: true } });
    expect(run(false)).toMatchObject({ blocker: { name: "Card c", unnamed: false } });
  });

  test("an advice is wrapped, not changed", () => {
    const cards = [card("a", 0.5), card("b", 1.4, { foreignCents: 300_000 })];
    const s = heldForeignState({ cards, mainKey: "b", measured: MEASURED });
    expect(s).toEqual({
      kind: "advice",
      value: heldForeignAdvice({ cards, mainKey: "b", measured: MEASURED }),
    });
  });
});
