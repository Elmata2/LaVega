import { addDays } from "@lavega/core";
import { UNATTENDED_DAYS } from "./unattendedFetch.js";

const TAG = { nl: "nl-NL", en: "en-GB" } as const;
const LAST_DAYS = 14;

/** The first day of the bank read behind a WhatsApp answer asked on `today`. */
export const whatsappDataFrom = (today: string): string => addDays(today, 1 - UNATTENDED_DAYS);

/** The dates a WhatsApp question may mean, worked out here: the small model gets them
 *  wrong when it has to count itself. */
export function whatsappCalendar(today: string, locale: "nl" | "en"): string {
  const at = (day: string) => new Date(`${day}T00:00:00Z`);
  const weekday = new Intl.DateTimeFormat(TAG[locale], { weekday: "long", timeZone: "UTC" });
  const monthName = new Intl.DateTimeFormat(TAG[locale], {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const days = Array.from({ length: LAST_DAYS + 1 }, (_, back) => {
    const day = addDays(today, -back);
    const mark = back === 0 ? " (today)" : back === 1 ? " (yesterday)" : "";
    return `- ${weekday.format(at(day))} ${day}${mark}`;
  });
  const monday = addDays(today, -((at(today).getUTCDay() + 6) % 7));
  const year = at(today).getUTCFullYear();
  const month = at(today).getUTCMonth();
  const months = ["this month", "previous month", "2 months ago", "3 months ago"].map(
    (label, back) => {
      const first = new Date(Date.UTC(year, month - back, 1));
      const last = new Date(Date.UTC(year, month - back + 1, 0));
      return `${label} (${monthName.format(first)}): ${first.toISOString().slice(0, 10)} to ${last.toISOString().slice(0, 10)}`;
    },
  );
  const start = whatsappDataFrom(today);
  const startWords = new Intl.DateTimeFormat(TAG[locale], {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(at(start));
  return [
    "CALENDAR (copy dates from this list; do not work them out yourself)",
    ...days,
    `this week: ${monday} to ${addDays(monday, 6)}`,
    `last week: ${addDays(monday, -7)} to ${addDays(monday, -1)}`,
    ...months,
    `DATA STARTS: ${startWords} (${start})`,
  ].join("\n");
}
