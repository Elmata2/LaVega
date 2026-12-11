import { useState } from "react";
import { cn } from "@lavega/ui";
import { StatusIcon } from "./StatusLine.js";

/* One small sign for "something is missing here, and you can fix it": a
 * warning triangle with a one- or two-word label. It replaces explanatory
 * paragraphs. The full sentence goes in `detail`: the hover title, and the
 * accessible name after the visible label, so a voice-control user can still
 * say what they see ("klik Ontbreekt").
 *
 * With `onFix` it is a button that takes the user to the fix. Without it, the
 * button shows the sentence under the flag (use that only when there is no
 * place to fix it). */
export type IssueFlagProps = {
  /** One or two words on screen, e.g. "Ontbreekt", "Saldo ontbreekt". */
  label: string;
  /** The full sentence: what is missing and what the click does. */
  detail: string;
  onFix?: () => void;
  /** "info": a fact, not a problem. Muted text, no warn border, no sign; the button
   *  always opens its sentence (any `onFix` is ignored). */
  tone?: "warn" | "info";
  /** Inside another control (a <summary>, a row button): draw the sign only,
   *  not interactive and hidden from assistive tech. The caller must put the
   *  sentence in that control's own text. */
  marker?: boolean;
  className?: string;
  "data-testid"?: string;
};

const BASE =
  "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium " +
  "text-warn bg-transparent border border-dashed border-warn whitespace-nowrap";

const INFO_BASE =
  "inline-flex items-center rounded-full px-0 py-0.5 text-xs text-muted bg-transparent " +
  "border-0 whitespace-nowrap underline decoration-dotted underline-offset-2";

const INFO_INTERACTIVE =
  "cursor-pointer hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 " +
  "focus-visible:outline-current";

const INTERACTIVE =
  "cursor-pointer transition-[background-color,transform] duration-150 ease-out " +
  "hover:bg-[color-mix(in_srgb,var(--warn)_10%,transparent)] active:scale-[0.97] " +
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-warn";

export default function IssueFlag({
  label,
  detail,
  onFix,
  tone = "warn",
  marker = false,
  className,
  "data-testid": testId = "issue-flag",
}: IssueFlagProps) {
  const [open, setOpen] = useState(false);
  /* Starts with the visible label (WCAG 2.5.3 label in name), then the sentence. */
  const name = `${label}: ${detail}`;
  const info = tone === "info";
  const body = info ? (
    <span>{label}</span>
  ) : (
    <>
      <StatusIcon tone="warning" className="mr-0" />
      <span>{label}</span>
    </>
  );
  if (marker) {
    return (
      <span data-testid={testId} aria-hidden="true" title={detail} className={cn(BASE, className)}>
        {body}
      </span>
    );
  }
  if (info || !onFix) {
    /* No place to fix it: the flag opens its own sentence instead, so the
     * detail is reachable on touch and by keyboard, not only on hover. */
    return (
      <span className="inline-flex flex-col items-start gap-1">
        <button
          type="button"
          data-testid={testId}
          aria-label={name}
          aria-expanded={open}
          title={detail}
          onClick={() => setOpen((v) => !v)}
          className={cn(info ? INFO_BASE : BASE, info ? INFO_INTERACTIVE : INTERACTIVE, className)}
        >
          {body}
        </button>
        {open && (
          <span data-testid={`${testId}-detail`} className="text-xs text-muted whitespace-normal">
            {detail}
          </span>
        )}
      </span>
    );
  }
  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={name}
      title={detail}
      onClick={onFix}
      className={cn(BASE, INTERACTIVE, className)}
    >
      {body}
    </button>
  );
}
