/* De gegenereerde catalogus mag niet achterlopen op de bron. Issue #380.
 *
 * Vóór deze test was de kopie drie maanden oud en niemand merkte het: de
 * extensie had geen enkele test die de bundel met docs/catalog/catalog.json
 * vergeleek. Deze test leest de bron en bouwt dezelfde kaarten met dezelfde
 * core-lezer. Eén verschil en hij valt om.
 *
 * Draaien na een catalogus-sweep:
 *   bun --filter @lavega/extension bundle:catalog
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkoutCardsFromCatalogue, type CatalogueEntryLike } from "@lavega/core";
import { CATALOG_GENERATED_AT, CHECKOUT_CARDS } from "./generated/catalog.generated.js";

const SOURCE = new URL("../../../docs/catalog/catalog.json", import.meta.url);

describe("de gebundelde catalogus is een verse lezing van de bron", () => {
  const raw = JSON.parse(readFileSync(SOURCE, "utf8")) as {
    generatedAt: string;
    entries: CatalogueEntryLike[];
  };

  it("de bouwdatum komt uit de bron", () => {
    expect(CATALOG_GENERATED_AT).toBe(raw.generatedAt);
  });

  it("elke kaart is gelijk aan wat checkoutCardsFromCatalogue nu leest", () => {
    expect(CHECKOUT_CARDS).toEqual(checkoutCardsFromCatalogue(raw.entries));
  });
});
