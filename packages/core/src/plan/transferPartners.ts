export type Alliance = "oneworld" | "skyteam" | "star-alliance";

type PartnerBase = {
  readonly id: string;
  readonly name: string;
  readonly unit: "avios" | "miles" | "points";
  readonly fromPoints: number;
  readonly toUnits: number;
  readonly minPoints: number | null;
  readonly stepPoints: number | null;
  readonly days: string;
};

export type TransferPartner =
  | (PartnerBase & { readonly kind: "airline"; readonly alliance: Alliance })
  | (PartnerBase & { readonly kind: "hotel"; readonly alliance?: never });

const air = (
  id: string,
  name: string,
  unit: PartnerBase["unit"],
  fromPoints: number,
  toUnits: number,
  minPoints: number | null,
  stepPoints: number | null,
  days: string,
  alliance: Alliance,
): TransferPartner => ({
  id,
  name,
  kind: "airline",
  unit,
  fromPoints,
  toUnits,
  minPoints,
  stepPoints,
  days,
  alliance,
});

const hotel = (
  id: string,
  name: string,
  unit: PartnerBase["unit"],
  fromPoints: number,
  toUnits: number,
  minPoints: number | null,
  stepPoints: number | null,
  days: string,
): TransferPartner => ({
  id,
  name,
  kind: "hotel",
  unit,
  fromPoints,
  toUnits,
  minPoints,
  stepPoints,
  days,
});

/**
 * Amex NL Membership Rewards transfer partners.
 * Source: https://www.americanexpress.com/nl-nl/rewards/membership-rewards/partners/ (read 2026-12-13).
 * That page does not state transfer fees or Business card eligibility; those come from
 * MR_NL_TERMS and MR_NL_BUSINESS_GOLD below.
 */
export const MR_NL_TRANSFER: {
  sourceUrl: string;
  asOf: string;
  partners: readonly TransferPartner[];
} = {
  sourceUrl: "https://www.americanexpress.com/nl-nl/rewards/membership-rewards/partners/",
  asOf: "2026-12-13",
  partners: [
    air("cathay", "Cathay", "miles", 3, 1, 1000, 500, "7-10", "oneworld"),
    air("iberia-avios", "Club Iberia Plus (Avios)", "avios", 3, 2, 800, 100, "1", "oneworld"),
    air("delta-skymiles", "Delta SkyMiles", "miles", 3, 1, 3, 3, "4-10", "skyteam"),
    air("flying-blue", "Flying Blue", "miles", 2, 1, 1000, 2, "2-10", "skyteam"),
    air(
      "british-airways-avios",
      "Miles British Airways Club (Avios)",
      "avios",
      5,
      4,
      1000,
      500,
      "1",
      "oneworld",
    ),
    air("sas-eurobonus", "SAS EuroBonus", "points", 3, 2, 1200, 600, "4-10", "skyteam"),
    air(
      "singapore-krisflyer",
      "Singapore KrisFlyer",
      "miles",
      5,
      4,
      1600,
      800,
      "≤15",
      "star-alliance",
    ),
    hotel("hilton-honors", "Hilton Honors", "points", 1, 1, 100, 1, "4-10"),
    hotel("marriott-bonvoy", "Marriott Bonvoy", "points", 1, 1, 100, 100, "4-10"),
    hotel("radisson-rewards", "Radisson Rewards", "points", 1, 2, null, null, "4-10"),
  ],
};

/** Fee: the terms say participation is in the annual card fee and name no transfer fee. */
export const MR_NL_TERMS = {
  sourceUrl: "https://www.americanexpress.com/nl-nl/rewards/membership-rewards/terms",
  asOf: "2026-12-15",
} as const;

/** Business eligibility: the Business Gold Card page names transfers to loyalty programmes. */
export const MR_NL_BUSINESS_GOLD = {
  sourceUrl:
    "https://www.americanexpress.com/nl-nl/zakelijk/kaarten/business-gold-card-met-membership-rewards-booster/",
  asOf: "2026-12-15",
} as const;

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

type AllianceList = {
  readonly sourceUrl: string;
  readonly asOf: string;
  readonly airlines: readonly string[];
};

export const SKYTEAM: AllianceList = {
  sourceUrl: "https://www.skyteam.com/en/about/our-members",
  asOf: "2026-12-15",
  airlines: [
    "Aerolíneas Argentinas",
    "Aeromexico",
    "Air Europa",
    "Air France",
    "China Airlines",
    "China Eastern",
    "Delta Air Lines",
    "Garuda Indonesia",
    "Kenya Airways",
    "KLM",
    "Korean Air",
    "Middle East Airlines",
    "SAS",
    "Saudia",
    "TAROM",
    "Vietnam Airlines",
    "Virgin Atlantic",
    "XiamenAir",
  ],
};

export const STAR_ALLIANCE: AllianceList = {
  sourceUrl: "https://www.staralliance.com/en/members",
  asOf: "2026-12-15",
  airlines: [
    "Aegean Airlines",
    "Air Canada",
    "Air China",
    "Air India",
    "Air New Zealand",
    "All Nippon Airways",
    "Asiana Airlines",
    "Austrian Airlines",
    "Avianca",
    "Brussels Airlines",
    "Copa Airlines",
    "Croatia Airlines",
    "EgyptAir",
    "Ethiopian Airlines",
    "EVA Air",
    "ITA Airways",
    "LOT Polish Airlines",
    "Lufthansa",
    "Shenzhen Airlines",
    "Singapore Airlines",
    "South African Airways",
    "SWISS",
    "TAP Air Portugal",
    "Thai Airways",
    "Turkish Airlines",
    "United",
  ],
};

const ALLIANCES: Record<Alliance, AllianceList> = {
  oneworld: ONEWORLD,
  skyteam: SKYTEAM,
  "star-alliance": STAR_ALLIANCE,
};

export type BookableAirlines =
  | ({ kind: "alliance"; alliance: Alliance } & AllianceList)
  | { kind: "hotel" };

export function bookableAirlines(partner: TransferPartner): BookableAirlines {
  if (partner.kind === "hotel") return { kind: "hotel" };
  return { kind: "alliance", alliance: partner.alliance, ...ALLIANCES[partner.alliance] };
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
