import { useRef, useState, type ReactNode } from "react";
import { useAppLocale } from "../../appLocale.js";
import { assumptionsCopy } from "../../copy/plan/assumptions.js";
import { cardPaymentCopy } from "../../copy/plan/cardPayment.js";
import SaldoInput from "./SaldoInput.js";

/* The day of the month a credit-card bill must be paid, typed by the person. Same shape
 * as `CardFeeEditor`: the caller draws the closed state and gives `onCommit`. Blank clears
 * the day (null). A day outside 1-31, or a save that fails, keeps the input open with a
 * short line saying why; Escape closes without saving. */
export default function CardPaymentDayEditor({
  day,
  inputLabel,
  testId,
  onCommit,
  display,
}: {
  /** The day set now; undefined when none. */
  day: number | undefined;
  inputLabel: string;
  testId: string;
  onCommit: (day: number | null) => void | Promise<void>;
  /** The closed state; the caller draws a flag or a value and calls `open` on click. */
  display: (open: () => void) => ReactNode;
}) {
  const [locale] = useAppLocale();
  const c = cardPaymentCopy[locale];
  const initial = day === undefined ? "" : String(day);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const cancelled = useRef(false);
  const saving = useRef(false);
  if (!open) {
    return (
      <>
        {display(() => {
          setDraft(initial);
          setError(null);
          setOpen(true);
        })}
      </>
    );
  }
  const close = () => {
    setError(null);
    setOpen(false);
  };
  const commit = async () => {
    if (cancelled.current) {
      cancelled.current = false;
      return;
    }
    if (saving.current) return;
    if (draft === initial) return close();
    let next: number | null = null;
    if (draft.trim() !== "") {
      next = /^\d{1,2}$/.test(draft.trim()) ? Number(draft.trim()) : Number.NaN;
      if (!(next >= 1 && next <= 31)) return setError(c.invalidDay);
    }
    saving.current = true;
    try {
      await onCommit(next);
      close();
    } catch {
      setError(assumptionsCopy[locale].saveFailed);
    } finally {
      saving.current = false;
    }
  };
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <SaldoInput
        data-testid={testId}
        inputMode="numeric"
        autoFocus
        aria-label={inputLabel}
        aria-invalid={error !== null}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(e) => {
          if (e.key === "Enter") void commit();
          if (e.key === "Escape") {
            cancelled.current = true;
            setDraft(initial);
            close();
          }
        }}
      />
      {error !== null && (
        <span role="alert" data-testid={`${testId}-error`} className="text-warn text-[0.75rem]">
          {error}
        </span>
      )}
    </span>
  );
}
