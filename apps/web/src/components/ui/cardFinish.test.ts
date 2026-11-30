import { describe, expect, it } from "vitest";
import { FINISHES, pickFinish } from "./cardFinish.js";

describe("pickFinish", () => {
  it("is deterministic", () => {
    expect(pickFinish("ING", "Creditcard")).toBe(pickFinish("ING", "Creditcard"));
  });
  it("sends premium names to black or graphite", () => {
    expect(pickFinish("X", "Revolut Metal").id).toBe("graphite");
    expect(pickFinish("X", "Amex Platinum").id).toBe("graphite");
    expect(pickFinish("X", "Card Black").id).toBe("black");
  });
  it("always returns a known finish", () => {
    for (const p of ["a", "b", "Gold", "Basic", ""])
      expect(FINISHES).toContain(pickFinish("Bank", p));
  });
});
