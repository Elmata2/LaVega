import { expect, test } from "vitest";
import { CONSENT_TEXT_EN, CONSENT_TEXT_NL, CONSENT_VERSION } from "./instinctConsent.js";

/* The server stamps the consent version and the policy repeats the sentence; the screen
 * shows the web copy. The two must not drift, so this test loads the web copy module by
 * path (the web package is not a dependency of the server). */
const WEB_COPY = new URL("../../web/src/copy/instinct.ts", import.meta.url).pathname;

test("the consent sentence on the screen is the one the server stamps, in both languages", async () => {
  const { instinctCopy } = (await import(/* @vite-ignore */ WEB_COPY)) as {
    instinctCopy: Record<"nl" | "en", { consent: string; whatsappAiConsent: string }>;
  };
  expect(instinctCopy.nl.consent).toBe(CONSENT_TEXT_NL);
  expect(instinctCopy.en.consent).toBe(CONSENT_TEXT_EN);
});

test("the consent sentences and version are the ones the owner agreed to", () => {
  expect(CONSENT_VERSION).toBe("2026-12-v6");
  expect(CONSENT_TEXT_NL).toBe(
    "LaVega leest elke ochtend je transacties en saldi van de laatste 90 dagen bij je bank, zonder dat jij erbij bent, om hoogstens één melding per dag te maken. Die transacties en saldi bewaren we niet. Koppel je WhatsApp en stel je daar een vraag, dan leest LaVega op dat moment ook je transacties en saldi, hoogstens 3 keer per dag. Je vragen, de recente berichten van dat gesprek (hoogstens 24 uur terug) en de gegevens die nodig zijn voor het antwoord, zoals bedragen, saldi, datums, categorieën, abonnementen, namen van banken en de namen van winkels, van personen en bedrijven die je betaalt of van wie je geld krijgt, en van je rekeningen, gaan naar Mistral (EU), dat het antwoord schrijft. Rekeningnummers uit je bankgegevens sturen we niet mee. Typ je zelf persoonlijke informatie die ons filter niet herkent, dan gaat die ook naar Mistral. Wel bewaren we je instellingen en wat je browser ons doorgeeft: een kopie van je categorieregels, naderende deadlines en onleesbaar gemaakte codes van je zakelijke rekeningen, om zakelijk en privégeld uit elkaar te houden. Ook bewaren we de meldingen zelf, 90 dagen. Een melding kan de naam van een tegenpartij, een bedrag en een datum noemen en komt via de kanalen die jij kiest: in LaVega, per e-mail, via WhatsApp of als pushmelding. Een pushmelding en het dagelijkse WhatsApp-bericht zeggen alleen dat er een bericht is; de inhoud lees je in LaVega of in je e-mail. Je kunt dit op elk moment uitzetten; dan verwijderen we alles wat de dagelijkse melding bewaart. Je bankkoppeling blijft staan. Meer staat in het privacybeleid.",
  );
  expect(CONSENT_TEXT_EN).toBe(
    "Each morning LaVega reads your transactions and balances from the last 90 days at your bank, without you being there, to make at most one message a day. We do not store those transactions and balances. If you link WhatsApp and ask a question there, LaVega also reads your transactions and balances at that moment, at most 3 times a day. Your questions, the recent messages of that conversation (at most 24 hours back) and the data needed for the answer, such as amounts, balances, dates, categories, subscriptions, bank names and the names of shops, of people and companies you pay or receive money from, and of your accounts, go to Mistral (EU), which writes the answer. We do not send account numbers from your bank data. If you type personal information our filter does not recognise, that also goes to Mistral. We do store your settings and what your browser passes to us: a copy of your category rules, upcoming deadlines and scrambled codes of your business accounts, used to keep business and personal money apart. We also store the messages themselves, for 90 days. A message can name a counterparty, an amount and a date and arrives through the channels you choose: in LaVega, by email, via WhatsApp or as a push notification. A push notification and the daily WhatsApp message only say there is a message; you read the content in LaVega or in your email. You can turn this off at any time; we then delete everything the daily message stores. Your bank link stays. More is in the privacy policy.",
  );
});

test("the WhatsApp tick line says what is read and sent, and the consent text holds it in full", async () => {
  const { instinctCopy } = (await import(/* @vite-ignore */ WEB_COPY)) as {
    instinctCopy: Record<"nl" | "en", { whatsappAiConsent: string }>;
  };
  expect(instinctCopy.nl.whatsappAiConsent).toBe(
    "Koppel je WhatsApp en stel je daar een vraag, dan leest LaVega op dat moment ook je transacties en saldi, hoogstens 3 keer per dag. Je vragen, de recente berichten van dat gesprek (hoogstens 24 uur terug) en de gegevens die nodig zijn voor het antwoord, zoals bedragen, saldi, datums, categorieën, abonnementen, namen van banken en de namen van winkels, van personen en bedrijven die je betaalt of van wie je geld krijgt, en van je rekeningen, gaan naar Mistral (EU), dat het antwoord schrijft. Rekeningnummers uit je bankgegevens sturen we niet mee. Typ je zelf persoonlijke informatie die ons filter niet herkent, dan gaat die ook naar Mistral.",
  );
  expect(instinctCopy.en.whatsappAiConsent).toBe(
    "If you link WhatsApp and ask a question there, LaVega also reads your transactions and balances at that moment, at most 3 times a day. Your questions, the recent messages of that conversation (at most 24 hours back) and the data needed for the answer, such as amounts, balances, dates, categories, subscriptions, bank names and the names of shops, of people and companies you pay or receive money from, and of your accounts, go to Mistral (EU), which writes the answer. We do not send account numbers from your bank data. If you type personal information our filter does not recognise, that also goes to Mistral.",
  );
  // A user who linked under an older text accepts only the general sentence again.
  expect(CONSENT_TEXT_NL).toContain(instinctCopy.nl.whatsappAiConsent);
  expect(CONSENT_TEXT_EN).toContain(instinctCopy.en.whatsappAiConsent);
});
