import { createHash } from "node:crypto";
import { MIRROR_ACCOUNT_PREFIX, type Account, type Tx, type VaultView } from "@lavega/core";

/* Which half of the money a WhatsApp question is about. */

const BUSINESS = [
  /(?<!\p{L})(zakelijk|zakelijke|bedrijf|business|company)(?!\p{L})/iu,
  /* "bv." followed by more text is "bijvoorbeeld", not a BV. */
  /(?<![\p{L}\p{N}])bv(?![\p{L}\p{N}]|\.\s*\S)/iu,
];
const PERSONAL = /(?<!\p{L})(persoonlijk|persoonlijke|prive|privé|personal)(?!\p{L})/iu;

type Scope = "zakelijk" | "persoonlijk";

const named = (text: string): Scope | undefined =>
  BUSINESS.some((re) => re.test(text))
    ? "zakelijk"
    : PERSONAL.test(text)
      ? "persoonlijk"
      : undefined;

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
 *  mirror: everything, and no scope. An account the split does not name is personal. */
export function moneyFor(
  question: string,
  history: readonly { role: string; content: string }[],
  businessHashes: readonly string[] | undefined,
  bank: { accounts: Account[]; txs: Tx[] },
): Pick<VaultView, "accounts" | "txs" | "ownAccounts" | "scope" | "emptyNote"> {
  if (!businessHashes) return { accounts: bank.accounts, txs: bank.txs };
  const business = new Set(businessHashes);
  const scope = scopeOf(question, history);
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
