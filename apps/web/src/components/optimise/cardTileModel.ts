import type { CardAdvice, CardOption } from "@lavega/core";
import type { OptimalisatieCopy } from "../../copy/optimise.js";

/* The model behind the card tiles on Optimalisatie. Pure: it takes figures that
 * core already computed and decides only what to SHOW. A figure that is not
 * known stays `null` and becomes a flag, never a zero. */

export type TileFlag = {
  label: string;
  detail: string;
  /** Where a click goes: Rekeningen, the "which card is this" question, or nowhere (a plain explanation). */
  fix: "accounts" | "identify" | "none";
};

export type TileFact = {
  key: "fee" | "fx" | "cashback" | "points" | "rate";
  label: string;
  /** Null: not known. The tile then shows `flag` in its place. */
  value: string | null;
  flag: TileFlag;
  assumed?: boolean;
  /** A short source marker shown after the value, e.g. "geschat via banktarief". */
  note?: string;
};

export type CardTileModel = {
  id: string;
  name: string;
  tone: "held" | "recommended" | "placeholder";
  tag: string;
  /** For the "which card is this" flag. */
  accountKey?: string;
  /** The catalogue id of a card the user HOLDS, so a connected account can be
   *  matched to its tile (one column per account, never two). */
  cardId?: string;
  facts: TileFact[];
  /** Flags that are not about one fact (not connected, card unknown). */
  issues: TileFlag[];
  net?: string;
  /** The plan's net per year in cents (fee, FX and cashback in, points in when valued). */
  netCents?: number;
  /** A short visible note, e.g. that points are part of the figure. */
  marker?: string;
  /** The source's own conditions text, for a fold. */
  conditions?: string[];
};

export type TileFormat = {
  eur: (cents: number) => string;
  pct: (points: number) => string;
  num: (n: number) => string;
};

type Lean = OptimalisatieCopy["lean"]["cards"];

export function feeFact(
  t: Lean,
  f: TileFormat,
  name: string,
  yearlyCents: number | null,
): TileFact {
  return {
    key: "fee",
    label: t.fee,
    value: yearlyCents === null ? null : yearlyCents === 0 ? t.free : `${f.eur(yearlyCents)}`,
    flag: { label: t.feeUnknown, detail: t.feeUnknownDetail(name), fix: "accounts" },
  };
}

export function fxFact(t: Lean, f: TileFormat, name: string, pct: number | null): TileFact {
  return {
    key: "fx",
    label: t.fx,
    value: pct === null ? null : f.pct(pct),
    flag: { label: t.fxUnknown, detail: t.fxUnknownDetail(name), fix: "accounts" },
  };
}

export function cashbackFact(
  t: Lean,
  f: TileFormat,
  name: string,
  pct: number | null,
  assumed = false,
): TileFact {
  return {
    key: "cashback",
    label: t.cashback,
    value: pct === null ? null : f.pct(pct),
    assumed: pct !== null && assumed,
    flag: { label: t.cashbackUnknown, detail: t.cashbackUnknownDetail(name), fix: "accounts" },
  };
}

/** Points are a bonus fact: shown only when the card earns some. */
export function pointsFact(
  t: Lean,
  f: TileFormat,
  name: string,
  perEuro: number | null,
): TileFact | null {
  if (perEuro === null || perEuro <= 0) return null;
  return {
    key: "points",
    label: t.points,
    value: t.pointsPerEuro(f.num(perEuro)),
    flag: { label: t.cashbackUnknown, detail: t.cashbackUnknownDetail(name), fix: "accounts" },
  };
}

function optionTile(
  o: CardOption,
  tone: "held" | "recommended",
  t: Lean,
  f: TileFormat,
): CardTileModel {
  const name = o.name || t.unknownCard;
  const points = pointsFact(t, f, name, o.pointsPerEuro);
  return {
    id: `${tone}:${o.cardId}`,
    name,
    tone,
    tag: tone === "held" ? t.yours : t.recommended,
    ...(o.held ? { cardId: o.cardId } : {}),
    facts: [
      feeFact(t, f, name, o.feeCents),
      fxFact(t, f, name, o.fxFeePct),
      cashbackFact(t, f, name, o.cashbackPct, o.cashbackTier === "assumed"),
      ...(points ? [points] : []),
    ],
    issues: [],
    ...(o.netCents === null ? {} : { net: t.netPerYear(f.eur(o.netCents)), netCents: o.netCents }),
    ...(o.pointsUnvalued ? { marker: t.pointsNotCounted } : {}),
    ...(o.feeConditions ? { conditions: [o.feeConditions] } : {}),
  };
}

/** The credit cards the plan's advice knows: the ones the user holds, the one
 *  it recommends, and a connected card it could not identify. */
export function tilesFromAdvice(advice: CardAdvice, t: Lean, f: TileFormat): CardTileModel[] {
  const held = new Map<string, CardOption>();
  for (const o of [...advice.options, ...advice.notComparable]) {
    if (o.held && !held.has(o.cardId)) held.set(o.cardId, o);
  }
  const tiles = [...held.values()].map((o) => optionTile(o, "held", t, f));
  if (advice.baseline.kind === "unknown") {
    for (const b of advice.baseline.blockers) {
      if (b.accountKey === undefined) continue;
      const name = b.name || t.unknownCard;
      tiles.push({
        id: `unidentified:${b.accountKey}`,
        name,
        tone: "held",
        tag: t.yours,
        accountKey: b.accountKey,
        facts: [],
        issues: [{ label: t.unidentified, detail: t.unidentifiedDetail(name), fix: "identify" }],
      });
    }
  }
  const v = advice.verdict;
  if (v.kind === "switch" && !held.has(v.best.cardId)) {
    // Points are an estimate. A gain that rests only on points is not a
    // recommendation to label as such.
    const pointsOnly = v.parts.pointsCents > 0 && v.gainCents - v.parts.pointsCents <= 0;
    const tile = optionTile(v.best, pointsOnly ? "held" : "recommended", t, f);
    tiles.push({
      ...tile,
      ...(pointsOnly ? { tag: t.pointsOnly } : {}),
      ...(v.parts.pointsCents > 0 ? { marker: t.inclPoints } : {}),
    });
  }
  return tiles;
}
