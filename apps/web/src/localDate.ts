import { useEffect, useState } from "react";

/** The calendar date ("YYYY-MM-DD") on the wall clock in `timeZone`
 *  (default: the browser's). Not UTC: a Dutch user at 00:30 local on the 15th
 *  must see the 15th, not the 14th. */
export function localDate(now: Date = new Date(), timeZone?: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Milliseconds until the next local midnight, plus a 1 s margin. */
function msUntilNextMidnight(now: Date): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
  return Math.max(1000, next.getTime() - now.getTime());
}

/** Today's local date, re-read when the local day changes: a timer at the next
 *  local midnight, and on tab focus / visibility (timers are throttled or
 *  paused while a tab sleeps). */
export function useLocalDate(): string {
  const [today, setToday] = useState(() => localDate());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      setToday(localDate());
      clearTimeout(timer);
      timer = setTimeout(refresh, msUntilNextMidnight(new Date()));
    };
    timer = setTimeout(refresh, msUntilNextMidnight(new Date()));
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", refresh);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", refresh);
    };
  }, []);
  return today;
}
