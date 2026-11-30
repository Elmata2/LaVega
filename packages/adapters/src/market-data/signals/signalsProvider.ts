import { DateTime, Effect, Layer, Schema } from "effect";
import type { InsiderTrade, SignalsProviderService, SignalsSnapshot } from "@lavega/core";
import {
  SignalsProvider,
  SignalsSnapshot as SignalsSnapshotSchema,
  unavailableSignalsSnapshot,
} from "@lavega/core";
import { YahooHttpClient } from "../yahoo/http.js";
import {
  DEFAULT_SEC_USER_AGENT,
  SEC_COMPANY_TICKERS_URL,
  SEC_SUBMISSIONS_URL,
  fetchYahooEarnings,
  parseCompanyTickers,
  parseFilingIndexDocument,
  parseForm4Document,
  parseForm4Filings,
  secCikPath,
  secDocumentUrl,
  secFilingIndexUrl,
  secFilingUrl,
  type SecFiling,
} from "./secEdgar.js";

export const SIGNALS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
/** A rate-limited or broken feed is retried sooner than a real answer, so one
 *  bad minute does not blind the symbol for a day. */
export const SIGNALS_UNAVAILABLE_TTL_MS = 5 * 60 * 1000;
export const SIGNALS_MAX_INSIDER_TRADES = 8;
const REQUEST_TIMEOUT_MS = 10_000;

export type SignalsFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export type SignalsProviderOptions = {
  fetch?: SignalsFetch;
  /** SEC's required contact string. */
  userAgent?: string;
  /** The earnings fallback. Tests replace it; the default uses Yahoo. */
  earnings?: (symbol: string) => Promise<import("@lavega/core").UpcomingEarnings | null>;
  /** Effect clock, for deterministic cache tests. */
  now?: () => Effect.Effect<DateTime.Utc>;
  cacheTtlMs?: number;
  maxFilings?: number;
};

type TickerEntry = { byTicker: Map<string, number>; storedAtMs: number };

/** Free primary sources: SEC EDGAR submissions plus Form 4 documents for
 *  insider flow, and a public earnings calendar as the catalyst fallback.
 *  A 24h cache and one in-flight request per symbol keep the SEC inside its
 *  fair-access limits. Feed failures become `unavailable`, never a rejection. */
export function createSecEdgarSignalsProvider(
  options: SignalsProviderOptions = {},
): SignalsProviderService {
  const fetchFn = options.fetch ?? fetch.bind(globalThis);
  const userAgent = options.userAgent?.trim() || DEFAULT_SEC_USER_AGENT;
  const now = options.now ?? (() => DateTime.now);
  const cacheTtlMs = options.cacheTtlMs ?? SIGNALS_CACHE_TTL_MS;
  const maxFilings = options.maxFilings ?? SIGNALS_MAX_INSIDER_TRADES;
  const yahoo = new YahooHttpClient(fetchFn);
  const fetchEarnings = options.earnings ?? ((symbol: string) => fetchYahooEarnings(yahoo, symbol));
  const cache = new Map<string, { value: SignalsSnapshot; expiresAtMs: number }>();
  const inFlight = new Map<string, Promise<SignalsSnapshot>>();
  let tickers: TickerEntry | null = null;

  const getJson = async (url: string): Promise<unknown> => {
    const response = await fetchFn(url, {
      headers: {
        "User-Agent": userAgent,
        Accept: "application/json",
        "Accept-Encoding": "gzip, deflate",
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`[${response.status}] ${url}`);
    return response.json();
  };

  const getText = async (url: string): Promise<string> => {
    const response = await fetchFn(url, {
      headers: {
        "User-Agent": userAgent,
        Accept: "text/xml, application/xml",
        "Accept-Encoding": "gzip, deflate",
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`[${response.status}] ${url}`);
    return response.text();
  };

  const cikFor = async (symbol: string, nowMs: number): Promise<number> => {
    if (!tickers || nowMs - tickers.storedAtMs >= cacheTtlMs)
      tickers = {
        byTicker: parseCompanyTickers(await getJson(SEC_COMPANY_TICKERS_URL)),
        storedAtMs: nowMs,
      };
    return tickers.byTicker.get(symbol) ?? tickers.byTicker.get(symbol.replace(/\./g, "-")) ?? -1;
  };

  const insiderTrades = async (
    symbol: string,
    fetchedAtMs: number,
    problems: string[],
  ): Promise<{ answered: boolean; trades: InsiderTrade[] }> => {
    const cik = await cikFor(symbol, fetchedAtMs);
    if (cik < 0) {
      problems.push(`SEC EDGAR knows no CIK for ${symbol}`);
      return { answered: false, trades: [] };
    }
    const submissions = await getJson(`${SEC_SUBMISSIONS_URL}CIK${secCikPath(cik)}.json`);
    const filings = parseForm4Filings(submissions, maxFilings);
    const trades: InsiderTrade[] = [];
    for (const filing of filings) {
      try {
        const document = await form4Document(cik, filing);
        if (!document) {
          problems.push(`Form 4 ${filing.accessionNumber} has no XML document`);
          continue;
        }
        trades.push(
          ...parseForm4Document(document, {
            filingDate: filing.filingDate,
            filingUrl: secFilingUrl(cik, filing.accessionNumber),
          }),
        );
      } catch (error) {
        problems.push(
          `Form 4 ${filing.accessionNumber}: ${error instanceof Error ? error.message : "fetch failed"}`,
        );
      }
    }
    return { answered: true, trades };
  };

  const form4Document = async (cik: number, filing: SecFiling): Promise<string | null> => {
    try {
      const index = await getJson(secFilingIndexUrl(cik, filing.accessionNumber));
      const name = parseFilingIndexDocument(index);
      if (name) return await getText(secDocumentUrl(cik, filing.accessionNumber, name));
    } catch {
      /* The index is a convenience. The primary document is still tried. */
    }
    const primary = filing.primaryDocument?.replace(/^xsl[^/]*\//i, "");
    return primary ? getText(secDocumentUrl(cik, filing.accessionNumber, primary)) : null;
  };

  const live = async (
    symbol: string,
    fetchedAt: string,
    nowMs: number,
  ): Promise<SignalsSnapshot> => {
    const problems: string[] = [];
    const sources: string[] = [];
    let earnings: SignalsSnapshot["earnings"] = null;
    let trades: InsiderTrade[] | null = null;
    let earningsAnswered = false;
    let secAnswered = false;
    const results = await Promise.allSettled([
      fetchEarnings(symbol).then((value) => {
        earningsAnswered = true;
        earnings = value;
        if (value) sources.push(value.source);
      }),
      insiderTrades(symbol, nowMs, problems).then((value) => {
        secAnswered = value.answered;
        trades = value.trades;
        if (value.answered) sources.push("SEC EDGAR Form 4");
      }),
    ]);
    for (const result of results)
      if (result.status === "rejected")
        problems.push(
          `Feed: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`,
        );
    const status = earningsAnswered || secAnswered ? "available" : "unavailable";
    const snapshot: SignalsSnapshot = {
      symbol,
      fetchedAt,
      status,
      reason: status === "available" ? null : (problems[0] ?? "No signals feed answered"),
      earnings,
      insiderTrades: (trades ?? []).slice(0, maxFilings),
      problems,
      sources: [...new Set(sources)],
    };
    /* The adapter constructs the shape itself; the decode is the same
     * validation every untrusted boundary gets. */
    return Schema.decodeUnknownSync(SignalsSnapshotSchema)(snapshot);
  };

  return {
    fetch: (symbol) =>
      Effect.gen(function* () {
        const key = symbol.trim().toUpperCase();
        const instant = yield* now();
        const nowMs = DateTime.toEpochMillis(instant);
        const cached = cache.get(key);
        if (cached && nowMs < cached.expiresAtMs) return cached.value;
        const pending = inFlight.get(key);
        if (pending) return yield* Effect.promise(() => pending);
        const fetchedAt = DateTime.formatIso(instant);
        const promise = live(key, fetchedAt, nowMs)
          .catch((error: unknown) =>
            unavailableSignalsSnapshot(
              key,
              error instanceof Error ? error.message : "The signals feeds failed",
              fetchedAt,
            ),
          )
          .then((value) => {
            cache.delete(key);
            cache.set(key, {
              value,
              expiresAtMs:
                nowMs +
                (value.status === "available"
                  ? cacheTtlMs
                  : Math.min(cacheTtlMs, SIGNALS_UNAVAILABLE_TTL_MS)),
            });
            return value;
          });
        inFlight.set(key, promise);
        try {
          return yield* Effect.promise(() => promise);
        } finally {
          inFlight.delete(key);
        }
      }),
  };
}

/** The Layer form, for Effect consumers and tests. */
export function secEdgarSignalsLayer(
  options: SignalsProviderOptions = {},
): Layer.Layer<SignalsProvider> {
  return Layer.succeed(SignalsProvider, createSecEdgarSignalsProvider(options));
}
