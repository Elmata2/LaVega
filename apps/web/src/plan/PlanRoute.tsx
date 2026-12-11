import { useEffect } from "react";
import type { PlanResult } from "@lavega/core";
import { useAppLocale } from "../appLocale.js";
import Button from "../components/ui/Button.js";
import StatusLine from "../components/ui/StatusLine.js";
import { intakeCopy } from "../copy/intake.js";
import Plan, { type PlanProps } from "../views/Plan.js";
import { usePlan, type UsePlanInput } from "./usePlan.js";

export type PlanRouteProps = UsePlanInput &
  Pick<
    PlanProps,
    | "onSaveProfile"
    | "onNavigate"
    | "onSaveRewards"
    | "onSaveStatedCard"
    | "onSaveCardFee"
    | "onSavePaymentDay"
  > & {
    profileRead: PlanProps["profileRead"] | "loading" | "error";
    onRetry: () => void;
    /** Called with each freshly computed plan (the agent mirror reads the card figures). */
    onComputed?: (result: PlanResult) => void;
  };

/** The /app/plan route. It exists so the plan is computed only while the page
 *  is open, and so the loading, error and corrupt-profile states are the
 *  intake's own (never an invitation to start over a profile that did not
 *  load). The plan and event sections load inside `usePlan`. */
export default function PlanRoute({
  profileRead,
  onRetry,
  onSaveProfile,
  onNavigate,
  onSaveRewards,
  onSaveStatedCard,
  onSaveCardFee,
  onSavePaymentDay,
  onComputed,
  ...input
}: PlanRouteProps) {
  const [locale] = useAppLocale();
  const c = intakeCopy[locale];
  const loaded = profileRead !== "loading" && profileRead !== "error";
  const plan = usePlan({ ...input, ready: (input.ready ?? true) && loaded });
  const result = plan.result;
  useEffect(() => {
    onComputed?.(result);
  }, [result, onComputed]);
  if (profileRead === "loading") return <p role="status">{c.loading}</p>;
  if (profileRead === "error") {
    return (
      <div role="alert">
        <StatusLine tone="problem">{c.loadError}</StatusLine>
        <Button onClick={onRetry}>{c.retry}</Button>
      </div>
    );
  }
  return (
    <Plan
      plan={plan}
      store={input.store}
      profileRead={profileRead}
      asOf={input.asOf}
      onSaveProfile={onSaveProfile}
      onNavigate={onNavigate}
      rewards={input.rewards}
      {...(onSaveRewards === undefined ? {} : { onSaveRewards })}
      {...(onSaveStatedCard === undefined ? {} : { onSaveStatedCard })}
      {...(onSaveCardFee === undefined ? {} : { onSaveCardFee })}
      cardEarnings={{ txs: input.txs, rules: input.rules, own: input.own }}
      {...(onSavePaymentDay === undefined ? {} : { onSavePaymentDay })}
      accounts={input.accounts}
      entityProfiles={input.entityProfiles}
      hasTransactions={input.txs.length > 0}
    />
  );
}
