// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { dismissAlert, setAlertsOwner, useDismissedAlerts } from "./alertsResource";
import { forgetDashboards, setDashboardOwner, useDashboard } from "./dashboardResource";
import { forgetLayout } from "./layoutResource";
import { forgetPortfolioChats, portfolioChat } from "./portfolioAgents";
import { readSyncSnapshot, subscribeSyncSession } from "./syncSession";
import { resetUserScopedCaches, scopeUserScopedCaches } from "./userScope";
import { syncStateBody, dashboard } from "../test/fetchFixtures";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  forgetDashboards();
  forgetPortfolioChats();
  forgetLayout();
  setAlertsOwner(null);
  localStorage.clear();
  document.body.replaceChildren();
});

/* The stored dashboard is written in a deferred (idle) slot. */
async function flushStorage() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/* A direct read of the alerts snapshot, without mounting a component. */
function dismissedThroughProbe(): ReadonlySet<string> {
  const values: Array<ReadonlySet<string>> = [];
  function Probe() {
    values.push(useDismissedAlerts());
    return null;
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  act(() => root.render(<Probe />));
  const snapshot = values.at(-1)!;
  act(() => root.unmount());
  return snapshot;
}

test("a reset drops the cached overview and the in-memory reads behind it", async () => {
  setDashboardOwner("user-a");
  const states: string[] = [];
  function Probe() {
    states.push(useDashboard().status);
    return null;
  }
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(dashboard))),
  );
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<Probe />);
    await Promise.resolve();
    await Promise.resolve();
  });
  await act(async () => root.unmount());
  await flushStorage();
  expect(Object.keys(localStorage)).toHaveLength(1);

  resetUserScopedCaches();

  expect(Object.keys(localStorage)).toHaveLength(0);
  /* The next reader, whoever they are, starts from loading: nothing of user-a's
   * overview survives the reset in module scope either. */
  const parked = vi.fn(() => new Promise<Response>(() => {}));
  vi.stubGlobal("fetch", parked);
  const nextStates: string[] = [];
  function NextProbe() {
    nextStates.push(useDashboard().status);
    return null;
  }
  const nextRoot = createRoot(container);
  await act(async () => {
    nextRoot.render(<NextProbe />);
    await Promise.resolve();
  });
  expect(nextStates[0]).toBe("loading");
  await act(async () => nextRoot.unmount());
});

test("a reset forgets the portfolio chats and their threads", () => {
  const before = portfolioChat("warren_buffett", "thread-1");
  const shared = portfolioChat("warren_buffett", "thread-1");
  expect(shared).toBe(before);

  resetUserScopedCaches();

  /* A new Chat for the same thread id: the old one held the previous account's
   * conversation and must not stream into the next reader's page. */
  expect(portfolioChat("warren_buffett", "thread-1")).not.toBe(before);
});

test("a reset drops the signed-out account's dismissed alerts", () => {
  setAlertsOwner("user-a");
  dismissAlert("concentration_holding:ASML");
  expect([...dismissedThroughProbe()]).toEqual(["concentration_holding:ASML"]);

  resetUserScopedCaches();

  expect([...dismissedThroughProbe()]).toEqual([]);
  /* The stored choice belongs to user-a's account and stays for their next
   * sign-in; only the in-memory scope is dropped. */
  expect(localStorage.getItem("lavega.investing.dismissedAlerts.user-a")).not.toBeNull();
});

test("a reset empties the sync snapshot and stops the poll", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          JSON.stringify(
            syncStateBody({
              active: true,
              run: { id: "run-1", hop: 0, outcome: null },
              holdings: {
                status: "running",
                syncedAt: null,
                waitUntil: null,
                message: null,
                positionsRead: 2,
              },
            }),
          ),
        ),
    ),
  );
  const unsubscribe = subscribeSyncSession(() => {});
  for (let turn = 0; turn < 3; turn += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
  expect(readSyncSnapshot().broker?.status).toBe("running");

  resetUserScopedCaches();

  expect(readSyncSnapshot()).toMatchObject({
    broker: null,
    price: null,
    vault: "unknown",
    connection: "online",
  });
  unsubscribe();
});

test("scoping resets only when the signed-in account actually changes", () => {
  setAlertsOwner("user-a");
  dismissAlert("alert-a");

  expect(scopeUserScopedCaches("user-a")).toBe(true);
  expect([...dismissedThroughProbe()]).toEqual([]);

  /* What RequireAuth does straight after the reset. */
  setAlertsOwner("user-a");
  expect([...dismissedThroughProbe()]).toEqual(["alert-a"]);
  dismissAlert("alert-b");
  expect([...dismissedThroughProbe()]).toEqual(["alert-a", "alert-b"]);

  /* Same account again: the choices on screen stay. */
  expect(scopeUserScopedCaches("user-a")).toBe(false);
  expect([...dismissedThroughProbe()]).toEqual(["alert-a", "alert-b"]);

  /* A different account: nothing of the previous one survives. */
  expect(scopeUserScopedCaches("user-b")).toBe(true);
  expect([...dismissedThroughProbe()]).toEqual([]);
});

test("RequireAuth scoping preserves persisted dashboard for the incoming user so first paint is ready", async () => {
  /* Persist user-a's dashboard as if a prior visit wrote it to localStorage. */
  localStorage.setItem(
    "lavega.investing.dashboard.user-a",
    JSON.stringify({ v: 1, data: dashboard }),
  );
  /* Fresh tab scoping to user-a (same sequence RequireAuth runs on reload). */
  scopeUserScopedCaches("user-a");
  setDashboardOwner("user-a");

  expect(localStorage.getItem("lavega.investing.dashboard.user-a")).not.toBeNull();
  const parked = vi.fn(() => new Promise<Response>(() => {}));
  vi.stubGlobal("fetch", parked);
  const seen: string[] = [];
  function Probe() {
    seen.push(useDashboard().status);
    return null;
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<Probe />);
    await Promise.resolve();
  });
  expect(seen[0]).toBe("ready");
  await act(async () => root.unmount());
});
