# Browser walk after the fix wave, port 8803, 27 Oct 2026 (headless Playwright, NL)
Wizard: Samen, child born 2021, synthetic statement (6 full months Apr-Sep 2026). Script: scratchpad pw/sawalk.mjs.

## Shipped state (owner sign-off = null): evidence/pending/
| Check | Result |
|---|---|
| Section status | "Op schema" (not "Te weinig gegevens"); 6 months used |
| Boodschappen / Eten & drinken | own amount (EUR 573 / EUR 187) and trend, verdict "Referentie wacht op controle", usual amount "-" |
| Tips, sources block | none shown |
| Categories without a match (Transport, Wonen, ... Online shopping) | "Geen passende referentie gevonden, dus niet beoordeeld: ..." (Kleding & winkelen not in this statement) |
| Delivery | fact only: 2 orders/month, EUR 70/month, no saving |

## Signed-off state, TEMPORARY build with the sign-off set, then reverted: evidence/signed-off-temp/
| Check | Result |
|---|---|
| Judgements | Boodschappen EUR 573 vs EUR 708 Normaal; Eten & drinken EUR 187 vs EUR 245 (hotels removed) Normaal |
| Scope line | "gekoppelde rekeningen ... gemiddelde over alle inkomens ... inkomen niet meegewogen" |
| Tips | none: nothing is above 125% of usual, no overlapping subscriptions. Page says so. |
| Delivery fact | shown (eating out is Normaal, not Laag); no saving |
| Sources | Nibud, CBS 85419NED, CBS 83131NED with links |
Verified after: the constant is back to null (grep), nothing with TEMP-BROWSER in the tree, server on 8803 stopped.
Result vs acceptance: with this synthetic statement no category is high, so NO reduction tip appears in either state. Tips are covered by unit and section tests (high groceries, high eating out, overlap).
