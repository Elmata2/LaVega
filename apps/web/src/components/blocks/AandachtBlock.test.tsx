// @vitest-environment jsdom
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, test } from "vitest";
import type { Alert } from "@lavega/core";
import AandachtBlock from "./AandachtBlock";

/* Alert bodies for these render tests are constructed locally (the shared
 * `fixtures.ts` used to export a `title`/`detail` pair here, but `Alert` now
 * carries a structured `body` — see packages/core/src/alerts.ts's
 * `AlertBody`). Kept local because this file is the only consumer. */
const testAlerts: Alert[] = [
  {
    id: "al1",
    severity: "critical",
    body: { kind: "shortfall", date: "2026-09-14", balanceCents: -80_000, bufferCents: 250_000 },
  },
  { id: "al2", severity: "info", body: { kind: "no-balance", count: 1 } },
];

test("AandachtBlock renders every alert from props, grouped under its severity", () => {
  const html = renderToStaticMarkup(
    <AandachtBlock alerts={testAlerts} bufferCents={250_000} onBufferChange={() => {}} />,
  );
  expect(html).toContain("Aandacht");
  expect(html).toContain("Verwacht tekort");
  expect(html).toContain("2026-09-14");
  expect(html).toContain("2.500,00"); // buffer shown
  expect(html).toContain("1 rekening zonder saldo");
  // The buffer arrives in cents and is shown in euro.
  expect(html).toContain('value="2500"');

  // Severity is a WORD, not only a coloured circle: the circles are
  // aria-hidden, so on their own the ranking core computes never reached a
  // screen reader at all.
  expect(html).toContain("Kritiek");
  expect(html).toContain("Ter info");
  // Hardest tier first, matching core's own sort.
  expect(html.indexOf("Kritiek")).toBeLessThan(html.indexOf("Ter info"));
});

/* Regression for the alert-centre showing Dutch prose on the English home
 * screen: `computeAlerts` (core) used to bake the sentence into `title`/
 * `detail` with a hardcoded `toLocaleString("nl-NL")`, so an English reader
 * on Overzicht saw Dutch regardless of locale. Core now returns structured
 * `AlertBody` facts and this block renders the sentence from
 * `copy/money.ts`'s `aandacht.alert`, per locale. */
test("the alert centre renders English when the locale cookie is en, never Dutch", () => {
  document.cookie = "lavega_locale=en; Path=/";
  const html = renderToStaticMarkup(
    <AandachtBlock alerts={testAlerts} bufferCents={250_000} onBufferChange={() => {}} />,
  );
  expect(html).toContain("Expected shortfall");
  expect(html).toContain("account without a balance");
  expect(html).toContain("Critical");
  expect(html).not.toContain("Verwacht tekort");
  expect(html).not.toContain("rekening zonder saldo");
  expect(html).not.toContain("Kritiek");
});

/* --- The empty state. The old copy asserted a fact about the data ("je
 * verwachte saldo blijft boven je buffer en er zijn geen gemiste betalingen"),
 * which `computeAlerts` produces just as readily when there is no data at all:
 * no accounts, no forecast, no streams, nothing that could be missed. --- */

test("AandachtBlock never reports an empty list as a clean bill of health", () => {
  const html = renderToStaticMarkup(
    <AandachtBlock alerts={[]} bufferCents={500_00} onBufferChange={() => {}} />,
  );
  expect(html).not.toContain("alert-row");

  // No claim about the balance or about payments arriving.
  expect(html).not.toContain("blijft boven je buffer");
  expect(html).not.toContain("geen gemiste betalingen");

  // Instead: what was looked at, and the limit of the answer.
  expect(html).toContain("Niets gevonden om je op te wijzen");
  expect(html).toContain("een verwacht tekort tegenover je buffer");
  expect(html).toContain("BTW- en belastingdeadlines binnen 30 dagen");
  expect(html).toContain("Alleen over rekeningen die je hebt geïmporteerd");
});

test("a buffer of zero says what that silently does to the shortfall alert", () => {
  // The forecast flags a week whose closing falls BELOW the buffer, so a buffer
  // of 0 quietly turns "waarschuw me op tijd" into "waarschuw me bij rood".
  const zero = renderToStaticMarkup(
    <AandachtBlock alerts={[]} bufferCents={0} onBufferChange={() => {}} />,
  );
  expect(zero).toContain("Buffer € 0");
  expect(zero).toContain("onder nul zakt");

  const set = renderToStaticMarkup(
    <AandachtBlock alerts={[]} bufferCents={250_000} onBufferChange={() => {}} />,
  );
  expect(set).not.toContain("Buffer € 0");
});

/* --- Noise control. Six "saldo bijwerken" reminders standing at the same
 * weight as a forecast shortfall is how a block earns the right to be
 * ignored. --- */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLElement | null = null;

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
});

function render(node: ReactElement): HTMLElement {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(node));
  return container;
}

const info = (n: number): Alert[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `t${i}`,
    severity: "info" as const,
    body: {
      kind: "tracking-stale" as const,
      label: `Punten ${i}`,
      updatedAt: `2026-05-0${i + 1}`,
      ageDays: 100,
      unit: "points",
    },
  }));

test("the info tier folds away behind a count when something real outranks it", () => {
  const critical: Alert = {
    id: "shortfall",
    severity: "critical",
    body: { kind: "shortfall", date: "2026-09-14", balanceCents: -80_000, bufferCents: 250_000 },
  };
  const c = render(
    <AandachtBlock
      alerts={[critical, ...info(4)]}
      bufferCents={250_000}
      onBufferChange={() => {}}
    />,
  );

  // The critical alert is never folded.
  expect(c.textContent).toContain("Verwacht tekort");
  expect(c.textContent).not.toContain("Punten 0");
  expect(c.querySelectorAll('[data-testid="alert-row"]')).toHaveLength(1);

  const toggle = [...c.querySelectorAll("button")].find((b) =>
    (b.textContent ?? "").includes("Toon 4 ter info"),
  )!;
  expect(toggle).toBeTruthy();
  act(() => toggle.dispatchEvent(new MouseEvent("click", { bubbles: true })));

  expect(c.textContent).toContain("Punten 0");
  expect(c.querySelectorAll('[data-testid="alert-row"]')).toHaveLength(5);
});

test("info alerts stay open when they are the only thing there — folding them would hide the block", () => {
  const c = render(
    <AandachtBlock alerts={info(3)} bufferCents={250_000} onBufferChange={() => {}} />,
  );
  expect(c.querySelectorAll('[data-testid="alert-row"]')).toHaveLength(3);
  expect(c.textContent).not.toContain("Toon 3 ter info");
});

test("one or two info alerts are never folded — the toggle would cost the space it saves", () => {
  const critical: Alert = {
    id: "s",
    severity: "critical",
    body: { kind: "shortfall", date: "2026-09-14", balanceCents: -80_000, bufferCents: 250_000 },
  };
  const c = render(
    <AandachtBlock
      alerts={[critical, ...info(2)]}
      bufferCents={250_000}
      onBufferChange={() => {}}
    />,
  );
  expect(c.querySelectorAll('[data-testid="alert-row"]')).toHaveLength(3);
  expect(c.querySelector('[data-testid="alert-tier"] button')).toBeNull(); // no fold toggle
});

/* Severity is carried by SHAPE: the tier chips used to be the coloured emoji
 * circles, which stay coloured (and near-identical) in the black-and-white
 * theme. Now: critical = solid border + cross, warning = dashed border +
 * triangle, info = plain word + "i" circle. */
test("each severity tier renders its own icon shape and border style", () => {
  const all: Alert[] = [
    ...testAlerts,
    { id: "al3", severity: "warning", body: { kind: "no-balance", count: 2 } },
  ];
  const html = renderToStaticMarkup(
    <AandachtBlock alerts={all} bufferCents={250_000} onBufferChange={() => {}} />,
  );
  const tier = (word: string) => {
    const heading = html.match(/<h3[\s\S]*?<\/h3>/g)?.find((h) => h.includes(word));
    expect(heading).toBeDefined();
    return heading ?? "";
  };
  expect(html).not.toMatch(/🔴|🟠|🟡/u);
  const critical = tier("Kritiek");
  expect(critical).toContain('data-status-icon="problem"');
  expect(critical).toContain("border-solid");
  const warning = tier("Let op");
  expect(warning).toContain('data-status-icon="warning"');
  expect(warning).toContain("border-dashed");
  const info = tier("Ter info");
  expect(info).toContain('data-status-icon="info"');
  expect(info).not.toContain("border-dashed");
});

test("the nothing-found line carries a check icon", () => {
  const html = renderToStaticMarkup(
    <AandachtBlock alerts={[]} bufferCents={250_000} onBufferChange={() => {}} />,
  );
  expect(html).toContain('data-status-icon="success"');
});

/* --- Credit-card payment notice: "Heb je je {kaart} betaald?" with two answers. --- */

const cardDue: Alert = {
  id: "card-payment:C1:2026-12",
  severity: "warning",
  body: {
    kind: "card-payment-due",
    accountKey: "C1",
    cardName: "Amex Gold",
    month: "2026-12",
    dueOn: "2026-12-15",
  },
};

test("a card payment notice asks the question, names the day and answers via the handler", () => {
  document.cookie = "lavega_locale=nl; Path=/";
  const calls: unknown[][] = [];
  const el = render(
    <AandachtBlock
      alerts={[cardDue]}
      bufferCents={0}
      onBufferChange={() => {}}
      onCardPaymentAnswer={(...args) => void calls.push(args)}
    />,
  );
  expect(el.textContent).toContain("Heb je je Amex Gold betaald?");
  expect(el.textContent).toContain("Betaaldag: 15 december");
  const byText = (t: string) =>
    [...el.querySelectorAll("button")].find((b) => b.textContent === t)!;
  act(() => byText("Ja, betaald").click());
  act(() => byText("Nog niet").click());
  expect(calls).toEqual([
    ["C1", "2026-12", "paid"],
    ["C1", "2026-12", "not-yet"],
  ]);
});

test("the card payment notice renders English when the locale cookie is en", () => {
  document.cookie = "lavega_locale=en; Path=/";
  const el = render(
    <AandachtBlock
      alerts={[cardDue]}
      bufferCents={0}
      onBufferChange={() => {}}
      onCardPaymentAnswer={() => {}}
    />,
  );
  expect(el.textContent).toContain("Have you paid your Amex Gold?");
  expect(el.textContent).toContain("Payment day: 15 December");
  expect(el.textContent).toContain("Yes, paid");
  expect(el.textContent).toContain("Not yet");
});
