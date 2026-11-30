import { BANK_LOGOS, type BankLogo } from "../../assets/bank-logos.generated.js";

/* Corporate-form words, dropped before matching. `account.bank` arrives as "ING"
 * from a CSV profile, as "ING Bank N.V." from an Enable Banking ASPSP name and as
 * "Coöperatieve Rabobank U.A." from another — all three mean the same issuer. */
const CORPORATE = new Set([
  "bank",
  "banken",
  "nv",
  "bv",
  "ua",
  "ag",
  "sa",
  "sas",
  "uab",
  "gmbh",
  "as",
  "ab",
  "plc",
  "ltd",
  "limited",
  "group",
  "cooperatieve",
  "cooperatief",
  "the",
]);

/** The keys a bank name may be known by: the whole name, and the name without
 *  its legal form. Both are compared for EQUALITY against the bundled aliases —
 *  never a substring, so "Rabo" does not become Rabobank and "Bank Van Nergens"
 *  does not become a bank we happen to have a logo for. */
function matchKeys(bank: string): string[] {
  const cleaned = (bank ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\./g, "");
  const tokens = cleaned.split(/[^a-z0-9]+/).filter(Boolean);
  if (!tokens.length) return [];
  const core = tokens.filter((t) => !CORPORATE.has(t));
  const keys = new Set<string>([tokens.join("")]);
  if (core.length) keys.add(core.join(""));
  return [...keys];
}

/** The bundled logo for this bank, or null. Null is a real answer: the card then
 *  shows the name on the existing colours. */
export function bankLogo(bank: string, logos: BankLogo[] = BANK_LOGOS): BankLogo | null {
  const keys = matchKeys(bank);
  if (!keys.length) return null;
  return logos.find((l) => l.aliases.some((a) => keys.includes(a))) ?? null;
}

/** The logo for a card: the bank's own when known, else the issuer named at the
 *  start of the product ("Revolut Metal", "American Express Gold"). Whole words
 *  only, compared for equality like `bankLogo`, so it never guesses. */
export function cardLogo(bank: string | undefined, product: string): BankLogo | null {
  if (bank !== undefined && bank.trim() !== "") return bankLogo(bank);
  const words = product.trim().split(/\s+/);
  for (let n = Math.min(3, words.length); n >= 1; n--) {
    const hit = bankLogo(words.slice(0, n).join(" "));
    if (hit) return hit;
  }
  return null;
}
