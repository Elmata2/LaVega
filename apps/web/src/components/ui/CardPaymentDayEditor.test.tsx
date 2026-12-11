// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import CardPaymentDayEditor from "./CardPaymentDayEditor";
import IssueFlag from "./IssueFlag";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let el: HTMLElement | null = null;
beforeEach(() => {
  document.cookie = "lavega_locale=nl; Path=/";
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  el?.remove();
  root = null;
  el = null;
});

const mount = (day: number | undefined, onCommit: (d: number | null) => void | Promise<void>) => {
  el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
  act(() =>
    root!.render(
      <CardPaymentDayEditor
        day={day}
        inputLabel="Betaaldag"
        testId="day-input"
        onCommit={onCommit}
        display={(open) =>
          day === undefined ? (
            <IssueFlag label="Betaaldag onbekend" detail="d" onFix={open} data-testid="flag" />
          ) : (
            <button type="button" data-testid="edit" onClick={open}>
              Betaaldag: de {day}e
            </button>
          )
        }
      />,
    ),
  );
  return el;
};
const q = (id: string) => el!.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const typeInto = (input: HTMLElement, value: string) =>
  act(() => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const enter = (input: HTMLElement) =>
  act(async () => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });

test("a missing day is a flag; clicking opens a focused input; 15 saves 15", async () => {
  const save = vi.fn(async () => {});
  mount(undefined, save);
  expect(q("flag")).not.toBeNull();
  await act(async () => q("flag")!.click());
  const input = q("day-input") as HTMLInputElement;
  expect(document.activeElement).toBe(input);
  typeInto(input, "15");
  await enter(input);
  expect(save).toHaveBeenCalledWith(15);
  expect(q("day-input")).toBeNull();
});

test("0, 32 and a fraction show the error and do not save", async () => {
  const save = vi.fn(async () => {});
  mount(undefined, save);
  await act(async () => q("flag")!.click());
  const input = q("day-input") as HTMLInputElement;
  for (const bad of ["0", "32", "3,5", "abc"]) {
    typeInto(input, bad);
    await enter(input);
    expect(q("day-input-error")!.textContent).toBe("Kies een dag van 1 tot en met 31");
  }
  expect(save).not.toHaveBeenCalled();
});

test("a set day shows its text, and clearing it saves null", async () => {
  const save = vi.fn(async () => {});
  mount(15, save);
  expect(q("edit")!.textContent).toBe("Betaaldag: de 15e");
  await act(async () => q("edit")!.click());
  const input = q("day-input") as HTMLInputElement;
  typeInto(input, "");
  await enter(input);
  expect(save).toHaveBeenCalledWith(null);
});

test("a failed save keeps the input open with the save-failed line", async () => {
  const save = vi.fn(async () => {
    throw new Error("down");
  });
  mount(undefined, save);
  await act(async () => q("flag")!.click());
  typeInto(q("day-input") as HTMLInputElement, "15");
  await enter(q("day-input")!);
  expect(q("day-input")).not.toBeNull();
  expect(q("day-input-error")!.textContent).toContain("niet gelukt");
});

test("Escape closes without saving", async () => {
  const save = vi.fn(async () => {});
  mount(undefined, save);
  await act(async () => q("flag")!.click());
  typeInto(q("day-input") as HTMLInputElement, "9");
  act(() => {
    q("day-input")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  expect(q("day-input")).toBeNull();
  expect(save).not.toHaveBeenCalled();
});
