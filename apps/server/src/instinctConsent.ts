/* The consent the user gives when they turn the daily message on. Changing the
 * text below, or what the agent does with the data, bumps the version, so an
 * earlier consent never stands for a different promise. The web copy
 * (apps/web/src/copy/instinct.ts) carries the same blocks for the screen. */
export const CONSENT_VERSION = "2027-01-v7";

export type ConsentBlock = { heading: string; items: readonly string[] };

export const CONSENT_TEXT_NL: readonly ConsentBlock[] = [
  {
    heading: "Elke ochtend",
    items: [
      "LaVega leest je transacties en saldi van de laatste 90 dagen bij je bank, zonder dat jij erbij bent, voor hoogstens één melding per dag. We bewaren ze niet.",
      "In een melding kan een naam, een bedrag of een datum staan. Push en het dagelijkse WhatsApp-bericht zeggen alleen dat er een bericht is.",
    ],
  },
  {
    heading: "Vragen via WhatsApp",
    items: [
      "Stel je een vraag, dan leest LaVega je bank opnieuw, hoogstens 3 keer per dag.",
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
];
export const CONSENT_TEXT_EN: readonly ConsentBlock[] = [
  {
    heading: "Every morning",
    items: [
      "LaVega reads your transactions and balances of the last 90 days at your bank, without you being there, for at most one message a day. We do not store them.",
      "A message can contain a name, an amount or a date. Push and the daily WhatsApp message only say that there is a message.",
    ],
  },
  {
    heading: "Questions on WhatsApp",
    items: [
      "When you ask a question, LaVega reads your bank again, at most 3 times a day.",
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
];
