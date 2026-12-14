import {
  STATED_CARD_NOT_CREDIT,
  cardSpendBasis,
  isBusinessCardId,
  STATED_CARD_OTHER,
  type CardAdvice,
  type CardOption,
  type CardRoles,
  type SourceRef,
  type Verdict,
} from "@lavega/core";
import { useState } from "react";
import IssueFlag from "../../components/ui/IssueFlag.js";
import { abroadFlagFor, cardAdviceCopy } from "../../copy/cardAdvice.js";
import { planShellCopy } from "../../copy/plan/index.js";
import { shellCopy } from "../../copy/shell.js";
import { wizardCopy } from "../../copy/wizard.js";
import StatusLine from "../../components/ui/StatusLine.js";
import CardPicker from "../../intake/wizard/CardPicker.js";
import { OTHER_CARD } from "../../intake/wizard/cardOptions.js";
import PackagePicker, { packageChoices } from "./PackagePicker.js";
import { useSectionCopy } from "./common.js";

/** The id of the form with the user's own redemption examples; the verdict's action scrolls to it. */
export const REDEMPTION_ID = "plan-redemption-form";

/** Scrolls to the form with the user's own redemption examples and puts the cursor in it. */
const goToRedemption = () => {
  const form = document.getElementById(REDEMPTION_ID);
  form?.scrollIntoView?.({ block: "center" });
  form?.querySelector<HTMLElement>("select")?.focus({ preventScroll: true });
};

/** A fact about how a figure was made that the user cannot fix: muted, no warning sign. The
 *  sentence opens on click, so touch, keyboard and screen readers reach it. */
const InfoNote = (props: { label: string; detail: string; "data-testid": string }) => (
  <IssueFlag tone="info" {...props} />
);

/** The pay-role caveat is shown and it comes from the issuer's reference value of a point
 *  (the keep is reference-only, or the held pay card's row is valued at the reference), not
 *  from points nobody valued. Only then does the caveat make the reference note redundant. */
export const payCaveatRestsOnReference = (a: CardAdvice, roles: CardRoles): boolean => {
  const pay = roles.pay;
  if (pay.kind !== "product" || pay.mode !== "keep" || !pay.pointsCaveat) return false;
  if (a.verdict.kind === "keep" && a.verdict.referenceOnly === true) return true;
  return a.options.some((o) => o.cardId === pay.cardId && o.pointsBasis === "reference");
};

/** How many ranked cards are listed; the user's own cards are always listed too. */
const SHOWN = 5;

const AMEX_PREFIXES = ["american-express-", "flying-blue-american-express-"];

/** The lines under a switch verdict: the points part of the gain and the Amex
 *  acceptance sentence. Exported so another screen shows the same lines. */
export function CardVerdictLines({
  verdict,
  locale,
}: {
  verdict: Extract<Verdict, { kind: "switch" }>;
  locale: "nl" | "en";
}) {
  const { fmt } = useSectionCopy();
  const c = cardAdviceCopy[locale];
  const { parts, best } = verdict;
  const showPoints = parts.pointsCents > 0 && parts.centsPerPoint !== null;
  const showAmex = AMEX_PREFIXES.some((p) => best.cardId.startsWith(p));
  const showReference = showPoints && parts.pointsBasis === "reference";
  if (!showPoints && !showAmex) return null;
  return (
    <ul
      className="m-0 mt-1 grid list-none gap-0.5 p-0 text-[0.85rem]"
      data-testid="plan-card-verdict-lines"
    >
      {showPoints && (
        <li>
          {c.gainOfWhichPoints(fmt.eur(parts.pointsCents), fmt.plain(parts.centsPerPoint!))}
          {showReference && (
            <>
              {" "}
              <InfoNote {...c.flags.reference} data-testid="plan-card-flag-reference" />
            </>
          )}
        </li>
      )}
      {showAmex && <li>{c.amexAcceptance}</li>}
    </ul>
  );
}

/** What the engine would decide at other values of a Membership Rewards point, when that
 *  differs from the verdict above. Rendered for every verdict kind. */
export function PointsScanLine({ advice, locale }: { advice: CardAdvice; locale: "nl" | "en" }) {
  const { fmt, a } = useSectionCopy();
  const c = cardAdviceCopy[locale];
  if (advice.pointsScan === undefined) return null;
  return (
    <p className="m-0 mt-1 text-[0.85rem]" data-testid="plan-card-points-scan">
      {c.pointsScan(advice.pointsScan, fmt, {
        points: shellCopy[locale].topBar.viewTitles.punten,
        plan: shellCopy[locale].topBar.viewTitles.plan,
        section: planShellCopy[locale].sectionTitles.cards,
        label: a.cards.redemption.title,
      })}
    </p>
  );
}

function Sources({ sources }: { sources: readonly SourceRef[] }) {
  const { locale, fmt } = useSectionCopy();
  const c = cardAdviceCopy[locale];
  if (sources.length === 0) return null;
  return (
    <ul className="m-0 mt-1 grid list-none gap-0.5 p-0 text-muted text-[0.8rem]">
      {sources.map((s) => (
        <li key={`${s.field}-${s.sourceUrl ?? ""}`}>
          {c.sourceLine(s, fmt)}
          {s.sourceUrl === null ? null : (
            <>
              {", "}
              <a href={s.sourceUrl} target="_blank" rel="noopener noreferrer">
                {c.sourceLink}
              </a>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

function Calc({ lines, children }: { lines: readonly string[]; children?: React.ReactNode }) {
  const { locale } = useSectionCopy();
  const c = cardAdviceCopy[locale];
  return (
    <details className="mt-1 text-[0.85rem]" data-testid="plan-card-how">
      <summary>{c.howTitle}</summary>
      <ul className="m-0 mt-1 grid list-none gap-1 p-0">
        {lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
      {children}
    </details>
  );
}

/** What the comparison does not check: shown under every verdict that has a figure. */
export function CardCaveats() {
  const { locale } = useSectionCopy();
  const c = cardAdviceCopy[locale];
  return (
    <ul
      className="m-0 mt-2 grid list-none gap-1 p-0 text-muted text-[0.8rem]"
      data-testid="plan-card-caveats"
    >
      {c.caveats.map((l) => (
        <li key={l}>{l}</li>
      ))}
    </ul>
  );
}

/** The small flag under the verdict: a figure that rests on a reference value the verdict
 *  lines do not already flag (the held card has the larger points value, or the verdict is a
 *  keep). A held business card is flagged once, on its row in the ranked list. */
function VerdictFlags({ advice }: { advice: CardAdvice }) {
  const { locale } = useSectionCopy();
  const c = cardAdviceCopy[locale];
  const v = advice.verdict;
  const baseId = advice.baseline.kind === "best-held" ? advice.baseline.cardId : null;
  const heldOpt = advice.options.find((o) => o.cardId === baseId);
  const linesFlag =
    v.kind === "switch" &&
    v.parts.pointsCents > 0 &&
    v.parts.centsPerPoint !== null &&
    v.parts.pointsBasis === "reference";
  const rests =
    (v.kind === "switch" &&
      (v.best.pointsBasis === "reference" || v.parts.pointsBasis === "reference")) ||
    ((v.kind === "switch" || v.kind === "keep") && heldOpt?.pointsBasis === "reference");
  const reference = rests && !linesFlag;
  if (!reference) return null;
  return (
    <p className="m-0 mt-1 flex flex-wrap gap-1" data-testid="plan-card-verdict-flags">
      {reference && <InfoNote {...c.flags.reference} data-testid="plan-card-flag-reference" />}
    </p>
  );
}

/** The ranked list the unknown-baseline sentence announces. Exported so Optimalisatie
 *  prints the same list under the same sentence. */
/** A business or corporate card the user holds: it is compared with personal spending. */
const isBusinessCard = (o: CardOption): boolean => o.held && isBusinessCardId(o.cardId);

/** The cards the ranked list shows: the best few, and every card the user holds. */
const rankedRows = (advice: CardAdvice): CardOption[] => [
  ...advice.options.slice(0, SHOWN),
  ...advice.options.slice(SHOWN).filter((o) => o.held),
];

export function Ranked({
  advice,
  packages,
  hideReference = false,
  children,
}: {
  advice: CardAdvice;
  /** The pay-role line above already says the answer rests on the point value. */
  hideReference?: boolean;
  /** The stored package answers and how to store them. Absent (a read-only screen): no flag. */
  packages?: { picked: readonly string[]; onSave: (ids: string[]) => Promise<void> };
  /** Lines that belong under the heading, before the list. */
  children?: React.ReactNode;
}) {
  const { locale, fmt } = useSectionCopy();
  const c = cardAdviceCopy[locale];
  const rows = rankedRows(advice);
  return (
    <>
      {advice.heldUnvalued !== undefined && (
        <p className="m-0 mt-2">
          <IssueFlag {...c.flags.notValued} data-testid="plan-card-flag-not-valued" />
        </p>
      )}
      <h5 className="m-0 mt-2 mb-1 text-[0.85rem] font-semibold">{c.rankedTitle}</h5>
      {children}
      {packages !== undefined && (
        <PackagePicker
          choices={packageChoices(rows, c.packagePicker.plans)}
          picked={packages.picked}
          onSave={packages.onSave}
        />
      )}
      <ol className="m-0 grid gap-2 pl-5 text-[0.9rem]" data-testid="plan-card-ranking">
        {rows.map((o) => (
          <li key={o.cardId} data-testid="plan-card-option">
            <span>{c.optionLine(o, advice, fmt)}</span>
            {o.pointsUnvalued && (
              <span className="block text-muted text-[0.8rem]">{c.unvaluedPoints}</span>
            )}
            {((o.pointsBasis === "reference" && !hideReference) ||
              o.pointsNoCash ||
              isBusinessCard(o)) && (
              <span className="mt-1 flex flex-wrap gap-1">
                {isBusinessCard(o) && (
                  <InfoNote {...c.flags.business} data-testid="plan-card-flag-business" />
                )}
                {o.pointsBasis === "reference" && !hideReference && (
                  <InfoNote {...c.flags.reference} data-testid="plan-card-flag-reference" />
                )}
                {o.pointsNoCash && (
                  <InfoNote {...c.flags.noCash} data-testid="plan-card-flag-no-cash" />
                )}
              </span>
            )}
            <Calc lines={[c.spendCalc(advice, fmt), ...c.optionCalc(o, advice, fmt)]}>
              <Sources sources={o.sources} />
              {o.feeConditions !== null && o.feeNote !== null && (
                <details className="mt-1 text-muted text-[0.75rem]">
                  <summary>{c.conditionsTitle}</summary>
                  <span lang="nl" className="block">
                    {o.feeConditions}
                  </span>
                </details>
              )}
            </Calc>
          </li>
        ))}
      </ol>
      <CardCaveats />
      {advice.notComparable.length > 0 && (
        <details className="mt-2 text-[0.85rem]" data-testid="plan-card-not-comparable">
          <summary>{c.notComparableTitle(advice.notComparable.length)}</summary>
          <ul className="m-0 mt-1 grid list-none gap-0.5 p-0 text-muted">
            {advice.notComparable.map((o) => (
              <li key={o.cardId}>{c.notComparableLine(o)}</li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

/** The question for a connected credit card the app could not identify: which
 *  catalogue card is it. The answer is stored on that account by the caller. */
export function Identify({
  accountKey,
  label,
  onIdentify,
}: {
  accountKey: string;
  label: string;
  onIdentify: (accountKey: string, cardId: string) => Promise<void> | void;
}) {
  const { locale } = useSectionCopy();
  const c = cardAdviceCopy[locale];
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const save = (cardId: string) => {
    setBusy(true);
    setFailed(false);
    Promise.resolve(onIdentify(accountKey, cardId))
      .catch(() => setFailed(true))
      .finally(() => setBusy(false));
  };
  return (
    <div className="mt-2" data-testid="plan-card-identify">
      <h5 className="m-0 mb-1 text-[0.85rem] font-semibold">{c.identifyTitle}</h5>
      <p className="m-0 mb-1 text-[0.9rem]">{label}</p>
      <CardPicker
        copy={wizardCopy[locale]}
        label={c.identifyCardLabel}
        picked={[]}
        disabled={busy}
        onChange={(ids) => {
          const id = ids[0];
          if (id === undefined) return;
          save(id === OTHER_CARD ? STATED_CARD_OTHER : id);
        }}
      />
      <button
        type="button"
        className="mt-1 text-[0.85rem] underline"
        disabled={busy}
        onClick={() => save(STATED_CARD_NOT_CREDIT)}
      >
        {c.identifyNotCredit}
      </button>
      {failed && <StatusLine tone="problem">{c.identifyFailed}</StatusLine>}
    </div>
  );
}

/** What a revolving balance costs and how to pay it off, one block per card.
 *  Exported so another screen shows the same advice. */
export function CardInterest({ advice }: { advice: CardAdvice }) {
  const { locale, fmt } = useSectionCopy();
  const c = cardAdviceCopy[locale];
  return (
    <>
      {advice.interest.map((i) => (
        <div key={i.cardId} className="mt-3" data-testid="plan-card-interest">
          <h5 className="m-0 mb-1 text-[0.85rem] font-semibold">{c.interestTitle(i)}</h5>
          {c.interestLines(i, fmt).map((l) => (
            <p key={l} className="m-0 mb-1 text-[0.9rem]">
              {l}
            </p>
          ))}
          <Calc lines={c.interestCalc(i, fmt)}>
            {i.savingsRate?.sourceUrl ? (
              <ul className="m-0 mt-1 list-none p-0 text-muted text-[0.8rem]">
                <li>
                  <a href={i.savingsRate.sourceUrl} target="_blank" rel="noopener noreferrer">
                    {i.savingsRate.bank} {i.savingsRate.product}
                  </a>
                  {i.savingsRate.asOf === null ? "" : `, ${fmt.date(i.savingsRate.asOf)}`}
                </li>
              </ul>
            ) : null}
          </Calc>
        </div>
      ))}
    </>
  );
}

/** Who pays, who pays abroad: one short line per role with an answer, a small flag where the
 *  role has none, nothing where it does not apply. Reads `deriveCardRoles`, decides nothing. */
function RoleLines({
  roles,
  onEnterPointValue,
  mainCard,
}: {
  roles: CardRoles;
  mainCard?: MainCardChoice;
  /** Takes the user to the form with their own redemption examples. Absent: no such form. */
  onEnterPointValue?: () => void;
}) {
  const { locale, fmt } = useSectionCopy();
  const r = cardAdviceCopy[locale].verdictBlock.roles;
  const { pay, abroad } = roles;
  const [picking, setPicking] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const chosen = mainCard?.cards.find((c) => c.key === mainCard.chosenKey);
  if (pay.kind === "none" && abroad.kind === "none" && chosen === undefined) return null;
  return (
    <div className="mb-1" data-testid="plan-card-roles">
      {pay.kind === "product" && (
        <p
          className="m-0 flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.95rem] font-semibold"
          data-testid="plan-card-role-pay"
        >
          <span>
            {pay.mode === "keep" && pay.inUse === true ? r.payKeep(pay.name) : r.pay(pay.name)}
          </span>
          {pay.mode === "keep" && pay.pointsCaveat && (
            <IssueFlag
              {...r.payCaveatFlag}
              {...(onEnterPointValue === undefined ? {} : { onFix: onEnterPointValue })}
              data-testid="plan-card-role-pay-caveat"
            />
          )}
        </p>
      )}
      {pay.kind === "unknown" && (
        <p className="m-0 flex flex-wrap gap-1">
          <IssueFlag {...r.payFlags[pay.reason]} data-testid="plan-card-role-pay-flag" />
        </p>
      )}
      {abroad.kind === "product" && (
        <p className="m-0 mt-1 text-[0.9rem]" data-testid="plan-card-role-abroad">
          {r.abroad(abroad.name, abroad.pct, abroad.savingCents, fmt)}
        </p>
      )}
      {abroad.kind === "product" && abroad.conditional && (
        <p className="m-0 mt-1 flex flex-wrap gap-1">
          <IssueFlag
            {...cardAdviceCopy[locale].heldForeign.conditionFlag(abroad.name)}
            data-testid="plan-card-role-abroad-condition"
          />
        </p>
      )}
      {abroad.kind === "unknown" && (
        <p className="m-0 mt-1 flex flex-wrap gap-1">
          <IssueFlag
            {...abroadFlagFor(r, abroad, fmt)}
            {...(abroad.reason === "no-main-card" && mainCard !== undefined
              ? { onFix: () => setPicking(true) }
              : {})}
            data-testid="plan-card-role-abroad-flag"
          />
        </p>
      )}
      {chosen === undefined && mainCard !== undefined && abroad.kind === "product" && (
        <p className="m-0 mt-1 text-[0.85rem] text-muted">
          <button
            type="button"
            data-testid="plan-card-main-pick"
            className="cursor-pointer underline decoration-dotted bg-transparent border-0 p-0 text-inherit font-inherit"
            onClick={() => setPicking(true)}
          >
            {r.mainCard.pickLabel}
          </button>
        </p>
      )}
      {chosen !== undefined && (
        <p className="m-0 mt-1 text-[0.85rem] text-muted" data-testid="plan-card-main-line">
          {r.mainCard.line(chosen.name)} {"· "}
          <button
            type="button"
            data-testid="plan-card-main-change"
            className="cursor-pointer underline decoration-dotted bg-transparent border-0 p-0 text-inherit font-inherit"
            onClick={() => setPicking(true)}
          >
            {r.mainCard.change}
          </button>
        </p>
      )}
      {picking && mainCard !== undefined && (
        <div
          role="group"
          aria-label={r.mainCard.pickLabel}
          data-testid="plan-card-main-picker"
          className="mt-1 flex flex-wrap gap-1"
        >
          {mainCard.cards.map((c) => (
            <button
              key={c.key}
              type="button"
              data-testid={`plan-card-main-option-${c.key}`}
              aria-pressed={c.key === mainCard.chosenKey}
              className="cursor-pointer rounded-full border border-border bg-transparent px-2 py-0.5 text-xs text-fg aria-pressed:font-semibold"
              onClick={() => {
                setSaveFailed(false);
                void Promise.resolve(mainCard.onChoose(c.key)).then(
                  () => setPicking(false),
                  () => setSaveFailed(true),
                );
              }}
            >
              {c.name}
            </button>
          ))}
          {saveFailed && (
            <p
              role="alert"
              className="m-0 w-full text-warn text-[0.75rem]"
              data-testid="plan-card-main-error"
            >
              {r.mainCard.saveFailed}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** The cards the user can name as his main card, the one named now, and how to store it. */
export type MainCardChoice = {
  cards: readonly { key: string; name: string }[];
  chosenKey: string | null;
  onChoose: (key: string) => Promise<void> | void;
};

/** What the section lets the user do about the verdict. One action at most. */
export type VerdictAction = "identify-card" | "enter-point-value" | "pick-package";

type VerdictContext = {
  /** Stores the card the user names on a connected account. Absent: no question. */
  onIdentify?: (accountKey: string, cardId: string) => Promise<void> | void;
  /** The stored package answers and how to store them; see `Ranked`. */
  packages?: { picked: readonly string[]; onSave: (ids: string[]) => Promise<void> };
  /** The points programmes whose own-value form the section shows (it needs a balance). */
  redemptionPrograms?: readonly string[];
};

/** The programmes a verdict leans on at the issuer's reference value: the best card's when the
 *  gain is only a reference, or the points of a switch; the held card's when a scan follows. */
const referenceProgrammes = (a: CardAdvice): string[] => {
  const v = a.verdict;
  const ids: (string | null)[] = [];
  if (v.kind === "keep" && v.referenceOnly === true) ids.push(a.options[0]?.programId ?? null);
  if (v.kind === "switch" && v.parts.pointsBasis === "reference") ids.push(v.best.programId);
  if (a.pointsScan !== undefined)
    for (const o of a.options) if (o.held && o.pointsBasis === "reference") ids.push(o.programId);
  return ids.filter((x): x is string => x !== null);
};

/** The most useful action for this verdict, or none. Every action has a place in the section
 *  already: the question about an unidentified card, the form with the user's own redemption
 *  examples (shown once a points balance exists), the package question. */
export function verdictAction(
  a: CardAdvice,
  ctx: VerdictContext,
  locale: "nl" | "en",
): VerdictAction | null {
  if (
    ctx.onIdentify !== undefined &&
    a.baseline.kind === "unknown" &&
    a.baseline.blockers.some((b) => b.accountKey !== undefined)
  )
    return "identify-card";
  const forms = ctx.redemptionPrograms ?? [];
  if (referenceProgrammes(a).some((id) => forms.includes(id))) return "enter-point-value";
  if (
    ctx.packages !== undefined &&
    packageChoices(rankedRows(a), cardAdviceCopy[locale].packagePicker.plans).length > 0
  )
    return "pick-package";
  return null;
}

/** The first thing in "Kaarten en punten": one sentence a person can act on, the basis of the
 *  figure in one small line, and the one action. The facts about the cards follow below. */
export function CardVerdictBlock({
  advice,
  roles,
  onIdentify,
  packages,
  redemptionPrograms,
  mainCard,
}: { advice: CardAdvice; roles?: CardRoles; mainCard?: MainCardChoice } & VerdictContext) {
  const { locale, fmt } = useSectionCopy();
  const c = cardAdviceCopy[locale];
  const hasOptions = advice.state === "ok" && advice.options.length > 0;
  const v = advice.verdict;
  const ctx: VerdictContext = {
    ...(onIdentify === undefined ? {} : { onIdentify }),
    ...(packages === undefined ? {} : { packages }),
    ...(redemptionPrograms === undefined ? {} : { redemptionPrograms }),
  };
  const action = verdictAction(advice, ctx, locale);
  // The pay caveat's fix: the form for the pay card's own programme, or for a programme the
  // verdict leans on at the reference value.
  const payCardId = roles?.pay.kind === "product" ? roles.pay.cardId : null;
  const payProgramme = advice.options.find((o) => o.cardId === payCardId)?.programId ?? null;
  const heldReferenceHasForm = [
    ...referenceProgrammes(advice),
    ...(payProgramme === null ? [] : [payProgramme]),
  ].some((id) => (redemptionPrograms ?? []).includes(id));
  const toIdentify =
    action !== "identify-card" || advice.baseline.kind !== "unknown"
      ? []
      : advice.baseline.blockers.flatMap((b) =>
          b.accountKey === undefined ? [] : [{ accountKey: b.accountKey, label: b.name ?? "" }],
        );
  // A short sentence for the two kinds that are a clear yes or no. A scan (the answer changes
  // with the value of a point) or any other kind keeps the engine's own wording.
  // Not when the engine says it could not check the basis: an unvalued held card's points, or
  // card interest left out of the comparison.
  const fine =
    v.kind === "keep" &&
    v.pointsNotValued !== true &&
    advice.pointsScan === undefined &&
    advice.heldUnvalued === undefined &&
    !advice.ignoresInterest;
  const sentence = !hasOptions
    ? c.noAdvice(advice, fmt)
    : v.kind === "switch" && advice.pointsScan === undefined
      ? c.verdictBlock.switch(advice, fmt)
      : fine
        ? c.verdictBlock.fine
        : c.verdict(advice, fmt);
  const option = hasOptions && fine ? c.verdictBlock.fineOption(advice, fmt) : null;
  const basis = cardSpendBasis(advice);
  const measured = basis.kind === "measured" ? basis : null;
  const restsOnReference =
    hasOptions &&
    v.kind === "switch" &&
    v.parts.pointsCents > 0 &&
    v.parts.centsPerPoint !== null &&
    v.parts.pointsBasis === "reference";
  return (
    <div data-testid="plan-card-verdictblock" className="mb-3">
      {advice.ignoresInterest && <CardInterest advice={advice} />}
      {roles !== undefined && (
        <RoleLines
          roles={roles}
          {...(mainCard === undefined ? {} : { mainCard })}
          {...(heldReferenceHasForm ? { onEnterPointValue: goToRedemption } : {})}
        />
      )}
      <p
        className={`m-0 ${hasOptions ? "text-[0.95rem] font-semibold" : "text-[0.9rem]"}`}
        data-testid="plan-card-verdict"
      >
        {sentence}
      </p>
      {option !== null && (
        <p className="m-0 mt-1 text-[0.9rem]" data-testid="plan-card-verdict-option">
          {option}
        </p>
      )}
      {hasOptions && advice.basis === "stated" && (
        <p className="m-0 mt-1 text-muted text-[0.85rem]" data-testid="plan-card-basis-stated">
          {c.basisStated}
        </p>
      )}
      {hasOptions && measured && (
        <p className="m-0 mt-1 text-muted text-[0.85rem]" data-testid="plan-card-basis-measured">
          {c.basisMeasured(measured.months, measured.leftOut)}
          {measured.leftOut > 0 && ` ${c.basisLeftOut(measured.leftOut)}`}
        </p>
      )}
      {hasOptions && advice.ignoresInterest && (
        <p className="m-0 mt-1 text-[0.85rem]" data-testid="plan-card-interest-ignored">
          {c.interestIgnored}
        </p>
      )}
      {(restsOnReference || action === "enter-point-value" || action === "pick-package") && (
        <p className="m-0 mt-1 flex flex-wrap gap-1" data-testid="plan-card-verdict-action">
          {restsOnReference && action !== "enter-point-value" && (
            <InfoNote {...c.flags.reference} data-testid="plan-card-flag-reference" />
          )}
          {action === "enter-point-value" && (
            <IssueFlag
              {...c.verdictBlock.pointValue}
              onFix={() =>
                document.getElementById(REDEMPTION_ID)?.scrollIntoView?.({ block: "center" })
              }
              data-testid="plan-card-flag-point-value"
            />
          )}
        </p>
      )}
      {action === "pick-package" && packages !== undefined && (
        <PackagePicker
          choices={packageChoices(rankedRows(advice), c.packagePicker.plans)}
          picked={packages.picked}
          onSave={packages.onSave}
        />
      )}
      {toIdentify.map((u) => (
        <Identify key={u.accountKey} {...u} onIdentify={onIdentify!} />
      ))}
    </div>
  );
}

/** The recommendations of "Kaarten en punten": which card nets most at the
 *  user's own spending, what a revolving balance costs, what the points are
 *  worth. Everything comes from `advice`; nothing is computed here. */
export default function CardAdviceBlock({
  advice,
  onIdentify,
  packages,
  redemptionPrograms,
  hideReference = false,
}: { advice: CardAdvice; hideReference?: boolean } & VerdictContext) {
  const { locale, fmt } = useSectionCopy();
  const c = cardAdviceCopy[locale];
  const hasOptions = advice.state === "ok" && advice.options.length > 0;
  const ctx: VerdictContext = {
    ...(onIdentify === undefined ? {} : { onIdentify }),
    ...(packages === undefined ? {} : { packages }),
    ...(redemptionPrograms === undefined ? {} : { redemptionPrograms }),
  };
  // The package question is the verdict's action when nothing else is; then it is not asked twice.
  const rankedPackages =
    packages !== undefined && verdictAction(advice, ctx, locale) !== "pick-package"
      ? { packages }
      : {};
  return (
    <div data-testid="plan-card-advice" className="mb-3">
      {/* The verdict block above the section is the recommendation; the comparison list has its own heading. */}
      {!hasOptions && <h4 className="m-0 mb-1 text-[0.9rem] font-semibold">{c.title}</h4>}
      {hasOptions && (
        <Ranked advice={advice} hideReference={hideReference} {...rankedPackages}>
          {advice.verdict.kind === "switch" && (
            <CardVerdictLines verdict={advice.verdict} locale={locale} />
          )}
          <PointsScanLine advice={advice} locale={locale} />
          {!hideReference && <VerdictFlags advice={advice} />}
        </Ranked>
      )}
      {!advice.ignoresInterest && <CardInterest advice={advice} />}
      {advice.points.length > 0 && (
        <div className="mt-3" data-testid="plan-card-points">
          <h5 className="m-0 mb-1 text-[0.85rem] font-semibold">{c.pointsTitle}</h5>
          {advice.points.map((p) => (
            <div key={p.programId} className="mb-2">
              {c.pointsLines(p, fmt).map((l) => (
                <p key={l} className="m-0 mb-1 text-[0.9rem]">
                  {l}
                </p>
              ))}
              <Calc lines={c.pointsCalc(p, fmt)}>
                {p.valuation?.sourceUrl ? (
                  <ul className="m-0 mt-1 list-none p-0 text-muted text-[0.8rem]">
                    <li>
                      <a href={p.valuation.sourceUrl} target="_blank" rel="noopener noreferrer">
                        {c.pointsLinkNote}
                      </a>
                      {p.valuation.asOf === null ? "" : `, ${fmt.date(p.valuation.asOf)}`}
                    </li>
                  </ul>
                ) : null}
              </Calc>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
