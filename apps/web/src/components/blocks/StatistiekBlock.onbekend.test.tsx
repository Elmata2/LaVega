// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test } from "vitest";
import type { Tx } from "@lavega/core";
import StatistiekBlock from "./StatistiekBlock";
import { own } from "./fixtures";

/* Statistieken opens on 1 maand, and "Ongecategoriseerd" carries a small
 * "Categoriseren" flag that jumps to Transacties on the uncategorised rows. */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const tx = (id: string, date: string, amount: number, counterparty: string): Tx => ({
  id,
  accountKey: "A1",
  date,
  amount,
  currency: "EUR",
  counterparty,
  description: "",
  category: "",
  manual: false,
});

const rows: Tx[] = [
  tx("a", "2026-08-03", -200, "QX 4471 NL 22"),
  tx("b", "2026-08-05", -50, "Albert Heijn"),
];

let root: Root | null = null;
let host: HTMLDivElement | null = null;
const picked: string[] = [];
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  picked.length = 0;
});

function mount(initialView: "categorie" | "verdeling" | "gegroeid") {
  host = document.createElement("div");
  document.body.appendChild(host);
  const el = host;
  act(() => {
    root = createRoot(el);
    root.render(
      <StatistiekBlock
        txs={rows}
        rules={[]}
        own={own}
        initialView={initialView}
        onSelectCategory={(c) => picked.push(c)}
        fxHistory={{}}
        mode="separate"
      />,
    );
  });
  return el;
}

test("the period control opens on 1 maand", () => {
  const el = mount("categorie");
  const select = el.querySelector<HTMLSelectElement>("select.module-period")!;
  expect(select.value).toBe("1m");
});

test.each(["categorie", "verdeling"] as const)(
  "%s view: Ongecategoriseerd has a Categoriseren flag that opens its transactions",
  (view) => {
    const el = mount(view);
    expect(el.textContent).toContain("Ongecategoriseerd");
    const flag = el.querySelector<HTMLButtonElement>('[data-testid="issue-flag"]');
    expect(flag).not.toBeNull();
    expect(flag!.textContent).toBe("Categoriseren");
    expect(flag!.getAttribute("title")).toContain("geen categorie");
    act(() => flag!.click());
    expect(picked).toEqual(["onbekend"]);
  },
);
