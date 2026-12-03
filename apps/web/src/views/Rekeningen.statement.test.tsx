// @vitest-environment jsdom
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import type { Account, Tx } from "@lavega/core";
import Rekeningen, { accountIssues, cardTargetOf } from "./Rekeningen";
import { CardFileContext, type OpenCardFile } from "../components/import/CardFileContext.js";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TODAY = "2026-11-29";
const acc = (p: Partial<Account> & { key: string }): Account =>
  ({
    iban: "",
    name: p.key,
    bank: "",
    entity: "Prive",
    currency: "EUR",
    balance: null,
    ...p,
  }) as Account;

const AMEX = acc({
  key: "amex",
  name: "Amex Gold",
  bank: "American Express",
  source: "file",
  statedCardId: "american-express-gold-card",
  balance: -250,
  balanceDate: "2026-09-30",
});
const tx = (id: string, accountKey: string, date: string): Tx => ({ id, accountKey, date }) as Tx;

test("accountIssues: a stale file card asks for a statement, not also for an old balance", () => {
  expect(accountIssues(AMEX, "2026-09-30", TODAY)).toEqual([{ kind: "statement" }]);
});

test("accountIssues: a fresh file card has no issue", () => {
  expect(accountIssues({ ...AMEX, balanceDate: "2026-11-20" }, "2026-11-20", TODAY)).toEqual([]);
});

test("accountIssues: a bank-linked account never asks for a statement", () => {
  const linked = acc({ key: "b", bank: "ING", balance: 5, balanceDate: TODAY });
  expect(accountIssues(linked, null, TODAY)).toEqual([]);
});

test("accountIssues: no balance, no day, and an old dated balance", () => {
  expect(accountIssues(acc({ key: "a" }), null, TODAY)).toEqual([{ kind: "saldo", why: "none" }]);
  expect(accountIssues(acc({ key: "a", balance: 1 }), null, TODAY)).toEqual([
    { kind: "saldo", why: "undated" },
  ]);
  expect(
    accountIssues(acc({ key: "a", balance: 1, balanceDate: "2026-08-01" }), null, TODAY),
  ).toEqual([{ kind: "saldo", why: "old" }]);
  expect(
    accountIssues(acc({ key: "a", balance: 1, balanceDate: "2026-11-20" }), null, TODAY),
  ).toEqual([]);
});

test("cardTargetOf hands the dialog the card the owner named, else nothing", () => {
  expect(cardTargetOf(AMEX, "nl")).toMatchObject({
    id: "american-express-gold-card",
    kind: "credit",
  });
  expect(cardTargetOf({ ...AMEX, statedCardId: undefined }, "nl")).toBeNull();
});

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  host?.remove();
  root = null;
  host = null;
});

const noop = () => {};
function render(open: OpenCardFile | null, accounts: Account[], txs: Tx[]) {
  const props: ComponentProps<typeof Rekeningen> = {
    accounts,
    txs,
    busy: false,
    onEntityChange: noop,
    onAccountCommit: noop,
    onAccountFieldChange: noop,
    onSaldoCommit: noop,
    onTypeCommit: noop,
    onSelectAccount: noop,
    onDeleteAccount: noop,
    duplicateGroups: [],
    onMergeDuplicates: noop,
    valuations: [],
    asOf: TODAY,
    onOpeningCommit: noop,
    onValuationCommit: noop,
    onValuationRemove: noop,
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <CardFileContext.Provider value={open}>
        <Rekeningen {...props} />
      </CardFileContext.Provider>,
    ),
  );
}

test("a stale file card shows 'Nieuw afschrift'; a click opens the file dialog for that card", () => {
  const open = vi.fn();
  render(open, [AMEX], [tx("t", "amex", "2026-09-30")]);
  const head = host!.querySelector<HTMLElement>("[data-testid=bank-group-head]")!;
  // Only the opened panel carries the flag, not the group header.
  expect(head.textContent).not.toContain("Nieuw afschrift");
  act(() => head.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  const flag = host!.querySelector<HTMLElement>("[data-testid=issue-statement]")!;
  expect(flag.textContent).toBe("Nieuw afschrift");
  expect(flag.getAttribute("aria-label")).toMatch(
    /elke maand een nieuw afschrift.*Klik om een bestand te kiezen/,
  );
  act(() => flag.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  expect(open).toHaveBeenCalledTimes(1);
  expect(open.mock.calls[0][0]).toMatchObject({ id: "american-express-gold-card" });
});

test("a fresh file card shows no flag and no explanation", () => {
  render(vi.fn(), [{ ...AMEX, balanceDate: "2026-11-25" }], [tx("t", "amex", "2026-11-25")]);
  expect(host!.textContent).not.toContain("Nieuw afschrift");
  const head = host!.querySelector<HTMLElement>("[data-testid=bank-group-head]")!;
  act(() => head.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  expect(host!.querySelector("[data-testid=account-issues]")).toBeNull();
});

test("without a file dialog the flag only opens its own sentence and promises no file pick", () => {
  render(null, [AMEX], [tx("t", "amex", "2026-09-30")]);
  act(() =>
    host!
      .querySelector<HTMLElement>("[data-testid=bank-group-head]")!
      .dispatchEvent(new MouseEvent("click", { bubbles: true })),
  );
  const flag = host!.querySelector<HTMLElement>("[data-testid=issue-statement]")!;
  expect(flag.getAttribute("aria-label")).not.toMatch(/Klik om/);
  expect(flag.getAttribute("aria-expanded")).toBe("false");
  act(() => flag.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  expect(flag.getAttribute("aria-expanded")).toBe("true");
  expect(host!.querySelector("[data-testid=issue-statement-detail]")?.textContent).toMatch(
    /afschrift/i,
  );
});
