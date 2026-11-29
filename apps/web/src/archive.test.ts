// @vitest-environment jsdom
import { expect, test } from "vitest";
import {
  DEFAULT_MODULES,
  DEFAULT_WIDGETS,
  enabledModules,
  enabledWidgets,
  normaliseWidgets,
  navModules,
} from "./components/moduleRegistry";
import {
  ARCHIVED_VIEWS,
  ARCHIVED_WIDGETS,
  SHOW_CASHBACK_CORRECTION,
  SHOW_DOCUMENTS_CARD,
  SHOW_INVOICE_FORWARDING,
  SHOW_NET_WORTH_SHARE,
  SHOW_OWN_COLUMNS_IMPORT,
  SHOW_SCOPE_SWITCH,
  initialScope,
  isArchivedView,
  isArchivedWidget,
} from "./archive";
import { getEnabledModules } from "./settings";

test("switch on archives facturen, belasting, valuta", () => {
  expect(ARCHIVED_VIEWS).toEqual(["facturen", "belasting", "valuta"]);
  expect(isArchivedView("belasting")).toBe(true);
  expect(isArchivedView("forecast")).toBe(false);
});

test("switch on archives the three business widgets", () => {
  expect(ARCHIVED_WIDGETS).toEqual(["positie", "facturen-open", "btw-stand"]);
  expect(isArchivedWidget("btw-stand")).toBe(true);
  expect(isArchivedWidget("aandacht")).toBe(false);
});

test("switch on hides the scope switch and invoice forwarding", () => {
  expect(SHOW_SCOPE_SWITCH).toBe(false);
  expect(SHOW_INVOICE_FORWARDING).toBe(false);
});

test("the Profiel cards hidden for now are off, and their code is kept", () => {
  expect(SHOW_OWN_COLUMNS_IMPORT).toBe(false);
  expect(SHOW_DOCUMENTS_CARD).toBe(false);
  expect(SHOW_CASHBACK_CORRECTION).toBe(false);
});

test("the net-worth share card is visible: sharing is on by default, so it must be switchable off", () => {
  expect(SHOW_NET_WORTH_SHARE).toBe(true);
});

test("stored prefs naming archived ids are ignored, not an error", () => {
  expect(enabledModules(["overview", "facturen", "belasting", "forecast"])).toEqual([
    "overview",
    "meldingen",
    "forecast",
  ]);
  expect(
    enabledWidgets({ on: ["btw-stand", "aandacht"], seen: ["btw-stand", "aandacht"] }),
  ).toEqual(["aandacht"]);
  expect(normaliseWidgets(["positie", "facturen-open", "btw-stand", "aandacht"])).toEqual([
    "aandacht",
  ]);
  expect(navModules(["overview", "valuta"] as never).map((m) => m.id)).toEqual(["overview"]);
});

test("a stored widget list naming the removed cards (pop-ups, room card) still resolves", () => {
  expect(
    enabledWidgets({
      on: ["intake-invite", "betaalagenda"],
      seen: ["intake-invite", "betaalagenda", "room-card"],
    }),
  ).toEqual(["betaalagenda"]);
});

test("default modules and widgets exclude archived ids", () => {
  expect(DEFAULT_MODULES.some(isArchivedView)).toBe(false);
  expect(DEFAULT_WIDGETS.some(isArchivedWidget)).toBe(false);
});

test("stored default business + switch hidden opens personal and leaves storage alone", () => {
  localStorage.setItem("lavega.defaultScope", "business");
  expect(initialScope()).toBe("personal");
  expect(localStorage.getItem("lavega.defaultScope")).toBe("business");
  // Flipping the switch on restores the stored default.
  expect(initialScope(true)).toBe("business");
  localStorage.clear();
});

test("never chosen (or garbage stored) gives the three-item default in registry order", () => {
  const four = ["overview", "optimalisatie", "accounts", "meldingen"];
  expect(DEFAULT_MODULES).toEqual(four);
  expect(enabledModules(null)).toEqual(four);
  for (const raw of ["{not json", '{"a":1}', "42"]) {
    localStorage.setItem("lavega.navModules", raw);
    expect(enabledModules(getEnabledModules())).toEqual(four);
  }
  localStorage.clear();
});

test("a legacy stored list naming plan keeps working: plan is ignored, the rest resolves in order", () => {
  expect(enabledModules(["plan", "overview", "accounts", "optimalisatie", "forecast"])).toEqual([
    "overview",
    "optimalisatie",
    "accounts",
    "meldingen",
    "forecast",
  ]);
});
