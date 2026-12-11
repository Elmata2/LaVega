import { useMemo, useState } from "react";
import {
  SECTION_IDS,
  cardSpendBasis,
  personalView,
  planProfileOf,
  type Account,
  type AdvisorProfileStore,
  type EntityProfile,
  type ProfileRead,
  type PublicFact,
  type RewardsBalance,
  type SectionId,
} from "@lavega/core";
import type { View } from "../App";
import { useAppLocale } from "../appLocale.js";
import { ConnectChecklist } from "../components/blocks/ConnectChecklist.js";
import { inviteState } from "../intake/inviteState.js";
import { wizardFirst } from "../intake/wizardGate.js";
import Button from "../components/ui/Button.js";
import Card from "../components/ui/Card.js";
import StatusLine from "../components/ui/StatusLine.js";
import { intakeCopy } from "../copy/intake.js";
import { useProfileCommit } from "../intake/useProfileCommit.js";
import { planFmt, planShellCopy } from "../copy/plan/index.js";
import BackboneStrip from "../plan/BackboneStrip.js";
import CashflowCard from "../plan/CashflowCard.js";
import FromAnswers from "../plan/FromAnswers.js";
import ChangeLog from "../plan/ChangeLog.js";
import { orderSections } from "../plan/orderSections.js";
import PlanHeader, { ASSUMPTIONS_ANCHOR } from "../plan/PlanHeader.js";
import ReportsCard from "../plan/ReportsCard.js";
import ScenarioTable from "../plan/ScenarioTable.js";
import BufferSection from "../plan/sections/BufferSection.js";
import CardsSection from "../plan/sections/CardsSection.js";
import DebtsSection from "../plan/sections/DebtsSection.js";
import GoalsSection from "../plan/sections/GoalsSection.js";
import MonthSection from "../plan/sections/MonthSection.js";
import SpendingSection from "../plan/sections/SpendingSection.js";
import SubscriptionsSection from "../plan/sections/SubscriptionsSection.js";
import type { PlanCtx } from "../plan/sections/types.js";
import { useGoalAnchors } from "../plan/sections/useGoalAnchors.js";
import type { UsePlan } from "../plan/usePlan.js";

export type PlanProps = {
  plan: UsePlan;
  store: AdvisorProfileStore | null;
  /** Never "loading" or "error": the route shows those before it mounts this. */
  profileRead: ProfileRead;
  asOf: string;
  onSaveProfile: (next: AdvisorProfileStore) => Promise<void>;
  onNavigate: (view: View) => void;
  /** The manual points balances and how to store them (the Punten store). */
  rewards?: readonly RewardsBalance[];
  onSaveRewards?: (next: RewardsBalance[]) => Promise<void>;
  /** Stores the card the user names for a connected card account (`statedCardId`). */
  onSaveStatedCard?: (accountKey: string, cardId: string) => Promise<void>;
  /** Stores the yearly fee the user types for a card account (`annualFeeCents`). */
  onSaveCardFee?: (accountKey: string, cents: number | undefined) => Promise<void>;
  /** Stores the day of the month a credit-card bill is paid (`paymentDueDay`); null clears it. */
  onSavePaymentDay?: (accountKey: string, day: number | null) => Promise<void>;
  /** UNSCOPED accounts and the entity profiles that scope them; a goal can be
   *  linked only to a personal account. */
  accounts?: readonly Account[];
  entityProfiles?: readonly EntityProfile[];
  /** Transactions and categorisation inputs for the per-card earnings line. */
  cardEarnings?: PlanCtx["cardEarnings"];
  /** The vault holds at least one transaction; the invitation counts it like the pop-up does. */
  hasTransactions?: boolean;
  /** Test seam: the verified public facts to read. Default is PUBLIC_FACTS. */
  publicFacts?: readonly PublicFact[];
};

/** The seven section bodies, each mounted in its own card. */
function SectionBody({ section, ctx }: { section: SectionId; ctx: PlanCtx }) {
  const r = ctx.plan.result.sections;
  switch (section) {
    case "month":
      return <MonthSection result={r.month} ctx={ctx} />;
    case "buffer":
      return <BufferSection result={r.buffer} ctx={ctx} />;
    case "debts":
      return <DebtsSection result={r.debts} ctx={ctx} />;
    case "spending":
      return <SpendingSection result={r.spending} ctx={ctx} />;
    case "subscriptions":
      return <SubscriptionsSection result={r.subscriptions} ctx={ctx} />;
    case "cards":
      return <CardsSection result={r.cards} ctx={ctx} />;
    case "goals":
      return <GoalsSection result={r.goals} ctx={ctx} />;
  }
}

/** Your plan: header, the four-part strip, what changed, seven closed cards in
 *  a fixed order, the public scenario illustration, and a footer. A corrupt
 *  profile gets the notice and no way to start over it; a profile without a
 *  finished first block gets the invitation and nothing else. */
export default function Plan({
  plan,
  store,
  profileRead,
  asOf,
  onNavigate,
  onSaveProfile,
  accounts = [],
  entityProfiles = [],
  hasTransactions = false,
  publicFacts,
  rewards,
  onSaveRewards,
  onSaveStatedCard,
  onSaveCardFee,
  cardEarnings,
  onSavePaymentDay,
}: PlanProps) {
  const [locale] = useAppLocale();
  const shell = planShellCopy[locale];
  const profile = useProfileCommit(store, onSaveProfile, () => new Date().toISOString());
  useGoalAnchors(plan, store);
  const personalAccounts = useMemo(
    () => personalView([...accounts], [], [...entityProfiles]).accounts,
    [accounts, entityProfiles],
  );
  const [recomputeFailed, setRecomputeFailed] = useState(false);
  const [recomputing, setRecomputing] = useState(false);

  if (profileRead.kind === "corrupt") {
    return (
      <StatusLine tone="warning" role="status" data-testid="plan-corrupt">
        {intakeCopy[locale].aboutYou.corruptNotice}
      </StatusLine>
    );
  }
  if (wizardFirst(store)) {
    const invite = inviteState(store, asOf, hasTransactions);
    const steps = intakeCopy[locale].home.invite;
    const resume =
      invite === null || invite.kind !== "intake"
        ? null
        : invite.riskDue
          ? steps.riskDue
          : invite.resumeAt === null
            ? null
            : steps.resumed;
    return (
      <Card as="section" aria-label={shell.title} data-testid="intake-invite">
        <h2>{shell.title}</h2>
        <p className="m-0">{shell.invitation.sentence}</p>
        {resume !== null && (
          <p className="text-muted text-[0.85rem]" data-testid="intake-invite-resume">
            {resume}
          </p>
        )}
        <div className="mt-3">
          <Button variant="primary" onClick={() => onNavigate("intake")}>
            {shell.invitation.start}
          </Button>
        </div>
      </Card>
    );
  }

  const fmt = planFmt(locale);
  const recompute = async () => {
    setRecomputeFailed(false);
    setRecomputing(true);
    try {
      await plan.recompute();
    } catch {
      setRecomputeFailed(true);
    } finally {
      setRecomputing(false);
    }
  };
  const computedOn = plan.result.asOf;
  const ctx: PlanCtx = {
    plan,
    asOf: plan.result.asOf,
    accounts: personalAccounts,
    profile: {
      store: profile.store,
      update: profile.update,
      saveFailed: profile.saveFailed,
    },
    publicFacts,
    onNavigate,
    ...(rewards === undefined ? {} : { rewards }),
    ...(onSaveRewards === undefined ? {} : { saveRewards: onSaveRewards }),
    ...(onSaveStatedCard === undefined ? {} : { saveStatedCard: onSaveStatedCard }),
    ...(onSaveCardFee === undefined ? {} : { saveCardFee: onSaveCardFee }),
    ...(cardEarnings === undefined ? {} : { cardEarnings }),
    ...(onSavePaymentDay === undefined ? {} : { savePaymentDay: onSavePaymentDay }),
  };

  return (
    <div role="region" aria-label={shell.title} className="max-w-[48rem]" data-testid="plan-page">
      <PlanHeader result={plan.result} onOpenAboutYou={() => onNavigate("about-you")} />
      {plan.stateError && (
        <StatusLine
          tone="problem"
          role="alert"

          data-testid="plan-error-state"
        >
          {shell.errors.state}
        </StatusLine>
      )}
      {plan.writeError && (
        <StatusLine
          tone="problem"
          role="alert"

          data-testid="plan-error-write"
        >
          {shell.errors.write}
        </StatusLine>
      )}
      <FromAnswers
        store={profile.store}
        hasAccounts={personalAccounts.length > 0}
        month={plan.result.sections.month}
        cardLeftOut={cardSpendBasis(plan.result.sections.cards.figures.advice).leftOut}
        onNavigate={onNavigate}
      />
      <ConnectChecklist
        store={profile.store}
        accounts={personalAccounts}
        onOpenAccounts={() => onNavigate("accounts")}
      />
      <BackboneStrip backbone={plan.result.backbone} publicFacts={publicFacts} />
      <ChangeLog diff={plan.changes} since={plan.changesSince} />
      {orderSections(SECTION_IDS, planProfileOf(store).priorities).map((id) => (
        <SectionBody key={id} section={id} ctx={ctx} />
      ))}
      {plan.result.cashflow !== null && <CashflowCard cashflow={plan.result.cashflow} ctx={ctx} />}
      <ReportsCard reports={plan.result.reports} />
      <ScenarioTable id={ASSUMPTIONS_ANCHOR} />
      <footer className="text-muted text-[0.85rem]" data-testid="plan-footer">
        <p className="m-0 mb-2">{shell.footer.notice}</p>
        <p className="m-0 mb-2">{shell.footer.computedAt(fmt.date(computedOn))}</p>
        <Button
          data-testid="plan-recompute"
          disabled={recomputing}
          onClick={() => void recompute()}
        >
          {shell.footer.recompute}
        </Button>
        {recomputeFailed && (
          <StatusLine
            tone="problem"
            role="alert"

            data-testid="plan-error-recompute"
          >
            {shell.errors.recompute}
          </StatusLine>
        )}
      </footer>
    </div>
  );
}
