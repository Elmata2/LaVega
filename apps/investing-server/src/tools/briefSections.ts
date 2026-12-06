/* The brief sections the chat and the tool registry both render.
 *
 * Both surfaces answer the same `fundamentals` question from the same provider,
 * so the section lives here once instead of being copied into each: a change to
 * the timeout, the wording or the "no data" line must not be able to drift
 * between the chat's prefetch and an MCP tool call. */

import { renderFundamentalsBrief, type FundamentalsProvider } from "@lavega/core";

const PREFETCH_TIMEOUT_MS = 5_000;

/** One symbol's fundamentals as a brief line; a failure or a miss is a sentence,
 *  never an exception the model cannot read. */
export async function fundamentalsSection(
  provider: FundamentalsProvider,
  symbol: string,
): Promise<string> {
  try {
    const fundamentals = await Promise.race([
      provider.fetch(symbol),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("timed out")), PREFETCH_TIMEOUT_MS).unref?.(),
      ),
    ]);
    return fundamentals
      ? renderFundamentalsBrief(fundamentals)
      : `${symbol}: no company fundamentals (a fund, or a symbol the provider does not know).`;
  } catch {
    return `${symbol}: fundamentals unavailable right now.`;
  }
}
