import type { Locale } from "../locale.js";

/** Every word the floating chat assistant shows, in both languages. The
 *  consent names the provider that actually receives the data (Mistral, via our
 *  server) and says what is filtered first; keep it in step with the AI section
 *  of the privacy policy (apps/server/src/legal.ts). */
export type ChatCopy = {
  launcher: string;
  dialogLabel: string;
  title: string;
  closeLabel: string;
  /** Shown instead of the panel body when the server has no AI key. One plain
   *  sentence: no environment variable names. */
  unavailable: string;
  consent: string;
  enable: string;
  disable: string;
  empty: string;
  placeholder: string;
  inputLabel: string;
  send: string;
  thinking: string;
};

const nl: ChatCopy = {
  launcher: "💬 LaVega",
  dialogLabel: "LaVega assistent",
  title: "💬 LaVega",
  closeLabel: "Sluit assistent",
  unavailable: "De AI-assistent is nu niet beschikbaar.",
  consent:
    "Ik stuur de gegevens van dít tabblad en je vraag via onze server naar Mistral (EU) om te antwoorden. IBANs, e-mailadressen, telefoonnummers en bedragen in tekst worden eerst weggefilterd; cijfers en data van dit tabblad gaan wel mee, rekeningnummers niet. Voor actuele cijfers zoekt de assistent op het web; een zoekvraag kan een winkel- of productnaam bevatten. Wij bewaren het gesprek niet en vragen Mistral het niet op te slaan.",
  enable: "Zet assistent aan",
  disable: "Zet assistent uit",
  empty: "Stel een vraag over dit tabblad.",
  placeholder: "Typ je vraag…",
  inputLabel: "Je vraag aan LaVega",
  send: "Verstuur",
  thinking: "LaVega denkt na…",
};

const en: ChatCopy = {
  launcher: "💬 LaVega",
  dialogLabel: "LaVega assistant",
  title: "💬 LaVega",
  closeLabel: "Close assistant",
  unavailable: "The AI assistant isn't available right now.",
  consent:
    "I send the data of this tab and your question through our server to Mistral (EU) to answer. IBANs, email addresses, phone numbers and amounts in text are filtered out first; figures and dates from this tab are sent, account numbers are not. For current figures the assistant searches the web; a search can include a shop or product name. We do not keep the conversation and ask Mistral not to store it.",
  enable: "Turn assistant on",
  disable: "Turn assistant off",
  empty: "Ask a question about this tab.",
  placeholder: "Type your question…",
  inputLabel: "Your question for LaVega",
  send: "Send",
  thinking: "LaVega is thinking…",
};

export const chatCopy: Record<Locale, ChatCopy> = { nl, en };
