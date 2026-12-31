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
      "LaVega leest elke ochtend je transacties en saldi van de laatste 90 dagen bij je bank, zonder dat jij erbij bent, om hoogstens één melding per dag te maken. Koppel je WhatsApp, dan bewaren we die transacties en saldi versleuteld, hoogstens 24 uur, om je vragen te beantwoorden; anders bewaren we ze niet. Je vragen via WhatsApp en de gegevens die nodig zijn voor het antwoord, zoals bedragen, saldi, datums en namen van winkels en rekeningen, gaan naar Mistral (EU). Rekeningnummers sturen we niet mee. LaVega kan voorkeuren en doelen onthouden die je noemt; je kunt ze altijd bekijken en wissen. Wel bewaren we je instellingen, een kopie van je categorieregels en naderende deadlines die je browser ons doorgeeft, en de meldingen zelf, 90 dagen. Een melding kan de naam van een tegenpartij, een bedrag en een datum noemen en komt via de kanalen die jij kiest: in LaVega, per e-mail, via WhatsApp of als pushmelding. Een pushmelding en het dagelijkse WhatsApp-bericht zeggen alleen dat er een bericht is; de inhoud lees je in LaVega of in je e-mail. Je kunt dit op elk moment uitzetten; dan verwijderen we alles wat de dagelijkse melding bewaart. Je bankkoppeling blijft staan. Meer staat in het privacybeleid.",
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
      "Stel je via WhatsApp een vraag, dan leest LaVega op dat moment ook je transacties en saldi, hoogstens 3 keer per dag. We bewaren die versleuteld, hoogstens 24 uur, om je vragen te beantwoorden. Je vragen via WhatsApp, de eerdere berichten van het gesprek en de gegevens die nodig zijn voor het antwoord, zoals bedragen, saldi, datums en namen van winkels, andere tegenpartijen (ook personen) en rekeningen, gaan naar Mistral (EU). Rekeningnummers sturen we niet mee. Je vraag kan persoonlijke informatie bevatten die ons filter niet herkent; die gaat dan ook naar Mistral. LaVega kan voorkeuren en doelen onthouden die je noemt; je kunt ze altijd bekijken en wissen.",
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
      "De tekst waarop je toestemming gaf is veranderd. Lees hem en bevestig opnieuw, anders krijg je geen meldingen meer.",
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
      "Each morning LaVega reads your transactions and balances from the last 90 days at your bank, without you being there, to make at most one message a day. If you link WhatsApp, we keep those transactions and balances encrypted for at most 24 hours to answer your questions; otherwise we do not store them. Your WhatsApp questions and the data needed for the answer, such as amounts, balances, dates and the names of shops and accounts, go to Mistral (EU). We do not send account numbers. LaVega can remember preferences and goals you mention; you can always view and delete them. We do store your settings, a copy of your category rules and upcoming deadlines that your browser passes to us, and the messages themselves, for 90 days. A message can name a counterparty, an amount and a date and arrives through the channels you choose: in LaVega, by email, via WhatsApp or as a push notification. A push notification and the daily WhatsApp message only say there is a message; you read the content in LaVega or in your email. You can turn this off at any time; we then delete everything the daily message stores. Your bank link stays. More is in the privacy policy.",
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
      "If you ask a question over WhatsApp, LaVega also reads your transactions and balances at that moment, at most 3 times a day. We keep them encrypted for at most 24 hours to answer your questions. Your WhatsApp questions, the earlier messages of the conversation and the data needed for the answer, such as amounts, balances, dates and the names of shops, other counterparties (also people) and accounts, go to Mistral (EU). We do not send account numbers. Your question can contain personal information our filter does not recognise; that also goes to Mistral. LaVega can remember preferences and goals you mention; you can always view and delete them.",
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
      "The text you consented to has changed. Read it and confirm again, otherwise you will stop receiving alerts.",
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
