import type { Locale } from "../locale.js";

/**
 * The words around the daily message switch in settings. The message texts
 * themselves live in packages/core/src/instinct/copy.ts, because the server
 * renders them for push and email without a browser.
 */
export type InstinctSettingsCopy = {
  title: string;
  /** Exact consent text, the same blocks as the server's instinctConsent.ts. */
  consent: readonly { heading: string; items: readonly string[] }[];
  /** Link to the privacy policy, shown under the consent text. */
  privacyLink: string;
  consentCheckbox: string;
  switchLabel: string;
  channelsLabel: string;
  channels: { feed: string; push: string; email: string };
  /** One plain line: the daily run is fixed, so no hour is offered. */
  scheduleNote: string;
  noBank: string;
  storedHeading: string;
  storedEmpty: string;
  deleteItem: string;
  /** The list of what LaVega remembers from WhatsApp. */
  memoriesHeading: string;
  memoriesEmpty: string;
  memoriesLoadFailed: string;
  memoriesDeleteAll: string;
  memoriesDeleteAllConfirm: string;
  memoriesDeleteAllYes: string;
  turnOffConfirm: string;
  turnOffConfirmYes: string;
  turnOffConfirmNo: string;
  /** The only label sent to the server for a non-VAT due date: no supplier names leave the vault. */
  mirrorOtherDue: string;
  turnOn: string;
  turnOff: string;
  save: string;
  saved: string;
  loading: string;
  unavailable: string;
  loadFailed: string;
  saveFailed: string;
  signInNeeded: string;
  bankRequired: string;
  bankLink: string;
  offNote: string;
  inAppAlways: string;
  pushDenied: string;
  pushUnsupported: string;
  pushFailed: string;
  emailLabel: string;
  emailInvalid: string;
  whatsapp: string;
  /** The channel is switched off on the server: no link action is offered. */
  whatsappUnavailable: string;
  whatsappNeedsOn: string;
  whatsappNeedsLink: string;
  whatsappLinked: (phone: string) => string;
  whatsappLink: string;
  /** Required tick before a link code is made: WhatsApp questions go to Mistral (EU).
   *  It ends with "above" when the consent blocks are on screen, else with the link "here". */
  whatsappAiConsent: string;
  whatsappAiConsentAbove: string;
  whatsappAiConsentHere: string;
  whatsappUnlink: string;
  whatsappSend: (number: string | null) => string;
  whatsappCodeLabel: string;
  whatsappExpires: (time: string) => string;
  whatsappWaiting: string;
  whatsappLinkedNow: string;
  whatsappTimedOut: string;
  whatsappClose: string;
  whatsappLinkFailed: string;
  whatsappUnlinkFailed: string;
  reconsentTitle: string;
  reconsentBody: string;
  reconsentButton: string;
  feed: {
    title: string;
    intro: string;
    empty: string;
    loadMore: string;
    loadFailed: string;
    deleteFailed: string;
    unavailable: string;
    whatsappTitle: string;
    whatsappEmpty: string;
    deleteConversation: string;
    deleteConversationConfirm: string;
    deleteConversationYes: string;
    deleteConversationNo: string;
    conversationDeleted: string;
    conversationDeleteFailed: string;
  };
};

export const instinctCopy: Record<Locale, InstinctSettingsCopy> = {
  nl: {
    title: "Dagelijkse melding",
    consent: [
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
    ],
    privacyLink: "Lees het privacybeleid",
    consentCheckbox: "Ik snap dit en geef toestemming",
    switchLabel: "Stuur me een dagelijkse melding",
    channelsLabel: "Waar wil je de melding?",
    channels: { feed: "In LaVega", push: "Pushmelding", email: "E-mail" },
    scheduleNote: "Je krijgt hooguit één bericht per dag, 's ochtends.",
    noBank: "Koppel eerst een bank, dan kun je dit aanzetten.",
    storedHeading: "Wat LaVega bewaart",
    storedEmpty: "Er is niets bewaard.",
    deleteItem: "Verwijder",
    memoriesHeading: "Wat LaVega onthoudt",
    memoriesEmpty: "Nog niets.",
    memoriesLoadFailed: "Laden is niet gelukt.",
    memoriesDeleteAll: "Wis alles",
    memoriesDeleteAllConfirm: "Alles wissen wat LaVega onthoudt?",
    memoriesDeleteAllYes: "Ja, wis alles",
    turnOffConfirm: "Uitzetten verwijdert alles wat LaVega op de server voor deze functie bewaart.",
    turnOffConfirmYes: "Zet uit en verwijder",
    turnOffConfirmNo: "Annuleer",
    mirrorOtherDue: "Betaling te doen",
    turnOn: "Zet aan",
    turnOff: "Zet uit",
    save: "Bewaar instellingen",
    saved: "Bewaard.",
    loading: "Instellingen laden...",
    unavailable: "Meldingen zijn nu niet beschikbaar.",
    loadFailed: "De instellingen konden niet worden geladen.",
    saveFailed: "Bewaren is niet gelukt. Probeer het zo nog eens.",
    signInNeeded: "Log in om dagelijkse meldingen in te stellen.",
    bankRequired: "Koppel eerst een bank, dan kun je dit aanzetten.",
    bankLink: "Naar Rekeningen",
    offNote: "Je kunt dit op elk moment uitzetten. Uitzetten verwijdert de kopie op de server.",
    inAppAlways: "Altijd aan zolang de melding aan staat",
    pushDenied:
      "Je browser blokkeert meldingen voor LaVega. Sta ze toe in de browserinstellingen en probeer het opnieuw.",
    pushUnsupported: "Deze browser ondersteunt geen pushmeldingen.",
    pushFailed: "Pushmeldingen aanzetten is niet gelukt.",
    emailLabel: "E-mailadres",
    emailInvalid: "Vul een geldig e-mailadres in.",
    whatsapp: "WhatsApp",
    whatsappUnavailable: "WhatsApp staat uit. Koppelen kan nu niet.",
    whatsappNeedsOn: "Zet eerst de dagelijkse melding aan om WhatsApp te koppelen.",
    whatsappNeedsLink: "Koppel eerst je nummer om dit te kiezen.",
    whatsappLinked: (phone) => `Gekoppeld aan ${phone}`,
    whatsappLink: "Koppel WhatsApp",
    whatsappAiConsent:
      "Mijn WhatsApp-vragen en de gegevens voor het antwoord gaan naar Mistral (EU), en LaVega onthoudt wat ik daar over mezelf vertel",
    whatsappAiConsentAbove: "zoals hierboven staat",
    whatsappAiConsentHere: "zoals hier staat",
    whatsappUnlink: "Ontkoppel WhatsApp",
    whatsappSend: (number) =>
      number
        ? `Stuur deze code op WhatsApp naar ${number}.`
        : "Stuur deze code op WhatsApp naar het LaVega-nummer.",
    whatsappCodeLabel: "Jouw code",
    whatsappExpires: (time) => `Geldig tot ${time}`,
    whatsappWaiting: "Wachten op je bericht...",
    whatsappLinkedNow: "WhatsApp is gekoppeld.",
    whatsappTimedOut: "De code is verlopen. Vraag een nieuwe aan.",
    whatsappClose: "Sluiten",
    whatsappLinkFailed: "WhatsApp koppelen is nu niet gelukt. Probeer het later opnieuw.",
    whatsappUnlinkFailed: "Ontkoppelen is niet gelukt. Probeer het opnieuw.",
    reconsentTitle: "Opnieuw toestemming nodig",
    reconsentBody:
      "De tekst waarop je toestemming gaf is veranderd. Lees hem en bevestig opnieuw, anders krijg je geen meldingen meer. Tot je bevestigt, staan antwoorden via WhatsApp op pauze.",
    reconsentButton: "Geef opnieuw toestemming",
    feed: {
      title: "Meldingen",
      intro: "De berichten die LaVega je gestuurd heeft, nieuwste bovenaan.",
      empty: "Nog geen meldingen.",
      loadMore: "Toon oudere meldingen",
      loadFailed: "De meldingen konden niet worden geladen.",
      deleteFailed: "Verwijderen is niet gelukt.",
      unavailable: "Meldingen zijn nu niet beschikbaar.",
      whatsappTitle: "WhatsApp-gesprek",
      whatsappEmpty: "Er is geen WhatsApp-gesprek bewaard.",
      deleteConversation: "Verwijder gesprek",
      deleteConversationConfirm:
        "Dit verwijdert alle WhatsApp-berichten die LaVega bewaart. Je eigen WhatsApp-app houdt zijn kopie.",
      deleteConversationYes: "Ja, verwijder gesprek",
      deleteConversationNo: "Annuleer",
      conversationDeleted: "Het gesprek is verwijderd.",
      conversationDeleteFailed: "Verwijderen is niet gelukt.",
    },
  },
  en: {
    title: "Daily message",
    consent: [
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
    ],
    privacyLink: "Read the privacy policy",
    consentCheckbox: "I understand and give consent",
    switchLabel: "Send me a daily message",
    channelsLabel: "Where do you want the message?",
    channels: { feed: "In LaVega", push: "Push notification", email: "Email" },
    scheduleNote: "You get at most one message a day, in the morning.",
    noBank: "Connect a bank first, then you can turn this on.",
    storedHeading: "What LaVega keeps",
    storedEmpty: "Nothing is stored.",
    deleteItem: "Delete",
    memoriesHeading: "What LaVega remembers",
    memoriesEmpty: "Nothing yet.",
    memoriesLoadFailed: "Loading failed.",
    memoriesDeleteAll: "Delete all",
    memoriesDeleteAllConfirm: "Delete everything LaVega remembers?",
    memoriesDeleteAllYes: "Yes, delete all",
    turnOffConfirm: "Turning off deletes everything LaVega keeps on the server for this feature.",
    turnOffConfirmYes: "Turn off and delete",
    turnOffConfirmNo: "Cancel",
    mirrorOtherDue: "Payment due",
    turnOn: "Turn on",
    turnOff: "Turn off",
    save: "Save settings",
    saved: "Saved.",
    loading: "Loading settings...",
    unavailable: "Alerts are not available right now.",
    loadFailed: "The settings could not be loaded.",
    saveFailed: "Saving failed. Try again in a moment.",
    signInNeeded: "Sign in to set up daily alerts.",
    bankRequired: "Connect a bank first, then you can turn this on.",
    bankLink: "Go to Accounts",
    offNote: "You can turn this off at any time. Turning off deletes the copy on the server.",
    inAppAlways: "Always on while the alerts are on",
    pushDenied:
      "Your browser blocks notifications for LaVega. Allow them in the browser settings and try again.",
    pushUnsupported: "This browser does not support push notifications.",
    pushFailed: "Turning on push notifications failed.",
    emailLabel: "Email address",
    emailInvalid: "Enter a valid email address.",
    whatsapp: "WhatsApp",
    whatsappUnavailable: "WhatsApp is switched off. Linking is not possible right now.",
    whatsappNeedsOn: "Turn on the daily message first to link WhatsApp.",
    whatsappNeedsLink: "Link your number first to choose this.",
    whatsappLinked: (phone) => `Linked to ${phone}`,
    whatsappLink: "Link WhatsApp",
    whatsappAiConsent:
      "My WhatsApp questions and the data for the answer go to Mistral (EU), and LaVega remembers what I tell it about myself there",
    whatsappAiConsentAbove: "as described above",
    whatsappAiConsentHere: "as described here",
    whatsappUnlink: "Unlink WhatsApp",
    whatsappSend: (number) =>
      number
        ? `Send this code on WhatsApp to ${number}.`
        : "Send this code on WhatsApp to the LaVega number.",
    whatsappCodeLabel: "Your code",
    whatsappExpires: (time) => `Valid until ${time}`,
    whatsappWaiting: "Waiting for your message...",
    whatsappLinkedNow: "WhatsApp is linked.",
    whatsappTimedOut: "The code has expired. Request a new one.",
    whatsappClose: "Close",
    whatsappLinkFailed: "Linking WhatsApp failed right now. Try again later.",
    whatsappUnlinkFailed: "Unlinking failed. Try again.",
    reconsentTitle: "Consent needed again",
    reconsentBody:
      "The text you consented to has changed. Read it and confirm again, otherwise you will stop receiving alerts. WhatsApp answers are paused until you confirm.",
    reconsentButton: "Give consent again",
    feed: {
      title: "Alerts",
      intro: "The messages LaVega has sent you, newest first.",
      empty: "No alerts yet.",
      loadMore: "Show older alerts",
      loadFailed: "The alerts could not be loaded.",
      deleteFailed: "Deleting failed.",
      unavailable: "Alerts are not available right now.",
      whatsappTitle: "WhatsApp conversation",
      whatsappEmpty: "No WhatsApp conversation is stored.",
      deleteConversation: "Delete conversation",
      deleteConversationConfirm:
        "This deletes every WhatsApp message LaVega stores. Your own WhatsApp app keeps its copy.",
      deleteConversationYes: "Yes, delete conversation",
      deleteConversationNo: "Cancel",
      conversationDeleted: "The conversation was deleted.",
      conversationDeleteFailed: "Deleting failed.",
    },
  },
};
