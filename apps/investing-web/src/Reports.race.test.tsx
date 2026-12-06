// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { buildRealizedReport, type Trade } from "@lavega/core";
import { App } from "./app";
import { forgetDashboards } from "./lib/dashboardResource";
import { forgetLayout } from "./lib/layoutResource";
import { dashboard, emptyResponseFor } from "./test/fetchFixtures";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

beforeEach(() => forgetLayout());
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  forgetDashboards();
  forgetLayout();
  document.body.replaceChildren();
});

const trade = (over: Partial<Trade> & Pick<Trade, "id" | "account" | "symbol" | "side" | "date">) =>
  ({
    entity: "personal",
    broker: "trading212",
    quantity: 10,
    price: 100,
    amount: 1000,
    currency: "USD",
    commission: 1,
    ...over,
  }) as Trade;

/* Two accounts, one disposal each: the two edits below must both survive on the
 * server, which stores each report as one whole document per PUT. */
const trades: Trade[] = [
  trade({
    id: "buy-1",
    account: "ISA",
    symbol: "AAPL",
    side: "buy",
    date: "2026-03-02",
  }),
  trade({
    id: "sell-1",
    account: "ISA",
    symbol: "AAPL",
    side: "sell",
    date: "2026-04-01",
    quantity: 5,
    price: 120,
    amount: 600,
    settlement: { currency: "USD", amount: 599 },
  }),
  trade({
    id: "buy-2",
    account: "INVEST",
    symbol: "MSFT",
    side: "buy",
    date: "2026-03-03",
  }),
  trade({
    id: "sell-2",
    account: "INVEST",
    symbol: "MSFT",
    side: "sell",
    date: "2026-04-02",
    quantity: 5,
    price: 130,
    amount: 650,
    settlement: { currency: "USD", amount: 649 },
  }),
];

const report = buildRealizedReport({
  positions: [],
  trades,
  dividends: [],
  cashFlows: [],
  priceBars: [],
  presentationCurrency: "EUR",
  fxRates: [{ base: "EUR", date: "2026-03-02", rates: { USD: 1.1 } }],
  today: "2026-06-01",
});

function deferredResponse() {
  let settle: (response: Response) => void = () => {};
  const response = new Promise<Response>((resolve) => {
    settle = resolve;
  });
  return { response, settle };
}

/** Renders /reports with every user-document PUT parked, so a test decides when
 *  each save answers. */
async function renderReports() {
  const labelsPuts: Array<{ entries: Array<{ disposalId: string }> }> = [];
  const labelsFlights: Array<ReturnType<typeof deferredResponse>> = [];
  const wrappersPuts: Array<{ entries: Array<{ account: string; wrapper: string }> }> = [];
  const wrappersFlights: Array<ReturnType<typeof deferredResponse>> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/investing/disposal-labels") {
        if (init?.method === "PUT") {
          labelsPuts.push(JSON.parse(String(init.body)) as (typeof labelsPuts)[number]);
          const flight = deferredResponse();
          labelsFlights.push(flight);
          return flight.response;
        }
        return Promise.resolve(new Response(JSON.stringify({ entries: [] })));
      }
      if (url === "/api/investing/account-wrappers" && init?.method === "PUT") {
        wrappersPuts.push(JSON.parse(String(init.body)) as (typeof wrappersPuts)[number]);
        const flight = deferredResponse();
        wrappersFlights.push(flight);
        return flight.response;
      }
      if (url.startsWith("/api/investing/dashboard"))
        return Promise.resolve(new Response(JSON.stringify({ ...dashboard, realized: report })));
      return Promise.resolve(emptyResponseFor(input, init));
    }),
  );
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={["/reports"]}>
        <App />
      </MemoryRouter>,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return { container, root, labelsPuts, labelsFlights, wrappersPuts, wrappersFlights };
}

const buttonWithText = (container: HTMLElement, text: string) =>
  [...container.querySelectorAll("button")].filter((button) => button.textContent === text);

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/* Regression: two label saves started before the first PUT answers used to each
 * be built from the list the render closed over, so the second PUT erased the
 * first label on the server. */
test("two rapid label saves both land instead of the last one clobbering the first", async () => {
  const { container, root, labelsPuts, labelsFlights } = await renderReports();
  const [firstId, secondId] = report.disposals.map((disposal) => disposal.id);
  expect(firstId).toBeDefined();
  expect(secondId).toBeDefined();

  /* The rows are addressed by their symbol: the first label is still unsaved, so
   * the row it belongs to keeps offering "Label" rather than "Edit". */
  const openLabelEditor = async (symbol: string) => {
    const row = [...container.querySelectorAll('table[aria-label="Disposals"] tr')].find(
      (candidate) => candidate.textContent?.includes(symbol),
    );
    const button = [...(row?.querySelectorAll("button") ?? [])].find((candidate) =>
      ["Label", "Edit"].includes(candidate.textContent ?? ""),
    );
    expect(button).toBeDefined();
    await act(async () => {
      button!.click();
    });
  };
  const saveLabel = async () => {
    await act(async () => {
      buttonWithText(container, "Save label")[0]?.click();
    });
  };

  await openLabelEditor("AAPL");
  await saveLabel();
  expect(labelsPuts).toHaveLength(1);

  /* The second row's label is saved while the first PUT is still in flight. */
  await openLabelEditor("MSFT");
  await saveLabel();
  expect(labelsPuts).toHaveLength(1);

  await act(async () => {
    labelsFlights[0]!.settle(new Response(JSON.stringify({ entries: [] })));
    await Promise.resolve();
  });
  await flush();
  expect(labelsPuts).toHaveLength(2);

  await act(async () => {
    labelsFlights[1]!.settle(new Response(JSON.stringify({ entries: [] })));
    await Promise.resolve();
  });
  await flush();

  const saved = labelsPuts.at(-1)!.entries.map((entry) => entry.disposalId);
  expect(new Set(saved)).toEqual(new Set([firstId, secondId]));
  await act(async () => root.unmount());
});

/* Regression: the same lost update for account types. Both accounts are changed
 * before the first wrapper PUT answers, so a base rebuilt from the render's
 * report would send only the second account and reset the first to unknown. */
test("two rapid account-type changes both reach the server", async () => {
  const { container, root, wrappersPuts, wrappersFlights } = await renderReports();
  const selectFor = (account: string) =>
    container.querySelector<HTMLSelectElement>(
      `select[aria-label="Account type for trading212 ${account}"]`,
    );
  const first = selectFor("ISA");
  const second = selectFor("INVEST");
  expect(first).not.toBeNull();
  expect(second).not.toBeNull();

  const choose = async (select: HTMLSelectElement, wrapper: string) => {
    await act(async () => {
      select.value = wrapper;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      await Promise.resolve();
    });
  };

  await choose(first!, "isa");
  expect(wrappersPuts).toHaveLength(1);
  await choose(second!, "sipp");
  expect(wrappersPuts).toHaveLength(1);

  await act(async () => {
    wrappersFlights[0]!.settle(new Response(JSON.stringify({ entries: [] })));
    await Promise.resolve();
  });
  await flush();
  expect(wrappersPuts).toHaveLength(2);

  await act(async () => {
    wrappersFlights[1]!.settle(new Response(JSON.stringify({ entries: [] })));
    await Promise.resolve();
  });
  await flush();

  expect(wrappersPuts.at(-1)!.entries).toEqual(
    expect.arrayContaining([
      { broker: "trading212", account: "ISA", wrapper: "isa" },
      { broker: "trading212", account: "INVEST", wrapper: "sipp" },
    ]),
  );
  await act(async () => root.unmount());
});
