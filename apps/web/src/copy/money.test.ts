import { expect, test } from "vitest";
import { CATEGORY_OPTIONS } from "@lavega/core";
import { CATEGORY_LABELS, categoryLabel } from "./money.js";

/* CATEGORY_LABELS is a hand-typed table next to a hand-typed taxonomy — a typo
 * here silently breaks the picker for that one category, and a manual read of
 * both lists is not a proof. This is the mechanical one: same 25 keys as
 * CATEGORY_OPTIONS, nothing missing, nothing extra, and every `nl` value is
 * byte-identical to its own key. */

test("CATEGORY_LABELS covers exactly the CATEGORY_OPTIONS taxonomy", () => {
  expect(new Set(Object.keys(CATEGORY_LABELS))).toEqual(new Set(CATEGORY_OPTIONS));
});

/* Two stored values are English ("Online shopping", "Entertainment"). They are
 * what rules and the AI contract store, so the key cannot change; only the label
 * the Dutch reader sees does. Every other nl label equals its key. */
const DUTCH_DISPLAY_OF_ENGLISH_KEY: Record<string, string> = {
  "Online shopping": "Online winkelen",
  Entertainment: "Uitgaan & vermaak",
};

test("every nl label is byte-identical to its own key, except the two English stored values", () => {
  for (const [key, { nl }] of Object.entries(CATEGORY_LABELS)) {
    expect(nl).toBe(DUTCH_DISPLAY_OF_ENGLISH_KEY[key] ?? key);
  }
  expect(categoryLabel("nl", "Online shopping")).toBe("Online winkelen");
  expect(categoryLabel("nl", "Entertainment")).toBe("Uitgaan & vermaak");
  expect(categoryLabel("en", "Entertainment")).toBe("Entertainment");
});

test("categoryLabel renders the reader's language and falls back for the unknown", () => {
  expect(categoryLabel("nl", "Boodschappen")).toBe("Boodschappen");
  expect(categoryLabel("en", "Boodschappen")).toBe("Groceries");
  expect(categoryLabel("en", "onbekend")).toBe("Uncategorised");
  expect(categoryLabel("nl", "onbekend")).toBe("Ongecategoriseerd");
  // A category outside the table (a hand-edited import) is shown as typed.
  expect(categoryLabel("en", "Zelfverzonnen")).toBe("Zelfverzonnen");
});
