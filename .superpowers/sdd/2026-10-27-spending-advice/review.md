# Review: spending advice (feat/spending-advice, staged on master), 27 Oct 2026

Independent reviewer, read-only. Ran: focused vitest (spendingReferences, spendingAdvice, spending, thresholds: 47/47 pass). Pulled the CBS figures from the CBS OData API (85419NED TypedDataSet, 83131NED 2020JJ00/2025JJ00) and the Nibud PDF from the cited NVVK URL (pdftotext). Raw pulls: /private/tmp/claude-501/-Users-alexandersteunenberg-Desktop-My-Code/0f8adaa3-6ad1-4a04-a6ed-fe307d0ceda4/scratchpad/rev/

Counts: Must 3, Should 6, Consider 7.

## Verdict per reference figure

| Figure (code) | Source value | Verdict |
|---|---|---|
| Nibud voeding alone 0-3 kids: 272, 381, 508, 696 | PDF p.3 (bijstand table, not the AOW table which says 264), p.4 alleenstaande 1/2/3 kinderen: 381/508/696; euros per month | verified |
| Nibud voeding together 0-3: 495, 534, 634, 822 | p.3 "Twee personen" 495; p.6 534/634/822; per month | verified |
| Nibud kleding alone 0-3: 62, 101, 162, 209 | p.3 62; p.4 101/162/209 | verified |
| Nibud kleding together 0-3: 123, 162, 224, 271 | p.3 123; p.6 162/224/271 | verified |
| Nibud example ages [8], [8,13], [11,13,15] | PDF table headers | verified |
| CBS food 2.7 / 4.8 / 6.5 / 4.1 (k EUR/yr, 2020) | 85419NED "Gemiddeld besteed bedrag", unit 1 000 euro, per household per year: Eenpersoonshuishouden 2.7; Paar zonder kind 4.8; Paar alle kinderen <18 6.5; Eenouder alle kinderen <18 4.1 | verified (value, unit). Mapping: see Consider C1 (alone/couple rows include pensioners) |
| CBS clothing 0.7 / 1.4 / 2.5 / 1.5 | same rows: 0.7 / 1.4 / 2.5 / 1.5 | verified (value). Category fit: wrong, see Must M2 |
| CBS restaurants 0.9 / 1.9 / 2.6 / 1.4 | same rows: 0.9 / 1.9 / 2.6 / 1.4 | verified (value). Category fit: includes hotels, see Should S5 |
| CPI food 110.74 -> 144.81 | 83131NED CPI010000 2020JJ00 110.74, 2025JJ00 144.81 (2015=100) | verified |
| CPI clothing 100.29 -> 115.36 | CPI030000 100.29 / 115.36 | verified |
| CPI restaurants 115.8 -> 155.31 | CPI110000 115.80 / 155.31 | verified |
| Indexation arithmetic | e.g. 6500/12 x 144.81/110.74 = 708.3 -> EUR 708; recomputed all 12 cells, match the code (food 294/523/708/447, clothing 67/134/240/144, restaurants 101/212/291/156) | verified |
| Household mapping Samen + 1 child (born 2021) | CBS "Paar, alle kinderen < 18 jr" (all kid counts, disclosed); Nibud "Twee personen, 1 kind 8 jaar" | verified, with the disclosed caveats |

The numbers are right. The problems are what they are compared with and how the page reaches them.

## Must

**M1. The outside figures bypass the project's own publish gate for outside facts.**
`packages/core/src/plan/spendingReferences.ts:13`, `:149-184`; `apps/web/src/plan/sections/SpendingAdvice.tsx:66,89,129-143`; existing contract in `packages/core/src/plan/publicFacts.ts:3-5` ("the owner adds entries after checking each against its source. Until then no outside figure renders") with `"spending-reference-budget"` still in `PENDING_PUBLIC_FACT_IDS` (`publicFacts.ts:17`).
Failure: the page renders CBS/Nibud figures straight from a hard-coded table. `spendingReferenceFacts()` is only called from a test, and `CHECKED_BY = "claude-agent (... owner check pending)"` is a non-empty string, so `isShowable` returns true for figures the owner has not signed off. The gate exists to stop exactly this; the build-check "every figure is showable" passes because of the agent's own string.
Fix: have the owner sign off (this review's table can serve as the check), set `verifiedBy` to the owner, and make rendering depend on the facts (e.g. `referenceFor` returns null unless the fact ids are showable via `factById`), or record an explicit owner decision that these figures are exempt. Remove or resolve `spending-reference-budget` in the pending list.

**M2. "Kleding & winkelen" is judged against CBS "kleding en schoenen" only, so "high" and the saving are overstated.**
`packages/core/src/plan/spendingReferences.ts:93-98`; category rules in `packages/core/src/categories.ts:436-459` put HEMA, Action, Bijenkorf, Wehkamp, Decathlon, Douglas and Rituals in "Kleding & winkelen".
Failure: a family that buys household goods at Action/HEMA and cosmetics at Douglas has those amounts compared with a clothing-and-shoes-only average (EUR 240/month for couple + kids). They get "Hoog" and "Kleding & winkelen: tot EUR X per maand minder", where X is partly non-clothing spend. That is a recommendation built on a mismatched number, against the rule "every number honest".
Fix: drop the clothing reference (move "Kleding & winkelen" to no-reference) until the category is clothing-only, or show it as "not comparable" with the reason. At minimum, no reference-gap saving for this category.

**M3. The takeaway tip gives an invented saving and contradicts the page.**
`packages/core/src/plan/spendingAdvice.ts:188-202`, `thresholds.ts` `takeawayCutShare: 0.5`; copy `apps/web/src/copy/plan/spending.ts:189-193` (EN :362-366). Evidence `evidence/spending-advice.txt`: Eten & drinken is judged "Laag" (EUR 187 vs 291) and listed under "Hier geef je weinig uit", while the only recommendation is "Bezorgmaaltijden: ongeveer EUR 35 per maand".
Failure: (a) the 50% has no source; it is labelled "rekenvoorbeeld", but the euro amount is still the headline, is ranked against measured savings, and is summed into `spend_saving_month` ("Geschatte besparing per maand"). (b) The page tells the user they spend little on eating out and, in the same view, to cut eating out. (c) The spec says the opposite of the code: `docs/superpowers/specs/2026-10-27-spending-advice-design.md:27` "Takeaway orders are shown as context on eating out, not multiplied into a made-up saving."
Fix: follow the spec. Show takeaway only as context (orders and euros from the user's own data) on a high eating-out judgement, with no 50% saving. If the owner wants a standalone tip, it should not fire when Eten & drinken is normal or low, the headline should state the user's spend (EUR 70/month, 2 orders) not a scenario saving, and it should stay out of `spend_saving_month`. Either way, fix the spec or the code so they agree.

## Should

**S1. Snapshot/change-log: thresholds and engine version not bumped.**
`packages/core/src/plan/thresholds.ts:10` still `"plan-thresholds-1"`; `factsheet.ts:5` still `"plan-2"`; `changes.ts:125-130` only sets baseline when one of them changes.
Failure: for a user whose stored snapshot predates this change, the next month's diff reports the upgrade as their own change: spending status "not-enough-data" to "on-track"/"attention" (users with 3-6 months), and new figure `spend_saving_month` null to EUR X with reason "figure-changed". The change log exists so an upgrade is not reported as a spike.
Fix: bump `PLAN_THRESHOLDS.version` (judgeMinMonths, highAbove, etc. are new cut-offs) and update `thresholds.test.ts`.

**S2. `spend_saving_month` disagrees with the page.**
`packages/core/src/plan/spending.ts:461-466`; `SpendingAdvice.tsx:96`.
Failure: with no household answer, `adviseSpending` still produces takeaway and overlap recommendations, so the flat figure is a euro amount while the UI hides every recommendation. It also adds a scenario (takeaway 50%) to computed gaps under the label "Geschatte besparing per maand".
Fix: compute the sum only from recommendations that render (household present), and exclude scenario items (or drop the figure until there is a page that shows it).

**S3. The page does not say the household comparison assumes all household spending is in the connected accounts, and ignores income.**
`apps/web/src/copy/plan/spending.ts:176-177` (floorLine), `:214-215` (indexNote).
Failure: a partner paying groceries from an unconnected account, or cash ("Geldopname"), makes the user "Laag" and "onder het minimum dat het Nibud ... noemt", which reads as a welfare warning. A higher-income household is told to cut toward a mean across all incomes. Both caveats are in the report but not on the page.
Fix: one line under the table: compared with what LaVega sees in your connected accounts; the usual amount is an average over all incomes. Soften floorLine to "in je gekoppelde rekeningen".

**S4. The 3-month gate: lumpy categories on three months, and no boundary test.**
`thresholds.ts` `judgeMinMonths: 3`; `spending.ts:287`; tests `spending.test.ts` (2 months and 6 months only), `spendingAdvice.test.ts:190` (2 months only).
Failure: clothing is bought seasonally; three months with one winter coat purchase puts it over 125% and produces a "tot EUR X minder" tip, and three summer months make it "Laag"/below the Nibud floor. Trend is null below 4 months, so nothing on the page signals how thin the base is beyond "laatste 3 volle maanden" in the intro. The rewritten tests are honest about the new behaviour (5->2 and 6 months now judges; the over-limit test 3->2 keeps its meaning), but nothing pins the boundary: `>= judgeMinMonths` mutated to `>` passes every test.
Fix: add tests at exactly 3 months (judged) and 2 (not); consider requiring 6 months before a reference-gap recommendation (judgement can still show at 3), or at least for Kleding. Update the stale comment at `spending.ts:284` ("no number, no on-track"), which no longer holds.

**S5. "Eten & drinken" compared with "restaurants en hotels".**
`spendingReferences.ts:99-104`.
Failure: CBS 11 includes accommodation; LaVega's category is restaurants, cafes, snack bars, delivery (`categories.ts` Eten rules), with hotels under Reizen. In the CPI weights accommodation is about 14% of group 11 (2020: 6294 total, 5389 catering). The usual amount is overstated (EUR 291 vs roughly 250 for couple + kids), biasing towards "Normaal/Laag". `cbsLabel` shows "restaurants en hotels" only inside "Zo is het berekend" of a gap tip, and the evidence page never shows it because no gap tip fired.
Fix: say "inclusief hotels" next to the usual amount in the table/low line, or scale by a sourced catering share (and cite it), or drop the reference.

**S6. Boundary and regression tests for the cut-offs.**
`spendingAdvice.ts:161`; `spendingAdvice.test.ts:32-48` uses 1000 vs 708 (141%), 300 vs 291 and 50 vs 240, far from 125%/75%.
Failure: `>` to `>=`, or 1.25 to 1.2, survives. No test that a low category gets no takeaway tip (M3), none that `spend_saving_month` excludes hidden items (S2).
Fix: tests at ratio exactly 1.25 (normal) and just above (high), exactly 0.75 (normal) and just below (low); plus tests for M3 and S2 once decided.

## Consider

**C1.** CBS "Eenpersoonshuishouden" and "Paar, zonder kind" include people past AOW age. For working-age couples CBS publishes "Paar, zonder kind, onder AOW-lft": restaurants 2.3 vs 1.9 used (EUR 257 vs 212/month), clothing 1.5 vs 1.4. The profile has no age, so either disclose "all ages incl. pensioners" in `cbsType` copy or default to the under-AOW row for the middle-class audience.
**C2.** "Boodschappen" (supermarket totals, which include alcohol, drugstore and cleaning products) against CBS 01 food and non-alcoholic drinks and Nibud "voeding". Bias towards high; disclose in the table note.
**C3.** `SpendingAdvice.tsx:92-94` prints "Het Nibud-minimum is berekend voor een voorbeeldgezin met kinderen van 8 jaar" and lists Nibud as a source even when no Nibud figure is on the page (evidence shows this). Show the ages line and the Nibud source only when a floor line renders.
**C4.** `recsOrder` (`spending.ts:181-182`) says "de besparing is het verschil met het gangbare bedrag" above takeaway and overlap items whose saving is not that.
**C5.** `TAKEAWAY_FRAGMENTS` (`spending.ts:150-151`): "flink" and "gorillas" are grocery delivery (Gorillas maps to Boodschappen in `categories.ts:160`), so they are dead or wrong; "flink" also matches any name containing it. "bolt food" and "lieferando" are in the Eten rules but missing here.
**C6.** "onbekend" listed in "Geen gepubliceerde referentie gevonden" (evidence). Uncategorised spend is not a category; leave it out of that line or name it "niet ingedeeld".
**C7.** A household/children edit changes spending judgements, but `changes.ts` `PROFILE_SECTIONS` holds only debts and goals, so the change log says "figure-changed" instead of "profile-edited".

## What I did not check
No browser run of my own (relied on evidence/). Did not run the full gate. Did not review sections.test.tsx line by line beyond the test names and assertions listed above.
