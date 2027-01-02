// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root as ReactRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { VaultStorage } from "@lavega/adapters";
import { resetNetWorthShareStateForTests } from "./netWorthShare.js";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/* An unlocked vault: every read resolves at once, so the app reaches gate
 * "ready" without ever touching IndexedDB. Only the methods App.tsx actually
 * calls on mount/render are here — the rest of the real VaultStorage
 * interface is irrelevant to this test. `mockAccounts` is mutable per test
 * (empty by default) so a test that needs a real total to share can seed one
 * account before rendering. */
let mockAccounts: unknown[] = [];
let pendingGetAccounts: (() => Promise<unknown[]>) | null = null;
let destroyedListener: ((phase: "locked" | "destroyed" | "stalled") => void) | null = null;
function fakeStorage(): VaultStorage {
  return {
    open: async () => "opened",
    lock: () => {},
    onVaultDestroyed: (listener: (phase: "locked" | "destroyed" | "stalled") => void) => {
      destroyedListener = listener;
      return () => {
        if (destroyedListener === listener) destroyedListener = null;
      };
    },
    getAccounts: async () => (pendingGetAccounts ? pendingGetAccounts() : mockAccounts),
    getTxs: async () => [],
    getRules: async () => [],
    getTransfers: async () => [],
    putTransfers: async () => {},
    getScheduledFlows: async () => [],
    getVatSettings: async () => [],
    getInvoices: async () => [],
    getRewards: async () => [],
    getFacts: async () => [],
    getEntityProfiles: async () => [],
    getFxHistory: async () => ({}),
    getPendingInvoices: async () => [],
    getPendingNotices: async () => [],
    getBills: async () => [],
    getBillOccurrences: async () => [],
    getBillDecisions: async () => ({
      matches: [],
      marks: [],
      rejections: [],
      priceChanges: [],
    }),
    putBillPlan: async () => {},
    getValuations: async () => [],
    putValuations: async () => {},
    getDocuments: async () => [],
    putDocuments: async () => {},
    getImportSessions: async () => [],
    putImportSessions: async () => {},
    putDocumentBytes: async () => {},
    getDocumentBytes: async () => null,
    hasDocumentBytes: async () => false,
    deleteDocumentBytes: async () => {},
    listDocumentBytes: async () => [],
    deleteAllDocumentBytes: async () => {},
    exportBundle: async () => null,
    eraseDocuments: async () => 0,
  } as unknown as VaultStorage;
}

vi.mock("@lavega/adapters", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@lavega/adapters")>();
  return {
    ...actual,
    createEncryptedStorage: () => fakeStorage(),
    createRatesProvider: () => ({ getRates: async () => ({}) }),
  };
});

// hasLegacyData reaches raw IndexedDB directly (not through VaultStorage),
// which jsdom does not implement; "no legacy data" is the answer an empty
// browser gives anyway.
vi.mock("./migrate.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./migrate.js")>();
  return { ...actual, hasLegacyData: async () => false };
});

// The vault key comes from the server (or this browser's IndexedDB); neither
// exists here, and the fake storage ignores the key anyway.
vi.mock("./vaultKey.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./vaultKey.js")>();
  return { ...actual, loadVaultKey: async () => ({}) as CryptoKey };
});

let App: typeof import("./App.js").default;

const ACCOUNT = { kind: "account", id: "u1" } as const;
const SEED_ACCOUNT = {
  key: "A",
  iban: "A",
  name: "",
  bank: "",
  entity: "BV1",
  currency: "EUR",
  balance: 1234.56,
};
const puts = () =>
  shareTotalCalls().filter((c) => (c[1] as RequestInit | undefined)?.method === "PUT");

let container: HTMLElement | null = null;
let root: ReactRoot | null = null;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  App = (await import("./App.js")).default;
  resetNetWorthShareStateForTests();
  localStorage.clear();
  mockAccounts = [];
  pendingGetAccounts = null;
  destroyedListener = null;
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.includes("/api/personal/net-worth-total")) return new Response(null, { status: 200 });
    if (url.includes("/api/agent/status"))
      return new Response(JSON.stringify({ configured: false }), { status: 200 });
    return new Response(null, { status: 404 });
  });
  globalThis.fetch = fetchMock as unknown as typeof fetch;
});

const originalTZ = process.env.TZ;
afterEach(() => {
  if (originalTZ === undefined) delete process.env.TZ;
  else process.env.TZ = originalTZ;
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  vi.resetModules();
  vi.useRealTimers();
});

async function renderApp(owner: { kind: "account"; id: string } | { kind: "device" } = ACCOUNT) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<App owner={owner} />);
  });
  // The "load persisted data" and agent-status effects each resolve a
  // promise before their state lands; a couple of flushes clear both.
  await act(async () => {});
  await act(async () => {});
  return container;
}

function shareTotalCalls() {
  return fetchMock.mock.calls.filter((call: unknown[]) => {
    const input = call[0] as RequestInfo | URL;
    return (typeof input === "string" ? input : input.toString()).includes(
      "/api/personal/net-worth-total",
    );
  });
}

function openProfiel(el: HTMLElement) {
  const profileLink = el.querySelector<HTMLAnchorElement>(".shell2-rail-bottom a:last-child");
  expect(profileLink).not.toBeNull();
  act(() => {
    profileLink!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

test("fresh state: the switch is ON, and no accounts means nothing to share — no request is sent to the share route", async () => {
  const el = await renderApp();
  openProfiel(el);
  const toggle = el.querySelector<HTMLInputElement>(
    '[aria-label="Deel mijn Totale positie met LaVega Investing"]',
  );
  expect(toggle).not.toBeNull();
  expect(toggle!.checked).toBe(true);
  expect(shareTotalCalls()).toHaveLength(0);
});

test("fresh state with a known balance: one PUT with only { date, totalCents, currency }", async () => {
  mockAccounts = [SEED_ACCOUNT];
  await renderApp();
  await act(async () => {});
  expect(puts()).toHaveLength(1);
  const body = JSON.parse((puts()[0]![1] as RequestInit).body as string);
  expect(Object.keys(body).sort()).toEqual(["currency", "date", "totalCents"]);
  expect(body.totalCents).toBe(123456);
});

test("an explicit off in storage stays off: no PUT, switch unchecked", async () => {
  mockAccounts = [SEED_ACCOUNT];
  localStorage.setItem("lavega.shareNetWorth", "0");
  const el = await renderApp();
  await act(async () => {});
  expect(shareTotalCalls()).toHaveLength(0);
  openProfiel(el);
  const toggle = el.querySelector<HTMLInputElement>(
    '[aria-label="Deel mijn Totale positie met LaVega Investing"]',
  )!;
  expect(toggle.checked).toBe(false);
});

test("an explicit on in storage still shares", async () => {
  mockAccounts = [SEED_ACCOUNT];
  localStorage.setItem("lavega.shareNetWorth", "1");
  await renderApp();
  await act(async () => {});
  expect(puts()).toHaveLength(1);
});

test("browser-only use (device owner, no account): default on, yet nothing is ever sent", async () => {
  mockAccounts = [SEED_ACCOUNT];
  const el = await renderApp({ kind: "device" });
  await act(async () => {});
  expect(shareTotalCalls()).toHaveLength(0);
  openProfiel(el);
  expect(
    el.querySelector('[aria-label="Deel mijn Totale positie met LaVega Investing"]'),
  ).toBeNull();
});

test("switching the share off sends exactly one DELETE, never a PUT after it", async () => {
  localStorage.setItem("lavega.shareNetWorth", "1");
  const el = await renderApp();
  openProfiel(el);
  const toggle = el.querySelector<HTMLInputElement>(
    '[aria-label="Deel mijn Totale positie met LaVega Investing"]',
  )!;
  expect(toggle.checked).toBe(true);

  await act(async () => {
    toggle.click();
  });
  await act(async () => {});

  const calls = shareTotalCalls();
  expect(calls).toHaveLength(1);
  expect((calls[0]![1] as RequestInit | undefined)?.method).toBe("DELETE");
  expect(toggle.checked).toBe(false);
});

test("a tab left open past midnight shares under the new day, not the day it mounted", async () => {
  process.env.TZ = "UTC"; // the day boundary asserted below is the UTC one
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-09-29T23:58:00Z"));
  mockAccounts = [
    { key: "A", iban: "A", name: "", bank: "", entity: "BV1", currency: "EUR", balance: 1234.56 },
  ];
  localStorage.setItem("lavega.shareNetWorth", "1");
  const el = await renderApp();
  await act(async () => {});

  const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string);

  expect(puts()).toHaveLength(1);
  expect(bodyOf(puts()[0]!).date).toBe("2026-09-29");

  // Cross midnight, then retrigger the PUT effect the same way a real sync
  // would (accounts/txs changing): toggling the switch off and back on both
  // sit in the effect's dependency list, same as an account/tx update.
  vi.setSystemTime(new Date("2026-09-30T00:05:00Z"));
  openProfiel(el);
  const toggle = el.querySelector<HTMLInputElement>(
    '[aria-label="Deel mijn Totale positie met LaVega Investing"]',
  )!;
  expect(toggle.checked).toBe(true);
  await act(async () => {
    toggle.click();
  });
  await act(async () => {});
  await act(async () => {
    toggle.click();
  });
  await act(async () => {});

  const lastPut = puts().at(-1)!;
  expect(bodyOf(lastPut).date).toBe("2026-09-30");
});

test("another tab switching sharing off is picked up via the storage event — no PUT on this tab's next trigger", async () => {
  mockAccounts = [
    { key: "A", iban: "A", name: "", bank: "", entity: "BV1", currency: "EUR", balance: 1234.56 },
  ];
  localStorage.setItem("lavega.shareNetWorth", "1");
  const el = await renderApp();
  await act(async () => {});

  expect(puts()).toHaveLength(1); // the initial mount PUT

  // Tab B writes storage directly and its own DELETE succeeds — this tab
  // never called any of its own handlers. Real browsers fire `storage` only
  // in OTHER tabs; jsdom has no real second tab, so the test dispatches that
  // event itself to simulate this tab receiving it.
  localStorage.setItem("lavega.shareNetWorth", "0");
  await act(async () => {
    window.dispatchEvent(
      new StorageEvent("storage", { key: "lavega.shareNetWorth", newValue: "0" }),
    );
  });

  // This tab's own next trigger — an FX-mode change sits in the PUT effect's
  // dependency list exactly like a sync's accounts/txs update — must not
  // resurrect the total tab B just removed: the storage event already
  // turned shareNetWorthEnabled off here too, before this trigger fires.
  // The fx control now lives in a pop-up on Rekeningen.
  const accountsLink = el.querySelector<HTMLAnchorElement>('a[href="/app/accounts"]');
  expect(accountsLink).not.toBeNull();
  act(() => {
    accountsLink!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
  act(() => {
    el.querySelector<HTMLElement>('[data-testid="fx-settings-open"]')!.click();
  });
  const fxToggle = el.querySelector<HTMLInputElement>(
    '[aria-label="Vreemde valuta omrekenen naar euro"]',
  )!;
  await act(async () => {
    fxToggle.click();
  });
  await act(async () => {});

  expect(puts()).toHaveLength(1); // unchanged
});

test("the module grid renders inside the content container that the grid's container queries measure", async () => {
  window.history.replaceState({}, "", "/");
  mockAccounts = [
    { key: "A", iban: "A", name: "", bank: "", entity: "BV1", currency: "EUR", balance: 1234.56 },
  ];
  const el = await renderApp();
  const wrapper = el.querySelector("main#main > .shell2-content > .content-container");
  expect(wrapper, "main#main > .shell2-content > .content-container is missing").not.toBeNull();
  const grid = el.querySelector(".module-grid");
  expect(grid, "no .module-grid rendered").not.toBeNull();
  expect(grid!.closest(".content-container")).toBe(wrapper);
});

test("an unset key switched off while the DELETE fails is an explicit off at once: it survives the reset's key removal and no PUT follows", async () => {
  mockAccounts = [SEED_ACCOUNT];
  fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.includes("/api/personal/net-worth-total")) {
      return init?.method === "DELETE"
        ? new Response(null, { status: 500 })
        : new Response(null, { status: 200 });
    }
    if (url.includes("/api/agent/status"))
      return new Response(JSON.stringify({ configured: false }), { status: 200 });
    return new Response(null, { status: 404 });
  });
  const el = await renderApp();
  await act(async () => {});
  expect(localStorage.getItem("lavega.shareNetWorth")).toBeNull();
  openProfiel(el);
  const toggle = el.querySelector<HTMLInputElement>(
    '[aria-label="Deel mijn Totale positie met LaVega Investing"]',
  )!;
  await act(async () => {
    toggle.click();
  });
  await act(async () => {});
  expect(toggle.checked).toBe(false);
  expect(localStorage.getItem("lavega.shareNetWorth")).toBe("0");

  // The personal-data reset removes the pending marker.
  const { PERSONAL_LOCAL_KEYS } = await import("./vaultSync.js");
  for (const key of PERSONAL_LOCAL_KEYS) localStorage.removeItem(key);
  const { getShareNetWorthEnabled } = await import("./settings.js");
  expect(getShareNetWorthEnabled()).toBe(false);
});

test("device owner with a stale pending delete: no network call to the share route at all", async () => {
  localStorage.setItem("lavega.shareNetWorthPendingDelete", "1");
  await renderApp({ kind: "device" });
  await act(async () => {});
  expect(shareTotalCalls()).toHaveLength(0);
});

const agentCalls = (part: string) =>
  fetchMock.mock.calls.filter((call: unknown[]) => String(call[0]).includes(part));

test("device-only owner: no request to the agent settings or the feed", async () => {
  await renderApp({ kind: "device" });
  await act(async () => {});
  expect(agentCalls("/api/agent/settings")).toHaveLength(0);
  expect(agentCalls("/api/agent/feed")).toHaveLength(0);
});

test("account with the agent on: one settings request and one feed request (the badge loads it), the panel shows no alerts", async () => {
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/api/agent/settings"))
      return new Response(JSON.stringify({ settings: { enabled: true } }), { status: 200 });
    if (url.includes("/api/agent/feed"))
      return new Response(
        JSON.stringify({
          events: [
            {
              id: "e1",
              channel: "feed",
              type: "message",
              body: { text: "Je huur komt eraan." },
              createdAt: "2026-11-15T08:00:00.000Z",
            },
          ],
          next: null,
        }),
        { status: 200 },
      );
    return new Response(null, { status: 404 });
  });
  const el = await renderApp();
  await act(async () => {});
  await act(async () => {});
  expect(agentCalls("/api/agent/settings")).toHaveLength(1);
  expect(agentCalls("/api/agent/feed")).toHaveLength(1);
  expect(el.querySelector('[data-testid="instinct-section"]')).toBeNull();
  expect(el.textContent).not.toContain("Je huur komt eraan.");
});

test("mid-load cross-tab lock cancels pending vault load so stale accounts never repopulate state", async () => {
  let resolveAccounts!: (accounts: unknown[]) => void;
  pendingGetAccounts = () =>
    new Promise<unknown[]>((resolve) => {
      resolveAccounts = resolve;
    });

  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<App owner={ACCOUNT} />);
  });
  await act(async () => {});

  // Vault-load is in flight; trigger cross-tab lock before getAccounts resolves.
  await act(async () => {
    destroyedListener!("locked");
  });
  // Now resolve the stale getAccounts promise with sensitive balance data.
  await act(async () => {
    resolveAccounts([SEED_ACCOUNT]);
  });
  await act(async () => {});

  // Stale load must not repopulate accounts or trigger a net-worth PUT.
  expect(container.querySelector('[data-testid="reset-elsewhere"]')).not.toBeNull();
  expect(puts()).toHaveLength(0);
});

const refreshTriggers = () =>
  fetchMock.mock.calls
    .filter((c) => String(c[0]).includes("/api/eb/refresh"))
    .map((c) => JSON.parse((c[1] as RequestInit).body as string).trigger);

test("bank refresh: unlocking counts as the user, the hourly tick as the timer", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-09-29T08:00:00Z"));
  localStorage.setItem("lavega.ebEverConnected", "1");
  localStorage.setItem("lavega.ebLastRefreshAt", "1");
  await renderApp();
  await act(async () => {});
  expect(refreshTriggers()).toEqual(["user"]);

  // Seven hours with a key press every ten minutes, or the idle lock signs out.
  for (let i = 0; i < 42; i++) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
      window.dispatchEvent(new KeyboardEvent("keydown"));
    });
  }
  expect(refreshTriggers()).toEqual(["user", "timer"]);
});

test("bank refresh: the button counts as the user", async () => {
  localStorage.setItem("lavega.ebEverConnected", "1");
  localStorage.setItem("lavega.ebLastRefreshAt", String(Date.now()));
  mockAccounts = [SEED_ACCOUNT];
  const el = await renderApp();
  const button = [...el.querySelectorAll("button")].find((b) =>
    /ververs|refresh/i.test(`${b.textContent} ${b.getAttribute("aria-label")}`),
  );
  expect(button).toBeDefined();
  await act(async () => {
    button!.click();
  });
  await act(async () => {});
  expect(refreshTriggers()).toEqual(["user"]);
});

test("bank refresh: the 'all banks' time is set only when no bank failed", async () => {
  localStorage.setItem("lavega.ebEverConnected", "1");
  localStorage.setItem("lavega.ebLastRefreshAt", String(Date.now()));
  mockAccounts = [SEED_ACCOUNT];
  let failed: unknown[] = [{ aspsp: "ING", reason: "unknown" }];
  const base = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).includes("/api/eb/refresh")
      ? new Response(
          JSON.stringify({ refreshed: [{ aspsp: "Revolut", items: [] }], expired: [], failed }),
          { status: 200 },
        )
      : base(input, init),
  );
  const el = await renderApp();
  const press = async () => {
    const button = [...el.querySelectorAll("button")].find((b) =>
      /ververs|refresh/i.test(`${b.textContent} ${b.getAttribute("aria-label")}`),
    );
    await act(async () => button!.click());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
  };
  await press();
  expect(el.textContent).toMatch(/Revolut (ververst om|refreshed at)/);
  expect(localStorage.getItem("lavega.ebAllReadAt")).toBeNull();
  failed = [];
  await press();
  expect(localStorage.getItem("lavega.ebAllReadAt")).not.toBeNull();
});
