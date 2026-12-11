import { expect, test } from "vitest";
import { cardAdviceCopy } from "./cardAdvice";

test("the conditions flag is complete in both languages", () => {
  for (const l of ["nl", "en"] as const) {
    const c = cardAdviceCopy[l].heldForeign;
    expect(c.conditionFlag("X").label.length).toBeGreaterThan(0);
    expect(c.conditionFlag("X").detail.length).toBeGreaterThan(0);
  }
});

test("the conditions flag names the condition, not a reason for a missing amount", () => {
  // The flag also shows when no foreign spend is known, so it cannot claim why no amount is shown.
  expect(cardAdviceCopy.nl.heldForeign.conditionFlag("X").detail).not.toMatch(/bedrag/i);
  expect(cardAdviceCopy.en.heldForeign.conditionFlag("X").detail).not.toMatch(/amount/i);
});

test("the conditions flag names the card it belongs to, in label and detail", () => {
  for (const l of ["nl", "en"] as const) {
    const f = cardAdviceCopy[l].heldForeign.conditionFlag("Broker betaalpas");
    expect(f.label).toContain("Broker betaalpas");
    expect(f.detail).toContain("Broker betaalpas");
  }
});
