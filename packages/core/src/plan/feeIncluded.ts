/** A debit card whose bank states, in its own document, that the card is part of the
 *  current account's package price. The card has no price of its own: the package price is
 *  an account cost (the package's catalogue row), never a card cost. Only ids with a quote
 *  from the bank's own document are here; a bank that does not say it is not guessed. */
export type FeeIncluded = {
  sourceUrl: string;
  sourceDate: string;
  quote: string;
};

export const FEE_INCLUDED_IN_PACKAGE: Readonly<Record<string, FeeIncluded>> = {
  "ing-betaalpas": {
    sourceUrl:
      "https://assets.ing.com/m/21a7a55ed70382ab/original/ING_Kostenoverzicht-betaalproducten-particulieren_2023.pdf",
    sourceDate: "15 juni 2026",
    quote: "Betaalrekening op 1 naam (incl. fysieke Betaalpas)",
  },
  "rabobank-betaalpas": {
    sourceUrl:
      "https://media.rabobank.com/asset/34bbb881-8b03-425c-a2bd-3d6cafbb1d06/Informatiedocument-betreffende-de-vergoedingen-Rabo-Standaard.pdf",
    sourceDate: "1 juli 2026",
    quote:
      "Met inbegrip van een dienstenpakket dat bestaat uit: [...] 1 Betaalpas [Rabo WereldPas]",
  },
  "sns-betaalpas": {
    sourceUrl: "https://www.snsbank.nl/downloads/tarievenwijzer-betalen.html",
    sourceDate: "1 februari 2026",
    quote: "SNS Basis € 4,00 | 1 betaalpas",
  },
  "asn-betaalpas": {
    sourceUrl: "https://www.asnbank.nl/downloads/tarievenwijzer-1.html",
    sourceDate: "1 juli 2026",
    quote:
      "Aanhouden van de betaalrekening € 4,00 per rekening per kalendermaand. Dit is inclusief één betaalpas.",
  },
  "regiobank-betaalpas": {
    sourceUrl: "https://www.regiobank.nl/downloads/tarievenwijzer-betalen-1.html",
    sourceDate: "1 februari 2026",
    quote:
      "Aanhouden van de betaalrekening, inclusief Mijn RegioBank & RegioBank app, een betaalpas en aankoopverzekering",
  },
  "knab-betaalpas": {
    sourceUrl:
      "https://assets-eu-01.kc-usercontent.com/35355cb5-f8a5-0105-c237-9bab7d11ff84/3ec88fbd-4326-4bf3-be18-ed80334ade03/20251001%20Informatiedocument%20Knab%20Betaalrekening.pdf",
    sourceDate: "1 oktober 2025",
    quote:
      "Aanhouden van de betaalrekening | Met inbegrip van een dienstenpakket dat bestaat uit: [...] Aanbieden van een betaalpas",
  },
  "triodos-betaalpas": {
    sourceUrl:
      "https://www.triodos.nl/downloads/informatiedocument-vergoedingen-betaalrekening?id=1c5f1621483d",
    sourceDate: "mei 2026",
    quote:
      "Aanhouden van de betaalrekening [Triodos Internet Betaalrekening] | Met een dienstenpakket dat bestaat uit: Een betaalpas [Triodos Betaalpas]",
  },
};

export const feeIncludedIn = (cardId: string): FeeIncluded | null =>
  FEE_INCLUDED_IN_PACKAGE[cardId] ?? null;
