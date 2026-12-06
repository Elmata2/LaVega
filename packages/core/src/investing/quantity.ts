import type { Trade } from "./model.js";

export type TradeOrder = "chronological" | "reverse-chronological";

export function normalizeTradeQuantity(side: Trade["side"], raw: number): number {
  if (side === "other") return raw;
  if (!Number.isFinite(raw) || raw === 0)
    throw new Error("Trade quantity must be finite and non-zero");
  return Math.abs(raw);
}

export function orderTrades<T extends Trade>(
  trades: readonly T[],
  order: TradeOrder = "chronological",
): T[] {
  const byDate = new Map<string, Array<{ trade: T; sourceOrder: number }>>();
  trades.forEach((trade, sourceOrder) => {
    const bucket = byDate.get(trade.date);
    const item = { trade, sourceOrder };
    if (bucket) bucket.push(item);
    else byDate.set(trade.date, [item]);
  });

  const direction = order === "chronological" ? 1 : -1;
  return [...byDate.entries()]
    .sort(([left], [right]) => direction * left.localeCompare(right))
    .flatMap(([, bucket]) => {
      const timed = bucket
        .filter(({ trade }) => trade.executionAt !== undefined)
        .sort(
          (left, right) =>
            direction * left.trade.executionAt!.localeCompare(right.trade.executionAt!) ||
            left.sourceOrder - right.sourceOrder,
        );
      let timedIndex = 0;
      return bucket.map(({ trade }) =>
        trade.executionAt === undefined ? trade : timed[timedIndex++]!.trade,
      );
    });
}

/** Signed unit change of one trade. Transfers and splits move no units. */
export function tradeDelta(trade: Pick<Trade, "side" | "quantity">): number {
  return trade.side === "buy" ? trade.quantity : trade.side === "sell" ? -trade.quantity : 0;
}

/** The money one trade moved in its own currency: the reported amount when the
 *  broker gave one, otherwise price × quantity. Null when neither is known. */
export function tradeValue(trade: Pick<Trade, "amount" | "price" | "quantity">): number | null {
  if (trade.amount !== null) return Math.abs(trade.amount);
  if (trade.price !== null) return Math.abs(trade.price * trade.quantity);
  return null;
}

/** Sum of the values that are known; null when not one of them is. A gap in
 *  the input must not read as a smaller total. */
export function sumKnown(values: readonly (number | null)[]): number | null {
  let total = 0;
  let known = false;
  for (const value of values) {
    if (value === null) continue;
    total += value;
    known = true;
  }
  return known ? total : null;
}
