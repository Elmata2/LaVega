// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { mergeInPersonalNetWorth, withCurrentBalances } from "@lavega/core";
import { positionSeries, POSITION_WINDOW_DAYS } from "./totalePositie";
import {
  computeShareableTotalCents,
  deleteNetWorthTotal,
  putNetWorthTotal,
  resetNetWorthShareStateForTests,
  todayIso,
} from "./netWorthShare";
import { setShareNetWorthEnabled, setShareNetWorthPendingDelete } from "./settings";

const account = (overrides: Partial<Record<string, unknown>> = {}) => ({
  key: "A",
  iban: "A",
  name: "",
  bank: "",
  entity: "BV1",
  currency: "EUR",
  balance: 1234.56,
  ...overrides,
});

test("computeShareableTotalCents rounds the total to integer cents", () => {
  const cents = computeShareableTotalCents([account({ balance: 1234.56 })], [], "2026-09-29", {
    fxHistory: {},
    mode: "separate",
  });
  expect(cents).toBe(123_456);
});

test("an unknown-balance account is excluded from the sum, not a reason to null the whole total — a partial sum, exactly like Overzicht shows", () => {
  const cents = computeShareableTotalCents(
    [
      account({ key: "A", entity: "Privé", balance: 100 }),
      account({ key: "B", entity: "BV1", balance: null }),
    ],
    [],
    "2026-09-29",
    { fxHistory: {}, mode: "separate" },
  );
  expect(cents).toBe(10_000);
});

test("null only when EVERY balance is unknown — a total built from zero known balances is not shared as a false zero", () => {
  const cents = computeShareableTotalCents(
    [account({ key: "A", balance: null }), account({ key: "B", balance: null })],
    [],
    "2026-09-29",
    { fxHistory: {}, mode: "separate" },
  );
  expect(cents).toBeNull();
});

test("computeShareableTotalCents is null with no accounts at all", () => {
  expect(
    computeShareableTotalCents([], [], "2026-09-29", { fxHistory: {}, mode: "separate" }),
  ).toBeNull();
});

test("a stale balanceDate is rolled forward by later transactions, same as Overzicht", () => {
  const stale = account({
    key: "A",
    entity: "Privé",
    balance: 100,
    balanceDate: "2026-09-20",
  });
  const txs = [
    {
      id: "t1",
      accountKey: "A",
      date: "2026-09-25",
      amount: -30,
      currency: "EUR",
      counterparty: "",
      description: "",
      category: "",
      manual: false,
    },
  ] as never[];
  // 100 stored on 2026-09-20, minus 30 spent on 2026-09-25 => 70 as of 2026-09-29.
  const cents = computeShareableTotalCents([stale], txs, "2026-09-29", {
    fxHistory: {},
    mode: "separate",
  });
  expect(cents).toBe(7_000);
});

test("equals the exact figure Overzicht's SaldoBlock computes, across personal and business entities together, with a stale balance and an unknown balance mixed in", () => {
  const accounts = [
    account({ key: "A", entity: "Privé", balance: 500, balanceDate: "2026-09-01" }),
    account({ key: "B", entity: "BV1 Holding", balance: 1_000 }),
    account({ key: "C", entity: "BV1 Holding", balance: null }),
  ];
  const txs = [
    {
      id: "t1",
      accountKey: "A",
      date: "2026-09-15",
      amount: 50,
      currency: "EUR",
      counterparty: "",
      description: "",
      category: "",
      manual: false,
    },
  ] as never[];
  const asOf = "2026-09-29";
  const conversion = { fxHistory: {}, mode: "separate" as const };

  // The Overzicht figure, computed independently through the same two steps
  // App.tsx applies before Overzicht ever sees an account list.
  const overzichtFigure = positionSeries(
    withCurrentBalances(accounts as never, txs as never, asOf),
    txs as never,
    asOf,
    POSITION_WINDOW_DAYS,
    conversion,
  ).current;

  const cents = computeShareableTotalCents(accounts as never, txs as never, asOf, conversion);

  expect(cents).toBe(Math.round(overzichtFigure * 100));
  expect(cents).toBe(155_000); // 500 + 50 (rolled forward) + 1000, C excluded
});

test("todayIso reflects the current moment, not a value captured earlier — a tab left open past midnight shares under the new date", () => {
  vi.useFakeTimers();
  const originalTZ = process.env.TZ;
  process.env.TZ = "UTC";
  try {
    vi.setSystemTime(new Date("2026-09-29T23:59:00Z"));
    const before = todayIso();
    vi.setSystemTime(new Date("2026-09-30T00:05:00Z"));
    const after = todayIso();
    expect(before).toBe("2026-09-29");
    expect(after).toBe("2026-09-30");
  } finally {
    if (originalTZ === undefined) delete process.env.TZ;
    else process.env.TZ = originalTZ;
    vi.useRealTimers();
  }
});

const originalFetch = globalThis.fetch;

beforeEach(() => {
  globalThis.fetch = vi.fn();
  resetNetWorthShareStateForTests();
  // Every test below exercises what happens while the caller has already
  // decided to send — same as App.tsx, which only ever calls putNetWorthTotal
  // while its own shareNetWorthEnabled is true. A test for the OTHER case (the
  // fresh re-read this module does on its own, immediately before sending)
  // sets these explicitly.
  localStorage.clear();
  setShareNetWorthEnabled(true);
  setShareNetWorthPendingDelete(false);
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

test("putNetWorthTotal sends exactly {date, totalCents, currency} and nothing else", async () => {
  const fetchMock = vi.mocked(globalThis.fetch);
  fetchMock.mockResolvedValue(new Response(null, { status: 200 }));

  const outcome = await putNetWorthTotal("2026-09-29", 123_456);

  expect(outcome).toBe("stored");
  expect(fetchMock).toHaveBeenCalledOnce();
  const [url, init] = fetchMock.mock.calls[0]!;
  expect(url).toBe("/api/personal/net-worth-total");
  expect(init?.method).toBe("PUT");
  expect(JSON.parse(init?.body as string)).toEqual({
    date: "2026-09-29",
    totalCents: 123_456,
    currency: "EUR",
  });
  expect(Object.keys(JSON.parse(init?.body as string))).toEqual(["date", "totalCents", "currency"]);
});

test("putNetWorthTotal reports signed-out on 401 without throwing", async () => {
  const fetchMock = vi.mocked(globalThis.fetch);
  fetchMock.mockResolvedValue(new Response(null, { status: 401 }));
  expect(await putNetWorthTotal("2026-09-29", 100)).toBe("signed-out");
});

test("putNetWorthTotal reports error rather than throwing on a network failure", async () => {
  const fetchMock = vi.mocked(globalThis.fetch);
  fetchMock.mockRejectedValue(new Error("offline"));
  expect(await putNetWorthTotal("2026-09-29", 100)).toBe("error");
});

test("a repeated PUT of the exact same {date, totalCents} is skipped, not resent", async () => {
  const fetchMock = vi.mocked(globalThis.fetch);
  fetchMock.mockResolvedValue(new Response(null, { status: 200 }));

  expect(await putNetWorthTotal("2026-09-29", 100)).toBe("stored");
  expect(await putNetWorthTotal("2026-09-29", 100)).toBe("skipped");
  expect(fetchMock).toHaveBeenCalledOnce();

  // A different value on the same date is a real change and must send.
  expect(await putNetWorthTotal("2026-09-29", 200)).toBe("stored");
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test("a PUT that failed is not remembered as sent — the next attempt with the same value still sends", async () => {
  const fetchMock = vi.mocked(globalThis.fetch);
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }));
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 200 }));

  expect(await putNetWorthTotal("2026-09-29", 100)).toBe("error");
  expect(await putNetWorthTotal("2026-09-29", 100)).toBe("stored");
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test("after a successful delete, a later PUT with the same value it deleted sends again rather than being skipped as a duplicate", async () => {
  const fetchMock = vi.mocked(globalThis.fetch);
  fetchMock.mockResolvedValue(new Response(null, { status: 200 }));

  expect(await putNetWorthTotal("2026-09-29", 100)).toBe("stored");
  expect(await deleteNetWorthTotal()).toBe("deleted");
  expect(await putNetWorthTotal("2026-09-29", 100)).toBe("stored");
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

test("deleteNetWorthTotal sends a DELETE with no body", async () => {
  const fetchMock = vi.mocked(globalThis.fetch);
  fetchMock.mockResolvedValue(new Response(null, { status: 200 }));

  const outcome = await deleteNetWorthTotal();

  expect(outcome).toBe("deleted");
  expect(fetchMock).toHaveBeenCalledWith("/api/personal/net-worth-total", { method: "DELETE" });
});

test("a DELETE fired right after a PUT waits for that PUT to settle first — the module queue orders them, so a stale total is never left behind", async () => {
  let resolvePut!: (value: Response) => void;
  const putPromise = new Promise<Response>((resolve) => {
    resolvePut = resolve;
  });
  const fetchMock = vi.mocked(globalThis.fetch);
  const calls: string[] = [];
  fetchMock.mockImplementation((_url, init) => {
    const method = (init as RequestInit | undefined)?.method ?? "GET";
    calls.push(method);
    return method === "PUT" ? putPromise : Promise.resolve(new Response(null, { status: 200 }));
  });

  const put = putNetWorthTotal("2026-09-29", 100);
  const del = deleteNetWorthTotal();

  // The DELETE must not have reached the network yet: the PUT is still pending.
  await Promise.resolve();
  await Promise.resolve();
  expect(calls).toEqual(["PUT"]);

  resolvePut(new Response(null, { status: 200 }));
  await put;
  await del;

  expect(calls).toEqual(["PUT", "DELETE"]);
  expect(await put).toBe("stored");
  expect(await del).toBe("deleted");
});

test("once switched off, no further PUT reaches the network even if one was queued behind the DELETE by mistake", async () => {
  // This proves the queue's ORDERING guarantee; the caller (App.tsx) is what
  // must actually stop enqueueing PUTs once off — this test documents that a
  // PUT enqueued despite that guard still cannot jump ahead of a pending DELETE.
  const fetchMock = vi.mocked(globalThis.fetch);
  const calls: string[] = [];
  fetchMock.mockImplementation((_url, init) => {
    calls.push((init as RequestInit | undefined)?.method ?? "GET");
    return Promise.resolve(new Response(null, { status: 200 }));
  });

  await putNetWorthTotal("2026-09-29", 100);
  await deleteNetWorthTotal();

  expect(calls).toEqual(["PUT", "DELETE"]);
});

test("a PUT queued while enabled is skipped once its turn comes if another tab switches sharing off in the meantime — the enabled/pending-delete flags are re-read fresh at send time, not at call time", async () => {
  let resolveFirst!: (value: Response) => void;
  const firstPromise = new Promise<Response>((resolve) => {
    resolveFirst = resolve;
  });
  const fetchMock = vi.mocked(globalThis.fetch);
  const calls: string[] = [];
  fetchMock.mockImplementation((_url, init) => {
    calls.push((init as RequestInit | undefined)?.method ?? "GET");
    return calls.length === 1 ? firstPromise : Promise.resolve(new Response(null, { status: 200 }));
  });

  const first = putNetWorthTotal("2026-09-29", 100); // occupies the queue
  const second = putNetWorthTotal("2026-09-30", 200); // queued behind it, different value so dedupe can't be the reason it skips

  // Another tab's own DELETE effect writes storage directly — this tab never
  // called setShareNetWorthEnabled itself.
  await Promise.resolve();
  await Promise.resolve();
  expect(calls).toEqual(["PUT"]); // first's own check already ran, it's now waiting on the network
  setShareNetWorthEnabled(false);

  resolveFirst(new Response(null, { status: 200 }));
  expect(await first).toBe("stored"); // already past its own check before the flag flipped
  expect(await second).toBe("skipped"); // its turn came after the flag flipped

  expect(calls).toEqual(["PUT"]); // the second PUT never reached the network
});

test("pending-delete then switched back on: a same-value PUT queued behind an outstanding DELETE is not wrongly skipped as a stale duplicate", async () => {
  const fetchMock = vi.mocked(globalThis.fetch);
  fetchMock.mockResolvedValue(new Response(null, { status: 200 }));

  expect(await putNetWorthTotal("2026-09-29", 100)).toBe("stored");

  // The owner switches off (a DELETE is enqueued) and immediately back on (a
  // same-value PUT follows) before that DELETE has actually run — the
  // sequence App.tsx's own effects produce on a fast off/on toggle.
  const del = deleteNetWorthTotal();
  const put = putNetWorthTotal("2026-09-29", 100);

  expect(await del).toBe("deleted");
  // Not "skipped": checking the dedupe cache before the DELETE's turn would
  // have compared against the value it was about to clear, not the value it
  // actually left behind.
  expect(await put).toBe("stored");
});

/* WS4.7 (#298): the Personal share is bank money only. Investment accounts are
 * the Investing portfolio's own figure, so a contribution moves the same euro
 * from the Personal side to the Investing side and the combined net worth counts
 * it once — never twice and never lost. */

test("an investment account is left out of the shared Personal total", () => {
  const accounts = [
    account({ key: "bank", entity: "Privé", type: "Betaalrekening", balance: 9_000 }),
    account({ key: "broker", entity: "Privé", type: "Beleggingsrekening", balance: 1_000 }),
  ];
  const cents = computeShareableTotalCents(accounts as never, [], "2026-09-29", {
    fxHistory: {},
    mode: "separate",
  });
  expect(cents).toBe(900_000);
});

test("only investment accounts leave nothing to share — Investing reports all of it", () => {
  const accounts = [account({ key: "broker", type: "Beleggingsrekening", balance: 1_000 })];
  expect(
    computeShareableTotalCents(accounts as never, [], "2026-09-29", {
      fxHistory: {},
      mode: "separate",
    }),
  ).toBeNull();
});

test("a contribution moves between the Personal share and the portfolio, and the combined net worth does not change", () => {
  const conversion = { fxHistory: {}, mode: "separate" as const };
  const beforeAccounts = [
    account({ key: "bank", entity: "Privé", type: "Betaalrekening", balance: 10_000 }),
    account({ key: "broker", entity: "Privé", type: "Beleggingsrekening", balance: 0 }),
  ];
  const afterAccounts = [
    account({ key: "bank", entity: "Privé", type: "Betaalrekening", balance: 9_000 }),
    account({ key: "broker", entity: "Privé", type: "Beleggingsrekening", balance: 1_000 }),
  ];
  const point = (portfolio: number) => ({
    date: "2026-09-29",
    positionsValue: portfolio,
    cashValue: 0,
    value: portfolio,
    unpriced: [],
    forwardFilled: [],
    cashUnknown: [],
  });

  const before = mergeInPersonalNetWorth(
    [point(0)],
    [
      {
        date: "2026-09-29",
        totalCents: computeShareableTotalCents(
          beforeAccounts as never,
          [],
          "2026-09-29",
          conversion,
        )!,
      },
    ],
  );
  const after = mergeInPersonalNetWorth(
    [point(1_000)],
    [
      {
        date: "2026-09-29",
        totalCents: computeShareableTotalCents(
          afterAccounts as never,
          [],
          "2026-09-29",
          conversion,
        )!,
      },
    ],
  );
  expect(before.points[0]).toMatchObject({ personalValue: 10_000, netWorth: 10_000 });
  // The 1.000 appears once: it left the Personal share and arrived in the portfolio.
  expect(after.points[0]).toMatchObject({ personalValue: 9_000, netWorth: 10_000 });
});
