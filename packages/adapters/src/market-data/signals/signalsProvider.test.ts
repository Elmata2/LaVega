import { readFileSync } from "node:fs";
import { DateTime, Effect } from "effect";
import { expect, test, vi } from "vitest";
import { consentGatedSignalsProvider, type SignalsProviderService } from "@lavega/core";
import {
  fetchYahooEarnings,
  parseCompanyTickers,
  parseFilingIndexDocument,
  parseForm4Document,
  parseForm4Filings,
} from "./secEdgar.js";
import { createSecEdgarSignalsProvider, type SignalsFetch } from "./signalsProvider.js";

const fixture = (name: string): string =>
  readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), "utf8");

const fixedNow = Effect.succeed(DateTime.makeUnsafe("2026-11-30T12:00:00Z"));

test("parses the SEC ticker map and selects only Form 4 filings", () => {
  const tickers = parseCompanyTickers(JSON.parse(fixture("company-tickers.json")));
  expect(tickers.get("AAPL")).toBe(320193);
  const filings = parseForm4Filings(JSON.parse(fixture("submissions-aapl.json")));
  expect(filings.map((filing) => filing.accessionNumber)).toEqual([
    "0000320193-26-000010",
    "0000320193-26-000001",
  ]);
});

test("parses a Form 4 buy with role, value and filing link", () => {
  const trades = parseForm4Document(fixture("form4.xml"), {
    filingDate: "2026-11-12",
    filingUrl: "https://www.sec.gov/Archives/edgar/data/320193/000032019326000010/index.htm",
  });
  expect(trades).toEqual([
    {
      filedAt: "2026-11-12",
      transactionDate: "2026-11-10",
      insiderName: "Example, Jane A.",
      role: "Chief Financial Officer",
      kind: "buy",
      shares: 1000,
      pricePerShare: 50.25,
      dollarValue: 50250,
      filingUrl: "https://www.sec.gov/Archives/edgar/data/320193/000032019326000010/index.htm",
    },
  ]);
});

test("parses the raw ownership XML from the filing index", () => {
  expect(
    parseFilingIndexDocument({
      directory: { item: [{ name: "R1.htm" }, { name: "primary_doc.xml" }] },
    }),
  ).toBe("primary_doc.xml");
});

test("the Yahoo fallback maps the next earnings instant and EPS estimate", async () => {
  const earnings = await fetchYahooEarnings(
    {
      fetchJsonWithCrumb: async <T>() =>
        ({
          quoteSummary: {
            result: [
              {
                calendarEvents: {
                  earnings: {
                    earningsDate: [{ raw: 1796083200 }],
                    earningsAverage: { raw: 1.42 },
                  },
                },
              },
            ],
          },
        }) as T,
    },
    "AAPL",
  );
  expect(earnings).toEqual({
    reportDate: "2026-12-01",
    epsEstimate: 1.42,
    source: "Yahoo Finance",
  });
});

function fakeFetch(overrides: { status?: number } = {}): {
  fetch: SignalsFetch;
  calls: string[];
  headers: HeadersInit[];
} {
  const calls: string[] = [];
  const headers: HeadersInit[] = [];
  const fetchFn: SignalsFetch = async (input, init) => {
    const url = String(input);
    calls.push(url);
    if (init?.headers) headers.push(init.headers);
    if (overrides.status !== undefined)
      return new Response("rate limited", { status: overrides.status });
    if (url.includes("company_tickers.json"))
      return new Response(fixture("company-tickers.json"), { status: 200 });
    if (url.includes("/submissions/"))
      return new Response(fixture("submissions-aapl.json"), { status: 200 });
    if (url.endsWith("index.json"))
      return new Response(JSON.stringify({ directory: { item: [{ name: "wf-form4-1.xml" }] } }), {
        status: 200,
      });
    if (url.endsWith("wf-form4-1.xml")) return new Response(fixture("form4.xml"), { status: 200 });
    return new Response("not found", { status: 404 });
  };
  return { fetch: fetchFn, calls, headers };
}

function provider(input: {
  fetch?: SignalsFetch;
  earnings?: () => Promise<import("@lavega/core").UpcomingEarnings | null>;
}): SignalsProviderService {
  return createSecEdgarSignalsProvider({
    fetch: input.fetch,
    earnings: input.earnings ?? (async () => null),
    now: () => fixedNow,
  });
}

test("adapter combines SEC Form 4 trades with the earnings calendar", async () => {
  const fake = fakeFetch();
  const signals = await Effect.runPromise(
    provider({
      fetch: fake.fetch,
      earnings: async () => ({
        reportDate: "2026-12-01",
        epsEstimate: 1.42,
        source: "Yahoo Finance",
      }),
    }).fetch("aapl"),
  );
  expect(signals).toMatchObject({
    symbol: "AAPL",
    status: "available",
    reason: null,
    earnings: { reportDate: "2026-12-01", epsEstimate: 1.42 },
    sources: ["Yahoo Finance", "SEC EDGAR Form 4"],
  });
  expect(signals.insiderTrades).toHaveLength(2);
  expect(signals.insiderTrades[0]).toMatchObject({ kind: "buy", dollarValue: 50250 });
  expect(fake.calls.some((url) => url.includes("company_tickers.json"))).toBe(true);
  expect(fake.headers.some((header) => JSON.stringify(header).includes("LaVega research"))).toBe(
    true,
  );
});

test("a rate-limited feed returns unavailable with a reason instead of throwing", async () => {
  const signals = await Effect.runPromise(
    provider({
      fetch: fakeFetch({ status: 429 }).fetch,
      earnings: async () => {
        throw new Error("[429] Yahoo rate limited");
      },
    }).fetch("AAPL"),
  );
  expect(signals.status).toBe("unavailable");
  expect(signals.reason).toContain("429");
  expect(signals.earnings).toBeNull();
  expect(signals.insiderTrades).toEqual([]);
});

test("one in-flight request per symbol and a 24h cache", async () => {
  const fake = fakeFetch();
  const signals = provider({
    fetch: fake.fetch,
    earnings: async () => ({
      reportDate: "2026-12-01",
      epsEstimate: null,
      source: "Yahoo Finance",
    }),
  });
  const [first, second] = await Promise.all([
    Effect.runPromise(signals.fetch("AAPL")),
    Effect.runPromise(signals.fetch("aapl")),
  ]);
  expect(first.symbol).toBe("AAPL");
  expect(second.symbol).toBe("AAPL");
  const submissionsCalls = fake.calls.filter((url) => url.includes("/submissions/")).length;
  expect(submissionsCalls).toBe(1);
  await Effect.runPromise(signals.fetch("AAPL"));
  expect(fake.calls.filter((url) => url.includes("/submissions/")).length).toBe(1);
});

test("consent gate never calls the provider and answers unavailable", async () => {
  const inner: SignalsProviderService = {
    fetch: vi.fn(() =>
      Effect.succeed({
        symbol: "AAPL",
        fetchedAt: "2026-11-30T12:00:00.000Z",
        status: "available" as const,
        reason: null,
        earnings: null,
        insiderTrades: [],
        problems: [],
        sources: [],
      }),
    ),
  };
  const gated = consentGatedSignalsProvider(inner, () => Effect.succeed(false));
  const signals = await Effect.runPromise(gated.fetch("AAPL"));
  expect(inner.fetch).not.toHaveBeenCalled();
  expect(signals.status).toBe("unavailable");
  expect(signals.reason).toBe("Market-data consent is not given");
});
