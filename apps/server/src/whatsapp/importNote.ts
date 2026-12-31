import { WHATSAPP_COPY } from "./copy.js";

/** For the balances result: imported files live in the browser only, never here. */
export const IMPORTED_NOT_INCLUDED =
  "Imported files (for example American Express) are not in these balances or totals. Always say so.";

const MENTIONED = /import|american express|amex|bestand/i;

/** A balance answer with the sentence about imported files, when the model left it out. */
export function withImportNote(text: string, locale: "nl" | "en"): string {
  return MENTIONED.test(text) ? text : `${text}\n${WHATSAPP_COPY[locale].importedNotIncluded}`;
}
