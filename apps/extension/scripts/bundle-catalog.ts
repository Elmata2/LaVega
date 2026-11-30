/* Van docs/catalog/catalog.json naar src/generated/catalog.generated.ts.
 *
 * WAAROM EEN KOPIE EN GEEN IMPORT. De extensie is een losse bundel die Chrome
 * uit een map laadt; er is geen server en geen tab om iets aan te vragen. Alles
 * wat ze weet moet dus in de bundel zitten. Dit is exact het patroon van
 * scripts/bundle-bank-logos.ts: opgehaald tijdens een sweep, hier neergelegd,
 * in de browser wordt er niets opgehaald.
 *
 * WAT HIER SINDS ISSUE #380 ANDERS IS. De kopie wordt niet meer met de hand
 * vertaald. `checkoutCardsFromCatalogue` uit @lavega/core leest de catalogus met
 * dezelfde poort, dezelfde kaartkosten en dezelfde puntenvaluatie als
 * computeCardAdvice. Zo kan de kassa niet stil een ander cijfer zien dan de app.
 * rankAgreement.test.ts vergelijkt deze kopie met een verse lezing, zodat een
 * verouderde kopie omvalt in plaats van maanden achter te lopen.
 *
 * Draaien: bun --filter @lavega/extension bundle:catalog
 */

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { checkoutCardsFromCatalogue, type CatalogueEntryLike } from "@lavega/core";

const HERE = dirname(fileURLToPath(import.meta.url));
const CATALOG = resolve(HERE, "../../../docs/catalog/catalog.json");
const OUT = resolve(HERE, "../src/generated/catalog.generated.ts");

const raw = JSON.parse(readFileSync(CATALOG, "utf8")) as {
  generatedAt: string;
  entries: CatalogueEntryLike[];
};

const cards = checkoutCardsFromCatalogue(raw.entries);

const gemetenCashback = cards.filter((c) => c.cashbackPct !== null && !c.cashbackAssumed);
const aangenomenCashback = cards.filter((c) => c.cashbackAssumed === true);
const metPrijs = cards.filter((c) => c.fee !== null);
const metAllebei = cards.filter((c) => c.cashbackPct !== null && c.fee !== null);
const metPunten = cards.filter((c) => c.pointsPerEuro !== null);

const header = `/* GEGENEREERD — niet met de hand bijwerken.
 *
 * Bron: docs/catalog/catalog.json (generatedAt ${raw.generatedAt}).
 * Gemaakt door apps/extension/scripts/bundle-catalog.ts.
 *
 * ${cards.length} producten waarmee je kunt afrekenen. Daarvan:
 *   ${gemetenCashback.length} met een GEMETEN cashback-cijfer,
 *   ${aangenomenCashback.length} met de aangenomen nul (mayAssumeNoCashback),
 *   ${metPunten.length} met een puntencijfer,
 *   ${metPrijs.length} met kaartkosten inclusief periode (maand of jaar),
 *   ${metAllebei.length} met cashback én kaartkosten.
 *
 * De velden, de kaartkosten en de puntenvaluatie komen uit
 * checkoutCardsFromCatalogue in @lavega/core: dezelfde lezer als
 * computeCardAdvice. Een kaart zonder cashbackcijfer krijgt alleen de
 * aangenomen nul als mayAssumeNoCashback die toestaat; anders blijft hij
 * onbekend en wordt hij niet gerangschikt. Onbekend is nooit nul.
 */

import type { CheckoutCard } from "@lavega/core";

export const CATALOG_GENERATED_AT = ${JSON.stringify(raw.generatedAt)};

export const CHECKOUT_CARDS: readonly CheckoutCard[] = ${JSON.stringify(cards, null, 2)};
`;

writeFileSync(OUT, header, "utf8");
console.log(`[bundle-catalog] ${OUT}`);
console.log(`[bundle-catalog]`, {
  total: cards.length,
  gemetenCashback: gemetenCashback.length,
  aangenomenCashback: aangenomenCashback.length,
  metPunten: metPunten.length,
  metPrijs: metPrijs.length,
  metAllebei: metAllebei.length,
});
