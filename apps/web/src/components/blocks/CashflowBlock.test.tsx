// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { EntityForecast } from "@lavega/core";
import CashflowBlock from "./CashflowBlock";
import { forecast } from "./fixtures";

/* The Home Cashflow card: the chart takes the height the card is stretched to,
 * the footer is one short status instead of a sentence, and nothing in the
 * Dutch UI is English. */

const render = (f: EntityForecast = forecast) =>
  renderToStaticMarkup(<CashflowBlock forecast={f} bufferCents={500_000} onNavigate={() => {}} />);

test("the link into the forecast view is Dutch", () => {
  const html = render();
  expect(html).toContain("Prognose →");
  expect(html).not.toContain("Forecast →");
});

test("the plot grows into the card instead of leaving blank space under a short chart", () => {
  const html = render();
  expect(html).toContain("[&amp;_.lv-chart-plot]:flex-1");
  expect(html).toContain("[&amp;_.lv-chart-plot]:min-h-[160px]");
});

test("no shortfall is one short status; the full sentence stays on hover", () => {
  const html = render();
  expect(html).toContain("Geen tekort verwacht");
  expect(html).toContain('title="Geen tekort verwacht in de komende 13 weken."');
});

test("a shortfall keeps its week and balance", () => {
  const html = render({
    ...forecast,
    shortfall: {
      date: forecast.points[1]!.date,
      balanceCents: -120_000,
    } as EntityForecast["shortfall"],
  });
  expect(html).toContain("Krapste week:");
  expect(html).toContain("week 2");
});
