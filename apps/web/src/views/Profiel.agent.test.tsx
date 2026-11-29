// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { VaultStorage } from "@lavega/adapters";
import { entitySummaries } from "@lavega/core";
import { instinctCopy } from "../copy/instinct.js";

vi.mock("../authClient.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../authClient.js")>()),
  useAuthState: () => ({
    state: { kind: "signed-in", id: "u1", email: "a@example.nl" },
    refresh: () => {},
  }),
}));
import Profiel from "./Profiel";
import { forgetMemoryTheme } from "../hooks/useTheme";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLElement | null = null;
beforeEach(() => {
  forgetMemoryTheme();
  localStorage.clear();
  document.cookie = "lavega_locale=nl";
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("{}", { status: 503 })),
  );
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  document.body.replaceChildren();
  root = null;
  container = null;
  vi.unstubAllGlobals();
});

const storage = {
  export: () => null,
  restore: async () => false,
  getAccounts: async () => [],
  getFacts: async () => [],
  putFacts: async () => {},
} as unknown as VaultStorage;

test("Profiel no longer renders the daily message settings, signed in or not", async () => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <Profiel
        owner={{ kind: "account", id: "u1" }}
        entities={entitySummaries([], [])}
        onClassifyEntity={() => {}}
        homeCountry="NL"
        onHomeCountryChange={() => {}}
        homeRegion=""
        onHomeRegionChange={() => {}}
        shareNetWorthEnabled={false}
        onShareNetWorthEnabledChange={() => {}}
        shareNetWorthPendingDelete={false}
        ownerName={{ first: "Anna", last: "de Vries" }}
        onOwnerNameChange={() => {}}
        onLock={() => {}}
        entity="Persoonlijk"
        onEntityChange={() => {}}
        busy={false}
        problems={[]}
        onRefreshBank={() => {}}
        storage={storage}
        asOf="2026-08-16"
        onRestored={() => {}}
        planUnlocked={false}
      />,
    ),
  );
  await act(async () => {});
  const text = container.textContent ?? "";
  expect(text).not.toContain(instinctCopy.nl.title);
  expect(text).not.toContain(instinctCopy.nl.switchLabel);
  // Name fields stay.
  const inputs = [...container.querySelectorAll("input")].map((i) => i.value);
  expect(inputs).toContain("Anna");
  expect(inputs).toContain("de Vries");
});
