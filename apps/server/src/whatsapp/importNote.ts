import { WHATSAPP_COPY } from "./copy.js";

const MENTIONED = /import|american express|amex|bestand/i;

/** A balance answer with the sentence about imported files, when the model left it out. */
export function withImportNote(text: string, locale: "nl" | "en"): string {
  return MENTIONED.test(text) ? text : `${text}\n${WHATSAPP_COPY[locale].importedNotIncluded}`;
}
