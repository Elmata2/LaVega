import type {
  Account,
  AdvisorProfileStore,
  PublicFact,
  OwnAccounts,
  RewardsBalance,
  Rule,
  SectionResult,
  Tx,
} from "@lavega/core";
import type { View } from "../../App";
import type { ProfileCommit } from "../../intake/useProfileCommit.js";
import type { UsePlan } from "../usePlan.js";

/** What every section body reads and writes. The sections hold no state of
 *  their own beyond what a person has typed and not yet saved. */
export type PlanCtx = {
  plan: UsePlan;
  /** The plan's day (ISO). Stamps the figures a person enters. */
  asOf: string;
  /** Personal-scope accounts, the only ones a goal can be linked to. */
  accounts: readonly Account[];
  /** The adviser profile and the one way to change it (the intake's). */
  profile: Pick<ProfileCommit, "update" | "saveFailed"> & {
    store: AdvisorProfileStore | null;
  };
  /** The manual points balances (the Punten tab's store) and how to store them.
   *  Without the saver the points are neither asked nor changed here. */
  rewards?: readonly RewardsBalance[];
  saveRewards?: (next: RewardsBalance[]) => Promise<void>;
  /** Stores the catalogue card the user names for a connected card account.
   *  Without it the plan cannot ask which card an account is. */
  saveStatedCard?: (accountKey: string, cardId: string) => Promise<void>;
  /** Stores the yearly fee the user types for a card account; undefined clears it.
   *  The writer Optimalisatie uses, so a fee set on either screen shows on both. */
  saveCardFee?: (accountKey: string, cents: number | undefined) => Promise<void>;
  /** The transactions and categorisation inputs behind each credit card's earnings line.
   *  Without it the cards carry no earnings line. */
  cardEarnings?: { txs: readonly Tx[]; rules: Rule[]; own: OwnAccounts };
  /** Stores the day of the month a credit-card bill is paid; null clears it. */
  savePaymentDay?: (accountKey: string, day: number | null) => Promise<void>;
  /** Test seam: the verified public facts to read. Default is PUBLIC_FACTS. */
  publicFacts?: readonly PublicFact[];
  onNavigate: (view: View) => void;
};

export type SectionProps<F> = { result: SectionResult<F>; ctx: PlanCtx };
