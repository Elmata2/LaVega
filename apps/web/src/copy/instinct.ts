import type { Locale } from "../locale.js";

/**
 * The words around the daily message switch in settings. The message texts
 * themselves live in packages/core/src/instinct/copy.ts, because the server
 * renders them for push and email without a browser.
 */
export type InstinctSettingsCopy = {
  title: string;
  /** Exact consent sentence; the NL one is pinned by Global Constraints. */
  consent: string;
  /** Link to the privacy policy, shown under the consent sentence. */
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
  /** Required tick before a link code is made: WhatsApp questions go to Mistral (EU). */
  whatsappAiConsent: string;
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
    consent:
      "LaVega leest elke ochtend je transacties en saldi van de laatste 90 dagen bij je bank, zonder dat jij erbij bent, om hoogstens één melding per dag te maken. Die transacties en saldi bewaren we niet. Koppel je WhatsApp en stel je daar een vraag, dan leest LaVega op dat moment ook je transacties en saldi, hoogstens 3 keer per dag. Je vragen, de recente berichten van dat gesprek (hoogstens 24 uur terug) en de gegevens die nodig zijn voor het antwoord, zoals bedragen, saldi, datums, categorieën, abonnementen, namen van banken en de namen van winkels, van personen en bedrijven die je betaalt of van wie je geld krijgt, en van je rekeningen, gaan naar Mistral (EU), dat het antwoord schrijft. Rekeningnummers uit je bankgegevens sturen we niet mee. Typ je zelf persoonlijke informatie die ons filter niet herkent, dan gaat die ook naar Mistral. LaVega onthoudt zelf wat je daar vertelt over je voorkeuren, doelen en situatie. Die herinneringen bewaren we versleuteld tot je ze wist of de dagelijkse melding uitzet; WhatsApp ontkoppelen wist ze niet. Ze gaan met je vragen mee naar Mistral. Je ziet en wist ze in Meldingen, of stuur 'vergeet ...'. Wissen verwijdert de herinnering zelf. De berichten waarin je het zei, blijven hoogstens 90 dagen in het gesprek staan. Recente berichten (hoogstens 24 uur terug) kunnen nog met een nieuwe vraag naar Mistral gaan. LaVega weigert te onthouden: 3 of meer cijfers (ook met spaties of tekens ertussen), bedragen en valuta, getallen vanaf honderd in woorden, rekeningnummers, telefoonnummers en e-mailadressen. Gevoelige informatie, zoals over je gezondheid, en namen van privépersonen moet LaVega niet onthouden, maar dat is niet gegarandeerd: deel die dus niet. Zonder je akkoord geen antwoorden via WhatsApp. Wel bewaren we je instellingen en wat je browser ons doorgeeft: een kopie van je categorieregels, naderende deadlines en onleesbaar gemaakte codes van je zakelijke rekeningen, om zakelijk en privégeld uit elkaar te houden. Ook bewaren we de meldingen zelf, 90 dagen. Een melding kan de naam van een tegenpartij, een bedrag en een datum noemen en komt via de kanalen die jij kiest: in LaVega, per e-mail, via WhatsApp of als pushmelding. Een pushmelding en het dagelijkse WhatsApp-bericht zeggen alleen dat er een bericht is; de inhoud lees je in LaVega of in je e-mail. Je kunt dit op elk moment uitzetten; dan verwijderen we alles wat de dagelijkse melding bewaart. Je bankkoppeling blijft staan. Meer staat in het privacybeleid.",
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
      "Koppel je WhatsApp en stel je daar een vraag, dan leest LaVega op dat moment ook je transacties en saldi, hoogstens 3 keer per dag. Je vragen, de recente berichten van dat gesprek (hoogstens 24 uur terug) en de gegevens die nodig zijn voor het antwoord, zoals bedragen, saldi, datums, categorieën, abonnementen, namen van banken en de namen van winkels, van personen en bedrijven die je betaalt of van wie je geld krijgt, en van je rekeningen, gaan naar Mistral (EU), dat het antwoord schrijft. Rekeningnummers uit je bankgegevens sturen we niet mee. Typ je zelf persoonlijke informatie die ons filter niet herkent, dan gaat die ook naar Mistral. LaVega onthoudt zelf wat je daar vertelt over je voorkeuren, doelen en situatie. Die herinneringen bewaren we versleuteld tot je ze wist of de dagelijkse melding uitzet; WhatsApp ontkoppelen wist ze niet. Ze gaan met je vragen mee naar Mistral. Je ziet en wist ze in Meldingen, of stuur 'vergeet ...'. Wissen verwijdert de herinnering zelf. De berichten waarin je het zei, blijven hoogstens 90 dagen in het gesprek staan. Recente berichten (hoogstens 24 uur terug) kunnen nog met een nieuwe vraag naar Mistral gaan. LaVega weigert te onthouden: 3 of meer cijfers (ook met spaties of tekens ertussen), bedragen en valuta, getallen vanaf honderd in woorden, rekeningnummers, telefoonnummers en e-mailadressen. Gevoelige informatie, zoals over je gezondheid, en namen van privépersonen moet LaVega niet onthouden, maar dat is niet gegarandeerd: deel die dus niet. Zonder je akkoord geen antwoorden via WhatsApp.",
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
    consent:
      "Each morning LaVega reads your transactions and balances from the last 90 days at your bank, without you being there, to make at most one message a day. We do not store those transactions and balances. If you link WhatsApp and ask a question there, LaVega also reads your transactions and balances at that moment, at most 3 times a day. Your questions, the recent messages of that conversation (at most 24 hours back) and the data needed for the answer, such as amounts, balances, dates, categories, subscriptions, bank names and the names of shops, of people and companies you pay or receive money from, and of your accounts, go to Mistral (EU), which writes the answer. We do not send account numbers from your bank data. If you type personal information our filter does not recognise, that also goes to Mistral. LaVega saves by itself what you tell it there about your preferences, goals and situation. We store these memories encrypted until you delete them or turn the daily message off; unlinking WhatsApp does not delete them. They go to Mistral with your questions. You see and delete them in Alerts, or send 'forget ...'. Deleting removes the memory itself. The messages in which you said it stay in the conversation for at most 90 days. Recent messages (at most 24 hours back) can still go to Mistral with a new question. LaVega refuses to save 3 or more digits (also with spaces or symbols between them), amounts and currencies, numbers from one hundred written as words, account numbers, phone numbers and e-mail addresses. LaVega is instructed not to save sensitive information, such as about your health, or names of private persons, but that is not guaranteed, so do not share them. Without your consent there are no WhatsApp answers. We do store your settings and what your browser passes to us: a copy of your category rules, upcoming deadlines and scrambled codes of your business accounts, used to keep business and personal money apart. We also store the messages themselves, for 90 days. A message can name a counterparty, an amount and a date and arrives through the channels you choose: in LaVega, by email, via WhatsApp or as a push notification. A push notification and the daily WhatsApp message only say there is a message; you read the content in LaVega or in your email. You can turn this off at any time; we then delete everything the daily message stores. Your bank link stays. More is in the privacy policy.",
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
      "If you link WhatsApp and ask a question there, LaVega also reads your transactions and balances at that moment, at most 3 times a day. Your questions, the recent messages of that conversation (at most 24 hours back) and the data needed for the answer, such as amounts, balances, dates, categories, subscriptions, bank names and the names of shops, of people and companies you pay or receive money from, and of your accounts, go to Mistral (EU), which writes the answer. We do not send account numbers from your bank data. If you type personal information our filter does not recognise, that also goes to Mistral. LaVega saves by itself what you tell it there about your preferences, goals and situation. We store these memories encrypted until you delete them or turn the daily message off; unlinking WhatsApp does not delete them. They go to Mistral with your questions. You see and delete them in Alerts, or send 'forget ...'. Deleting removes the memory itself. The messages in which you said it stay in the conversation for at most 90 days. Recent messages (at most 24 hours back) can still go to Mistral with a new question. LaVega refuses to save 3 or more digits (also with spaces or symbols between them), amounts and currencies, numbers from one hundred written as words, account numbers, phone numbers and e-mail addresses. LaVega is instructed not to save sensitive information, such as about your health, or names of private persons, but that is not guaranteed, so do not share them. Without your consent there are no WhatsApp answers.",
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
