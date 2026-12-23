import { describe, expect, test } from "vitest";
import type { Account } from "./model.js";
import { holdingCostOfProduct } from "./netBenefit.js";
import catalog from "../../../docs/catalog/catalog.json";
import {
  accountCosts,
  accountFees,
  hasCostsToShow,
  MIN_SAVING_PER_YEAR_CENTS,
  MIN_SWITCH_BANK_SAVING_PER_YEAR_CENTS,
  accountGroup,
  readAccountFee,
  feeCostOverMonths,
  FEE_PERIOD_MONTHS,
  productFeesById,
  accountNamesProduct,
  type AccountFeeEntryLike,
} from "./accountCosts.js";

/* De cijfers hieronder komen uit de zoekronde van 21 augustus 2026
 * (docs/catalog/staging-account-fees.json): ING Go € 4,00 per maand, ING Student
 * gratis met een leeftijdsvoorwaarde, de ICS Visa World Card € 42,95 PER JAAR.
 * Ze staan hier letterlijk zo in, want de helft van wat dit bestand bewaakt is
 * juist dat een maandbedrag geen jaarbedrag wordt en andersom. */

const fee = (over: Record<string, unknown> = {}) => ({
  value: 4.0,
  period: "maand",
  route: "provider-pdf",
  sourceUrl: "https://assets.ing.com/kostenoverzicht.pdf",
  checkedAt: "2026-06-15",
  conditions: "Prijs voor een betaalrekening op 1 naam inclusief fysieke betaalpas.",
  conditionsKnown: true,
  ...over,
});

const entry = (
  over: Partial<AccountFeeEntryLike> & { fee?: Record<string, unknown> } = {},
): AccountFeeEntryLike => {
  const { fee: f, ...rest } = over;
  return {
    id: "ing-go",
    product: "ING Go",
    issuer: "ING Bank N.V.",
    kind: "betaalpakket",
    fields: { accountFee: fee(f) },
    ...rest,
  };
};

const account = (over: Partial<Account> = {}): Account => ({
  key: "acc-1",
  iban: "NL01INGB0000000001",
  name: "Betaalrekening",
  bank: "ING",
  entity: "prive",
  currency: "EUR",
  balance: 1000,
  ...over,
});

const ING_GO = entry();
const ING_MORE = entry({ id: "ing-more", product: "ING More", fee: { value: 7.0 } });
const ING_STUDENT = entry({
  id: "ing-student",
  product: "ING Student",
  kind: "betaalrekening",
  fee: {
    value: 0,
    conditions:
      "Alleen voor rekeninghouders van 18 tot 30 jaar. Het document noemt de nul zelf ('gratis'); dit is dus een bekende nul en geen ontbrekend cijfer.",
  },
});
const ING_BASISPAKKET = entry({
  id: "ing-basispakket",
  product: "ING BasisPakket",
  fee: {
    value: 4.85,
    conditions: "Niet meer te openen pakket; geldt alleen voor bestaande klanten.",
  },
});
const BUNQ_FREE = entry({
  id: "bunq-free",
  product: "bunq Free",
  issuer: "bunq B.V.",
  kind: "betaalpakket",
  fee: { value: 0, conditions: "3 rekeningen inbegrepen. Extra rekeningen € 20 per maand per 25." },
});
const ICS_VISA_WORLD_CARD = entry({
  id: "ics-visa-world-card",
  product: "ICS Visa World Card",
  issuer: "International Card Services B.V.",
  kind: "creditcard",
  fee: { value: 42.95, period: "jaar", conditions: "Extra Card € 15 per jaar." },
});

describe("readAccountFee", () => {
  test("leest de eenheid uit `period`, en anders uit het `unit`-veld van de zoeklane", () => {
    expect(readAccountFee(entry())?.period).toBe("maand");
    expect(
      readAccountFee(entry({ fee: { period: undefined, unit: "EUR per jaar" } }))?.period,
    ).toBe("jaar");
  });

  test("WEIGERT een bedrag zonder eenheid — dat scheelt een factor twaalf", () => {
    // Stilzwijgend "per maand" aannemen maakt van € 42,95 per jaar € 515,40.
    expect(readAccountFee(entry({ fee: { period: undefined, unit: undefined } }))).toBeNull();
  });

  test("WEIGERT een eenheid die twee kanten op wijst", () => {
    expect(
      readAccountFee(entry({ fee: { period: "€ 48,00 per jaar, dus € 4,00 per maand" } })),
    ).toBeNull();
  });

  test("WEIGERT een bedrag waarvan de voorwaarden nooit zijn vastgesteld", () => {
    expect(readAccountFee(entry({ fee: { conditionsKnown: false } }))).toBeNull();
  });

  test("WEIGERT een bedrag zonder bron of zonder datum", () => {
    expect(readAccountFee(entry({ fee: { sourceUrl: "" } }))).toBeNull();
    expect(readAccountFee(entry({ fee: { checkedAt: "" } }))).toBeNull();
  });

  test("een rekening zonder accountFee levert niets op — en zeker geen nul", () => {
    expect(readAccountFee({ id: "x", product: "X", fields: {} })).toBeNull();
    expect(readAccountFee({ id: "x", product: "X" })).toBeNull();
  });
});

describe("maand versus jaar", () => {
  test("een maandbedrag houdt zijn eenheid; het jaarbedrag staat ernaast en is gemarkeerd als afgeleid", () => {
    const [f] = accountFees([ING_GO]);
    expect(f.amount.cents).toBe(400);
    expect(f.amount.period).toBe("maand");
    expect(f.amount.perYearCents).toBe(4800);
    expect(f.amount.perYearDerived).toBe(true);
  });

  test("een jaarbedrag wordt NIET door twaalf gedeeld en telt als niet-afgeleid", () => {
    const [f] = accountFees([ICS_VISA_WORLD_CARD]);
    expect(f.amount.cents).toBe(4295);
    expect(f.amount.period).toBe("jaar");
    expect(f.amount.perYearCents).toBe(4295);
    expect(f.amount.perYearDerived).toBe(false);
  });

  test("de markt staat goedkoopst-per-jaar eerst, over de eenheden heen", () => {
    const ids = accountFees([ICS_VISA_WORLD_CARD, ING_MORE, ING_GO, ING_STUDENT]).map(
      (f) => f.productId,
    );
    // ING Student € 0 · ING Go € 48/jr · ING More € 84/jr · ICS € 42,95/jr staat
    // dus TUSSEN Student en Go, niet onderaan omdat het toevallig per jaar is.
    expect(ids).toEqual(["ing-student", "ics-visa-world-card", "ing-go", "ing-more"]);
  });
});

describe("bekende nul versus onbekend", () => {
  const catalogue = [ING_GO, ING_MORE, ING_STUDENT];

  test("een uitgesproken nul is een BEKEND bedrag, met bron en datum", () => {
    const acc = account({ name: "ING Student", bank: "ING" });
    const { rows } = accountCosts([acc], catalogue);
    const cost = rows[0].cost;
    expect(cost.kind).toBe("known");
    if (cost.kind !== "known") throw new Error("onbereikbaar");
    expect(cost.amount.cents).toBe(0);
    expect(cost.amount.perYearCents).toBe(0);
    expect(cost.sourceUrl).toBe("https://assets.ing.com/kostenoverzicht.pdf");
    expect(cost.asOf).toBe("2026-06-15");
    expect(cost.conditions).toContain("18 tot 30 jaar");
  });

  test("een bank die de catalogus niet kent is ONBEKEND, niet gratis", () => {
    const { rows, total } = accountCosts(
      [account({ bank: "Bank Ergens", name: "Betaalrekening" })],
      catalogue,
    );
    expect(rows[0].cost).toEqual({ kind: "unknown", reason: "provider-unknown" });
    expect(total).toEqual({ kind: "none" });
  });

  test("bank bekend, pakket niet: onbekend — mét de pakketten die er zijn", () => {
    // ING Go, More en Student kosten niet hetzelfde, dus welk pakket dit is valt
    // niet af te leiden. Het alternatief — het goedkoopste pakken, of het
    // duurste — is een gok met een prijskaartje.
    const { rows } = accountCosts([account({ name: "NL01INGB0000000001" })], catalogue);
    expect(rows[0].cost).toEqual({ kind: "unknown", reason: "product-unknown" });
    expect(rows[0].candidates.map((c) => c.productId)).toEqual([
      "ing-student",
      "ing-go",
      "ing-more",
    ]);
  });

  test("een rekening zonder banknaam kan niet opgezocht worden", () => {
    const { rows } = accountCosts([account({ bank: "" })], catalogue);
    expect(rows[0].cost).toEqual({ kind: "unknown", reason: "no-bank" });
  });

  test("zijn de producten van een bank het WEL eens, dan is het bedrag bekend", () => {
    // Wise: 'geen abonnementen of plannen', twee producten, allebei nul.
    const wiseAccount = entry({
      id: "wise-rekening",
      product: "Wise-rekening",
      issuer: "Wise Europe SA",
      kind: "betaalrekening",
      fee: {
        value: 0,
        conditions: "De pagina zegt expliciet 'geen abonnementen of plannen'.",
        checkedAt: "2026-08-20",
      },
    });
    const wiseEu = entry({
      id: "wise-eu-rekening",
      product: "Wise EU-rekening",
      issuer: "Wise Europe SA",
      kind: "betaalrekening",
      fee: { value: 0, conditions: "Geen abonnementskosten.", checkedAt: "2026-08-21" },
    });
    const { rows, total } = accountCosts(
      [account({ bank: "Wise", name: "Wise" })],
      [wiseAccount, wiseEu],
    );
    const cost = rows[0].cost;
    expect(cost.kind).toBe("known");
    if (cost.kind !== "known") throw new Error("onbereikbaar");
    expect(cost.matchedBy).toBe("provider-consensus");
    expect(cost.amount.perYearCents).toBe(0);
    // De OUDSTE datum van de rijen die het eens zijn: ze zijn het eens over het
    // bedrag, niet over hoe recent iemand gekeken heeft.
    expect(cost.asOf).toBe("2026-08-20");
    expect(total).toEqual({ kind: "complete", perYearCents: 0, accounts: 1 });
  });

  test("één product bij een bank is geen consensus maar gewoon dat ene product", () => {
    const solo = entry({
      id: "knab-prive",
      product: "Knab Privérekening",
      issuer: "Knab (Aegon Bank N.V.)",
      kind: "betaalrekening",
      fee: { value: 6 },
    });
    const { rows } = accountCosts([account({ bank: "Knab", name: "Betaalrekening" })], [solo]);
    expect(rows[0].cost).toEqual({ kind: "unknown", reason: "product-unknown" });
    // Maar het bedrag dat we WEL kennen gaat niet verloren.
    expect(rows[0].candidates).toHaveLength(1);
  });
});

describe("het totaal", () => {
  const catalogue = [ING_GO, ING_MORE, ING_STUDENT, ICS_VISA_WORLD_CARD];

  test("alles bekend: één totaal per jaar", () => {
    const accounts = [
      account({ key: "a", name: "ING Go", bank: "ING" }),
      account({ key: "b", name: "ICS Visa World Card", bank: "ICS", type: "Creditcard" }),
    ];
    expect(accountCosts(accounts, catalogue).total).toEqual({
      kind: "complete",
      perYearCents: 4800 + 4295,
      accounts: 2,
    });
  });

  test("EEN GAT ERIN ZEGT DAT HET EEN GAT HEEFT, en de onbekende telt niet als nul mee", () => {
    const accounts = [
      account({ key: "a", name: "ING Go", bank: "ING" }),
      account({ key: "b", name: "Betaalrekening", bank: "Bank Ergens" }),
    ];
    const total = accountCosts(accounts, catalogue).total;
    expect(total).toEqual({ kind: "incomplete", knownPerYearCents: 4800, known: 1, unknown: 1 });
    // De veldnaam verschilt per variant: een som met gaten kan niet per ongeluk
    // als hét totaal gelezen worden.
    expect(total).not.toHaveProperty("perYearCents");
  });

  test("niets bekend: geen totaal, ook geen nul", () => {
    const { total } = accountCosts([account({ bank: "Bank Ergens" })], catalogue);
    expect(total).toEqual({ kind: "none" });
  });

  test("een spaarrekening staat niet in deze telling", () => {
    const { rows } = accountCosts(
      [account({ name: "Oranje Spaarrekening", bank: "ING" })],
      catalogue,
    );
    expect(rows).toHaveLength(0);
  });
});

describe("waar het loont", () => {
  const catalogue = [ING_GO, ING_MORE, ING_STUDENT, ING_BASISPAKKET, ICS_VISA_WORLD_CARD];

  test("een goedkoper pakket bij dezelfde bank, met het verschil per jaar en de VOORWAARDE erbij", () => {
    const { rows } = accountCosts([account({ name: "ING More", bank: "ING" })], catalogue);
    const alt = rows[0].cheaperAtProvider;
    expect(alt?.fee.productId).toBe("ing-go");
    expect(alt?.savingPerYearCents).toBe(3600);
    // Zonder de voorwaarde zou de lezer het bedrag zonder context krijgen.
    expect(alt?.conditional).toBe(true);
    expect(alt?.fee.conditions).toContain("op 1 naam");
  });

  test("een leeftijdsproduct (ING Student, 18 tot 30 jaar) wordt niet aangeraden", () => {
    // Was: ING Student was het advies voor een ING Go-houder. Zolang we de
    // leeftijd van de lezer niet kennen is dat advies voor de meesten onwaar.
    const { rows } = accountCosts([account({ name: "ING Go", bank: "ING" })], catalogue);
    expect(rows[0].cheaperAtProvider).toBeNull();
  });

  test("een pakket dat je niet meer kunt openen wordt nooit aangeraden", () => {
    // ING BasisPakket (€ 4,85) is duurder dan ING Go, dus hij zou hier sowieso
    // niet komen — omgekeerd wél: een ING More-houder zou er anders heen gestuurd
    // worden terwijl het pakket voor nieuwe klanten niet bestaat.
    const { rows } = accountCosts([account({ name: "ING More", bank: "ING" })], catalogue);
    expect(rows[0].cheaperAtProvider?.fee.productId).toBe("ing-go");
    expect(rows[0].cheaperAtProvider?.fee.productId).not.toBe("ing-basispakket");
    expect(
      accountFees(catalogue).find((f) => f.productId === "ing-basispakket")?.openToNewCustomers,
    ).toBe(false);
  });

  test("een creditcard wordt niet vergeleken met een betaalpakket", () => {
    const acc = account({ name: "ICS Visa World Card", bank: "ICS", type: "Creditcard" });
    const { rows } = accountCosts([acc], catalogue);
    // ING Student is goedkoper dan € 42,95 per jaar, maar het is geen creditcard.
    expect(rows[0].cheaperElsewhere).toBeNull();
    expect(rows[0].cheaperAtProvider).toBeNull();
  });

  test("zonder bekend eigen bedrag geen tip: een besparing tegen een onbekende is een gok", () => {
    const { rows } = accountCosts([account({ name: "NL01INGB0000000001" })], catalogue);
    expect(rows[0].cost.kind).toBe("unknown");
    expect(rows[0].cheaperAtProvider).toBeNull();
    expect(rows[0].cheaperElsewhere).toBeNull();
  });

  test("een andere aanbieder telt apart van dezelfde bank", () => {
    // ING More € 7,00 p/m = € 84 per jaar. Bij ING zelf is een pakket van € 70
    // per jaar € 14 goedkoper, bunq Free scheelt de hele € 84 — dus allebei, elk
    // met hun eigen bedrag (en bunq scheelt € 50 méér dan de eigen bank).
    const ingLite = entry({
      id: "ing-lite",
      product: "ING Lite",
      fee: { value: 70, period: "jaar", conditions: null },
    });
    const { rows } = accountCosts(
      [account({ name: "ING More", bank: "ING" })],
      [ING_MORE, ingLite, BUNQ_FREE],
    );
    expect(rows[0].cheaperAtProvider?.fee.productId).toBe("ing-lite");
    expect(rows[0].cheaperAtProvider?.savingPerYearCents).toBe(1400);
    expect(rows[0].cheaperElsewhere?.fee.productId).toBe("bunq-free");
    expect(rows[0].cheaperElsewhere?.savingPerYearCents).toBe(8400);
  });

  test("van bank wisselen voor hetzelfde bedrag is geen tweede tip", () => {
    // Met een gratis ING-pakket erbij levert de eigen bank net zoveel op als
    // bunq. Twee regels met hetzelfde bedrag lezen als twee adviezen waar er
    // maar één is.
    const ingGratis = entry({
      id: "ing-gratis",
      product: "ING Gratis",
      fee: { value: 0, conditions: null },
    });
    const { rows } = accountCosts(
      [account({ name: "ING More", bank: "ING" })],
      [...catalogue, ingGratis, BUNQ_FREE],
    );
    expect(rows[0].cheaperAtProvider?.savingPerYearCents).toBe(8400);
    expect(rows[0].cheaperElsewhere).toBeNull();
  });

  test("een bedrag dat aan een ANDER product hangt is geen alternatief", () => {
    // "Alleen binnen het ING Max-pakket (€ 44,99 per maand); de kaart zelf kost
    // daarbovenop niets." Als tip zou die nul beloven dat je € 30,60 per jaar
    // bespaart door € 539,88 per jaar te gaan betalen.
    const ingCardMax = entry({
      id: "ing-creditcard-max",
      product: "ING Creditcard Max",
      kind: "creditcard",
      fee: {
        value: 0,
        conditions:
          "Alleen binnen het ING Max-pakket (€ 44,99 per maand); de kaart zelf kost daarbovenop niets.",
      },
    });
    const acc = account({ name: "ICS Visa World Card", bank: "ICS", type: "Creditcard" });
    const { rows } = accountCosts([acc], [ICS_VISA_WORLD_CARD, ingCardMax]);
    expect(accountFees([ingCardMax])[0].pricedOnItsOwn).toBe(false);
    expect(rows[0].cheaperElsewhere).toBeNull();
    // Een kaart die zijn afhankelijkheid in zijn NAAM draagt gaat er ook uit.
    expect(
      accountFees([
        entry({
          id: "x",
          product: "SNS Creditcard bij Studentenrekening",
          kind: "creditcard",
          fee: { value: 27.5, period: "jaar" },
        }),
      ])[0].pricedOnItsOwn,
    ).toBe(false);
  });

  test("een besparing onder een euro per maand is ruis, geen advies", () => {
    // Kleiner dan de prijsverhogingen die twee bronnen zelf al aankondigen
    // (ICS + € 1,55 per 15 september 2026, ANWB + € 1,75 per 1 november 2026).
    const netTeWeinig = entry({
      id: "ics-mastercard-classic",
      product: "ICS Mastercard Classic",
      issuer: "International Card Services B.V.",
      kind: "creditcard",
      fee: { value: 38.95, period: "jaar", conditions: "Geen." },
    });
    const acc = account({ name: "ICS Visa World Card", bank: "ICS", type: "Creditcard" });
    const dichtbij = accountCosts([acc], [ICS_VISA_WORLD_CARD, netTeWeinig]);
    expect(4295 - 3895).toBeLessThan(MIN_SAVING_PER_YEAR_CENTS);
    expect(dichtbij.rows[0].cheaperAtProvider).toBeNull();
  });
});

describe("de co-branded kaarten", () => {
  test("een ABN-kaart die door ICS wordt uitgegeven hoort bij ABN AMRO", () => {
    const abnCard = entry({
      id: "abn-credit-card",
      product: "ABN AMRO Credit Card",
      issuer: "International Card Services B.V.",
      kind: "creditcard",
      fee: { value: 2.55, conditions: "Informatieblad Betaaldiensten Particulieren." },
    });
    const acc = account({ bank: "ABN AMRO", name: "ABN AMRO Credit Card", type: "Creditcard" });
    const cost = accountCosts([acc], [abnCard]).rows[0].cost;
    expect(cost.kind).toBe("known");
    if (cost.kind !== "known") throw new Error("onbereikbaar");
    expect(cost.amount.perYearCents).toBe(3060);
  });

  test("Rabobank noemt zijn pakketten 'Rabo …' en dat is dezelfde bank", () => {
    const raboStandaard = entry({
      id: "rabo-standaard",
      product: "Rabo Standaard",
      issuer: "Coöperatieve Rabobank U.A.",
      kind: "betaalpakket",
      fee: { value: 3.45 },
    });
    // Was Rabo Free (18 tot en met 24 jaar); een leeftijdsproduct wordt niet meer
    // aangeraden, dus hier een verzonnen pakket zonder grens.
    const raboFree = entry({
      id: "rabo-basis",
      product: "Rabo Basis",
      issuer: "Coöperatieve Rabobank U.A.",
      kind: "betaalpakket",
      fee: { value: 0 },
    });
    const { rows } = accountCosts(
      [account({ bank: "Rabobank", name: "Rabo Standaard" })],
      [raboStandaard, raboFree],
    );
    const cost = rows[0].cost;
    expect(cost.kind).toBe("known");
    if (cost.kind !== "known") throw new Error("onbereikbaar");
    expect(cost.amount.cents).toBe(345);
    expect(rows[0].cheaperAtProvider?.fee.productId).toBe("rabo-basis");
  });

  test("'Trading 212' bevat 'ing' en is geen ING-rekening", () => {
    const { rows } = accountCosts(
      [account({ bank: "Trading 212", name: "Trading 212" })],
      [ING_GO, ING_MORE],
    );
    expect(rows[0].cost).toEqual({ kind: "unknown", reason: "provider-unknown" });
  });

  test("'ING Go' slaat niet aan op een rekening die 'ING Gouden' heet", () => {
    const { rows } = accountCosts(
      [account({ bank: "ING", name: "ING Gouden Rekening" })],
      [ING_GO, ING_MORE],
    );
    expect(rows[0].cost.kind).toBe("unknown");
  });
});

describe("hasCostsToShow", () => {
  test("geen enkel bedrag en geen enkel pakket om te tonen: niets renderen", () => {
    const report = accountCosts([account({ bank: "Bank Ergens" })], [ING_GO]);
    expect(hasCostsToShow(report)).toBe(false);
  });

  test("een onbekend pakket met bekende alternatieven is wél iets om te zeggen", () => {
    const report = accountCosts([account({ name: "NL01INGB0000000001" })], [ING_GO, ING_MORE]);
    expect(hasCostsToShow(report)).toBe(true);
  });

  test("een lege catalogus geeft een leeg blok, en dat wordt niet gerenderd", () => {
    expect(hasCostsToShow(accountCosts([account()], []))).toBe(false);
  });
});

/* DE HORIZON, en dit is de stille fout waar de kosten-rangschikking op stond.
 *
 * Een winst van € 14 op een overboeking van € 1.000 is EENMALIG. € 16,99 per
 * maand is TERUGKEREND. Die twee mag je niet van elkaar aftrekken zonder te
 * zeggen over welke periode, anders is 14 − 16,99 een getal dat niets betekent.
 * `feeCostOverMonths` is de plek waar die periode expliciet wordt, en de reden
 * dat hij hier staat en niet bij de aanroeper is dat `FeeAmount` de eenheid
 * draagt: wie de eenheid heeft, hoort de rekensom te hebben.
 */
describe("feeCostOverMonths", () => {
  const amount = (cents: number, period: "maand" | "jaar") => ({
    cents,
    period,
    perYearCents: period === "maand" ? cents * 12 : cents,
    perYearDerived: period === "maand",
  });

  test("een maandprijs loopt door: drie maanden zijn drie nota's", () => {
    expect(feeCostOverMonths(amount(445, "maand"), 3)).toEqual({
      cents: 1335,
      periodsCharged: 3,
      flooredToOnePeriod: false,
    });
  });

  test("EEN JAARPRIJS WORDT NIET DOOR TWAALF GEDEELD voor een kortere periode", () => {
    // American Express Business Gold kost € 270 per jaar. Wie hem opent voor een
    // reis van een maand is € 270 kwijt, niet € 22,50 — dat bedrag staat in geen
    // enkel document en je kunt geen twaalfde jaar kaart kopen. Toen dit wél
    // gedeeld werd, won een jaarkaart van € 270 van een maandkaart van € 25.
    const over = feeCostOverMonths(amount(27000, "jaar"), 1);
    expect(over.cents).toBe(27000);
    expect(over.periodsCharged).toBe(1);
    expect(over.flooredToOnePeriod).toBe(true);
  });

  test("dertien maanden zijn twee jaarnota's, want het tweede jaar wordt gewoon geïnd", () => {
    expect(feeCostOverMonths(amount(27000, "jaar"), 13).cents).toBe(54000);
  });

  test("anderhalve maand zijn twee maandnota's — er wordt naar BOVEN afgerond", () => {
    expect(feeCostOverMonths(amount(445, "maand"), 1.5).periodsCharged).toBe(2);
  });

  test("de ondergrens is één hele periode, ook bij nul, negatief of onzin", () => {
    // Wie een kaart opent voor één reis betaalt minstens één periode. Een horizon
    // van nul zou de kostenpost laten verdampen, en een kostenpost die per ongeluk
    // nul wordt is precies wat hier niet mag.
    for (const months of [0, -4, Number.NaN, Number.POSITIVE_INFINITY]) {
      const over = feeCostOverMonths(amount(445, "maand"), months);
      expect(over.periodsCharged).toBe(1);
      expect(over.cents).toBe(445);
      expect(over.flooredToOnePeriod).toBe(true);
    }
  });

  test("een uitgesproken nul blijft nul over elke horizon — nul keer twaalf is nul", () => {
    // 212 Card en Trade Republic staan letterlijk op € 0 per maand. Dat is een
    // BEKENDE nul en die mag gewoon meedoen in de som.
    expect(feeCostOverMonths(amount(0, "maand"), 24).cents).toBe(0);
  });

  test("FEE_PERIOD_MONTHS is de enige plek waar staat dat een jaar twaalf maanden is", () => {
    expect(FEE_PERIOD_MONTHS).toEqual({ maand: 1, jaar: 12 });
  });
});

/* ═════════ DE PAKKETMATCHER, want de prijs staat vaak op een ANDERE rij ══════
 *
 * De rijen hieronder staan LETTERLIJK zo in docs/catalog/catalog.json, en dat is
 * geen stijlkeuze maar de kern van de zaak: de fout die deze matcher wegneemt zit
 * juist in de MANIER waarop dat bestand een kaart van zijn pakket scheidt. Een
 * verzonnen catalogus met de prijs netjes op de kaartrij zou bewijzen dat de code
 * werkt op een bestand dat niet bestaat.
 *
 * Hij stond privé in travel.ts. Optimalisatie kon er dus niet bij, matchte op
 * gelijk id en miste precies deze paren — waaronder de € 16,90 per maand van N26
 * Metal, die daar als "kosten onbekend" bovenaan de cashbackvergelijking kwam.
 */
describe("productFeesById: de prijs van de kaart staat op de pakketrij", () => {
  const N26_METAL_CARD: AccountFeeEntryLike = {
    id: "n26-metal-betaalpas",
    product: "N26 Metal betaalpas",
    issuer: "N26 Bank AG; metal Mastercard Debit",
    kind: "betaalpas",
    fields: {},
  };
  const N26_METAL_PLAN: AccountFeeEntryLike = {
    id: "n26-metal",
    product: "N26 Metal",
    issuer: "N26 Bank AG",
    kind: "betaalrekening",
    fields: { accountFee: fee({ value: 16.9, period: "maand", conditions: "Membership fee." }) },
  };
  const ING_BETAALPAS: AccountFeeEntryLike = {
    id: "ing-betaalpas",
    product: "ING betaalpas",
    issuer: "ING Bank N.V.",
    kind: "betaalpas",
    fields: {},
  };
  const ING_PAKKET: AccountFeeEntryLike = {
    id: "ing-betaalpakket",
    product: "ING BetaalPakket",
    issuer: "ING Bank N.V.",
    kind: "betaalpakket",
    fields: { accountFee: fee({ value: 6.85 }) },
  };

  test("het echte N26-geval: de kaartrij erft de € 16,90 van de pakketrij", () => {
    const fees = productFeesById([N26_METAL_CARD, N26_METAL_PLAN]);
    const card = fees.get("n26-metal-betaalpas");
    // De EENHEID blijft die van het document. Er een jaarbedrag van maken is een
    // factor twaalf, en dat is precies wat dit bestand bewaakt.
    expect(card?.amount).toMatchObject({ cents: 1690, period: "maand" });
    expect(card?.productId).toBe("n26-metal"); // de rij waar het bedrag vandaan komt
  });

  test("een pakketnaam die alleen de BANK noemt wordt geweigerd", () => {
    // "ING betaalpas" ontdaan van zijn soortwoord is "ING", en dat is geen pakket
    // maar een bank. Zou dat matchen, dan kreeg de generieke ING-betaalpas de
    // € 6,85 van één van de zeven pakketten waarin ING hem verkoopt — een prijs
    // die voor de meeste ING-klanten niet klopt.
    expect(productFeesById([ING_BETAALPAS, ING_PAKKET]).get("ing-betaalpas")).toBeUndefined();
  });

  test("een creditcardbijdrage landt nooit op een betaalpas", () => {
    // Het pakket moet een REKENING zijn. ABN's creditcardbijdrage van € 2,55 hoort
    // bij de creditcard en niet bij de betaalpas van dezelfde bank.
    const CARD_FEE: AccountFeeEntryLike = {
      id: "abn-amro-creditcard",
      product: "ABN AMRO creditcard",
      issuer: "International Card Services B.V.",
      kind: "creditcard",
      fields: { accountFee: fee({ value: 2.55, conditions: "Maandelijkse bijdrage." }) },
    };
    const PAS: AccountFeeEntryLike = {
      id: "abn-amro-betaalpas",
      product: "ABN AMRO betaalpas",
      issuer: "ABN AMRO Bank N.V.",
      kind: "betaalpas",
      fields: {},
    };
    const fees = productFeesById([PAS, CARD_FEE]);
    expect(fees.get("abn-amro-betaalpas")).toBeUndefined();
    expect(fees.get("abn-amro-creditcard")?.amount.cents).toBe(255);
  });

  test("de eigen rij gaat voor de pakketrij", () => {
    // Anders besliste de leesvolgorde de prijs.
    const OWN: AccountFeeEntryLike = {
      ...N26_METAL_CARD,
      fields: { accountFee: fee({ value: 0, conditions: "Uitgesproken nul." }) },
    };
    expect(productFeesById([OWN, N26_METAL_PLAN]).get("n26-metal-betaalpas")?.amount.cents).toBe(0);
  });

  test("twee pakketten met dezelfde naam is geen keuze die wij mogen maken", () => {
    const TWIN: AccountFeeEntryLike = {
      ...N26_METAL_PLAN,
      id: "n26-metal-2",
      fields: { accountFee: fee({ value: 9.9 }) },
    };
    expect(
      productFeesById([N26_METAL_CARD, N26_METAL_PLAN, TWIN]).get("n26-metal-betaalpas"),
    ).toBeUndefined();
  });

  test("een spaarrekening vindt hier niets, en dat hoort zo", () => {
    // "ING Oranje Spaarrekening" is geen "<bank> betaalpas" of "<bank> creditcard",
    // dus splitProductName weigert hem. De koppeling "voor deze rente heb je eerst
    // een betaalpakket nodig" staat in de catalogus alleen in proza, en die zin
    // machinaal tot een prijs promoveren zou een bedrag verzinnen.
    const SPAAR: AccountFeeEntryLike = {
      id: "ing-oranje-spaarrekening",
      product: "ING Oranje Spaarrekening",
      issuer: "ING Bank N.V.",
      kind: "spaarrekening",
      fields: {},
    };
    expect(productFeesById([SPAAR, ING_PAKKET]).get("ing-oranje-spaarrekening")).toBeUndefined();
  });
});

test("accountNamesProduct: op hele woorden, en minstens twee", () => {
  // Geëxporteerd voor de rentelane, die moet weten of de rekening waar het advies
  // heen wijst er al één van hem is. Eén woord is te weinig — "Go" en "Max" komen
  // los in een rekeningnaam voor — en "ING Go" mag niet aanslaan op "ING Gouden".
  const [ingGo] = accountFees([entry()]);
  expect(accountNamesProduct(account({ bank: "ING", name: "ING Go" }), ingGo)).toBe(true);
  expect(accountNamesProduct(account({ bank: "ING", name: "Betaalrekening" }), ingGo)).toBe(false);
});

describe("een kaart die de gebruiker zelf heeft benoemd (statedCardId)", () => {
  const amex = (id: string, product: string, value: number) =>
    entry({
      id,
      product,
      issuer: "American Express",
      kind: "creditcard",
      fee: { value, period: "jaar", conditions: null },
    });
  const BLUE = amex("american-express-blue-card", "American Express Blue Card", 0);
  const GOLD = amex("american-express-gold-card", "American Express Gold Card", 240);
  const cc = (over: Partial<Account> = {}): Account =>
    account({
      key: "AMEX-33333",
      name: "AMEX-33333",
      bank: "American Express",
      type: "Creditcard",
      ...over,
    });

  test("een benoemde kaart krijgt de kosten van die kaart, ook als de naam niets zegt", () => {
    const { rows } = accountCosts(
      [cc({ statedCardId: "american-express-gold-card" })],
      [BLUE, GOLD],
    );
    expect(rows[0]!.cost).toMatchObject({
      kind: "known",
      matchedBy: "product-name",
      amount: { perYearCents: 24000 },
    });
  });

  test("een onbenoemde kaart van dezelfde bank blijft onbekend: welk product valt niet af te leiden", () => {
    const { rows } = accountCosts([cc()], [BLUE, GOLD]);
    expect(rows[0]!.cost).toEqual({ kind: "unknown", reason: "product-unknown" });
  });

  test("'other' wordt nooit als catalogus-id opgezocht", () => {
    const { rows } = accountCosts([cc({ statedCardId: "other" })], [BLUE, GOLD]);
    expect(rows[0]!.cost).toEqual({ kind: "unknown", reason: "product-unknown" });
  });

  test("een benoemde kaart zonder prijsrij is onbekend, ook als de naam een ander product raakt en de zusters het eens zijn", () => {
    const SILVER = amex("american-express-silver-card", "American Express Silver Card", 60);
    const PLAT = amex("american-express-platinum-card", "American Express Platinum Card", 60);
    const NOFEE: AccountFeeEntryLike = {
      id: "american-express-green-card",
      product: "American Express Green Card",
      issuer: "American Express",
      kind: "creditcard",
      fields: {},
    };
    const report = accountCosts(
      [cc({ name: "American Express Silver Card", statedCardId: "american-express-green-card" })],
      [SILVER, PLAT, NOFEE],
    );
    expect(report.rows[0]!.cost).toEqual({ kind: "unknown", reason: "stated-card-unknown" });
    expect(report.total).toEqual({ kind: "none" });
  });

  test("een benoemde kaart zonder prijsrij naast een bekende rekening: totaal onvolledig", () => {
    const NOFEE: AccountFeeEntryLike = {
      id: "american-express-green-card",
      product: "American Express Green Card",
      issuer: "American Express",
      kind: "creditcard",
      fields: {},
    };
    const report = accountCosts(
      [
        cc({ statedCardId: "american-express-green-card" }),
        account({ key: "ing-go", name: "ING Go" }),
      ],
      [NOFEE, ING_GO],
    );
    expect(report.total).toMatchObject({ kind: "incomplete", known: 1, unknown: 1 });
  });

  test("een benoemde id van een rij uit een andere groep telt niet als kaartprijs", () => {
    const { rows } = accountCosts([cc({ statedCardId: "ing-go" })], [BLUE, GOLD, ING_GO]);
    expect(rows[0]!.cost).toEqual({ kind: "unknown", reason: "stated-card-unknown" });
  });

  test("'geen creditcard' op een betaalrekening haalt de kostenrij niet weg", () => {
    const { rows } = accountCosts(
      [account({ name: "ING Go", statedCardId: "not-credit" })],
      [ING_GO],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.cost.kind).toBe("known");
  });

  test("een rekening die 'geen creditcard' is, staat niet als kaart met onbekende kosten in de lijst", () => {
    const report = accountCosts([cc({ statedCardId: "not-credit" })], [BLUE, GOLD]);
    expect(report.rows).toEqual([]);
    expect(report.total).toEqual({ kind: "none" });
  });
});

/* DE LIDMAATSCHAPSRIJ IS GEEN BANKPRODUCT. `anwb-lidmaatschap` draagt een
 * accountFee (de kaartrekening leest die als pakketprijs), maar mag in geen enkele
 * lijst van rekeningen, pakketten of passen staan die een gebruiker te zien krijgt.
 * Die lijsten kiezen op soort (betaalrekening/betaalpakket, creditcard, betaalpas);
 * de soort `lidmaatschap` valt daar buiten. */
describe("het ANWB-lidmaatschap in de echte catalogus", () => {
  const entries = (catalog as unknown as { entries: AccountFeeEntryLike[] }).entries;
  const ID = "anwb-lidmaatschap";

  test("de rij is geen bankproduct en valt in groep overig", () => {
    const row = entries.find((e) => e.id === ID)!;
    expect(row.kind).toBe("lidmaatschap");
    expect(accountFees(entries).find((f) => f.productId === ID)?.group).toBe("overig");
  });

  test.each(["Betaalrekening", "Creditcard"] as const)(
    "geen %s bij ANWB of een andere bank krijgt het lidmaatschap als kandidaat of besparing",
    (type) => {
      for (const bank of ["ANWB", "ING", "Rabobank", "ICS"]) {
        const report = accountCosts([account({ type, bank, name: `${bank} ${type}` })], entries);
        for (const row of report.rows) {
          expect(row.candidates.map((f) => f.productId)).not.toContain(ID);
          expect(row.cheaperAtProvider?.fee.productId).not.toBe(ID);
          expect(row.cheaperElsewhere?.fee.productId).not.toBe(ID);
        }
      }
    },
  );
});

describe("de ANWB-kaarten dragen het lidmaatschap in hun voorwaarden", () => {
  const entries = (catalog as unknown as { entries: AccountFeeEntryLike[] }).entries;
  const IDS = ["anwb-visa-classic-card", "anwb-visa-silver-card", "anwb-visa-gold-card"];

  test.each(IDS)("%s is niet op zichzelf geprijsd en geeft geen kaal bedrag als kosten", (id) => {
    const fee = accountFees(entries).find((f) => f.productId === id)!;
    expect(fee.pricedOnItsOwn).toBe(false);
    expect(holdingCostOfProduct(fee)).toEqual({ kind: "unknown", reason: "needs-another-product" });
    expect(holdingCostOfProduct(productFeesById(entries).get(id))).toMatchObject({
      kind: "unknown",
    });
  });

  test("de ANWB-kaarten komen niet in de poel van goedkopere alternatieven", () => {
    for (const bank of ["ING", "Rabobank", "ICS"]) {
      const report = accountCosts(
        [account({ type: "Creditcard", bank, name: `${bank} creditcard` })],
        entries,
      );
      for (const row of report.rows) {
        expect(IDS).not.toContain(row.cheaperAtProvider?.fee.productId);
        expect(IDS).not.toContain(row.cheaperElsewhere?.fee.productId);
      }
    }
  });
});

describe("van bank wisselen: drempel en wie er in aanmerking komt", () => {
  const yearly = (value: number) => ({ value, period: "jaar", conditions: null });
  const current = (value: number) => entry({ id: "ing-go", product: "ING Go", fee: yearly(value) });
  const other = (id: string, product: string, issuer: string, value: number, extra = {}) =>
    entry({ id, product, issuer, kind: "betaalpakket", fee: { ...yearly(value), ...extra } });
  const run = (catalogue: AccountFeeEntryLike[]) =>
    accountCosts([account({ name: "ING Go", bank: "ING" })], catalogue).rows[0];

  test("elsewhere below EUR 50 is not advised", () => {
    const row = run([current(60), other("xbank-basis", "Xbank Basis", "Xbank N.V.", 20)]);
    expect(row.cheaperElsewhere).toBeNull();
  });

  test("elsewhere from EUR 50 is advised", () => {
    const row = run([current(80), other("xbank-basis", "Xbank Basis", "Xbank N.V.", 0)]);
    expect(row.cheaperElsewhere?.savingPerYearCents).toBe(8000);
  });

  test("elsewhere needs EUR 50 more than the same-bank step", () => {
    const row = run([
      current(80),
      entry({ id: "ing-lite", product: "ING Lite", fee: yearly(40) }),
      other("xbank-basis", "Xbank Basis", "Xbank N.V.", 25),
    ]);
    expect(row.cheaperAtProvider?.savingPerYearCents).toBe(4000);
    expect(row.cheaperElsewhere).toBeNull();
  });

  test("student and youth products are never advised", () => {
    const row = run([
      current(80),
      other("xbank-student", "Xbank Studentenrekening", "Xbank N.V.", 0),
      other("ybank-jong", "Ybank Basis", "Ybank N.V.", 0, {
        conditions: "Alleen voor jongeren van 18 tot 25 jaar.",
      }),
      other("zbank-basis", "Zbank Basis", "Zbank N.V.", 10),
    ]);
    expect(row.cheaperElsewhere?.fee.productId).toBe("zbank-basis");
    expect(row.cheaperElsewhere?.savingPerYearCents).toBe(7000);
  });

  test("en/of products are never advised", () => {
    const row = run([
      current(80),
      other("xbank-samen", "Xbank Rekening (en/of rekening)", "Xbank N.V.", 0),
    ]);
    expect(row.cheaperElsewhere).toBeNull();
  });

  test("the EUR 50 switch threshold is exact", () => {
    const ok = run([current(80), other("xbank-basis", "Xbank Basis", "Xbank N.V.", 30)]);
    expect(ok.cheaperElsewhere?.savingPerYearCents).toBe(5000);
    const no = run([current(80), other("xbank-basis", "Xbank Basis", "Xbank N.V.", 30.01)]);
    expect(no.cheaperElsewhere).toBeNull();
  });

  test("the margin over the same-bank step is exact", () => {
    const same = entry({ id: "ing-lite", product: "ING Lite", fee: yearly(60) });
    // same-bank saving 4000; elsewhere 9000 = 4000 + 5000 is advised, 8999 is not
    const ok = run([current(100), same, other("xbank-basis", "Xbank Basis", "Xbank N.V.", 10)]);
    expect(ok.cheaperAtProvider?.savingPerYearCents).toBe(4000);
    expect(ok.cheaperElsewhere?.savingPerYearCents).toBe(9000);
    const no = run([current(100), same, other("xbank-basis", "Xbank Basis", "Xbank N.V.", 10.01)]);
    expect(no.cheaperElsewhere).toBeNull();
  });

  test("age bands with 'tot en met', joint accounts and foreign-currency side accounts are never advised", () => {
    const row = run([
      current(80),
      other("a", "Xbank Free", "Xbank N.V.", 0, {
        conditions: "Bedoeld voor rekeninghouders van 18 tot en met 24 jaar.",
      }),
      other("b", "Ybank Gezamenlijke rekening", "Ybank N.V.", 0),
      other("c", "Zbank Vreemde valutarekening", "Zbank N.V.", 0),
    ]);
    expect(row.cheaperElsewhere).toBeNull();
    expect(row.cheaperAtProvider).toBeNull();
  });

  test("business products and statutory basic accounts are never advised to a private holder", () => {
    const biz = entry({
      id: "xbank-business",
      product: "Xbank Business",
      issuer: "Xbank N.V.",
      kind: "betaalpakket",
      fee: yearly(0),
    });
    const row = run([
      current(80),
      { ...biz, scope: "business" },
      other("ybank-basis", "Ybank Basisbankrekening", "Ybank N.V.", 0),
      other("zbank-eu", "Zbank EU Betaalrekening", "Zbank N.V.", 0),
      other("wbank-oud", "Wbank Pakket", "Wbank N.V.", 0, {
        conditions: "Ouder pakket uit de tarievenlijst.",
      }),
    ]);
    expect(row.cheaperElsewhere).toBeNull();
    expect(row.cheaperAtProvider).toBeNull();
    // De zakelijke prijs blijft wel uitleesbaar.
    expect(accountFees([{ ...biz, scope: "business" }])[0].business).toBe(true);
  });

  test("a held vreemde-valuta account gets no cheaper option", () => {
    const vv = other("ing-vreemde-valuta", "ING Vreemde Valuta Rekening", "ING Bank N.V.", 120);
    const rows = accountCosts(
      [account({ name: "ING Vreemde Valuta Rekening", bank: "ING" })],
      [
        vv,
        other("xbank-free", "Xbank Free", "Xbank N.V.", 0),
        other("ing-basis", "ING Basis", "ING Bank N.V.", 10),
      ],
    ).rows;
    expect(rows[0].cost.kind).toBe("known");
    expect(rows[0].cheaperAtProvider).toBeNull();
    expect(rows[0].cheaperElsewhere).toBeNull();
  });

  test("a held business product gets no cheaper option", () => {
    const biz = {
      ...other("ing-zakelijk", "ING Zakelijk Plus", "ING Bank N.V.", 240),
      scope: "business",
    };
    const rows = accountCosts(
      [account({ name: "ING Zakelijk Plus", bank: "ING" })],
      [biz, other("xbank-free", "Xbank Free", "Xbank N.V.", 0)],
    ).rows;
    expect(rows[0].cost.kind).toBe("known");
    expect(rows[0].cheaperAtProvider).toBeNull();
    expect(rows[0].cheaperElsewhere).toBeNull();
  });

  test("a neobank is a full candidate", () => {
    const row = run([current(80), other("bunq-free", "bunq Free", "bunq B.V.", 0)]);
    expect(row.cheaperElsewhere?.fee.productId).toBe("bunq-free");
  });

  test("openToAnyAdult flags the limit in product name or conditions", () => {
    const flags = Object.fromEntries(
      accountFees([
        other("a", "Xbank Studentenrekening", "Xbank N.V.", 0),
        other("b", "Xbank Basis", "Xbank N.V.", 0, { conditions: "Van 18 t/m 24 jaar." }),
        other("c", "Xbank Plus", "Xbank N.V.", 0, { conditions: "Vanaf 26 jaar." }),
      ]).map((f) => [f.productId, f.openToAnyAdult]),
    );
    expect(flags).toEqual({ a: false, b: false, c: true });
  });
});

test("switch threshold and accountGroup are exported", () => {
  expect(MIN_SWITCH_BANK_SAVING_PER_YEAR_CENTS).toBe(5000);
  expect(accountGroup(account({ name: "ING Go" }))).toBe("betaalrekening");
});
