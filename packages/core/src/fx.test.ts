import { expect, test } from "vitest";
import {
  crossRate,
  normalizeCurrencyCode,
  parseFxRatePayload,
  rateOn,
  toEur,
  UnknownCurrencyError,
  type FxRate,
} from "./fx.js";

const RATE = { base: "EUR", date: "2026-08-04", rates: { USD: 1.15, GBP: 0.85 } };

const rateWith = (usd: unknown): FxRate =>
  ({ base: "EUR", date: "2026-08-04", rates: { USD: usd } }) as unknown as FxRate;

test("crossRate: base identity, to-base, and cross", () => {
  expect(crossRate("EUR", "USD", RATE)).toBeCloseTo(1.15, 6);
  expect(crossRate("USD", "EUR", RATE)).toBeCloseTo(1 / 1.15, 6);
  expect(crossRate("USD", "GBP", RATE)).toBeCloseTo(0.85 / 1.15, 6);
  expect(crossRate("USD", "USD", RATE)).toBe(1);
});

test("crossRate returns 1 for a same-code pair even when the rate table lacks it", () => {
  expect(crossRate("XXX", "XXX", RATE)).toBe(1);
  expect(crossRate("ZZZ", "ZZZ", { base: "EUR", date: "2026-08-04", rates: {} })).toBe(1);
});

test.each([
  ["zero", 0],
  ["negative", -1],
  ["a string", "1.15"],
  ["NaN", Number.NaN],
] as const)("crossRate rejects a %s rate as an unknown currency", (_label, value) => {
  expect(() => crossRate("EUR", "USD", rateWith(value))).toThrow(UnknownCurrencyError);
  expect(() => crossRate("USD", "EUR", rateWith(value))).toThrow(UnknownCurrencyError);
});

test("crossRate reads London pence as a hundredth of a pound", () => {
  expect(crossRate("GBp", "GBP", RATE)).toBeCloseTo(0.01, 9);
  expect(crossRate("GBX", "GBP", RATE)).toBeCloseTo(0.01, 9);
  expect(crossRate("GBP", "GBp", RATE)).toBeCloseTo(100, 6);
  expect(crossRate("GBp", "EUR", RATE)).toBeCloseTo(1 / 85, 9);
  expect(crossRate("GBp", "GBp", RATE)).toBe(1);
});

test("normalizeCurrencyCode keeps pence apart from pounds", () => {
  expect(normalizeCurrencyCode("GBp")).toBe("GBX");
  expect(normalizeCurrencyCode("gbx")).toBe("GBX");
  expect(normalizeCurrencyCode("GBX")).toBe("GBX");
  expect(normalizeCurrencyCode("GBP")).toBe("GBP");
  expect(normalizeCurrencyCode(" usd ")).toBe("USD");
});

test("normalized pence still cross at a hundredth of a pound", () => {
  expect(crossRate(normalizeCurrencyCode("GBp"), "GBP", RATE)).toBeCloseTo(0.01, 9);
});

test("crossRate throws a typed, English error on an unknown currency", () => {
  expect(() => crossRate("EUR", "XXX", RATE)).toThrow(UnknownCurrencyError);
  try {
    crossRate("GBP", "EUR", { base: "EUR", date: "2000-01-01", rates: { USD: 1.15 } });
    throw new Error("expected crossRate to throw");
  } catch (error) {
    expect(error).toBeInstanceOf(UnknownCurrencyError);
    expect((error as UnknownCurrencyError).currency).toBe("GBP");
    expect((error as Error).message).not.toMatch(/valuta/);
  }
});

test("UnknownCurrencyError carries the code, name, and a developer-facing message", () => {
  const error = new UnknownCurrencyError("XYZ");
  expect(error).toBeInstanceOf(Error);
  expect(error.name).toBe("UnknownCurrencyError");
  expect(error.currency).toBe("XYZ");
  expect(error.message).toBe("Unknown currency: XYZ");
});

test("parseFxRatePayload accepts a Frankfurter-shaped payload and rejects junk", () => {
  const ok = parseFxRatePayload({
    amount: 1,
    base: "EUR",
    date: "2026-08-04",
    rates: { USD: 1.15 },
  });
  expect(ok).toEqual({ base: "EUR", date: "2026-08-04", rates: { USD: 1.15 } });
  expect(parseFxRatePayload({ base: "EUR" })).toBeNull();
  expect(parseFxRatePayload(null)).toBeNull();
  expect(parseFxRatePayload({ base: "EUR", date: "x", rates: { USD: "nope" } })).toBeNull();
});

test("parseFxRatePayload ignores amount and keeps only validated rates", () => {
  expect(
    parseFxRatePayload({
      amount: "not-a-number",
      base: "USD",
      date: "2026-08-04",
      rates: { EUR: 0.8696, GBP: 0.74 },
    }),
  ).toEqual({ base: "USD", date: "2026-08-04", rates: { EUR: 0.8696, GBP: 0.74 } });
});

test.each([null, undefined, 0, "", "EUR", 42, true])(
  "parseFxRatePayload returns null for the non-object payload %p",
  (raw) => {
    expect(parseFxRatePayload(raw)).toBeNull();
  },
);

test.each([
  ["missing base", { date: "2026-08-04", rates: { USD: 1.15 } }],
  ["non-string base", { base: 1, date: "2026-08-04", rates: { USD: 1.15 } }],
  ["missing date", { base: "EUR", rates: { USD: 1.15 } }],
  ["non-string date", { base: "EUR", date: 20260804, rates: { USD: 1.15 } }],
  ["missing rates", { base: "EUR", date: "2026-08-04" }],
  ["null rates", { base: "EUR", date: "2026-08-04", rates: null }],
  ["zero rates", { base: "EUR", date: "2026-08-04", rates: 0 }],
  ["empty-string rates", { base: "EUR", date: "2026-08-04", rates: "" }],
  ["empty rates", { base: "EUR", date: "2026-08-04", rates: {} }],
  ["zero rate", { base: "EUR", date: "2026-08-04", rates: { USD: 0 } }],
  ["negative rate", { base: "EUR", date: "2026-08-04", rates: { USD: -1.15 } }],
  ["NaN rate", { base: "EUR", date: "2026-08-04", rates: { USD: Number.NaN } }],
  ["infinite rate", { base: "EUR", date: "2026-08-04", rates: { USD: Number.POSITIVE_INFINITY } }],
  ["string rate", { base: "EUR", date: "2026-08-04", rates: { USD: "1.15" } }],
] as const)("parseFxRatePayload rejects %s", (_label, payload) => {
  expect(parseFxRatePayload(payload)).toBeNull();
});

const HISTORY = {
  HUF: {
    "2026-09-04": 398, // Friday
    "2026-09-07": 400, // Monday
  },
  USD: {
    "2026-09-07": 1.08,
  },
};

test.each([
  ["exact-day hit", HISTORY, "HUF", "2026-09-07", 400],
  ["Saturday falls back to preceding Friday", HISTORY, "HUF", "2026-09-05", 398],
  ["Sunday falls back to preceding Friday", HISTORY, "HUF", "2026-09-06", 398],
  ["no entry within 10 days returns null", HISTORY, "HUF", "2026-01-01", null],
  ["unknown currency returns null", HISTORY, "XXX", "2026-09-07", null],
  ["empty history returns null", {}, "HUF", "2026-09-07", null],
  ["date exists but only for a different currency", HISTORY, "USD", "2026-09-04", null],
] as const)("rateOn: %s", (_label, history, currency, date, expected) => {
  expect(rateOn(history, currency, date)).toBe(expected);
});

test("rateOn walks backward across a month boundary", () => {
  const history = { HUF: { "2026-08-31": 397 } };
  expect(rateOn(history, "HUF", "2026-09-03")).toBe(397);
});

test("rateOn never walks forward past the requested date", () => {
  const history = { HUF: { "2026-09-08": 401 } };
  expect(rateOn(history, "HUF", "2026-09-07")).toBeNull();
});

test("rateOn returns null for a zero rate on an exact-date hit, not 0", () => {
  expect(rateOn({ HUF: { "2026-08-03": 0 } }, "HUF", "2026-08-03")).toBeNull();
});

test("rateOn returns null for a negative rate on an exact-date hit", () => {
  expect(rateOn({ HUF: { "2026-08-03": -5 } }, "HUF", "2026-08-03")).toBeNull();
});

test("rateOn returns null for a zero rate found by the backward walk, not 0", () => {
  expect(rateOn({ HUF: { "2026-08-31": 0 } }, "HUF", "2026-09-03")).toBeNull();
});

test("rateOn returns null for a negative rate found by the backward walk", () => {
  expect(rateOn({ HUF: { "2026-08-31": -5 } }, "HUF", "2026-09-03")).toBeNull();
});

test("rateOn finds a rate exactly ten calendar days back", () => {
  expect(rateOn({ HUF: { "2026-09-01": 401 } }, "HUF", "2026-09-11")).toBe(401);
});

test("rateOn stops at ten calendar days and does not reach the eleventh", () => {
  expect(rateOn({ HUF: { "2026-08-31": 402 } }, "HUF", "2026-09-11")).toBeNull();
});

test("rateOn does not return the first backward value when it is not a rate", () => {
  expect(rateOn(HISTORY, "HUF", "2026-09-09")).toBe(400);
});

test("rateOn skips a zero backward value and keeps walking", () => {
  expect(rateOn({ HUF: { "2026-09-01": 0, "2026-08-31": 398 } }, "HUF", "2026-09-02")).toBe(398);
});

test("rateOn skips a negative backward value and keeps walking", () => {
  expect(rateOn({ HUF: { "2026-09-01": -5, "2026-08-31": 398 } }, "HUF", "2026-09-02")).toBe(398);
});

test("rateOn skips a non-numeric exact-day value and falls back", () => {
  const history = {
    HUF: { "2026-09-07": "400", "2026-09-04": 398 },
  } as unknown as Record<string, Record<string, number>>;
  expect(rateOn(history, "HUF", "2026-09-07")).toBe(398);
});

test("rateOn skips a non-numeric backward value and keeps walking", () => {
  const history = {
    HUF: { "2026-09-01": "400", "2026-08-31": 398 },
  } as unknown as Record<string, Record<string, number>>;
  expect(rateOn(history, "HUF", "2026-09-02")).toBe(398);
});

test("toEur: worked example, 300000 HUF at 400 HUF/EUR is exactly 750 EUR", () => {
  expect(toEur(300000, "HUF", "2026-09-07", HISTORY)).toBe(750);
});

test("toEur: EUR passes through unchanged, no history lookup needed", () => {
  expect(toEur(123.45, "EUR", "2026-09-07", {})).toBe(123.45);
  expect(toEur(-50, "eur", "2026-09-07", {})).toBe(-50);
});

test("toEur: a negative amount preserves sign", () => {
  expect(toEur(-300000, "HUF", "2026-09-07", HISTORY)).toBe(-750);
});

test("toEur: a missing rate returns null", () => {
  expect(toEur(1000, "HUF", "2026-01-01", HISTORY)).toBeNull();
});

test("toEur: a zero rate returns null, not Infinity", () => {
  const result = toEur(1000, "HUF", "2026-08-03", { HUF: { "2026-08-03": 0 } });
  expect(result).toBeNull();
  expect(result === Infinity).toBe(false);
});

test("toEur: a zero rate with a zero amount returns null, not NaN", () => {
  expect(toEur(0, "HUF", "2026-08-03", { HUF: { "2026-08-03": 0 } })).toBeNull();
});

test("toEur: a negative rate returns null, not a division result", () => {
  expect(toEur(1000, "HUF", "2026-08-03", { HUF: { "2026-08-03": -5 } })).toBeNull();
});

test("toEur: a zero rate returns null for a negative amount too, not -Infinity", () => {
  expect(toEur(-1000, "HUF", "2026-08-03", { HUF: { "2026-08-03": 0 } })).toBeNull();
});

test("toEur: a non-numeric stored rate is treated as missing", () => {
  const history = { HUF: { "2026-08-03": "400" } } as unknown as Record<
    string,
    Record<string, number>
  >;
  expect(toEur(1000, "HUF", "2026-08-03", history)).toBeNull();
});

test.each([
  ["lowercase", "huf"],
  ["mixed case", "Huf"],
  ["padded with whitespace", " huf "],
] as const)("rateOn: %s currency resolves the same as the uppercase key", (_label, currency) => {
  expect(rateOn(HISTORY, currency, "2026-09-07")).toBe(rateOn(HISTORY, "HUF", "2026-09-07"));
});

test("toEur: a lowercase currency code resolves the same rate as its uppercase form", () => {
  expect(toEur(300000, "huf", "2026-09-07", HISTORY)).toBe(
    toEur(300000, "HUF", "2026-09-07", HISTORY),
  );
});

test("crossRate, rateOn, and toEur reject non-finite rates such as Infinity", () => {
  const infRate = { base: "EUR", date: "2026-08-03", rates: { USD: Number.POSITIVE_INFINITY } };
  expect(() => crossRate("EUR", "USD", infRate)).toThrow();
  expect(
    rateOn({ USD: { "2026-08-03": Number.POSITIVE_INFINITY } }, "USD", "2026-08-03"),
  ).toBeNull();
  expect(
    rateOn(
      { USD: { "2026-08-02": Number.POSITIVE_INFINITY, "2026-08-01": 1.1 } },
      "USD",
      "2026-08-03",
    ),
  ).toBe(1.1);
  expect(
    toEur(100, "USD", "2026-08-03", { USD: { "2026-08-03": Number.POSITIVE_INFINITY } }),
  ).toBeNull();
});
