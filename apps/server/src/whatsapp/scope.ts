import { createHash } from "node:crypto";
import { MIRROR_ACCOUNT_PREFIX, type Account, type Tx, type VaultView } from "@lavega/core";

/* Which half of the money a WhatsApp question is about. */

/* Matched without accents. A bare "bedrijf" or "company" is a payee ("bij welk bedrijf"):
 * only the user's own counts, also as "het bedrijf" or "de zaak" (not after "bij" or "aan"). */
const BUSINESS = [
  /(?<!\p{L})(zakelijk\p{L}*|bedrijfs(?!arts)\p{L}+|business(?![\s-]*class))(?!\p{L})/iu,
  /(?<!\p{L})(?<!(?:bij|aan)\s+)(het\s+bedrijf|de\s+zaak)(?!\p{L})/iu,
  /(?<!\p{L})(mijn|ons|onze|my|our)\s+(eigen\s+|own\s+)?(bedrijf|bedrijven|company|companies)(?!\p{L})/iu,
  /(?<!\p{L})company(?:'s)?\s+(spending|expenses|costs|account|balance)(?!\p{L})/iu,
  /* "bv." followed by more text is "bijvoorbeeld", not a BV. */
  /(?<![\p{L}\p{N}])bv(?![\p{L}\p{N}]|\.\s*\S)/iu,
];
const PERSONAL =
  /(?<!\p{L})(persoonlijk\p{L}*|prive\p{L}*|personal|eigen geld|my own money)(?!\p{L})/iu;

type Scope = "zakelijk" | "persoonlijk";

const named = (question: string): Scope | undefined => {
  const text = question.normalize("NFD").replace(/\p{M}/gu, "");
  if (BUSINESS.some((re) => re.test(text))) return "zakelijk";
  return PERSONAL.test(text) ? "persoonlijk" : undefined;
};

/** The question decides; if it names neither, the last earlier question that does. */
function scopeOf(question: string, history: readonly { role: string; content: string }[]): Scope {
  const earlier = history.filter((m) => m.role === "user").map((m) => m.content);
  for (const text of [question, ...earlier.reverse()]) {
    const scope = named(text);
    if (scope) return scope;
  }
  return "persoonlijk";
}

/** The accounts and payments of the money the question is about. Without the split in the
 *  mirror: nothing for a business question, otherwise everything and no scope. An account the split does not name is personal. */
export function moneyFor(
  question: string,
  history: readonly { role: string; content: string }[],
  businessHashes: readonly string[] | undefined,
  bank: { accounts: Account[]; txs: Tx[] },
): Pick<VaultView, "accounts" | "txs" | "ownAccounts" | "scope" | "emptyNote"> {
  const scope = scopeOf(question, history);
  if (!businessHashes) {
    if (scope !== "zakelijk") return { accounts: bank.accounts, txs: bank.txs };
    return {
      accounts: [],
      txs: [],
      emptyNote:
        "LaVega cannot separate business and personal money yet. Tell the user to open the LaVega app once so that it can, and give no amount.",
    };
  }
  const business = new Set(businessHashes);
  const accounts = bank.accounts.filter((a) => {
    const hash = createHash("sha256").update(`${MIRROR_ACCOUNT_PREFIX}${a.key}`).digest("hex");
    return business.has(hash) === (scope === "zakelijk");
  });
  const keys = new Set(accounts.map((a) => a.key));
  const side = scope === "zakelijk" ? "business" : "personal";
  return {
    accounts,
    txs: bank.txs.filter((t) => keys.has(t.accountKey)),
    ownAccounts: bank.accounts,
    scope,
    ...(accounts.length > 0
      ? {}
      : {
          emptyNote:
            scope === "zakelijk" && business.size === 0
              ? "No business accounts are known in LaVega. Say so and give no amount."
              : `No ${side} account could be read now. Say so and give no amount.`,
        }),
  };
}
