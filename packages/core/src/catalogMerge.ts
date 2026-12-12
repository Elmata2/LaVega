import { isCovered, type CatalogField, type CatalogScope, type CatalogValue } from "./catalog.js";

/* HOE EEN SWEEP DE CATALOGUS BIJWERKT ZONDER HEM ARMER TE MAKEN.
 *
 * Dit stond in scripts/catalog-sweep.ts en staat nu hier, om twee redenen. Het
 * is puur en dus toetsbaar, en er waren twee schrijfpaden (--only en de volledige
 * run) waarvan er maar één samenvoegde. Het pad dat dat niet deed was juist het
 * pad dat niemand bekijkt.
 *
 * TWEE REGELS, en ze zijn allebei duur geleerd:
 *
 * 1. EEN VELD DAT EEN RUN NIET HEEFT GEMETEN, IS GEEN VELD DAT HIJ HEEFT
 *    WEERLEGD. Een volledige sweep stelt maar twee vragen (fxFeePct en
 *    interestPct), terwijl dezelfde producten inmiddels ook pointsPerEuro,
 *    cashbackPct en accountFee dragen — cijfers die met de hand en zonder model
 *    zijn gevonden. Het oude pad schreef de entries van de run integraal weg en
 *    zou daarmee 68 velden hebben gewist door niets verkeerd te doen.
 *
 * 2. EEN RUN DIE ZIJN WERK NIET KON DOEN MAG DE CATALOGUS NIET SLECHTER MAKEN.
 *    Gemeten: een run zonder API-sleutel verving ABN AMRO betaalpas — 1,2%,
 *    gedekt, uit het informatiedocument — door de 2% van de creditcardrij,
 *    geweigerd en met de datum van vandaag. Er kwam niets fouts in de app, want
 *    geweigerde cijfers worden niet geserveerd, maar een goed cijfer ging
 *    verloren aan een slechter. Die regel geldt PER VELD, niet per product; daar
 *    zat de fout.
 */

export type MergeEntry = {
  id: string;
  product: string;
  issuer?: string;
  kind?: string;
  scope?: CatalogScope;
  fields: Partial<Record<CatalogField, CatalogValue>>;
};

export type MergeResult = {
  entries: MergeEntry[];
  /** Welke velden bewust zijn blijven staan, als "id.veld". Een stille overslag
   *  leest als "er is niets veranderd", terwijl er iets is tegengehouden. */
  kept: string[];
};

/** Voeg de resultaten van een run samen met wat er al lag.
 *
 *  `order` is de volgorde waarin producten in state.json staan, zodat de
 *  artefact-diff leesbaar blijft; een id dat daar niet in staat gaat achteraan. */
export function mergeCatalogEntries(
  prev: readonly MergeEntry[],
  rows: readonly MergeEntry[],
  order: readonly string[],
): MergeResult {
  const byId = new Map(prev.map((e) => [e.id, e]));
  const kept: string[] = [];

  const winners = rows.map((row) => {
    const before = byId.get(row.id);
    const fields: Partial<Record<CatalogField, CatalogValue>> = { ...before?.fields };
    for (const name of Object.keys(row.fields) as CatalogField[]) {
      const found = row.fields[name];
      const existing = fields[name];
      if (isCovered(existing) && !isCovered(found)) {
        kept.push(`${row.id}.${name}`);
        continue;
      }
      // A sweep confirming the same standing value without re-measuring promo
      // must not erase a curated structured promo on that field.
      if (found && existing?.promo && found.promo === undefined && found.value === existing.value) {
        fields[name] = { ...found, promo: existing.promo };
      } else {
        fields[name] = found;
      }
      // Internal notes are not something a sweep measures, so a re-read of the same
      // figure must not drop them. A changed figure starts without the old notes.
      const carried = fields[name];
      if (
        carried &&
        existing?.notes &&
        carried.notes === undefined &&
        carried.value === existing.value &&
        carried.period === existing.period
      ) {
        fields[name] = { ...carried, notes: existing.notes };
      }
    }
    const scope = row.scope ?? before?.scope;
    return { ...row, ...(scope ? { scope } : {}), fields };
  });

  const wonIds = new Set(winners.map((e) => e.id));
  const merged = [...prev.filter((e) => !wonIds.has(e.id)), ...winners];
  const rank = (id: string) => {
    const i = order.indexOf(id);
    return i === -1 ? order.length : i;
  };
  merged.sort((a, b) => rank(a.id) - rank(b.id));
  return { entries: merged, kept };
}
