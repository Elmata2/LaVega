# Spending advice: high/low per category and how to spend less

Status: built on feat/spending-advice, 27 Oct 2026. Owner: Alexander.

## Intent
Owner: "je maakt een analyse van de uitgaven en maakt aanbeveling wat veel is en wat weinig is en hoe ze dat kunnen verminderen". Jouw plan, section "Uitgaven per categorie" (`packages/core/src/plan/spending.ts`), showed totals only. It now judges each category high / normal / low against a sourced reference for the user's own household, ranks ways to spend less by euros per month, and names where spending is low.

## Why the section said "Te weinig gegevens" with the synthetic statement
The statement has six full months (Apr-Sep 2026; Oct is partial). The whole section was gated on `MIN_HISTORY_PERIODS + 1 = 7` months, which only the percentile column needs (six earlier months plus the month ranked). Six months therefore showed "history-short-6m" for the entire section, while totals, average, median and trend were computable. Not right: fixed by gating the section on `PLAN_THRESHOLDS.spending.judgeMinMonths = 3` and leaving only the percentile column on 7.

## Goals
- Per category: high / normal / low against a reference for the household (Alleen/Samen, children under 18 by birth year).
- Per high category: a reduction with an estimated saving per month and "Zo is het berekend"; ranked by saving. Overlapping subscriptions (from the subscriptions section) join the same ranking. Takeaway frequency comes from the user's own transactions.
- Trend per category (earlier half vs later half of the months, needs 4+).
- Where spending is low: one short factual line, no praise.
- A category without a reference says so.

## Non-goals
Investing products. Fixed costs (rent, insurance, energy) are not judged (no reference chosen). No AI. No new stored data.

## Decisions
1. Two sourced layers (`spendingReferences.ts`, every figure also exported as a `PublicFact` with value, source URL and check date):
   - Nibud minimumvoorbeeldbegrotingen, July 2025: monthly food and clothing for alone / couple with 0-3 children. This is the social-minimum budget, a floor, not a norm. Used to flag "below the minimum" on a low category (so low is not read as good).
   - CBS budget survey 2020 (StatLine 85419NED), average spend of a household type, moved to 2025 prices with the CBS CPI (83131NED) of the same category. This is the "usual amount" the judgement uses. Covers Boodschappen (food), Kleding & winkelen (clothing), Eten & drinken (restaurants and hotels).
   Why not Nibud alone: Nibud's example budgets are minimum-income budgets; judging a middle-class household against them would call everything high. Why not income level: CBS does not publish type x income; combining two marginals would invent a figure. Left out and reported.
2. Thresholds are LaVega's own and said so on the page: high > 125% of usual, low < 75% (`PLAN_THRESHOLDS.spending`). The sources give averages, not limits.
3. Saving for a high category = monthly average minus the usual amount (the gap), nothing more. Takeaway orders are shown as context on eating out, not multiplied into a made-up saving. Overlap saving = the cheapest of the overlapping subscriptions (at least one can go).
4. Judged on the mean of the last (up to) 6 full months, months without spend counting 0. Needs 3+ months.
5. Household comes from the profile (`householdKind`, children birth years). Child aged 18+ or 4+ children: "no reference published", no guess.
6. Copy avoids the shared banned-language list (`findAdviceLanguage`): the test scan stays green without exemptions.
7. `verifiedBy` on the generated facts is "claude-agent (owner check pending)": figures were read from the sources on 2026-10-27 but the owner has not signed them off.

## What the user sees
Under the status line: "Hoog of laag, per categorie" table (you per month, usual amount, verdict, trend); the rule line; the Nibud floor note and example-family ages; "Zo kun je minder uitgeven" ranked list, each item with a collapsed "Zo is het berekend"; "Hier geef je weinig uit"; "Geen referentie, dus niet beoordeeld: ..."; the sources as links with the check date. The existing table, limits and percentile column are unchanged.

## Fix wave (27 Oct, after independent review)
- Publish gate: the reference figures are PublicFacts and show only after owner sign-off (`SPENDING_REFERENCE_SIGNOFF` in `publicFacts.ts`, shipped `null`). Until then each referenceable category shows the user's own amount and trend plus "Referentie wacht op controle"; no judgement, no tip, no sources block. Replaces the earlier agent self-verification.
- Clothing dropped: "Kleding & winkelen" holds more than clothing; "geen passende referentie".
- Takeaway: shown as a fact (orders, euros per month), never a saving, never next to a "Laag" verdict. The 50% scenario is gone.
- Eating out: hotels taken out with the CBS CPI weight of catering (5389 of 6294) and the catering CPI (114.61 to 151.48).
- Page states that the comparison covers connected accounts, ignores income, and that the usual amount is an all-income average.
- Engine version plan-3 and thresholds plan-thresholds-2, so the upgrade is a baseline in the change log.
- `spend_saving_month` = sum of the tips shown (null when none, none without a household).
