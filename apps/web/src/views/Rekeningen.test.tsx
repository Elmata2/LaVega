// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test } from "vitest";
import type { Account } from "@lavega/core";
import Rekeningen from "./Rekeningen";
import { setAppLocale } from "../appLocale";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLElement | null = null;

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  setAppLocale("nl");
});

const ING: Account = {
  key: "NL01INGB",
  iban: "NL01INGB",
  name: "Betaalrekening",
  bank: "ING",
  entity: "Persoonlijk",
  currency: "EUR",
  balance: 100,
  type: "Betaalrekening",
};

const noop = () => {};

function mount(onTypeCommit: (key: string, type: string) => unknown) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <Rekeningen
        accounts={[ING]}
        txs={[]}
        busy={false}
        onEntityChange={noop}
        onAccountCommit={noop}
        onAccountFieldChange={noop}
        onSaldoCommit={noop}
        onTypeCommit={onTypeCommit}
        onSelectAccount={noop}
        onDeleteAccount={noop}
        duplicateGroups={[]}
        onMergeDuplicates={noop}
        valuations={[]}
        asOf="2026-11-28"
        onOpeningCommit={noop}
        onValuationCommit={noop}
        onValuationRemove={noop}
      />,
    ),
  );
  return container;
}

async function selectType(select: HTMLSelectElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!;
  await act(async () => {
    set.call(select, value);
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await Promise.resolve();
  });
}

test("failed account-type write shows an error message and does not cause an unhandled rejection", async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  try {
    let shouldFail = true;
    const c = mount(async () => {
      if (shouldFail) throw new Error("write failed");
    });

    // Open the per-bank panel
    act(() => c.querySelector<HTMLElement>("[data-testid=bank-group-head]")!.click());
    const select = c.querySelector<HTMLSelectElement>('select[aria-label="Type Betaalrekening"]')!;
    expect(select).not.toBeNull();

    await selectType(select, "Spaarrekening");
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    expect(unhandled).toEqual([]);
    const alert = c.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe("Opslaan lukte niet. Probeer het opnieuw.");

    // A subsequent successful write clears the error message
    shouldFail = false;
    await selectType(select, "Spaarrekening");
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    expect(c.querySelector('[role="alert"]')).toBeNull();
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});

test("failed account-type write in the flat table shows the English error message when locale is en", async () => {
  setAppLocale("en");
  const c = mount(() => Promise.reject(new Error("write failed")));

  act(() =>
    [...c.querySelectorAll<HTMLElement>("[data-testid=bank-modes] button")]
      .find((b) => b.textContent?.includes("All accounts"))!
      .click(),
  );
  const select = c.querySelector<HTMLSelectElement>('select[aria-label="Type of Betaalrekening"]')!;
  expect(select).not.toBeNull();

  await selectType(select, "Spaarrekening");
  await act(async () => {
    await new Promise((r) => setTimeout(r, 10));
  });

  const alert = c.querySelector('[role="alert"]');
  expect(alert?.textContent).toBe("Saving failed. Try again.");
});
