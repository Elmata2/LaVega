// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { emptyInvestingDashboard, type InvestingDashboardData } from "@lavega/core";
import {
  forgetDashboards,
  setDashboardOwner,
  useDashboard,
  type DashboardState,
} from "./dashboardResource";
import { DASHBOARD_REFRESH_EVENT } from "./syncSession";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  forgetDashboards();
});

function dashboardWithVersion(dataVersion: number): InvestingDashboardData {
  return { ...emptyInvestingDashboard(), dataVersion };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/* The stored copy is written in a deferred (idle) slot, so a test that asserts
 * on storage has to let that slot run. */
async function flushStorage() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/* Parks every idle write so a test decides when (and whether) it runs. jsdom has
 * no requestIdleCallback, so the module would otherwise use a zero-delay timer
 * that `act` may flush at an unpredictable moment. */
function parkIdleWrites() {
  const callbacks = new Map<number, () => void>();
  let next = 1;
  vi.stubGlobal("requestIdleCallback", (callback: () => void) => {
    const handle = next++;
    callbacks.set(handle, callback);
    return handle;
  });
  vi.stubGlobal("cancelIdleCallback", (handle: number) => {
    callbacks.delete(handle);
  });
  return {
    queued: () => callbacks.size,
    runAll: () => {
      for (const [handle, callback] of callbacks) {
        callbacks.delete(handle);
        callback();
      }
    },
  };
}

function mount(symbol: string | undefined, states: DashboardState[]) {
  function Probe({ querySymbol }: { querySymbol: string | undefined }) {
    const state = useDashboard(querySymbol);
    states.push(state);
    return null;
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  return { root, Probe };
}

test("resolving refresh requests in reverse order keeps the newest data displayed", async () => {
  const first = deferred<Response>();
  const second = deferred<Response>();
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      calls.push("call");
      return calls.length === 1 ? first.promise : second.promise;
    }),
  );
  const states: DashboardState[] = [];
  const { root, Probe } = mount(undefined, states);
  await act(async () => {
    root.render(<Probe querySymbol={undefined} />);
    await Promise.resolve();
  });
  await act(async () => {
    window.dispatchEvent(new Event(DASHBOARD_REFRESH_EVENT));
    await Promise.resolve();
  });
  expect(calls).toHaveLength(2);
  await act(async () => {
    second.resolve(new Response(JSON.stringify(dashboardWithVersion(2))));
    await Promise.resolve();
    await Promise.resolve();
  });
  await act(async () => {
    first.resolve(new Response(JSON.stringify(dashboardWithVersion(1))));
    await Promise.resolve();
    await Promise.resolve();
  });
  const finalState = states.at(-1)!;
  expect(finalState.status).toBe("ready");
  expect(finalState.status === "ready" && finalState.data.dataVersion).toBe(2);
  root.unmount();
});

async function showOnce(symbol: string | undefined, data: InvestingDashboardData) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(data))),
  );
  const states: DashboardState[] = [];
  const { root, Probe } = mount(symbol, states);
  await act(async () => {
    root.render(<Probe querySymbol={symbol} />);
    await Promise.resolve();
    await Promise.resolve();
  });
  await flushStorage();
  root.unmount();
  return states;
}

test("a page opened again shows its last dashboard at once while it refreshes", async () => {
  setDashboardOwner("user-a");
  await showOnce(undefined, dashboardWithVersion(1));

  const pending = deferred<Response>();
  vi.stubGlobal(
    "fetch",
    vi.fn(() => pending.promise),
  );
  const states: DashboardState[] = [];
  const { root, Probe } = mount(undefined, states);
  await act(async () => {
    root.render(<Probe querySymbol={undefined} />);
    await Promise.resolve();
  });
  expect(states.every((state) => state.status === "ready")).toBe(true);
  expect(states[0]?.status === "ready" && states[0].data.dataVersion).toBe(1);
  await act(async () => {
    pending.resolve(new Response(JSON.stringify(dashboardWithVersion(2))));
    await Promise.resolve();
    await Promise.resolve();
  });
  const finalState = states.at(-1)!;
  expect(finalState.status === "ready" && finalState.data.dataVersion).toBe(2);
  root.unmount();
});

test("a reload restores only the signed-in user's own overview", async () => {
  setDashboardOwner("user-a");
  await showOnce(undefined, dashboardWithVersion(7));

  setDashboardOwner("user-b");
  const otherUser = await showOnce(undefined, dashboardWithVersion(1));
  expect(otherUser[0]?.status).toBe("loading");

  setDashboardOwner("user-a");
  const sameUser = await showOnce(undefined, dashboardWithVersion(8));
  expect(sameUser[0]?.status === "ready" && sameUser[0].data.dataVersion).toBe(7);
});

test("signing out leaves no portfolio data in storage", async () => {
  setDashboardOwner("user-a");
  await showOnce(undefined, dashboardWithVersion(1));
  expect(Object.keys(localStorage)).not.toHaveLength(0);

  forgetDashboards();

  expect(Object.keys(localStorage)).toHaveLength(0);
  setDashboardOwner("user-a");
  expect((await showOnce(undefined, dashboardWithVersion(2)))[0]?.status).toBe("loading");
});

test("the stored overview is a versioned envelope", async () => {
  setDashboardOwner("user-a");
  await showOnce(undefined, dashboardWithVersion(4));

  const raw = JSON.parse(localStorage.getItem("lavega.investing.dashboard.user-a") ?? "null");
  expect(raw).toMatchObject({ v: 1, data: { dataVersion: 4 } });
  expect(raw.data.portfolio).toBeDefined();
});

test("a legacy raw cache entry still restores without the envelope", async () => {
  forgetDashboards();
  localStorage.setItem(
    "lavega.investing.dashboard.user-a",
    JSON.stringify(dashboardWithVersion(9)),
  );
  setDashboardOwner("user-a");

  const pending = deferred<Response>();
  vi.stubGlobal(
    "fetch",
    vi.fn(() => pending.promise),
  );
  const states: DashboardState[] = [];
  const { root, Probe } = mount(undefined, states);
  await act(async () => {
    root.render(<Probe querySymbol={undefined} />);
    await Promise.resolve();
  });
  expect(states[0]?.status === "ready" && states[0].data.dataVersion).toBe(9);
  await act(async () => root.unmount());
});

test("a pending write is dropped when the account changes before it lands", async () => {
  const idle = parkIdleWrites();
  setDashboardOwner("user-a");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(dashboardWithVersion(3)))),
  );
  const states: DashboardState[] = [];
  const { root, Probe } = mount(undefined, states);
  await act(async () => {
    root.render(<Probe querySymbol={undefined} />);
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(states.at(-1)?.status).toBe("ready");
  /* The response is in, its write is queued for the idle slot. */
  expect(idle.queued()).toBe(1);
  expect(Object.keys(localStorage)).toHaveLength(0);

  await act(async () => root.unmount());
  await act(async () => setDashboardOwner("user-b"));
  /* The owner switch cancelled it: running the queued callback does nothing. */
  expect(idle.queued()).toBe(0);
  idle.runAll();

  expect(localStorage.getItem("lavega.investing.dashboard.user-a")).toBeNull();
  expect(localStorage.getItem("lavega.investing.dashboard.user-b")).toBeNull();
});

test("signing out drops a pending write instead of persisting it", async () => {
  const idle = parkIdleWrites();
  setDashboardOwner("user-a");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(dashboardWithVersion(5)))),
  );
  const states: DashboardState[] = [];
  const { root, Probe } = mount(undefined, states);
  await act(async () => {
    root.render(<Probe querySymbol={undefined} />);
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(states.at(-1)?.status).toBe("ready");
  expect(idle.queued()).toBe(1);

  await act(async () => root.unmount());
  await act(async () => forgetDashboards());
  expect(idle.queued()).toBe(0);
  idle.runAll();

  expect(Object.keys(localStorage)).toHaveLength(0);
});

test("switching query identity shows loading, not stale data under a mismatched symbol", async () => {
  const aaa = deferred<Response>();
  const bbb = deferred<Response>();
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) =>
      String(input).includes("BBB") ? bbb.promise : aaa.promise,
    ),
  );
  const states: DashboardState[] = [];
  const { root, Probe } = mount("AAA", states);
  await act(async () => {
    root.render(<Probe querySymbol="AAA" />);
    await Promise.resolve();
  });
  await act(async () => {
    aaa.resolve(new Response(JSON.stringify(dashboardWithVersion(1))));
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(states.at(-1)!.status).toBe("ready");
  await act(async () => {
    root.render(<Probe querySymbol="BBB" />);
    await Promise.resolve();
  });
  expect(states.at(-1)!.status).toBe("loading");
  await act(async () => {
    bbb.resolve(new Response(JSON.stringify(dashboardWithVersion(2))));
    await Promise.resolve();
    await Promise.resolve();
  });
  const finalState = states.at(-1)!;
  expect(finalState.status).toBe("ready");
  expect(finalState.status === "ready" && finalState.data.dataVersion).toBe(2);
  root.unmount();
});

test("a refresh failure after a valid response keeps the data and reports the error", async () => {
  const first = deferred<Response>();
  vi.stubGlobal(
    "fetch",
    vi.fn(() => first.promise),
  );
  const states: DashboardState[] = [];
  const { root, Probe } = mount(undefined, states);
  await act(async () => {
    root.render(<Probe querySymbol={undefined} />);
    await Promise.resolve();
  });
  await act(async () => {
    first.resolve(new Response(JSON.stringify(dashboardWithVersion(1))));
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(states.at(-1)!.status).toBe("ready");

  const second = deferred<Response>();
  vi.stubGlobal(
    "fetch",
    vi.fn(() => second.promise),
  );
  await act(async () => {
    window.dispatchEvent(new Event(DASHBOARD_REFRESH_EVENT));
    second.resolve(new Response("", { status: 503 }));
    await Promise.resolve();
    await Promise.resolve();
  });
  const finalState = states.at(-1)!;
  expect(finalState.status).toBe("ready");
  expect(finalState.status === "ready" && finalState.data.dataVersion).toBe(1);
  expect(finalState.status === "ready" && finalState.refreshError).toBeTruthy();
  root.unmount();
});

test("a refresh failure on a symbol page keeps that symbol's data and reports the error", async () => {
  const first = deferred<Response>();
  vi.stubGlobal(
    "fetch",
    vi.fn(() => first.promise),
  );
  const states: DashboardState[] = [];
  const { root, Probe } = mount("AAA", states);
  await act(async () => {
    root.render(<Probe querySymbol="AAA" />);
    await Promise.resolve();
  });
  await act(async () => {
    first.resolve(new Response(JSON.stringify(dashboardWithVersion(1))));
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(states.at(-1)!.status).toBe("ready");
  const statesBeforeRefresh = states.length;

  const second = deferred<Response>();
  vi.stubGlobal(
    "fetch",
    vi.fn(() => second.promise),
  );
  await act(async () => {
    window.dispatchEvent(new Event(DASHBOARD_REFRESH_EVENT));
    second.resolve(new Response("", { status: 503 }));
    await Promise.resolve();
    await Promise.resolve();
  });
  const finalState = states.at(-1)!;
  expect(finalState.status).toBe("ready");
  expect(finalState.status === "ready" && finalState.data.dataVersion).toBe(1);
  expect(finalState.status === "ready" && finalState.refreshError).toBeTruthy();
  expect(states.slice(statesBeforeRefresh).every((state) => state.status === "ready")).toBe(true);
  root.unmount();
});

test("a non-object entry inside an array still renders through the repair path", async () => {
  const payload = {
    ...emptyInvestingDashboard(),
    positions: [null, { symbol: "KEPT" }],
  } as unknown;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(payload))),
  );
  const states: DashboardState[] = [];
  const { root, Probe } = mount(undefined, states);
  await act(async () => {
    root.render(<Probe querySymbol={undefined} />);
    await Promise.resolve();
    await Promise.resolve();
  });
  const state = states.at(-1)!;
  expect(state.status).toBe("ready");
  expect(state.status === "ready" && state.data.positions).toEqual([{ symbol: "KEPT" }]);
  root.unmount();
});

test("a payload missing a required field is rejected instead of crashing the page", async () => {
  const { benchmarks: _benchmarks, ...withoutBenchmarks } = dashboardWithVersion(1);
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response(JSON.stringify(withoutBenchmarks)))),
  );
  const states: DashboardState[] = [];
  const { root, Probe } = mount(undefined, states);
  await act(async () => {
    root.render(<Probe querySymbol={undefined} />);
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(states.at(-1)!.status).toBe("error");
  root.unmount();
});

test("unmounting aborts the request in flight so a late resolution cannot update state", async () => {
  const pending = deferred<Response>();
  vi.stubGlobal(
    "fetch",
    vi.fn(() => pending.promise),
  );
  const states: DashboardState[] = [];
  const { root, Probe } = mount(undefined, states);
  await act(async () => {
    root.render(<Probe querySymbol={undefined} />);
    await Promise.resolve();
  });
  const countBeforeUnmount = states.length;
  await act(async () => {
    root.unmount();
  });
  await act(async () => {
    pending.resolve(new Response(JSON.stringify(dashboardWithVersion(1))));
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(states).toHaveLength(countBeforeUnmount);
});

function Consumer({
  querySymbol,
  states,
}: {
  querySymbol: string | undefined;
  states: DashboardState[];
}) {
  states.push(useDashboard(querySymbol));
  return null;
}

function mountTwo(first: string | undefined, second: string | undefined) {
  const a: DashboardState[] = [];
  const b: DashboardState[] = [];
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  return { root, a, b, container, first, second };
}

test("two consumers of one identity share one request and one model", async () => {
  const pending = deferred<Response>();
  const fetcher = vi.fn(() => pending.promise);
  vi.stubGlobal("fetch", fetcher);
  const { root, a, b, first, second } = mountTwo(undefined, undefined);
  await act(async () => {
    root.render(
      <>
        <Consumer querySymbol={first} states={a} />
        <Consumer querySymbol={second} states={b} />
      </>,
    );
    await Promise.resolve();
  });
  expect(fetcher).toHaveBeenCalledTimes(1);
  await act(async () => {
    pending.resolve(new Response(JSON.stringify(dashboardWithVersion(4))));
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(a.at(-1)?.status).toBe("ready");
  const finalA = a.at(-1)!;
  const finalB = b.at(-1)!;
  expect(finalA.status === "ready" && finalA.data.dataVersion).toBe(4);
  expect(finalB.status === "ready" && finalB.data.dataVersion).toBe(4);
  await act(async () => {
    await Promise.resolve();
    root.unmount();
  });
});

test("a consumer of a different identity makes its own request", async () => {
  const fetcher = vi.fn((input: RequestInfo | URL) =>
    Promise.resolve(
      new Response(JSON.stringify(dashboardWithVersion(String(input).includes("BBB") ? 2 : 1))),
    ),
  );
  vi.stubGlobal("fetch", fetcher);
  const { root, a, b, first, second } = mountTwo("AAA", "BBB");
  await act(async () => {
    root.render(
      <>
        <Consumer querySymbol={first} states={a} />
        <Consumer querySymbol={second} states={b} />
      </>,
    );
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(fetcher).toHaveBeenCalledTimes(2);
  const finalA = a.at(-1)!;
  const finalB = b.at(-1)!;
  expect(finalA.status === "ready" && finalA.data.dataVersion).toBe(1);
  expect(finalB.status === "ready" && finalB.data.dataVersion).toBe(2);
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    root.unmount();
  });
});

test("one refresh event reloads a shared identity once and updates every subscriber", async () => {
  let version = 0;
  const fetcher = vi.fn(() => {
    version += 1;
    return Promise.resolve(new Response(JSON.stringify(dashboardWithVersion(version))));
  });
  vi.stubGlobal("fetch", fetcher);
  const { root, a, b, first, second } = mountTwo(undefined, undefined);
  await act(async () => {
    root.render(
      <>
        <Consumer querySymbol={first} states={a} />
        <Consumer querySymbol={second} states={b} />
      </>,
    );
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(fetcher).toHaveBeenCalledTimes(1);
  await act(async () => {
    window.dispatchEvent(new Event(DASHBOARD_REFRESH_EVENT));
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(fetcher).toHaveBeenCalledTimes(2);
  const finalA = a.at(-1)!;
  const finalB = b.at(-1)!;
  expect(finalA.status === "ready" && finalA.data.dataVersion).toBe(2);
  expect(finalB.status === "ready" && finalB.data.dataVersion).toBe(2);
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    root.unmount();
  });
});

test("the cash-aware allocation ladder survives the dashboard decode", async () => {
  const data = dashboardWithVersion(1);
  const ladderRow = (key: string, label: string, kind: "holding" | "cash" | "unclassified") => ({
    key,
    label,
    kind,
    value: 300,
    weight: 0.5,
    unpriced: false,
  });
  data.allocation = {
    ...data.allocation,
    ladder: {
      instrument: {
        rows: [ladderRow("AAPL", "Apple", "holding"), ladderRow("cash", "Cash", "cash")],
        cash: 300,
        holdings: 300,
        total: 600,
        denominator: 600,
        denominatorRule: "max(cash + holdings, holdings)",
        weightsSum: 1,
        unpriced: [],
      },
      entity: {
        rows: [ladderRow("personal", "personal", "holding")],
        cash: 300,
        holdings: 300,
        total: 600,
        denominator: 600,
        denominatorRule: "max(cash + holdings, holdings)",
        weightsSum: 1,
        unpriced: [],
      },
    },
  };

  const states = await showOnce(undefined, data);
  const ready = states.at(-1)!;
  expect(ready.status).toBe("ready");
  expect(ready.status === "ready" ? ready.data.allocation.ladder?.instrument.cash : null).toBe(300);
});

test("the platform allocation survives the dashboard decode", async () => {
  const data = dashboardWithVersion(1);
  data.allocation = {
    ...data.allocation,
    broker: {
      buckets: [{ key: "degiro", label: "DeGiro", value: null, unpriced: true }],
      unpriced: ["XS00PF000003"],
    },
  };

  const states = await showOnce(undefined, data);
  const ready = states.at(-1)!;
  expect(ready.status).toBe("ready");
  expect(ready.status === "ready" ? ready.data.allocation.broker?.buckets[0]?.label : null).toBe(
    "DeGiro",
  );
});

/* A fetch stub whose every call parks until the test answers it, so a request
 * can still be in flight when the signed-in account changes. */
function parkedFetch() {
  const calls: Array<{ signal: AbortSignal | undefined; settle: (response: Response) => void }> =
    [];
  vi.stubGlobal(
    "fetch",
    vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      const parked = new Promise<Response>((resolve) => {
        calls.push({ signal: init?.signal ?? undefined, settle: resolve });
      });
      return parked;
    }),
  );
  return calls;
}

test("switching owner aborts the request in flight and never shows or stores its answer", async () => {
  setDashboardOwner("user-a");
  const calls = parkedFetch();
  const states: DashboardState[] = [];
  const { root, Probe } = mount(undefined, states);
  await act(async () => {
    root.render(<Probe querySymbol={undefined} />);
    await Promise.resolve();
  });
  expect(calls).toHaveLength(1);

  /* A refresh belongs to user A when the session switches to user B. */
  await act(async () => {
    window.dispatchEvent(new Event(DASHBOARD_REFRESH_EVENT));
    await Promise.resolve();
  });
  expect(calls).toHaveLength(2);

  await act(async () => {
    setDashboardOwner("user-b");
    await Promise.resolve();
  });
  /* Aborted, and the mounted consumer re-reads under the new owner instead of
   * keeping the previous account's entry. */
  expect(calls[1]?.signal?.aborted).toBe(true);
  expect(states.at(-1)?.status).toBe("loading");
  expect(calls).toHaveLength(3);

  const seenAfterSwitch = states.length;
  await act(async () => {
    calls[1]!.settle(new Response(JSON.stringify(dashboardWithVersion(99))));
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(
    states
      .slice(seenAfterSwitch)
      .some((state) => state.status === "ready" && state.data.dataVersion === 99),
  ).toBe(false);
  expect(localStorage.getItem("lavega.investing.dashboard.user-b")).toBeNull();

  await act(async () => {
    calls[2]!.settle(new Response(JSON.stringify(dashboardWithVersion(2))));
    await Promise.resolve();
    await Promise.resolve();
  });
  const finalState = states.at(-1)!;
  expect(finalState.status === "ready" && finalState.data.dataVersion).toBe(2);
  await flushStorage();
  expect(localStorage.getItem("lavega.investing.dashboard.user-b")).toContain('"dataVersion":2');
  root.unmount();
});

test("signing out drops the cached overview and a late answer cannot repopulate it", async () => {
  setDashboardOwner("user-a");
  const calls = parkedFetch();
  const states: DashboardState[] = [];
  const { root, Probe } = mount(undefined, states);
  await act(async () => {
    root.render(<Probe querySymbol={undefined} />);
    await Promise.resolve();
  });
  await act(async () => {
    calls[0]!.settle(new Response(JSON.stringify(dashboardWithVersion(5))));
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(states.at(-1)?.status).toBe("ready");

  await act(async () => {
    window.dispatchEvent(new Event(DASHBOARD_REFRESH_EVENT));
    await Promise.resolve();
  });
  expect(calls).toHaveLength(2);

  await act(async () => {
    forgetDashboards();
    await Promise.resolve();
  });
  expect(calls[1]?.signal?.aborted).toBe(true);
  expect(states.at(-1)?.status).toBe("loading");
  expect(Object.keys(localStorage)).toHaveLength(0);

  await act(async () => {
    calls[1]!.settle(new Response(JSON.stringify(dashboardWithVersion(6))));
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(Object.keys(localStorage)).toHaveLength(0);
  expect(states.at(-1)?.status).toBe("loading");
  root.unmount();
});

test("an owner switch drops the overview on screen and re-reads for the new owner", async () => {
  setDashboardOwner("user-a");
  const calls = parkedFetch();
  const states: DashboardState[] = [];
  const { root, Probe } = mount(undefined, states);
  await act(async () => {
    root.render(<Probe querySymbol={undefined} />);
    await Promise.resolve();
  });
  await act(async () => {
    calls[0]!.settle(new Response(JSON.stringify(dashboardWithVersion(7))));
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(states.at(-1)?.status).toBe("ready");

  await act(async () => {
    setDashboardOwner("user-b");
    await Promise.resolve();
  });
  /* user-b has no cached overview, so the mounted page reads as loading again
   * instead of keeping user-a's portfolio on screen, and it starts its own
   * read. */
  expect(states.at(-1)?.status).toBe("loading");
  expect(calls).toHaveLength(2);
  root.unmount();
});
