import { Context, DateTime, Effect, Layer, Schema } from "effect";

/** A Form 4 transaction is a buy, a sell, or something else (an award, an
 *  option exercise). Only a buy or a sell changes the open-market position. */
export const InsiderTradeKind = Schema.Literals(["buy", "sell", "other"]);
export type InsiderTradeKind = typeof InsiderTradeKind.Type;

/** One Form 4 filing's open-market activity, in the filing's own currency.
 *  A missing figure is null, never zero. */
export const InsiderTrade = Schema.Struct({
  /** Filing date, YYYY-MM-DD. */
  filedAt: Schema.String,
  /** Transaction date, YYYY-MM-DD, when the filing states it. */
  transactionDate: Schema.NullOr(Schema.String),
  insiderName: Schema.NullOr(Schema.String),
  /** Officer title, or the relationship that makes the person an insider. */
  role: Schema.NullOr(Schema.String),
  kind: InsiderTradeKind,
  shares: Schema.NullOr(Schema.Number),
  pricePerShare: Schema.NullOr(Schema.Number),
  /** Shares times price when both are stated. */
  dollarValue: Schema.NullOr(Schema.Number),
  /** The SEC filing index page. */
  filingUrl: Schema.String,
});
export type InsiderTrade = typeof InsiderTrade.Type;

/** The next scheduled earnings report. The estimate is optional because a
 *  source may know the date but not a consensus figure. */
export const UpcomingEarnings = Schema.Struct({
  /** Report date, YYYY-MM-DD. */
  reportDate: Schema.String,
  epsEstimate: Schema.NullOr(Schema.Number),
  /** Where the date came from, for example Yahoo Finance. */
  source: Schema.String,
});
export type UpcomingEarnings = typeof UpcomingEarnings.Type;

export const SignalsAvailability = Schema.Literals(["available", "unavailable"]);
export type SignalsAvailability = typeof SignalsAvailability.Type;

/** One symbol's catalyst and insider-flow context. The provider resolves this
 *  shape even when every feed is down: `status` is unavailable and `reason`
 *  says why, so a caller never mistakes an outage for "no signal". */
export const SignalsSnapshot = Schema.Struct({
  symbol: Schema.String,
  /** ISO instant the answer was assembled. */
  fetchedAt: Schema.String,
  status: SignalsAvailability,
  /** Why the whole answer is unavailable. Null when any feed answered. */
  reason: Schema.NullOr(Schema.String),
  earnings: Schema.NullOr(UpcomingEarnings),
  /** Newest first. Capped by the adapter so the brief stays small. */
  insiderTrades: Schema.Array(InsiderTrade),
  /** Per-feed problems: one feed can be down while another answers. */
  problems: Schema.Array(Schema.String),
  /** The primary sources that answered, for provenance. */
  sources: Schema.Array(Schema.String),
});
export type SignalsSnapshot = typeof SignalsSnapshot.Type;

export class SignalsError extends Schema.TaggedError<SignalsError>()("SignalsError", {
  symbol: Schema.String,
  message: Schema.String,
  cause: Schema.Defect(),
}) {}

export type SignalsProviderService = {
  /** Resolves one symbol's signals. A missing or rate-limited feed is an
   *  unavailable snapshot, not a rejected effect. */
  readonly fetch: (symbol: string) => Effect.Effect<SignalsSnapshot, SignalsError>;
};

/** The catalyst / insider-flow seam. Mirrors `FundamentalsProvider`: a caller
 *  asks for one symbol and gets either data or an explicit unavailable answer. */
export class SignalsProvider extends Context.Service<SignalsProvider, SignalsProviderService>()(
  "lavega/investing/SignalsProvider",
) {
  /** A provider that never fetches. Used when the tenant has not accepted
   *  market-data use. */
  static readonly unavailable = (
    reason: string,
    now?: () => string,
  ): Layer.Layer<SignalsProvider> =>
    Layer.succeed(SignalsProvider, unavailableSignalsProvider(reason, now));
}

export function unavailableSignalsSnapshot(
  symbol: string,
  reason: string,
  fetchedAt: string = DateTime.formatIso(DateTime.nowUnsafe()),
): SignalsSnapshot {
  return {
    symbol,
    fetchedAt,
    status: "unavailable",
    reason,
    earnings: null,
    insiderTrades: [],
    problems: [reason],
    sources: [],
  };
}

/** The plain service a server or test can compose without a Layer. */
export function unavailableSignalsProvider(
  reason: string,
  now: () => string = () => DateTime.formatIso(DateTime.nowUnsafe()),
): SignalsProviderService {
  return {
    fetch: (symbol) => Effect.succeed(unavailableSignalsSnapshot(symbol, reason, now())),
  };
}

/** Gate a provider behind the tenant's market-data consent. Without consent the
 *  provider is never called and the answer says why. */
export function consentGatedSignalsProvider(
  provider: SignalsProviderService,
  consent: () => Effect.Effect<boolean, never>,
): SignalsProviderService {
  return {
    fetch: (symbol) =>
      Effect.gen(function* () {
        const accepted = yield* consent();
        return accepted
          ? yield* provider.fetch(symbol)
          : unavailableSignalsSnapshot(symbol, "Market-data consent is not given");
      }),
  };
}

/** Bridge the Effect seam into the async server and tool boundaries. Any
 *  defect also becomes an unavailable answer: signals must never block a
 *  portfolio or research response. */
export async function fetchSignals(
  provider: SignalsProviderService,
  symbol: string,
): Promise<SignalsSnapshot> {
  try {
    return await Effect.runPromise(provider.fetch(symbol));
  } catch (error) {
    return unavailableSignalsSnapshot(
      symbol,
      error instanceof Error ? error.message : "The signals feeds are unavailable",
    );
  }
}

/** A compact prompt block. Never raw provider JSON. */
export function renderSignalsBrief(snapshot: SignalsSnapshot): string {
  const header = `Signals for ${snapshot.symbol} fetched ${snapshot.fetchedAt}`;
  if (snapshot.status === "unavailable")
    return `${header}: unavailable (${snapshot.reason ?? "no reason given"}).`;
  const lines = [header];
  if (snapshot.earnings)
    lines.push(
      `Next earnings ${snapshot.earnings.reportDate}, EPS estimate ${number(snapshot.earnings.epsEstimate)} (${snapshot.earnings.source})`,
    );
  else lines.push("Next earnings date unavailable.");
  if (snapshot.insiderTrades.length === 0) lines.push("No recent SEC Form 4 insider trades.");
  else {
    lines.push("Recent SEC Form 4 insider trades, newest first:");
    for (const trade of snapshot.insiderTrades)
      lines.push(
        `${trade.filedAt} ${trade.kind} ${trade.insiderName ?? "insider"} (${trade.role ?? "role unavailable"}) ${number(trade.shares)} shares at ${number(trade.pricePerShare)}, value ${money(trade.dollarValue)} ${trade.filingUrl}`,
      );
  }
  if (snapshot.problems.length > 0) lines.push(`Missing feeds: ${snapshot.problems.join("; ")}`);
  return lines.join("\n");
}

function number(value: number | null): string {
  return value == null ? "n/a" : Number(value.toFixed(4)).toString();
}

function money(value: number | null): string {
  if (value == null) return "n/a";
  const size = Math.abs(value);
  if (size >= 1e9) return `$${(value / 1e9).toFixed(2)}B`;
  if (size >= 1e6) return `$${(value / 1e6).toFixed(2)}M`;
  if (size >= 1e3) return `$${(value / 1e3).toFixed(1)}K`;
  return `$${value.toFixed(0)}`;
}
