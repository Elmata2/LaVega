import type { Locale } from "../../locale.js";

export type CardPaymentCopy = {
  /** The set day, as text: "Betaaldag: de 15e". */
  day: (day: number) => string;
  label: string;
  /** The flag on a credit card with no payment day. */
  unknown: { label: string; detail: (name: string) => string };
  inputLabel: (name: string) => string;
  editLabel: string;
  invalidDay: string;
};

const enOrdinal = (n: number): string => {
  const rest = n % 100;
  if (rest >= 11 && rest <= 13) return `${n}th`;
  return `${n}${({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th"}`;
};

const nl: CardPaymentCopy = {
  day: (day) => `Betaaldag: de ${day}e`,
  label: "Betaaldag",
  unknown: {
    label: "Betaaldag onbekend",
    detail: (name) =>
      `Op welke dag van de maand betaal je ${name}? Klik om hem in te vullen, dan herinneren we je eraan.`,
  },
  inputLabel: (name) => `Betaaldag van ${name} (dag van de maand)`,
  editLabel: "Betaaldag aanpassen",
  invalidDay: "Kies een dag van 1 tot en met 31",
};

const en: CardPaymentCopy = {
  day: (day) => `Payment day: the ${enOrdinal(day)}`,
  label: "Payment day",
  unknown: {
    label: "Payment day unknown",
    detail: (name) =>
      `On which day of the month do you pay ${name}? Click to enter it and we will remind you.`,
  },
  inputLabel: (name) => `Payment day of ${name} (day of the month)`,
  editLabel: "Change payment day",
  invalidDay: "Choose a day from 1 to 31",
};

export const cardPaymentCopy: Record<Locale, CardPaymentCopy> = { nl, en };
