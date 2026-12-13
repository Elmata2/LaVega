import { localId } from "../../lib/localId";
import { useState, type FormEvent, type ReactNode } from "react";
import {
  STATED_CARD_PREFIX,
  accountType,
  categorize,
  type CardsFigures,
  type SectionResult,
  type Tx,
} from "@lavega/core";
import Button from "../../components/ui/Button.js";
import CardFeeEditor from "../../components/ui/CardFeeEditor.js";
import CardPaymentDayEditor from "../../components/ui/CardPaymentDayEditor.js";
import { cardPaymentCopy } from "../../copy/plan/cardPayment.js";
import CardLink from "../../components/ui/CardLink.js";
import IssueFlag from "../../components/ui/IssueFlag.js";
import StatusLine from "../../components/ui/StatusLine.js";
import { cardsCopy, factLine } from "../../copy/plan/index.js";
import {
  breakEvenWithAmount,
  hasNetFigures,
  noNetNames,
  notInAdvice,
} from "../../copy/plan/cards.js";
import { cardAdviceCopy } from "../../copy/cardAdvice.js";
import { CATALOGUE_ENTRIES } from "../../catalogue-rates.js";
import { heldCatalogueIds } from "../heldCards.js";
import { statedPackageSet } from "../statedCards.js";
import {
  ownCardRows,
  ownFeeTotals,
  shownFields,
  type OwnCardRow,
  type OwnFact,
} from "../ownCards.js";
import SectionCard from "../SectionCard.js";
import CardAdviceBlock, {
  CardVerdictBlock,
  REDEMPTION_ID,
  payCaveatRestsOnReference,
} from "./CardAdvice.js";
import CardBalancesEditor from "./CardBalancesEditor.js";
import {
  CalcList,
  Group,
  Lines,
  Sources,
  StatusBody,
  ValueInput,
  useSectionCopy,
} from "./common.js";
import { parseDate, parseEuros, parseWholeNumber, type ParseError } from "./parse.js";
import { dropKey, saveProfile } from "./profileEdits.js";
import { applyMainCard, applyStatedPackages } from "../../intake/state.js";
import type { SectionProps } from "./types.js";

type Entry = { program: string; points: string; cash: string };

/** Section 6: the person's own cards in one list, then the comparison. No row is ranked,
 *  marked or pre-selected. */
export default function CardsSection({ result, ctx }: SectionProps<CardsFigures>) {
  const { locale, fmt, a } = useSectionCopy();
  const copy = cardsCopy[locale];
  const f = result.figures;
  const prefs = ctx.plan.preferences;
  // With an interest ranking the figures already carry the order; else by name.
  const nets =
    f.interest === undefined
      ? [...f.nets].sort((x, y) => x.name.localeCompare(y.name, locale))
      : f.nets;
  const unadvisedNets = nets.filter(notInAdvice);
  const noNet = noNetNames(nets);
  const programs = [
    ...new Set([
      ...f.balances.map((b) => b.programId),
      ...f.nets.flatMap((n) => (n.programId === null ? [] : [n.programId])),
    ]),
  ].sort();
  const store = ctx.profile.store?.current;
  const statedCredit = store?.statedCards?.value ?? [];
  const statedDebit = store?.statedDebitCards?.value ?? [];
  const heldIds = heldCatalogueIds(ctx.accounts, CATALOGUE_ENTRIES);
  // The same set the plan's table and advice read, so a card whose fee needs a plan the
  // set does not hold is unknown here too, not its lower base fee.
  const packages = statedPackageSet({
    statedCredit,
    statedDebit,
    heldIds,
    statedPackages: store?.statedPackages?.value ?? [],
  });
  // One list of the person's own cards. The section header's fee total and its
  // "not counted" count come from this list, so the two cannot disagree.
  const ownRows = ownCardRows({
    criteria: f.criteria,
    accounts: ctx.accounts,
    entries: CATALOGUE_ENTRIES,
    statedCredit,
    statedDebit,
    packages,
    labels: {
      otherCredit: copy.otherCard,
      otherDebit: copy.stated.otherDebitCard,
      unknown: copy.stated.unknownCard,
    },
    ...(ctx.cardEarnings === undefined
      ? {}
      : {
          earnings: (() => {
            const { txs, rules, own } = ctx.cardEarnings;
            const programs = new Map(f.nets.map((n) => [n.cardKey, n.programId]));
            return {
              txs,
              asOf: ctx.asOf,
              redemptions: prefs.redemptionExamples,
              ...(store?.pointsGoal === undefined ? {} : { pointsGoal: store.pointsGoal.value }),
              categoryOf: (t: Tx) => categorize(t, rules, own),
              cardKeys: new Set(
                ctx.accounts.filter((a) => accountType(a) === "Creditcard").map((a) => a.key),
              ),
              programOf: (key: string) => programs.get(key) ?? null,
            };
          })(),
        }),
  });
  const own = ownFeeTotals(ownRows);
  const shown: SectionResult<CardsFigures> = {
    ...result,
    figures: { ...f, heldFeeYearCents: own.totalCents, heldFeeNotCounted: own.notCounted },
  };
  // The bank data is the source when it holds a credit card; otherwise the
  // stated cards are shown. A current account is not a credit card.
  const hasCreditcard = ctx.accounts.some((acc) => accountType(acc) === "Creditcard");
  const showStated = statedCredit.length + statedDebit.length > 0 && !hasCreditcard;

  const terms = factLine("card-nl-terms", copy.facts.cardTerms, ctx.publicFacts);

  return (
    <SectionCard section="cards" result={shown}>
      {{
        figures: (
          <div>
            <CardVerdictBlock
              advice={f.advice}
              roles={f.roles}
              mainCard={{
                // The product name, as "Jouw kaarten" shows it: "ING" alone could be either ING card.
                cards: f.criteria.map((c) => ({
                  key: c.cardKey,
                  name: ownRows.find((r) => r.key === c.cardKey)?.name ?? c.name,
                })),
                chosenKey: f.mainCardSource === "chosen" ? f.cardInUseKey : null,
                onChoose: (key) => saveProfile(ctx, (p) => applyMainCard(p, key, ctx.asOf)),
              }}
              {...(ctx.saveStatedCard === undefined ? {} : { onIdentify: ctx.saveStatedCard })}
              packages={{
                picked: store?.statedPackages?.value ?? [],
                onSave: (ids) => saveProfile(ctx, (p) => applyStatedPackages(p, ids, ctx.asOf)),
              }}
              redemptionPrograms={programs}
            />
            <p className="m-0 mt-1 text-[0.85rem]">
              <button
                type="button"
                data-testid="plan-cards-best-setup-link"
                className="cursor-pointer underline decoration-dotted bg-transparent border-0 p-0 text-inherit font-inherit"
                onClick={() => ctx.onNavigate("optimalisatie")}
              >
                {cardAdviceCopy[locale].bestSetupLink}
              </button>
            </p>
            {f.interest !== undefined && (
              <Lines
                lines={[
                  copy.interest.warning,
                  ...f.interest.cards.map((c) => copy.interest.line(c.name, c.yearlyCents, fmt)),
                ]}
              />
            )}
            {ownRows.length > 0 && (
              <OwnCards
                rows={ownRows}
                {...(ctx.saveCardFee === undefined ? {} : { onSaveFee: ctx.saveCardFee })}
                {...(ctx.savePaymentDay === undefined
                  ? {}
                  : { onSavePaymentDay: ctx.savePaymentDay })}
                note={
                  showStated &&
                  !f.nets.some((n) => n.cardKey.startsWith(STATED_CARD_PREFIX)) &&
                  ownRows.some(
                    (r) =>
                      r.kind === "credit" &&
                      (r.key.startsWith("credit:") || r.key.startsWith(STATED_CARD_PREFIX)),
                  )
                }
              />
            )}
            <CardAdviceBlock
              advice={f.advice}
              hideReference={payCaveatRestsOnReference(f.advice, f.roles)}
              {...(ctx.saveStatedCard === undefined ? {} : { onIdentify: ctx.saveStatedCard })}
              packages={{
                picked: store?.statedPackages?.value ?? [],
                onSave: (ids) => saveProfile(ctx, (p) => applyStatedPackages(p, ids, ctx.asOf)),
              }}
              redemptionPrograms={programs}
            />
            <StatusBody
              section="cards"
              result={result}
              ctx={ctx}
              skipReasons={showStated ? ["in-use-card-unknown", "no-card-data"] : []}
              skipMissing={showStated ? ["cards"] : []}
            />
            {ownRows.length === 0 && <p className="m-0 text-muted">{a.cards.noCards}</p>}
            <Lines
              lines={[
                f.cardableSpendCents > 0 ? copy.feeShareNote(f.months) : null,
                ...unadvisedNets.flatMap((n) => {
                  const lines = [
                    hasNetFigures(n) ? copy.netLine(n, fmt) : null,
                    copy.pointsLine(n.name, n, fmt),
                  ];
                  return n.cardKey.startsWith(STATED_CARD_PREFIX)
                    ? lines.map((l) =>
                        l === null ? null : `${l.replace(/\.$/, "")} (${copy.statedEstimate}).`,
                      )
                    : lines;
                }),
                noNet.length > 0 ? copy.noNetLine(noNet) : null,
                ...breakEvenWithAmount(f.breakEven).map((b) =>
                  copy.breakEvenLine(
                    f.nets.find((n) => n.cardKey === b.cardKey)?.name ?? b.cardKey,
                    b.annualSpendCents,
                    fmt,
                  ),
                ),
                ...f.balances.map(
                  (b) =>
                    `${a.cards.program(b.programId)}: ${copy.balanceLine(b.points, b.expiresOn, b.stale, fmt)}`,
                ),
                f.balances.length > 0 ? copy.noMarketValue : null,
              ]}
            />
          </div>
        ),
        assumptions: (
          <Group title={a.groups.yourFigures}>
            <CardBalancesEditor ctx={ctx} />
            {programs.length > 0 && <Redemption programs={programs} ctx={ctx} />}
            {f.balances.map((b) => (
              <ValueInput
                key={b.programId}
                name={`expiry-${b.programId}`}
                label={a.cards.expiry.label(a.cards.program(b.programId))}
                hint={a.cards.expiry.hint}
                stored={prefs.pointsExpiry[b.programId] ?? ""}
                parse={parseDate}
                onSave={(date) =>
                  ctx.plan.setPreference((cur) => ({
                    pointsExpiry: {
                      ...cur.pointsExpiry,
                      [b.programId]: date,
                    },
                  }))
                }
                onClear={() =>
                  ctx.plan.setPreference((cur) => ({
                    pointsExpiry: dropKey(cur.pointsExpiry, b.programId),
                  }))
                }
              />
            ))}
          </Group>
        ),
        howCalculated: <CalcList section="cards" result={result} />,
        sources: <Sources lines={[terms]} />,
      }}
    </SectionCard>
  );
}

const unique = localId;

/** The person's own redemption examples: a program, points spent, and the
 *  price they did not pay. Nothing is suggested and nothing is pre-filled. */
function Redemption({
  programs,
  ctx,
}: {
  programs: string[];
  ctx: SectionProps<CardsFigures>["ctx"];
}) {
  const { fmt, a } = useSectionCopy();
  const examples = ctx.plan.preferences.redemptionExamples;
  const [entry, setEntry] = useState<Entry>({
    program: "",
    points: "",
    cash: "",
  });
  const [error, setError] = useState<string | null>(null);

  async function add(e: FormEvent) {
    e.preventDefault();
    const points = parseWholeNumber(entry.points, { min: 1, max: 100_000_000 });
    const cash = parseEuros(entry.cash);
    const bad: ParseError | null =
      entry.program === "" ? "required" : !points.ok ? points.error : !cash.ok ? cash.error : null;
    if (bad !== null || !points.ok || !cash.ok) {
      setError(a.errors[bad ?? "required"]);
      return;
    }
    try {
      await ctx.plan.setPreference((cur) => ({
        redemptionExamples: [
          ...cur.redemptionExamples,
          {
            id: `redeem-${unique()}`,
            programId: entry.program,
            pointsSpent: points.value,
            cashPriceSavedCents: cash.value,
            at: ctx.asOf,
          },
        ],
      }));
      setEntry({ program: "", points: "", cash: "" });
      setError(null);
    } catch {
      setError(a.saveFailed);
    }
  }
  const remove = (id: string) =>
    ctx.plan
      .setPreference((cur) => ({
        redemptionExamples: cur.redemptionExamples.filter((x) => x.id !== id),
      }))
      .catch(() => setError(a.saveFailed));

  return (
    <div className="mb-3" id={REDEMPTION_ID} data-testid="plan-redemption">
      <h5 className="m-0 mb-1 text-[0.85rem] font-semibold">{a.cards.redemption.title}</h5>
      <p className="m-0 mb-2 text-muted text-[0.85rem]">{a.cards.redemption.hint}</p>
      {examples.length === 0 ? (
        <p className="m-0 mb-2 text-[0.9rem]">{a.cards.redemption.none}</p>
      ) : (
        <ul className="m-0 mb-2 grid list-none gap-1 p-0 text-[0.9rem]">
          {examples.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center gap-2">
              <span>
                {a.cards.redemption.entry(
                  a.cards.program(x.programId),
                  fmt.count(x.pointsSpent),
                  fmt.eurExact(x.cashPriceSavedCents),
                )}
              </span>
              <CardLink variant="danger" onClick={() => void remove(x.id)}>
                {a.remove}
              </CardLink>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={(e) => void add(e)} noValidate className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-muted">
          {a.cards.redemption.program}
          <select
            value={entry.program}
            data-testid="plan-input-redeem-program"
            onChange={(e) => setEntry({ ...entry, program: e.target.value })}
          >
            <option value="" />
            {programs.map((p) => (
              <option key={p} value={p}>
                {a.cards.program(p)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-muted">
          {a.cards.redemption.points}
          <input
            type="text"
            inputMode="numeric"
            value={entry.points}
            data-testid="plan-input-redeem-points"
            onChange={(e) => setEntry({ ...entry, points: e.target.value })}
            className="max-w-[9rem]"
          />
        </label>
        <label className="flex flex-col gap-1 text-muted">
          {a.cards.redemption.cash}
          <input
            type="text"
            inputMode="decimal"
            value={entry.cash}
            data-testid="plan-input-redeem-cash"
            onChange={(e) => setEntry({ ...entry, cash: e.target.value })}
            className="max-w-[9rem]"
          />
        </label>
        <Button type="submit" data-testid="plan-save-redeem">
          {a.add}
        </Button>
      </form>
      <StatusLine
        tone="problem"
        role={error === null ? undefined : "alert"}
        data-testid="plan-error-redeem"
        className="m-0 text-[0.85rem]"
      >
        {error}
      </StatusLine>
    </div>
  );
}

function OwnCards({
  rows,
  note,
  onSaveFee,
  onSavePaymentDay,
}: {
  rows: OwnCardRow[];
  note: boolean;
  onSaveFee?: (accountKey: string, cents: number | undefined) => Promise<void>;
  onSavePaymentDay?: (accountKey: string, day: number | null) => Promise<void>;
}) {
  const { locale, fmt } = useSectionCopy();
  const copy = cardsCopy[locale];
  const t = copy.stated;
  const shownFields_ = shownFields(rows);
  const stamp = (v: NonNullable<OwnFact>) =>
    v.assumed ? (
      <span className="block text-muted text-[0.75rem]">{copy.tier.assumed}</span>
    ) : (
      <>
        {v.asOf !== null && (
          <span className="block text-muted text-[0.75rem]">
            {t.checkedOn(fmt.date(v.asOf))}
            {v.sourceUrl !== null && (
              <>
                ,{" "}
                <a href={v.sourceUrl} target="_blank" rel="noopener noreferrer">
                  {t.source}
                </a>
              </>
            )}
          </span>
        )}
        {v.conditions !== undefined && (
          <details className="text-muted text-[0.7rem]">
            <summary>{t.conditions}</summary>
            <span lang="nl" className="block">
              {v.conditions}
            </span>
          </details>
        )}
      </>
    );
  const fact = (
    v: OwnFact,
    show: (n: number, v: NonNullable<OwnFact>) => string,
    gap?: "annualFee" | "cashback",
  ) =>
    v === null ? (
      gap === undefined ? (
        copy.unknownValue
      ) : (
        <IssueFlag
          label={copy.unknownValue}
          detail={copy.gap[gap]}
          data-testid={`plan-cards-gap-${gap}`}
        />
      )
    ) : (
      <>
        {show(v.value, v)}
        {stamp(v)}
      </>
    );
  const feeCell = (r: OwnCardRow): ReactNode => {
    if (r.feeIncluded !== null) {
      return (
        <span data-testid="plan-cards-fee-included">
          {t.feeIncluded}
          <span className="block text-muted text-[0.75rem]">
            <a href={r.feeIncluded.sourceUrl} target="_blank" rel="noopener noreferrer">
              {t.source}
            </a>
          </span>
        </span>
      );
    }
    const shown = (v: NonNullable<OwnFact>) =>
      v.billed !== undefined && v.billed.period === "maand"
        ? `${fmt.eurExact(v.value)} (${t.billed(fmt.eurExact(v.billed.cents), "maand")})`
        : fmt.eurExact(v.value);
    const key = r.feeAccountKey;
    const edit =
      onSaveFee === undefined || key === null
        ? null
        : (cents: number | undefined) => onSaveFee(key, cents);
    if (r.fee === null) {
      return edit === null ? (
        <IssueFlag
          label={t.feeUnknown.label}
          detail={copy.gap.annualFee}
          data-testid="plan-cards-gap-annualFee"
        />
      ) : (
        <CardFeeEditor
          cents={undefined}
          inputLabel={t.feeInputLabel(r.name)}
          testId="plan-cards-fee-input"
          onCommit={edit}
          display={(open) => (
            <IssueFlag
              label={t.feeUnknown.label}
              detail={t.feeUnknown.detail(r.name)}
              onFix={open}
              data-testid="plan-cards-gap-annualFee"
            />
          )}
        />
      );
    }
    if (r.fee.byUser !== true) return fact(r.fee, (_n, v) => shown(v));
    const typed = r.fee;
    const body = (
      <>
        {shown(typed)} <span className="text-muted text-[0.75rem]">({t.setByYou})</span>
      </>
    );
    return edit === null ? (
      body
    ) : (
      <CardFeeEditor
        cents={typed.value}
        inputLabel={t.feeInputLabel(r.name)}
        testId="plan-cards-fee-input"
        onCommit={edit}
        display={(open) => (
          <button
            type="button"
            data-testid="plan-cards-fee-edit"
            className="cursor-pointer underline decoration-dotted bg-transparent border-0 p-0 text-inherit font-inherit"
            onClick={open}
          >
            {body}
          </button>
        )}
      />
    );
  };
  const earningsLine = (r: OwnCardRow): ReactNode => {
    const e = r.earnings;
    if (e === null || e.kind === "unsupported-currency") return null;
    const x = copy.earnings;
    if (e.kind === "too-few-months")
      return (
        <p data-testid="plan-cards-earnings" className="m-0 text-muted text-[0.85rem]">
          {x.tooFewMonths}
        </p>
      );
    const feeText = e.feeCents === null ? x.feeUnknown : fmt.eurExact(e.feeCents);
    const euro =
      e.earnedCents === null || e.valueBasis === "cashback-goal" ? null : fmt.eur(e.earnedCents);
    const note = e.valueBasis === "cashback-goal" ? x.cashbackGoal : x.valueUnknown;
    const line =
      e.points !== null
        ? x.pointsLine({
            points: fmt.count(e.points),
            euro,
            centsPerPoint: e.centsPerPoint === null ? null : fmt.plain(e.centsPerPoint),
            note,
            fee: feeText,
          })
        : e.earnedCents !== null
          ? x.cashbackLine({ euro: fmt.eur(e.earnedCents), fee: feeText })
          : x.unknownLine({ fee: feeText });
    return (
      <div data-testid="plan-cards-earnings">
        <p className="m-0">{line}</p>
        {e.valueBasis === "reference" && (
          <span className="block text-muted text-[0.75rem]">
            {cardAdviceCopy[locale].flags.reference.label}
          </span>
        )}
        {e.verdict !== null && (
          <p className="m-0 font-semibold" data-testid="plan-cards-earnings-verdict">
            {e.verdict === "earns-more" ? x.verdictEarnsMore : x.verdictCostsMore}
          </p>
        )}
      </div>
    );
  };
  const pay = cardPaymentCopy[locale];
  // Only a credit card with an account behind it has somewhere to store a payment day.
  const paymentDayCell = (r: OwnCardRow): ReactNode => {
    const key = r.feeAccountKey;
    if (r.kind !== "credit" || key === null || onSavePaymentDay === undefined) return null;
    return (
      <div data-testid="plan-cards-payment-day">
        <CardPaymentDayEditor
          day={r.paymentDueDay ?? undefined}
          inputLabel={pay.inputLabel(r.name)}
          testId="plan-cards-payment-day-input"
          onCommit={(day) => onSavePaymentDay(key, day)}
          display={(open) =>
            r.paymentDueDay === null ? (
              <IssueFlag
                label={pay.unknown.label}
                detail={pay.unknown.detail(r.name)}
                onFix={open}
                data-testid="plan-cards-gap-paymentDay"
              />
            ) : (
              <button
                type="button"
                data-testid="plan-cards-payment-day-edit"
                title={pay.editLabel}
                aria-label={`${pay.editLabel}: ${r.name}`}
                className="cursor-pointer underline decoration-dotted bg-transparent border-0 p-0 text-inherit font-inherit"
                onClick={open}
              >
                {pay.day(r.paymentDueDay)}
              </button>
            )
          }
        />
      </div>
    );
  };
  const field = (label: string, node: ReactNode) => (
    <div>
      <dt className="inline text-muted">{label}: </dt>
      <dd className="m-0 inline">{node}</dd>
    </div>
  );
  return (
    <div data-testid="plan-cards-own" className="mb-2">
      <h4 className="m-0 mb-1 text-[0.9rem] font-semibold">{t.title}</h4>
      <ul className="m-0 mb-2 grid list-none gap-2 p-0 text-[0.9rem]">
        {rows.map((r) => (
          <li key={r.key} data-testid="plan-cards-own-row">
            <span className="font-semibold">{r.name}</span>
            {r.kind !== null && <span className="text-muted"> ({t[r.kind]})</span>}
            {!r.comparable ? (
              <div>
                <IssueFlag
                  label={t.cannotCompare.label}
                  detail={t.cannotCompare.detail}
                  data-testid="plan-cards-other-flag"
                />
              </div>
            ) : (
              <dl className="m-0 grid gap-1">
                {shownFields_.fee && field(t.fee, feeCell(r))}
                {shownFields_.fx &&
                  field(
                    t.fx,
                    fact(r.fx, (n) => fmt.points(n)),
                  )}
                {shownFields_.cashback &&
                  field(
                    copy.labels.cashback,
                    fact(r.cashback, (n) => fmt.points(n), "cashback"),
                  )}
                {shownFields_.points &&
                  field(
                    t.points,
                    fact(r.points, (n) => fmt.plain(n)),
                  )}
                {shownFields_.expiry &&
                  field(
                    copy.labels.pointsExpiry,
                    r.expiry === null ? copy.unknownValue : fmt.date(r.expiry),
                  )}
              </dl>
            )}
            {r.comparable && earningsLine(r)}
            {paymentDayCell(r)}
          </li>
        ))}
      </ul>
      {note && <p className="m-0 mb-2 text-muted text-[0.85rem]">{copy.statedCardsNote}</p>}
    </div>
  );
}
