import { expect, test } from "vitest";
import { CONSENT_TEXT_EN, CONSENT_TEXT_NL, CONSENT_VERSION } from "./instinctConsent.js";

/* The server stamps the consent version and the policy repeats the blocks; the screen
 * shows the web copy. The two must not drift, so this test loads the web copy module by
 * path (the web package is not a dependency of the server). */
const WEB_COPY = new URL("../../web/src/copy/instinct.ts", import.meta.url).pathname;

type Copy = {
  consent: unknown;
  whatsappAiConsent: string;
  whatsappAiConsentAbove: string;
  whatsappAiConsentHere: string;
};
const webCopy = async () =>
  ((await import(/* @vite-ignore */ WEB_COPY)) as { instinctCopy: Record<"nl" | "en", Copy> })
    .instinctCopy;

test("the consent blocks on the screen are the ones the server stamps, in both languages", async () => {
  const copy = await webCopy();
  expect(copy.nl.consent).toEqual(CONSENT_TEXT_NL);
  expect(copy.en.consent).toEqual(CONSENT_TEXT_EN);
});

test("the consent blocks and version are the ones the owner agreed to", () => {
  expect(CONSENT_VERSION).toBe("2027-01-v8");
  expect(CONSENT_TEXT_NL).toEqual([
    {
      heading: "Elke dag",
      items: [
        "LaVega leest je transacties en saldi van de laatste 90 dagen bij je bank, zonder dat jij erbij bent, hoogstens 4 keer per dag. Je krijgt hoogstens één melding per dag.",
        "In een melding kan een naam, een bedrag of een datum staan. Push en het dagelijkse WhatsApp-bericht zeggen alleen dat er een bericht is.",
      ],
    },
    {
      heading: "Vragen via WhatsApp",
      items: [
        "Gebruik je WhatsApp, dan bewaren we de laatste lezing versleuteld, hoogstens 24 uur, om je vragen te beantwoorden. Anders bewaren we die gegevens niet.",
        "Je vraag, de berichten van de laatste 24 uur en de gegevens voor het antwoord gaan naar Mistral (EU): bedragen, saldi, datums, categorieën, abonnementen en namen van banken, rekeningen, winkels en mensen of bedrijven met wie je betalingen hebt.",
        "Rekeningnummers uit je bankgegevens sturen we niet mee. Wat je zelf typt, kan wel meegaan.",
      ],
    },
    {
      heading: "Wat LaVega onthoudt",
      items: [
        "LaVega onthoudt zelf wat je op WhatsApp vertelt over je voorkeuren, doelen en situatie. Versleuteld, en het gaat met je vragen mee naar Mistral.",
        "Je ziet en wist het in Meldingen, of stuur 'vergeet ...'. Je berichten zelf blijven hoogstens 90 dagen staan.",
        "Deel geen gevoelige informatie, zoals over je gezondheid, en geen namen van anderen. LaVega hoort die niet te onthouden, maar dat is niet gegarandeerd.",
      ],
    },
    {
      heading: "Bewaren en stoppen",
      items: [
        "We bewaren je instellingen, je meldingen (90 dagen) en wat je browser doorgeeft: categorieregels, deadlines en onleesbare codes van je zakelijke rekeningen.",
        "Zet je dit uit, dan wissen we dat allemaal, ook wat LaVega onthoudt. Alleen WhatsApp ontkoppelen wist je herinneringen niet.",
        "Zonder akkoord krijg je geen melding en geen antwoorden via WhatsApp.",
      ],
    },
  ]);
  expect(CONSENT_TEXT_EN).toEqual([
    {
      heading: "Every day",
      items: [
        "LaVega reads your transactions and balances of the last 90 days at your bank, without you being there, at most 4 times a day. You get at most one message a day.",
        "A message can contain a name, an amount or a date. Push and the daily WhatsApp message only say that there is a message.",
      ],
    },
    {
      heading: "Questions on WhatsApp",
      items: [
        "If you use WhatsApp, we keep the last read encrypted, for at most 24 hours, to answer your questions. Otherwise we do not keep that data.",
        "Your question, the messages of the last 24 hours and the data for the answer go to Mistral (EU): amounts, balances, dates, categories, subscriptions and names of banks, accounts, shops and people or companies you have payments with.",
        "We do not send account numbers from your bank data. What you type yourself can be included.",
      ],
    },
    {
      heading: "What LaVega remembers",
      items: [
        "LaVega saves by itself what you tell it on WhatsApp about your preferences, goals and situation. Encrypted, and it goes to Mistral with your questions.",
        "You see and delete it in Alerts, or send 'forget ...'. Your messages themselves stay for at most 90 days.",
        "Do not share sensitive information, such as about your health, or names of others. LaVega should not save those, but that is not guaranteed.",
      ],
    },
    {
      heading: "Storing and stopping",
      items: [
        "We store your settings, the daily messages (90 days) and what your browser passes on: category rules, deadlines and unreadable codes of your business accounts.",
        "When you turn this off, we delete all of that, also what LaVega remembers. Only unlinking WhatsApp does not delete your memories.",
        "Without your consent there is no daily message and there are no answers on WhatsApp.",
      ],
    },
  ]);
});

test("the WhatsApp tick line is short and points at the blocks", async () => {
  const copy = await webCopy();
  expect(copy.nl.whatsappAiConsent).toBe(
    "Mijn WhatsApp-vragen en de gegevens voor het antwoord gaan naar Mistral (EU), en LaVega onthoudt wat ik daar over mezelf vertel",
  );
  expect(copy.en.whatsappAiConsent).toBe(
    "My WhatsApp questions and the data for the answer go to Mistral (EU), and LaVega remembers what I tell it about myself there",
  );
  expect([copy.nl.whatsappAiConsentAbove, copy.nl.whatsappAiConsentHere]).toEqual([
    "zoals hierboven staat",
    "zoals hier staat",
  ]);
  expect([copy.en.whatsappAiConsentAbove, copy.en.whatsappAiConsentHere]).toEqual([
    "as described above",
    "as described here",
  ]);
});
