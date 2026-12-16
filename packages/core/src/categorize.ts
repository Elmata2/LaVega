import type { Tx, Rule } from "./model.js";
import { categorize, type OwnAccounts } from "./views.js";
import { ruleCategoryValue, ruleTextValue } from "./rules/parse.js";
import { hash, norm } from "./hash.js";
import {
  CREDIT_CARD_PAYMENT_CATEGORY,
  DIRECT_DEBIT_CATEGORY,
  foreignCodeIn,
  PERSON_CATEGORY,
} from "./categories.js";

/** The categories the AI may assign + the review dropdown offers — LaVega's
 *  existing taxonomy so results stay consistent with the rules engine. */
export const CATEGORY_OPTIONS: readonly string[] = [
  "Boodschappen",
  "Eten & drinken",
  "Transport",
  "Reizen",
  "Wonen & energie",
  "Abonnementen",
  "Verzekeringen",
  "Gezondheid",
  "Kleding & winkelen",
  "Online shopping",
  "Elektronica",
  "Entertainment",
  "Huis & tuin",
  "Huisdieren",
  "Goede doelen",
  "Bankkosten",
  "Belastingen & overheid",
  "Geldopname",
  "Sparen & beleggen",
  "Overboekingen",
  /* The two the person/collection rules place. They belong in this list for a
   * concrete reason, not for tidiness: VALID gates what the AI pass is allowed to
   * return AND what the category picker offers, so a category the categoriser can
   * assign but the picker cannot offer is one he can see and never correct. */
  PERSON_CATEGORY,
  CREDIT_CARD_PAYMENT_CATEGORY,
  DIRECT_DEBIT_CATEGORY,
  "Eigen overboeking",
  "Inkomen",
];
const VALID = new Set(CATEGORY_OPTIONS);

/** The transactions the AI-categorize flow should offer — those that still fall
 *  through to "onbekend" under the current rules + built-in NL defaults. */
export function uncategorizedTxs(txs: Tx[], rules: Rule[], own?: OwnAccounts): Tx[] {
  return txs.filter((t) => categorize(t, rules, own) === "onbekend");
}

export type UncategorizedMonth = { month: string; txs: Tx[] };

/** The still-"onbekend" remainder grouped per calendar month, NEWEST month
 *  first, each month's transactions newest-first within it.
 *
 *  Why this exists: transactions are stored in import order, i.e. oldest first,
 *  so `uncategorizedTxs(...).slice(0, batchCap)` hands the AI pass the OLDEST
 *  unknowns. The blocks that show "onbekend" (Top-uitgaven, Categorie-trend)
 *  look at the LATEST month, which is therefore the last thing a capped run
 *  would ever reach. Running the pass month by month, newest month first, fixes
 *  what the owner is actually looking at, and keeps each request inside the
 *  server's 200-item cap on a realistic month. */
export function uncategorizedByMonth(
  txs: Tx[],
  rules: Rule[],
  own?: OwnAccounts,
): UncategorizedMonth[] {
  const byMonth = new Map<string, Tx[]>();
  for (const t of uncategorizedTxs(txs, rules, own)) {
    const month = t.date.slice(0, 7);
    const list = byMonth.get(month);
    if (list) list.push(t);
    else byMonth.set(month, [t]);
  }
  return [...byMonth.entries()]
    .map(([month, list]) => ({
      month,
      txs: list.slice().sort((a, b) => b.date.localeCompare(a.date)),
    }))
    .sort((a, b) => b.month.localeCompare(a.month));
}

/* ===========================================================================
 * Why "onbekend" stays unknown — and what actually leaves the browser.
 *
 * App review 20-08-2026, item 2 ("we really need to look into this unknown
 * shit"): the AI-categorize pass exists but was not reaching these rows. It was
 * not a routing problem. Measured over the owner's own exports — 1.394 rows that
 * stay "onbekend" across ING NL, ING EN, the ING creditcard, Revolut, Amex and
 * MT940 — 747 of them (53,6%) arrived at the model as an EMPTY STRING, because
 * the redaction that is supposed to remove IBANs was removing the merchant name
 * with them. An empty string cannot be categorised by any model, so those rows
 * came back unplaced every single time, forever.
 *
 * The redaction lives here, in core, rather than in a view helper: it is a
 * domain rule (what may leave the machine) and it has to be testable on its own.
 * ======================================================================== */

/* ---------------------------------------------------------------------------
 * Value-based PII patterns (privacy/security review 2026-08-28, M5 + L7).
 *
 * Shared between `redactForAi` below (blank-replaces, for the merchant-only
 * text the categoriser reads) and `scrubPersonalValues` (token-replaces, the
 * defence-in-depth boundary the server sanitisers call on every free-text
 * field before it reaches Claude — a raw value that slipped past the browser
 * must not slip past this too). One pattern set, two callers, so a fix here
 * fixes both instead of drifting apart. ------------------------------------- */

// Compact IBAN, any country: "NL91ABNA0417164300". Contiguous on purpose — see
// the note on IBAN_SPACED below for why a pattern that can cross whitespace is
// the actual bug this whole block exists to avoid.
const IBAN_COMPACT = /\b[A-Z]{2}\d{2}[A-Z0-9]{8,30}\b/gi;
// Space-grouped IBAN, any country: "NL91 ABNA 0417 1643 00" (L7 — this form
// went uncaught before). The leading block is the country code glued to the
// two check digits, a shape no merchant name has, so this cannot hop into an
// ALL-CAPS name the way a looser "any grouped caps+digits" pattern would.
const IBAN_SPACED = /\b[A-Z]{2}\d{2}(?: [A-Z0-9]{4}){2,7}(?: [A-Z0-9]{1,3})?\b/gi;
const EMAIL = /(?<![\p{L}\p{N}])[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/giu;
// NL phone numbers: national (06 12345678, 010 1234567, ...) and +31. Digits
// only — dashes/spaces between groups are optional so either printed form
// matches, but a lookaround keeps it from firing inside a longer digit run.
const PHONE = /(?<![\d+])(?:0[1-9](?:[ -]?\d){8}|\+31[ -]?[1-9](?:[ -]?\d){8})(?!\d)/g;
// A candidate BSN: exactly nine digits, checked against the elfproef before
// it counts as one — see passesElfproef. Without that check this would fire
// on any nine-digit reference number, which real exports do carry.
const BSN_CANDIDATE = /\b\d{9}\b/g;
const AMOUNT_MARKER = /(?:€|eur)\s?\d[\d.,]*/gi; // € 45 / EUR 45,00

/** The Dutch BSN checksum: multiply each digit by its position weight
 *  (9..2, then -1) and the sum must be a multiple of 11. Most nine-digit
 *  strings that are NOT a BSN fail this by chance, which is the whole point —
 *  it is what lets a nine-digit invoice or reference number survive instead
 *  of being scrubbed on shape alone. */
function passesElfproef(nineDigits: string): boolean {
  const weights = [9, 8, 7, 6, 5, 4, 3, 2, -1];
  const sum = [...nineDigits].reduce((acc, d, i) => acc + Number(d) * weights[i], 0);
  return sum !== 0 && sum % 11 === 0;
}

/** THE server-side value-scrub: replace an IBAN (compact or space-grouped,
 *  any country), an email address, an NL phone number, a BSN that passes the
 *  elfproef, or a currency-marked amount with a stable token — `[IBAN]`,
 *  `[EMAIL]`, `[TEL]`, `[BSN]`, `[BEDRAG]` — so the sentence a model sees
 *  keeps its shape without carrying the identifying value. Whitespace
 *  (including newlines a chat message may hold) is left exactly as typed.
 *
 *  This exists because the redaction boundary used to check field NAMES only
 *  ({id, text, sign} etc.) and copied whatever value sat under them — M5. It
 *  is deliberately narrower than `redactForAi`: a chat message or a
 *  categorize item should not lose every date or order number the way a
 *  transaction description does, only what actually identifies someone. Pure. */
export function scrubPersonalValues(text: string): string {
  return text
    .replace(IBAN_SPACED, "[IBAN]")
    .replace(IBAN_COMPACT, "[IBAN]")
    .replace(EMAIL, "[EMAIL]")
    .replace(PHONE, "[TEL]")
    .replace(BSN_CANDIDATE, (m) => (passesElfproef(m) ? "[BSN]" : m))
    .replace(AMOUNT_MARKER, "[BEDRAG]");
}

/** The identifier-only scrub for text the user typed to the assistant chat:
 *  IBAN, e-mail address, NL phone number and BSN become `[IBAN]`, `[EMAIL]`,
 *  `[TEL]`, `[BSN]`. Unlike `scrubPersonalValues` it leaves currency-marked
 *  amounts alone, because "kan ik EUR 500 sparen" needs its figure. Same
 *  patterns as `scrubPersonalValues`, so a fix there fixes this. Pure. */
export function scrubIdentifiers(text: string): string {
  return text
    .replace(IBAN_SPACED, "[IBAN]")
    .replace(IBAN_COMPACT, "[IBAN]")
    .replace(EMAIL, "[EMAIL]")
    .replace(PHONE, "[TEL]")
    .replace(BSN_CANDIDATE, (m) => (passesElfproef(m) ? "[BSN]" : m));
}

/** `scrubPersonalValues` applied to every string ANYWHERE inside an already-
 *  shaped value, returning the same shape. Objects come back as plain objects,
 *  which is all a JSON context ever is.
 *
 *  The chat's context allowlist checks top-level KEY NAMES and nothing else, so
 *  it cannot see what a key CONTAINS. Measured on the real builders: the
 *  forecast tab allows one key, `summary`, and that key carries
 *  `drivers[].label` — the raw counterparty of a bank row. For an ABN CSV or an
 *  MT940 without a /NAME/ tag that string is the head of the statement line,
 *  IBAN first: "NL17INGB0539576085 Albert Heijn 1234 Rotterdam". One allowed
 *  key, a whole IBAN on the wire to Mistral.
 *
 *  Running this at both chat redaction boundaries makes the value rule
 *  independent of which fields a builder happens to pick, so widening a builder
 *  can no longer widen what identifies someone. Idempotent: the tokens it
 *  writes match none of the patterns, so the browser pass and the server pass
 *  compose. Pure. */
export function scrubPersonalValuesDeep<T>(value: T): T {
  if (typeof value === "string") return scrubPersonalValues(value) as T;
  if (Array.isArray(value)) return value.map((v) => scrubPersonalValuesDeep(v)) as T;
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = scrubPersonalValuesDeep(v);
    return out as T;
  }
  return value;
}

/** Best-effort scrub of sensitive numeric content from free text BEFORE it
 *  leaves the browser: IBANs, dates, money amounts and long digit runs
 *  (account/card fragments, payment references). Merchant names are alphabetic,
 *  so they survive — that is what lets the field be free text while keeping the
 *  consent promise ("geen IBANs, bedragen of datums"). Pure.
 *
 *  THE IBAN PATTERN IS LOAD-BEARING AND EASY TO GET WRONG. It must not be able
 *  to cross whitespace. An earlier version used `(?:\s?[A-Z0-9]){8,30}` with
 *  the /i flag, which let one character-at-a-time repetition hop over spaces and
 *  swallow every word behind the IBAN:
 *      "NL17INGB0539576085 Albert Heijn 1234 Rotterdam"  ->  "Rotterdam"
 *      "DE77100110012424146089 Wise Europe SA"           ->  ""
 *  A contiguous `[A-Z0-9]{8,30}` cannot leave the token it started in, so the
 *  name behind the IBAN is kept. Verified against the real exports: 747 rows
 *  arrived blank before, 0 after, and no IBAN survives either version.
 *
 *  The space-grouped form ("NL91 ABNA 0417 1643 00", L7) IS now handled, via
 *  IBAN_SPACED above — its leading block anchors on the country-code+check-
 *  digit shape, not on "any grouped caps+digits", so it cannot eat an ALL-CAPS
 *  merchant name the way that looser pattern would.
 *
 *  BSNs and phone numbers need no pattern of their own here: the long-digit-
 *  run strip below already blanks any 9- or 10-digit sequence. An email
 *  address is the one value shape that has no digits to catch, hence EMAIL.
 *
 *  Privacy over recall: over-scrubbing a city or a store number is acceptable. */
export function redactForAi(text: string): string {
  return text
    .replace(IBAN_SPACED, " ")
    .replace(IBAN_COMPACT, " ") // IBANs / account identifiers (one token, never across a space)
    .replace(EMAIL, " ")
    .replace(/\b\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\b/g, " ") // ISO-ish dates: 2026-08-01
    .replace(/\b\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\b/g, " ") // 01-08-2026 / 1/8/26
    .replace(AMOUNT_MARKER, " ") // € 45 / EUR 45,00
    .replace(/\b\d{1,3}(?:[.\s]\d{3})+[,.]\d{2}\b/g, " ") // grouped amounts: 1.234,56
    .replace(/\b\d+[,.]\d{2}\b/g, " ") // plain amounts: 45,00 / 45.00
    .replace(/\b\d{4,}\b/g, " ") // long digit runs (account/card/ref fragments) — also covers BSNs and phone numbers
    .replace(/\s+/g, " ")
    .trim();
}

/** Annex 3 promise: no amounts reach the AI. Removes every standalone number
 *  (any digit group, with or without decimals) and a leftover currency sign.
 *  Letters glued to digits ("H2O", "A4") stay; "7-Eleven" loses its 7. Pure. */
export function stripStandaloneNumbers(text: string): string {
  const code = "(?:EUR|USD|GBP|CHF|JPY|CAD|AUD|SEK|NOK|DKK|PLN)";
  const num = "\\d+(?:[.,]\\d+)*";
  return text
    .replace(new RegExp(`(?<![\\p{L}\\p{N}])${num}\\s?${code}(?![\\p{L}\\p{N}])`, "giu"), " ")
    .replace(new RegExp(`(?<![\\p{L}\\p{N}])${code}\\s?${num}(?![\\p{L}\\p{N}])`, "giu"), " ")
    .replace(/(?<![\p{L}\p{N}])\d+(?:[.,]\d+)*(?![\p{L}\p{N}])/gu, " ")
    .replace(/[€$£]|\bEUR\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** One transaction as it may leave the browser: id, redacted text, direction.
 *  Nothing else — no amount, no balance, no account key, no date field. */
export type AiCategorizeItem = { id: string; text: string; sign: "in" | "out" };

/** Build the redacted payload for the AI-categorize proxy, and DROP every row
 *  whose redacted text has no letters left.
 *
 *  Dropping matters for two reasons. Honesty: a row with no readable text has no
 *  answer, and asking a model to invent one is how a wrong category gets into a
 *  total. Reach: the request is capped at 200 items, so every blank row sent was
 *  a slot stolen from a row that could actually have been placed. */
export function aiCategorizeItems(txs: Tx[]): AiCategorizeItem[] {
  const items: AiCategorizeItem[] = [];
  for (const t of txs) {
    const text = stripStandaloneNumbers(redactForAi(`${t.counterparty} ${t.description}`)).slice(
      0,
      200,
    );
    if (!/[A-Za-z]/.test(text)) continue;
    items.push({ id: t.id, text, sign: t.amount >= 0 ? "in" : "out" });
  }
  return items;
}

/** The ISO-3166 alpha-3 country code a card export printed on this row, or null.
 *  Only a STANDALONE, UPPERCASE token counts, and NLD never does — see
 *  FOREIGN_COUNTRY_CODES in categories.ts for why the set is curated. Pure. */
export function foreignCode(tx: Tx): string | null {
  return foreignCodeIn(`${tx.counterparty} ${tx.description}`);
}

/** Why a row could not be placed. "onbekend" on its own is a dead end: the owner
 *  sees €4.000 he cannot account for and has nothing to act on. Each reason
 *  points at a different action, which is the whole point of naming it:
 *   - "buitenland"            a foreign card payment; the AI pass is the route
 *   - "onbekende-tegenpartij" there is text, no rule matches it; AI or a rule
 *   - "alleen-nummers"        only identifiers survive redaction; nothing any
 *                             model can read — this one needs a manual label
 *   - "geen-tekst"            the export carried no counterparty or description */
export type UnknownReason =
  | "buitenland"
  | "onbekende-tegenpartij"
  | "alleen-nummers"
  | "geen-tekst";

export function unknownReason(tx: Tx): UnknownReason {
  return classifyUnknown(tx).reason;
}

/** reason + the country code behind it, in one pass — unknownBreakdown needs
 *  both for every row and the text is walked three times otherwise. */
function classifyUnknown(tx: Tx): { reason: UnknownReason; code: string | null } {
  const text = `${tx.counterparty} ${tx.description}`;
  if (!text.trim()) return { reason: "geen-tekst", code: null };
  const code = foreignCodeIn(text);
  if (code) return { reason: "buitenland", code };
  if (!/[A-Za-z]/.test(redactForAi(text))) return { reason: "alleen-nummers", code: null };
  return { reason: "onbekende-tegenpartij", code: null };
}

export type UnknownBucket = {
  reason: UnknownReason;
  count: number;
  /** Signed sum, so an unknown outflow reads as negative like everywhere else. */
  amount: number;
  /** Country codes seen in this bucket, sorted — only ever set on "buitenland". */
  countries: string[];
};

/** What the "onbekend" pile actually IS, per reason, biggest bucket first.
 *  Buckets with no rows are omitted: an empty bucket is not a finding. Pure —
 *  the caller supplies the rules and its own-accounts map. */
export function unknownBreakdown(
  txs: Tx[],
  rules: Rule[],
  own?: OwnAccounts,
): { count: number; amount: number; byReason: UnknownBucket[] } {
  const buckets = new Map<
    UnknownReason,
    { count: number; amount: number; countries: Set<string> }
  >();
  let count = 0;
  let amount = 0;
  for (const t of uncategorizedTxs(txs, rules, own)) {
    count++;
    amount += t.amount;
    const { reason, code } = classifyUnknown(t);
    let b = buckets.get(reason);
    if (!b) buckets.set(reason, (b = { count: 0, amount: 0, countries: new Set() }));
    b.count++;
    b.amount += t.amount;
    if (code) b.countries.add(code);
  }
  const byReason = [...buckets.entries()]
    .map(([reason, b]) => ({
      reason,
      count: b.count,
      amount: b.amount,
      countries: [...b.countries].sort(),
    }))
    // Biggest bucket first so the UI leads with what actually matters; ties fall
    // back to the reason name so the order is stable across renders.
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));
  return { count, amount, byReason };
}

/** Run the categorisation engine over transactions that are ALREADY STORED and
 *  write the resolved category onto them. This is what makes an existing vault
 *  improve when the rules improve, instead of only new imports benefiting.
 *
 *  Contract:
 *   - `manual: true` (a category the owner set, or confirmed in the AI review)
 *     is NEVER touched.
 *   - every other transaction is re-derived from scratch, so the pass is
 *     idempotent AND re-runnable: a better rule set overwrites a category an
 *     earlier run wrote. Call it after an import and after any rule change.
 *   - a transaction the engine cannot place keeps an EMPTY category, never the
 *     literal "onbekend" — "onbekend" is the absence of an answer, and storing
 *     it would freeze that absence in place (categorize() short-circuits on any
 *     non-empty tx.category).
 *
 *  Returns fresh arrays plus the number of transactions whose category changed,
 *  so the caller can say what the run actually did. Pure. */
export function recategorize(
  txs: Tx[],
  rules: Rule[],
  own?: OwnAccounts,
): { txs: Tx[]; changed: number } {
  let changed = 0;
  const next = txs.map((t) => {
    if (t.manual) return t;
    const derived = categorize({ ...t, category: "" }, rules, own);
    const category = derived === "onbekend" ? "" : derived;
    if (category === t.category) return t;
    changed++;
    return { ...t, category };
  });
  return { txs: next, changed };
}

export type CategoryDecision = { id: string; category: string };

/** Fewer letters than this and a "contains" rule swallows unrelated merchants
 *  ("NS" is inside "Transavia", "Insurance", "Hans"). */
const MIN_RULE_LETTERS = 4;

/** Whether a counterparty is a name worth remembering as a rule: at least
 *  MIN_RULE_LETTERS letters, and not just an IBAN (compact or space-grouped). */
function ruleWorthyCounterparty(counterparty: string): boolean {
  const s = counterparty.trim();
  if ((s.match(/\p{L}/gu) ?? []).length < MIN_RULE_LETTERS) return false;
  return !/^[A-Z]{2}\d{2}[A-Z0-9]{8,30}$/i.test(s.replace(/\s+/g, ""));
}

export type CategoryChoice = {
  txs: Tx[];
  rules: Rule[];
  /** How many NEW rules this choice added (0 or 1). */
  rulesAdded: number;
  /** How many OTHER transactions resolve to the chosen category now and did not
   *  before — computed by running the categoriser, not estimated. */
  followers: number;
};

/** One decision from the per-row picker: the existing `applyCategorizations`
 *  path for a single decision, plus an honest count of the other rows that now
 *  follow. A category outside CATEGORY_OPTIONS changes nothing. Pure. */
export function applyCategoryChoice(
  txs: Tx[],
  rules: Rule[],
  txId: string,
  category: string,
  own?: OwnAccounts,
): CategoryChoice {
  const next = applyCategorizations(txs, rules, [{ id: txId, category }]);
  const rulesAdded = next.rules.length - rules.length;
  let followers = 0;
  if (rulesAdded > 0)
    for (let i = 0; i < txs.length; i++) {
      if (txs[i]!.id === txId) continue;
      if (
        categorize(txs[i]!, rules, own) !== category &&
        categorize(next.txs[i]!, next.rules, own) === category
      )
        followers++;
    }
  return { txs: next.txs, rules: next.rules, rulesAdded, followers };
}

/** Apply confirmed category decisions: set a manual category on the decided
 *  transactions (ignoring any category not in CATEGORY_OPTIONS), and append one
 *  deduped rule per (counterparty, category) so future imports auto-categorize.
 *  Returns fresh txs + rules arrays (pure). */
export function applyCategorizations(
  txs: Tx[],
  rules: Rule[],
  decisions: CategoryDecision[],
): { txs: Tx[]; rules: Rule[] } {
  const byId = new Map<string, string>();
  for (const d of decisions) if (VALID.has(d.category)) byId.set(d.id, d.category);

  const nextTxs = txs.map((t) =>
    byId.has(t.id) ? { ...t, category: byId.get(t.id)!, manual: true } : t,
  );

  // One rule per (counterparty, category), deduped against existing rules + within the batch.
  // Both shapes are read through the helpers: a v2 rule has no `.match` and no
  // `.category`, so reading those fields would silently stop deduping the day a
  // vault holds a v2 rule.
  const seen = new Set(
    rules.map((r) => `${norm(ruleTextValue(r) ?? "")}|${ruleCategoryValue(r) ?? ""}`),
  );
  const nextRules = [...rules];
  for (const t of txs) {
    const cat = byId.get(t.id);
    if (!cat) continue;
    const match = t.counterparty.trim();
    // No usable name, or only an account number: a rule on that would be junk
    // (it can never recur on a different row, or matches by IBAN fragment).
    if (!ruleWorthyCounterparty(match)) continue;
    const key = `${norm(match)}|${cat}`;
    if (seen.has(key)) continue;
    seen.add(key);
    // Canonical RuleV2: text contains + setCategory, and deliberately NO
    // `stopProcessing` — a generated rule must not silence the rules the owner
    // wrote after it.
    nextRules.push({
      v: 2,
      id: hash([norm(match), cat].join("|")),
      conditions: [{ kind: "text", target: "text", op: "contains", value: match }],
      actions: [{ kind: "setCategory", category: cat }],
    });
  }
  return { txs: nextTxs, rules: nextRules };
}
