export type TransferPartner = {
  readonly id: string;
  readonly name: string;
  readonly kind: "airline" | "hotel";
  readonly unit: "avios" | "miles" | "points";
  readonly fromPoints: number;
  readonly toUnits: number;
  readonly minPoints: number | null;
  readonly stepPoints: number | null;
  readonly days: string;
  readonly alliance: "oneworld" | null;
};

const p = (
  id: string,
  name: string,
  kind: TransferPartner["kind"],
  unit: TransferPartner["unit"],
  fromPoints: number,
  toUnits: number,
  minPoints: number | null,
  stepPoints: number | null,
  days: string,
  alliance: TransferPartner["alliance"] = null,
): TransferPartner => ({
  id,
  name,
  kind,
  unit,
  fromPoints,
  toUnits,
  minPoints,
  stepPoints,
  days,
  alliance,
});

/**
 * Amex NL Membership Rewards transfer partners.
 * Source: https://www.americanexpress.com/nl-nl/rewards/membership-rewards/partners/ (read 2026-12-13).
 * The page does not state transfer fees or Business card eligibility.
 */
export const MR_NL_TRANSFER: {
  sourceUrl: string;
  asOf: string;
  partners: readonly TransferPartner[];
} = {
  sourceUrl: "https://www.americanexpress.com/nl-nl/rewards/membership-rewards/partners/",
  asOf: "2026-12-13",
  partners: [
    p("cathay", "Cathay", "airline", "miles", 3, 1, 1000, 500, "7-10", "oneworld"),
    p(
      "iberia-avios",
      "Club Iberia Plus (Avios)",
      "airline",
      "avios",
      3,
      2,
      800,
      100,
      "1",
      "oneworld",
    ),
    p("delta-skymiles", "Delta SkyMiles", "airline", "miles", 3, 1, 3, 3, "4-10"),
    p("flying-blue", "Flying Blue", "airline", "miles", 2, 1, 1000, 2, "2-10"),
    p(
      "british-airways-avios",
      "Miles British Airways Club (Avios)",
      "airline",
      "avios",
      5,
      4,
      1000,
      500,
      "1",
      "oneworld",
    ),
    p("sas-eurobonus", "SAS EuroBonus", "airline", "points", 3, 2, 1200, 600, "4-10"),
    p("singapore-krisflyer", "Singapore KrisFlyer", "airline", "miles", 5, 4, 1600, 800, "≤15"),
    p("hilton-honors", "Hilton Honors", "hotel", "points", 1, 1, 100, 1, "4-10"),
    p("marriott-bonvoy", "Marriott Bonvoy", "hotel", "points", 1, 1, 100, 100, "4-10"),
    p("radisson-rewards", "Radisson Rewards", "hotel", "points", 1, 2, null, null, "4-10"),
  ],
};

export const ONEWORLD: {
  readonly sourceUrl: "https://www.oneworld.com/members";
  readonly asOf: "2026-12-14";
  readonly airlines: readonly string[];
} = {
  sourceUrl: "https://www.oneworld.com/members",
  asOf: "2026-12-14",
  airlines: [
    "Alaska Airlines",
    "American Airlines",
    "British Airways",
    "Cathay Pacific",
    "Fiji Airways",
    "Finnair",
    "Iberia",
    "Japan Airlines",
    "Malaysia Airlines",
    "Oman Air",
    "Qantas",
    "Qatar Airways",
    "Royal Air Maroc",
    "Royal Jordanian",
    "SriLankan Airlines",
  ],
};

export type BookableAirlines =
  | {
      kind: "alliance";
      alliance: "oneworld";
      airlines: readonly string[];
      sourceUrl: string;
      asOf: string;
    }
  | { kind: "unconfirmed" }
  | { kind: "hotel" };

export function bookableAirlines(partner: TransferPartner): BookableAirlines {
  if (partner.kind === "hotel") return { kind: "hotel" };
  if (partner.alliance === "oneworld") {
    return {
      kind: "alliance",
      alliance: "oneworld",
      airlines: ONEWORLD.airlines,
      sourceUrl: ONEWORLD.sourceUrl,
      asOf: ONEWORLD.asOf,
    };
  }
  return { kind: "unconfirmed" };
}

export type TransferResult =
  | { kind: "units"; partner: TransferPartner; points: number; units: number }
  | { kind: "below-minimum"; partner: TransferPartner; minPoints: number };

export function transferAll(rawPoints: number): TransferResult[] {
  const points = Number.isFinite(rawPoints) && rawPoints > 0 ? Math.floor(rawPoints) : 0;
  return MR_NL_TRANSFER.partners.map((partner): TransferResult => {
    if (partner.minPoints !== null && points < partner.minPoints) {
      return { kind: "below-minimum", partner, minPoints: partner.minPoints };
    }
    const used = partner.stepPoints
      ? Math.floor(points / partner.stepPoints) * partner.stepPoints
      : points;
    return {
      kind: "units",
      partner,
      points: used,
      units: Math.floor((used * partner.toUnits) / partner.fromPoints),
    };
  });
}
