import { useRef, useState, type ReactNode } from "react";
import { useAppLocale } from "../../appLocale.js";
import { assumptionsCopy } from "../../copy/plan/assumptions.js";
import { parseEuros } from "../../plan/sections/parse.js";
import SaldoInput from "./SaldoInput.js";

/* The yearly fee of a card the person types where no source states one. One input for
 * every screen that shows it, saved through one writer: the caller gives `onCommit`.
 * Blank clears the typed fee. Text that is no amount, or a save that fails, keeps the
 * input open with a short line saying why; Escape closes without saving. */
export default function CardFeeEditor({
  cents,
  inputLabel,
  testId,
  onCommit,
  display,
}: {
  /** The fee the person typed, in cents; undefined when none. */
  cents: number | undefined;
  inputLabel: string;
  testId: string;
  onCommit: (cents: number | undefined) => void | Promise<void>;
  /** The closed state; the caller draws a flag or a value and calls `open` on click. */
  display: (open: () => void) => ReactNode;
}) {
  const [locale] = useAppLocale();
  const a = assumptionsCopy[locale];
  const [open, setOpen] = useState(false);
  const initial = cents === undefined ? "" : (cents / 100).toFixed(2).replace(".", ",");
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
    let next: number | undefined;
    if (draft.trim() !== "") {
      const parsed = parseEuros(draft, { allowZero: true });
      if (!parsed.ok) return setError(a.errors[parsed.error]);
      next = parsed.value;
    }
    saving.current = true;
    try {
      await onCommit(next);
      close();
    } catch {
      setError(a.saveFailed);
    } finally {
      saving.current = false;
    }
  };
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <span className="inline-flex items-baseline gap-1">
        <SaldoInput
          data-testid={testId}
          inputMode="decimal"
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
        <span className="text-muted text-[0.75rem]">{a.perYear}</span>
      </span>
      {error !== null && (
        <span role="alert" data-testid={`${testId}-error`} className="text-warn text-[0.75rem]">
          {error}
        </span>
      )}
    </span>
  );
}
