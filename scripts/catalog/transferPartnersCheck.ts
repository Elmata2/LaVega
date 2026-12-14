import { MR_NL_TRANSFER } from "@lavega/core";

export type PageBlock = {
  slug: string | null;
  name: string;
  ratio: { fromPoints: number; toUnits: number } | null;
};

export type Difference =
  | { kind: "ratio"; id: string; name: string; stored: string; found: string }
  | { kind: "new-partner"; name: string; found: string }
  | { kind: "missing-partner"; id: string; name: string }
  | { kind: "unreadable"; id: string; name: string }
  | { kind: "no-blocks" };

const SLUG_TO_ID: Readonly<Record<string, string>> = {
  Cathay: "cathay",
  Iberia_Club: "iberia-avios",
  "Delta-Airlines": "delta-skymiles",
  "Flying-Blue": "flying-blue",
  "British-Airways-Executive-Club": "british-airways-avios",
  "SAS-EuroBonus": "sas-eurobonus",
  "Singapore-Airlines-Krisflyer": "singapore-krisflyer",
  "Hilton-Honors": "hilton-honors",
  "MarriottBonvoy™": "marriott-bonvoy",
  "Radisson-Rewards": "radisson-rewards",
};

const safeDecode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

const RATIO = /([\d.,]+)\s+Membership Rewards punte?n?\s*=\s*(?:<[^>]*>\s*)*([\d.,]+)/i;

const wholeNumber = (raw: string): number | null => {
  if (raw.includes(",")) return null;
  const n = Number(raw.replace(/\./g, ""));
  return Number.isInteger(n) && n > 0 ? n : null;
};

export function parsePartnerPage(html: string): PageBlock[] {
  return html
    .split(/<li class="product-item/)
    .slice(1)
    .map((block) => {
      const slug = /\/partner\/([^/"?]+)\//.exec(block)?.[1];
      const heading = /<h4[^>]*>([^<]*)<\/h4>/.exec(block)?.[1]?.trim();
      const match = RATIO.exec(block);
      const fromPoints = match ? wholeNumber(match[1]!) : null;
      const toUnits = match ? wholeNumber(match[2]!) : null;
      return {
        slug: slug === undefined ? null : safeDecode(slug),
        name: heading || (slug === undefined ? "(unnamed block)" : safeDecode(slug)),
        ratio: fromPoints !== null && toUnits !== null ? { fromPoints, toUnits } : null,
      };
    });
}

export function comparePartners(found: readonly PageBlock[]): Difference[] {
  if (found.length === 0) return [{ kind: "no-blocks" }];
  const diffs: Difference[] = [];
  const seen = new Set<string>();
  for (const f of found) {
    const id = f.slug === null ? undefined : SLUG_TO_ID[f.slug];
    const stored = id ? MR_NL_TRANSFER.partners.find((p) => p.id === id) : undefined;
    const foundRatio = f.ratio ? `${f.ratio.fromPoints}:${f.ratio.toUnits}` : "?";
    if (!stored) {
      diffs.push({ kind: "new-partner", name: f.name, found: foundRatio });
      continue;
    }
    seen.add(stored.id);
    if (!f.ratio) {
      diffs.push({ kind: "unreadable", id: stored.id, name: stored.name });
    } else if (stored.fromPoints !== f.ratio.fromPoints || stored.toUnits !== f.ratio.toUnits) {
      diffs.push({
        kind: "ratio",
        id: stored.id,
        name: stored.name,
        stored: `${stored.fromPoints}:${stored.toUnits}`,
        found: foundRatio,
      });
    }
  }
  for (const p of MR_NL_TRANSFER.partners) {
    if (!seen.has(p.id)) diffs.push({ kind: "missing-partner", id: p.id, name: p.name });
  }
  return diffs;
}

export function describeDifference(d: Difference): string {
  switch (d.kind) {
    case "ratio":
      return `${d.name}: code has ${d.stored}, page says ${d.found}`;
    case "new-partner":
      return `new partner on page: ${d.name} (${d.found})`;
    case "missing-partner":
      return `${d.name} (${d.id}) is not on the page any more`;
    case "unreadable":
      return `${d.name} (${d.id}): ratio not found on the page`;
    case "no-blocks":
      return "no partner blocks found: the page layout changed";
  }
}
