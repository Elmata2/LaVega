import { expect, test } from "vitest";
import { whatsappCalendar } from "./waCalendar.js";
import { assistantSystemPrompt, runAssistantStep } from "./assistant.js";
import { composePrompt } from "./prompts.js";

const lines = (today: string) => whatsappCalendar(today, "nl").split("\n");

test("today and the 14 days before it, with weekday and date", () => {
  const all = lines("2026-11-18");
  expect(all).toContain("- woensdag 2026-11-18 (today)");
  expect(all).toContain("- dinsdag 2026-11-17 (yesterday)");
  expect(all).toContain("- woensdag 2026-11-04");
  expect(all.filter((l) => /^- \p{L}+ \d{4}-\d{2}-\d{2}/u.test(l))).toHaveLength(15);
});

test.each([
  // [today, this week, last week]
  ["2026-11-16", "2026-11-16 to 2026-11-22", "2026-11-09 to 2026-11-15"], // Monday
  ["2026-11-22", "2026-11-16 to 2026-11-22", "2026-11-09 to 2026-11-15"], // Sunday
  ["2027-01-01", "2026-12-28 to 2027-01-03", "2026-12-21 to 2026-12-27"], // year boundary
])("weeks run Monday to Sunday: %s", (today, week, last) => {
  expect(lines(today)).toContain(`this week: ${week}`);
  expect(lines(today)).toContain(`last week: ${last}`);
});

test("this month and the three before it, over a year boundary and a February", () => {
  expect(lines("2027-03-01").filter((l) => /month/.test(l))).toEqual([
    "this month (maart 2027): 2027-03-01 to 2027-03-31",
    "previous month (februari 2027): 2027-02-01 to 2027-02-28",
    "2 months ago (januari 2027): 2027-01-01 to 2027-01-31",
    "3 months ago (december 2026): 2026-12-01 to 2026-12-31",
  ]);
  expect(whatsappCalendar("2027-01-01", "en")).toContain(
    "previous month (December 2026): 2026-12-01 to 2026-12-31",
  );
});

test("only the WhatsApp prompt has the calendar", () => {
  const wa = assistantSystemPrompt("nl", "2026-11-18", "whatsapp");
  expect(wa).toContain(whatsappCalendar("2026-11-18", "nl"));
  expect(wa.indexOf("CALENDAR (copy")).toBeGreaterThan(wa.indexOf("TODAY: 2026-11-18"));
  expect(assistantSystemPrompt("nl", "2026-11-18")).not.toContain("CALENDAR");
});

test("the WhatsApp prompt names the first day of the data and no example date for it", () => {
  const nl = assistantSystemPrompt("nl", "2026-11-18", "whatsapp");
  expect(nl).toContain("DATA STARTS: 21 augustus 2026 (2026-08-21)");
  expect(assistantSystemPrompt("en", "2027-01-01", "whatsapp")).toContain(
    "DATA STARTS: 4 October 2026 (2026-10-04)",
  );
  expect(composePrompt("_assistant_whatsapp.md")).not.toMatch(/3 (oktober|October)/);
});

test("forceTool asks the provider for a tool call; noTools wins", async () => {
  const seen: string[] = [];
  const provider = {
    chatWithTools: async (input: { toolChoice: string }) => {
      seen.push(input.toolChoice);
      return { type: "answer" as const, text: "ok", usage: { input: 0, output: 0 } };
    },
  } as never;
  const base = {
    locale: "nl" as const,
    today: "2026-11-18",
    messages: [{ role: "user" as const, content: "q" }],
  };
  await runAssistantStep({ ...base, noTools: false, forceTool: true }, { provider });
  await runAssistantStep({ ...base, noTools: true, forceTool: true }, { provider });
  await runAssistantStep({ ...base, noTools: false }, { provider });
  expect(seen).toEqual(["any", "none", "auto"]);
});
