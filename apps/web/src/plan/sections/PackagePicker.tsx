import type { CardOption } from "@lavega/core";
import { useState } from "react";
import IssueFlag from "../../components/ui/IssueFlag.js";
import StatusLine from "../../components/ui/StatusLine.js";
import { cardAdviceCopy } from "../../copy/cardAdvice.js";
import { useSectionCopy } from "./common.js";

export type PackageChoice = { id: string; label: string };

const PLAN_IDS = ["bunq-core", "bunq-pro", "bunq-elite"] as const;

/** The packages the cards in this list depend on, when a price is added and nothing shows
 *  whether the user pays it. Empty: nothing to ask. A bunq card asks for the plan its rate
 *  needs; the other cards ask for their own package or membership. */
export function packageChoices(
  rows: readonly CardOption[],
  plans: Record<(typeof PLAN_IDS)[number], string>,
): PackageChoice[] {
  const notes = rows.flatMap((o) => (o.feeNote?.kind === "package" ? [o.feeNote] : []));
  if (!notes.some((n) => n.applied)) return [];
  const out = new Map<string, string>();
  for (const n of notes) {
    if (n.forRate) for (const id of PLAN_IDS) out.set(id, plans[id]);
    else out.set(n.packageId, n.name);
  }
  return [...out].map(([id, label]) => ({ id, label }));
}

/** One small flag; a click opens the one question. A ticked package is stored as a
 *  stated answer, an unticked one is simply not stored: not known stays the price. */
export default function PackagePicker({
  choices,
  picked,
  onSave,
}: {
  choices: readonly PackageChoice[];
  picked: readonly string[];
  onSave: (ids: string[]) => Promise<void>;
}) {
  const { locale } = useSectionCopy();
  const c = cardAdviceCopy[locale].packagePicker;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (choices.length === 0) return null;
  const toggle = (id: string) => {
    const next = picked.includes(id) ? picked.filter((p) => p !== id) : [...picked, id];
    setBusy(true);
    setFailed(false);
    onSave(next)
      .catch(() => setFailed(true))
      .finally(() => setBusy(false));
  };
  return (
    <div className="mt-1" data-testid="plan-card-package">
      <IssueFlag
        {...c.flag}
        onFix={() => setOpen((v) => !v)}
        data-testid="plan-card-flag-package"
      />
      {open && (
        <fieldset
          className="m-0 mt-1 grid gap-1 border-0 p-0 text-[0.85rem]"
          data-testid="plan-card-package-picker"
          disabled={busy}
        >
          <legend className="font-semibold">{c.title}</legend>
          <span className="text-muted">{c.hint}</span>
          {choices.map((o) => (
            <label key={o.id} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={picked.includes(o.id)}
                onChange={() => toggle(o.id)}
                data-testid={`plan-card-package-${o.id}`}
              />
              {o.label}
            </label>
          ))}
          {failed && <StatusLine tone="problem">{c.failed}</StatusLine>}
        </fieldset>
      )}
    </div>
  );
}
