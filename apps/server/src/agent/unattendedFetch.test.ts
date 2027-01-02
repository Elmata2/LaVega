import { assignTxIds } from "@lavega/core";
import { mapEbTransaction } from "@lavega/adapters";
import { generateKeyPairSync } from "node:crypto";
import { afterEach, expect, test, vi } from "vitest";
import type { EbConfig } from "../config.js";
import { EnableBankingApiError } from "../eb-client.js";
import type { EbSession } from "../eb-routes.js";
import { fetchForAgent } from "./unattendedFetch.js";

const DAY = 86_400_000;
const { privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});
const config = {
  configured: true,
  applicationId: "app-1",
  privateKey,
  privateKeyFile: null,
  redirectUrl: "http://localhost/cb",
  keySource: "env",
  keyShape: { kind: "pem", length: 10 },
} as EbConfig;

const now = Date.now();
function session(over: Partial<EbSession> = {}, createdAt = new Date(now - DAY).toISOString()) {
  return {
    sessionId: "s1",
    createdAt,
    payload: {
      aspsp: "ING",
      accounts: [{ uid: "acc-1", account_id: { iban: "NL01INGB0000000001" }, currency: "EUR" }],
      validUntil: new Date(now + 60 * DAY).toISOString(),
      ...over,
    } as EbSession,
  };
}

const bankData = (path: string) =>
  path.includes("/balances")
    ? {
        balances: [
          {
            balance_type: "CLBD",
            balance_amount: { amount: "123.45", currency: "EUR" },
            credit_debit_indicator: "CRDT",
            reference_date: "2026-11-09",
          },
        ],
      }
    : {
        transactions: [
          {
            transaction_amount: { amount: "10.00", currency: "EUR" },
            credit_debit_indicator: "DBIT",
            booking_date: "2026-11-08",
            remittance_information: ["koffie"],
          },
        ],
      };

afterEach(() => vi.unstubAllGlobals());

test("requests go 90 days back, not 365", async () => {
  const urls: string[] = [];
  const client = vi.fn(async (_c: unknown, _m: string, path: string) => {
    urls.push(path);
    return bankData(path);
  });
  const out = await fetchForAgent([session()], now, { eb: client as never, config });
  expect(out.status).toBe("ok");
  const expected = new Date(Date.now() - 90 * DAY).toISOString().slice(0, 10);
  const txUrls = urls.filter((u) => u.includes("/transactions"));
  expect(txUrls.length).toBeGreaterThan(0);
  for (const u of txUrls) expect(u).toContain(`date_from=${expected}`);
});

const daysAgo = (n: number) => new Date(Date.now() - n * DAY).toISOString().slice(0, 10);
/* A bank that refuses the period unless the request contains `allowed`. */
const shortHistory = (allowed: string, answer?: object) =>
  vi.fn(async (_c: unknown, _m: string, path: string) => {
    if (path.includes("/balances")) return bankData(path);
    if (!path.includes(allowed))
      throw new EnableBankingApiError(422, "x", null, "WRONG_TRANSACTIONS_PERIOD");
    return answer ?? bankData(path);
  });
const periodCuts = async (client: unknown) => {
  const out = await fetchForAgent([session()], now, { eb: client as never, config });
  if (out.status !== "ok") throw new Error("expected ok");
  expect(out.banks[0]!.state).toBe("ok");
  return out.cuts;
};
const ACCOUNT = "NL01INGB0000000001";

test("a bank that refuses the period is read over 89 days, also an account without payments", async () => {
  const allowed = `date_from=${daysAgo(89)}`;
  const cut = [{ accountKey: ACCOUNT, from: daysAgo(89) }];
  expect(await periodCuts(shortHistory(allowed))).toEqual(cut);
  expect(await periodCuts(shortHistory(allowed, { transactions: [] }))).toEqual(cut);
});

test("a period of unknown length is complete from the first payment, or not at all", async () => {
  expect(await periodCuts(shortHistory("strategy=longest"))).toEqual([
    { accountKey: ACCOUNT, from: "2026-11-08" },
  ]);
  expect(await periodCuts(shortHistory("strategy=longest", { transactions: [] }))).toEqual([
    { accountKey: ACCOUNT, unread: true },
  ]);
});

test("a shorter period that also stops at the page limit keeps both limits", async () => {
  const row = (day: string) => ({
    transaction_amount: { amount: "1.00", currency: "EUR" },
    credit_debit_indicator: "DBIT",
    booking_date: day,
  });
  const oldestFirst = {
    transactions: [row(daysAgo(60))],
    continuation_key: "more",
  };
  let page = 0;
  const client = vi.fn(async (_c: unknown, _m: string, path: string) => {
    if (path.includes("/balances")) return bankData(path);
    if (!path.includes(`date_from=${daysAgo(89)}`))
      throw new EnableBankingApiError(422, "x", null, "WRONG_TRANSACTIONS_PERIOD");
    return page++ === 0
      ? oldestFirst
      : { transactions: [row(daysAgo(50))], continuation_key: "more" };
  });
  expect(await periodCuts(client)).toEqual([
    { accountKey: ACCOUNT, from: daysAgo(89), to: daysAgo(51) },
  ]);
});

test("maps accounts, balances in cents and transactions with ids", async () => {
  const client = vi.fn(async (_c: unknown, _m: string, path: string) => bankData(path));
  const out = await fetchForAgent([session()], now, { eb: client as never, config });
  if (out.status !== "ok") throw new Error("expected ok");
  expect(out.balances).toEqual([{ accountKey: "NL01INGB0000000001", cents: 12345 }]);
  expect(out.accounts[0]!.bank).toBe("ING");
  expect(out.txs).toHaveLength(1);
  expect(out.txs[0]!.amount).toBe(-10);
  expect(out.txs[0]!.id).toBeTruthy();
  expect(out.consentExpiresAt).toBe(session().payload.validUntil);
  expect(out.banks).toEqual([
    { bank: "ING", state: "ok", validUntil: session().payload.validUntil },
  ]);
});

test("the real client sends no header starting with psu- (case-insensitive)", async () => {
  const seen: Array<Record<string, string>> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: { headers: Record<string, string> }) => {
      seen.push(init.headers);
      return new Response(JSON.stringify(bankData(String(url))), { status: 200 });
    }),
  );
  const out = await fetchForAgent([session()], now, { config });
  expect(out.status).toBe("ok");
  expect(seen.length).toBeGreaterThan(0);
  for (const headers of seen) {
    for (const name of Object.keys(headers))
      expect(name.toLowerCase().startsWith("psu-")).toBe(false);
  }
});

/* A transfer between the user's own accounts is known by the counterparty IBAN, which the
 * mapped transaction drops when the bank also sends a name. */
const OWN_P = "NL11INGB0000000011";
const OWN_B = "NL55BUNQ0000000055";
const OTHER = "NL99RABO0000000099";

const move = (dir: "DBIT" | "CRDT", iban: string, name: string) => ({
  transaction_amount: { amount: "500.00", currency: "EUR" },
  credit_debit_indicator: dir,
  booking_date: "2026-11-08",
  remittance_information: ["storting"],
  ...(dir === "DBIT"
    ? { creditor: { name }, creditor_account: { iban } }
    : { debtor: { name }, debtor_account: { iban } }),
});

test("marks transfers to the user's own accounts, both directions and across banks", async () => {
  const raw: Record<string, ReturnType<typeof move>[]> = {
    p: [
      move("DBIT", "nl55 bunq 0000 0000 55", "Voorbeeld Holding BV"),
      move("DBIT", OTHER, "Voorbeeld Holding BV"),
      move("DBIT", OWN_P, "Kosten"),
    ],
    b: [
      move("CRDT", OWN_P, "J Jansen"),
      move("CRDT", OTHER, "J Jansen"),
      /* The payer of money in is the debtor: an own IBAN as creditor says nothing. */
      { ...move("CRDT", OTHER, "Klant"), creditor_account: { iban: OWN_P } },
    ],
  };
  const client = vi.fn(async (_c: unknown, _m: string, path: string) =>
    path.includes("/balances")
      ? { balances: [] }
      : { transactions: raw[path.includes("/p/") ? "p" : "b"] },
  );
  const sessions = [
    session({ accounts: [{ uid: "p", account_id: { iban: OWN_P }, currency: "EUR" }] as never }),
    {
      ...session({
        aspsp: "bunq",
        accounts: [{ uid: "b", account_id: { iban: OWN_B }, currency: "EUR" }] as never,
      }),
      sessionId: "s2",
    },
  ];
  const out = ok(await fetchForAgent(sessions, now, { eb: client as never, config }));
  expect(out.txs.map((t) => t.category)).toEqual([
    "Eigen overboeking",
    "",
    "",
    "Eigen overboeking",
    "",
    "",
  ]);
  /* Only the category differs from the shared mapper: the app must see the same ids. */
  const mapped = [
    ...assignTxIds(raw.p!.map((t) => mapEbTransaction(t, OWN_P, "EUR"))),
    ...assignTxIds(raw.b!.map((t) => mapEbTransaction(t, OWN_B, "EUR"))),
  ];
  expect(out.txs.map((t) => ({ ...t, category: "" }))).toEqual(mapped);
  expect(out.txs.map((t) => t.counterparty + t.description).join()).not.toMatch(/NL\d/);
});

test("an own account at a bank with an expired consent still counts as own", async () => {
  const client = vi.fn(async (_c: unknown, _m: string, path: string) =>
    path.includes("/balances")
      ? { balances: [] }
      : { transactions: [move("DBIT", OWN_B, "Voorbeeld Holding BV")] },
  );
  const gone = session({
    aspsp: "bunq",
    validUntil: new Date(now - DAY).toISOString(),
    accounts: [{ uid: "b", account_id: { iban: OWN_B }, currency: "EUR" }] as never,
  });
  const out = ok(
    await fetchForAgent([session(), { ...gone, sessionId: "s2" }], now, {
      eb: client as never,
      config,
    }),
  );
  expect(out.txs.map((t) => t.category)).toEqual(["Eigen overboeking"]);
});

/* A busy account: every page has a continuation key, so the read stops at the page limit. */
const endless = (days: string[]) => {
  let page = 0;
  return vi.fn(async (_c: unknown, _m: string, path: string) => {
    if (path.includes("/balances")) return { balances: [] };
    const booking_date = days[Math.min(page++, days.length - 1)];
    return {
      transactions: booking_date ? [{ ...bankData("").transactions![0], booking_date }] : [],
      continuation_key: "more",
    };
  });
};
const cutsOf = async (client: ReturnType<typeof endless>) =>
  ok(await fetchForAgent([session()], now, { eb: client as never, config })).cuts;
const KEY = "NL01INGB0000000001";

test("a read that stops at the page limit, newest first, is complete from the day after the oldest payment read", async () => {
  const client = endless(["2026-11-09", "2026-11-05", "2026-10-20"]);
  expect(await cutsOf(client)).toEqual([{ accountKey: KEY, from: "2026-10-21" }]);
  expect(client.mock.calls.filter((c) => c[2].includes("/transactions"))).toHaveLength(20);
});

test("a cut read, oldest first, is complete up to the day before the newest payment read", async () => {
  expect(await cutsOf(endless(["2026-08-20", "2026-09-01", "2026-09-30"]))).toEqual([
    { accountKey: KEY, to: "2026-09-29" },
  ]);
});

test("a cut read whose rows are not in one order, though first and last are, is complete for no day", async () => {
  for (const days of [
    ["2026-11-09", "2026-10-01", "2026-11-05", "2026-10-20"],
    ["2026-08-20", "2026-09-30", "2026-09-01", "2026-10-02"],
  ])
    expect(await cutsOf(endless(days))).toEqual([{ accountKey: KEY, unread: true }]);
});

test("rows of the same day next to each other keep the order", async () => {
  expect(await cutsOf(endless(["2026-11-09", "2026-11-09", "2026-10-20"]))).toEqual([
    { accountKey: KEY, from: "2026-10-21" },
  ]);
});

test("a cut read without an order to tell, or without payments, is complete for no day", async () => {
  expect(await cutsOf(endless(["2026-11-09"]))).toEqual([{ accountKey: KEY, unread: true }]);
  expect(await cutsOf(endless([]))).toEqual([{ accountKey: KEY, unread: true }]);
});

test("a pending payment does not decide the order of a cut read", async () => {
  const rows = ["2026-11-09", "2026-10-20", "2026-11-10"].map((booking_date, n) => ({
    ...bankData("").transactions![0],
    booking_date,
    ...(n === 2 ? { status: "PDNG" } : {}),
  }));
  let page = 0;
  const client = vi.fn(async (_c: unknown, _m: string, path: string) =>
    path.includes("/balances")
      ? { balances: [] }
      : // The rows come once; the later pages are empty and still promise more.
        { transactions: page++ === 0 ? rows : [], continuation_key: "more" },
  );
  expect(await cutsOf(client as never)).toEqual([{ accountKey: KEY, from: "2026-10-21" }]);
});

test("a complete read reports no cut", async () => {
  const client = vi.fn(async (_c: unknown, _m: string, path: string) => bankData(path));
  expect(ok(await fetchForAgent([session()], now, { eb: client as never, config })).cuts).toBe(
    undefined,
  );
});

function ok(out: Awaited<ReturnType<typeof fetchForAgent>>) {
  if (out.status !== "ok") throw new Error("expected ok");
  return out;
}
const states = (out: ReturnType<typeof ok>) => out.banks.map((b) => [b.bank, b.state]);
const two = () => [session({ aspsp: "ING" }), { ...session({ aspsp: "ABN" }), sessionId: "s2" }];
const reject = (status: number) =>
  new EnableBankingApiError(status, `Enable Banking ${status}: secret`);

test("a 429 is a refused entry with no data", async () => {
  const client = vi.fn(async () => {
    throw reject(429);
  });
  const out = ok(await fetchForAgent([session()], now, { eb: client as never, config }));
  expect(states(out)).toEqual([["ING", "refused"]]);
  expect(out.txs).toEqual([]);
  expect(out.consentExpiresAt).toBeNull();
});

test("a plain error is refused", async () => {
  const client = vi.fn(async () => {
    throw new Error("boom");
  });
  const out = ok(await fetchForAgent([session()], now, { eb: client as never, config }));
  expect(states(out)).toEqual([["ING", "refused"]]);
});

test("one bank ok and one 401: data from the ok bank plus an expired entry", async () => {
  const client = vi.fn(async (c: unknown, m: string, path: string) => {
    if (path.includes("acc-2")) throw reject(401);
    return bankData(path);
  });
  const s = two();
  (s[1]!.payload.accounts[0] as { uid: string }).uid = "acc-2";
  const out = ok(await fetchForAgent(s, now, { eb: client as never, config }));
  expect(states(out)).toEqual([
    ["ING", "ok"],
    ["ABN", "expired"],
  ]);
  expect(out.txs).toHaveLength(1);
  expect(out.consentExpiresAt).toBe(s[0]!.payload.validUntil);
});

test("one bank ok and one lapsed: the lapsed one is expired and never called", async () => {
  const client = vi.fn(async (_c: unknown, _m: string, path: string) => bankData(path));
  const s = two();
  s[1]!.payload.validUntil = new Date(now - DAY).toISOString();
  (s[1]!.payload.accounts[0] as { uid: string }).uid = "acc-lapsed";
  const out = ok(await fetchForAgent(s, now, { eb: client as never, config }));
  expect(states(out)).toEqual([
    ["ING", "ok"],
    ["ABN", "expired"],
  ]);
  expect(client.mock.calls.some((c) => String(c[2]).includes("acc-lapsed"))).toBe(false);
});

test("two refused banks: no data, two refused entries", async () => {
  const client = vi.fn(async () => {
    throw reject(503);
  });
  const out = ok(await fetchForAgent(two(), now, { eb: client as never, config }));
  expect(states(out)).toEqual([
    ["ING", "refused"],
    ["ABN", "refused"],
  ]);
  expect(out.txs).toEqual([]);
  expect(out.accounts).toEqual([]);
});

test("no sessions is no-bank, without calling the bank", async () => {
  const client = vi.fn();
  expect(await fetchForAgent([], now, { eb: client as never, config })).toEqual({
    status: "no-bank",
  });
  expect(client).not.toHaveBeenCalled();
});

test("a lapsed single consent is an expired entry without calling the bank", async () => {
  const client = vi.fn();
  const lapsed = session({ validUntil: new Date(now - DAY).toISOString() });
  const out = ok(await fetchForAgent([lapsed], now, { eb: client as never, config }));
  expect(states(out)).toEqual([["ING", "expired"]]);
  expect(client).not.toHaveBeenCalled();
});

test("a row with no booking date and no value date is left out", async () => {
  const client = vi.fn(async (_c: unknown, _m: string, path: string) => {
    const data = bankData(path);
    if (data.transactions === undefined) return data;
    return {
      transactions: [
        ...data.transactions,
        {
          transaction_amount: { amount: "4.20", currency: "EUR" },
          credit_debit_indicator: "DBIT",
          status: "PDNG",
          remittance_information: ["pending"],
        },
      ],
    };
  });
  const out = await fetchForAgent([session()], now, { eb: client as never, config });
  if (out.status !== "ok") throw new Error("expected ok");
  expect(out.txs.map((t) => t.date)).toEqual(["2026-11-08"]);
});

test("onExpiredSession is called for both locally expired and 401/403-rejected sessions", async () => {
  const pruned: string[] = [];
  const lapsed = {
    ...session({ validUntil: new Date(now - DAY).toISOString() }),
    sessionId: "s-lapsed",
  };
  const revoked = { ...session({ aspsp: "ABN" }), sessionId: "s-revoked" };
  const client = vi.fn(async () => {
    throw reject(403);
  });
  await fetchForAgent([lapsed, revoked], now, {
    eb: client as never,
    config,
    onExpiredSession: (id) => {
      pruned.push(id);
    },
  });
  expect(pruned).toEqual(["s-lapsed", "s-revoked"]);
});
