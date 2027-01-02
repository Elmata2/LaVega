import { describe, expect, test } from "vitest";
import { shellCopy } from "./copy/shell.js";
import type { BankRefreshFailureReason } from "./shellNotice.js";

describe("bank refresh failure notices (nl/en)", () => {
  const reasons: BankRefreshFailureReason[] = ["rate-limited", "bank-down", "unknown"];

  test("each reason produces distinct, non-empty copy in both nl and en without raw 'unreachable'", () => {
    for (const locale of ["nl", "en"] as const) {
      const copy = shellCopy[locale];
      const rendered = reasons.map((reason) =>
        copy.notice({ kind: "bank-refresh-failed", aspsp: "ING", reason }),
      );
      for (const text of rendered) {
        expect(text).toContain("ING");
        expect(text.toLowerCase()).not.toContain("unreachable");
      }
      expect(new Set(rendered).size).toBe(reasons.length);
    }
  });

  test("nl copy tells the user what to do (wait for rate-limited/bank-down, reconnect option for unknown)", () => {
    const nl = shellCopy.nl;
    expect(
      nl.notice({ kind: "bank-refresh-failed", aspsp: "ING", reason: "rate-limited" }),
    ).toMatch(/wacht|later/i);
    expect(nl.notice({ kind: "bank-refresh-failed", aspsp: "ING", reason: "bank-down" })).toMatch(
      /wacht|later/i,
    );
    expect(nl.notice({ kind: "bank-refresh-failed", aspsp: "ING", reason: "unknown" })).toMatch(
      /koppel.*opnieuw/i,
    );
  });

  test("en copy tells the user what to do (wait for rate-limited/bank-down, reconnect option for unknown)", () => {
    const en = shellCopy.en;
    expect(
      en.notice({ kind: "bank-refresh-failed", aspsp: "ING", reason: "rate-limited" }),
    ).toMatch(/wait|later/i);
    expect(en.notice({ kind: "bank-refresh-failed", aspsp: "ING", reason: "bank-down" })).toMatch(
      /wait|later/i,
    );
    expect(en.notice({ kind: "bank-refresh-failed", aspsp: "ING", reason: "unknown" })).toMatch(
      /reconnect/i,
    );
  });

  test("an unknown failure names the error code when there is one", () => {
    const n = { kind: "bank-refresh-failed", aspsp: "ING", reason: "unknown" } as const;
    for (const locale of ["nl", "en"] as const) {
      expect(shellCopy[locale].notice({ ...n, code: "ASPSP_ERROR" })).toContain(
        "(code ASPSP_ERROR)",
      );
      expect(shellCopy[locale].notice(n)).not.toContain("code");
    }
  });

  test("expired consent copy remains intact in both locales", () => {
    expect(shellCopy.nl.notice({ kind: "bank-consent-expired", aspsp: "ING" })).toMatch(
      /ING.*verlopen.*koppel/i,
    );
    expect(shellCopy.en.notice({ kind: "bank-consent-expired", aspsp: "ING" })).toMatch(
      /ING.*expired.*reconnect/i,
    );
  });
});

test("a refresh says when, and counts only what is new", () => {
  const at = new Date(2027, 0, 2, 16, 45).getTime();
  const n = { kind: "bank-refreshed", aspsp: "Revolut, ING", accounts: 0, at } as const;
  const { nl, en } = shellCopy;
  expect(nl.notice({ ...n, txs: 72 })).toBe(
    "Revolut, ING ververst om 16:45: 72 nieuwe transacties.",
  );
  expect(nl.notice({ ...n, txs: 0 })).toBe(
    "Revolut, ING ververst om 16:45: geen nieuwe transacties.",
  );
  expect(en.notice({ ...n, accounts: 1, txs: 1 })).toBe(
    "Revolut, ING refreshed at 16:45: 1 new account, 1 new transaction.",
  );
});

test("connecting a known bank again does not claim zero accounts", () => {
  const n = { kind: "bank-linked", aspsp: "ING", accounts: 0, txs: 3 } as const;
  expect(shellCopy.nl.notice(n)).toBe("Bank gekoppeld via ING: 3 nieuwe transacties.");
  expect(shellCopy.en.notice({ ...n, accounts: 2 })).toBe(
    "Bank connected via ING: 2 new accounts, 3 new transactions.",
  );
});
