import { amsterdamDay } from "@lavega/core";

/* User-facing WhatsApp copy, NL and EN. */
export const WHATSAPP_COPY = {
  nl: {
    dailyNotice: "Je hebt een nieuwe melding.",
    linked: "Gekoppeld. Ik stuur je voortaan hier je dagelijkse bericht.",
    help: "Ik kan vragen beantwoorden over je uitgaven, aankomende afschrijvingen en je grootste uitgavencategorieën van de laatste 90 dagen. Probeer bijvoorbeeld: Wat gaf ik gisteren uit?",
    fetchExhausted: "Ik kan nu niet bij je bank, probeer het morgen of open de app.",
    noBank:
      "Ik kan je bankgegevens nu niet lezen. Open de app om je bank opnieuw te koppelen of te controleren.",
    budgetRefused: "Ik kan nu even niet antwoorden. Probeer het later opnieuw of open de app.",
    failed: "Er ging iets mis. Probeer het later opnieuw of open de app.",
    cancelUnavailable: "Annuleren is nog niet beschikbaar.",
    adviceRefusal:
      "Ik geef geen financieel advies. Ik kan je wel laten zien wat je uitgeeft, wat er op je rekeningen staat en welke abonnementen lopen.",
    importedNotIncluded: "Geïmporteerde bestanden (zoals American Express) zijn niet meegeteld.",
    aiConsentNeeded:
      "Je hebt geen toestemming gegeven om vragen via WhatsApp naar Mistral (EU) te sturen. Koppel WhatsApp opnieuw in de app en geef die toestemming.",
    consentOutdated:
      "Open LaVega en bevestig de nieuwe toestemming bij Meldingen. Daarna kan ik je vraag beantwoorden.",
    linkExpired:
      "Je WhatsApp-koppeling is verlopen omdat je 90 dagen niets stuurde. Koppel opnieuw in Meldingen.",
  },
  en: {
    dailyNotice: "You have a new message.",
    linked: "Linked. From now on I will send your daily message here.",
    help: "I can answer questions about your spending, upcoming charges and your biggest spending categories over the last 90 days. For example: What did I spend yesterday?",
    fetchExhausted: "I cannot reach your bank right now, try again tomorrow or open the app.",
    noBank: "I cannot read your bank data right now. Open the app to reconnect or check your bank.",
    budgetRefused: "I cannot answer right now. Try again later or open the app.",
    failed: "Something went wrong. Try again later or open the app.",
    cancelUnavailable: "Cancelling is not available yet.",
    adviceRefusal:
      "I do not give financial advice. I can show you what you spend, what is in your accounts and which subscriptions are running.",
    importedNotIncluded: "Imported files (for example American Express) are not included.",
    aiConsentNeeded:
      "You have not agreed to send questions asked over WhatsApp to Mistral (EU). Link WhatsApp again in the app and give that consent.",
    consentOutdated:
      "Open LaVega and confirm the updated consent under Alerts. After that I can answer your question.",
    linkExpired:
      "Your WhatsApp link expired because you sent nothing for 90 days. Link again in Alerts.",
  },
} as const;

const clock = new Intl.DateTimeFormat("nl-NL", {
  timeZone: "Europe/Amsterdam",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** The line under an answer from data that is not fresh. A copy is at most 24 hours old, so the
 *  day is today or yesterday in Amsterdam. */
export function dataTimeLine(readAt: number, now: number, locale: "nl" | "en"): string {
  const today = amsterdamDay(new Date(readAt)) === amsterdamDay(new Date(now));
  const time = clock.format(readAt);
  return locale === "nl"
    ? `Bankgegevens van ${today ? "vandaag" : "gisteren"} om ${time}.`
    : `Bank data from ${today ? "today" : "yesterday"} at ${time}.`;
}

const DATA_TIME_LINE =
  /\n?^(?:Bankgegevens van (?:vandaag|gisteren) om|Bank data from (?:today|yesterday) at) \d\d:\d\d\.$/gm;

/** An earlier answer without that line, so the model never repeats an old time. */
export const withoutDataTime = (answer: string): string => answer.replace(DATA_TIME_LINE, "");
