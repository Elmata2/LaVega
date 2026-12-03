import {
  validateDisposalLabels,
  type DisposalLabelCategory,
  type DisposalLabelEntry,
} from "@lavega/core";

/** Shown when the label list never loaded. Editing is blocked then: the server
 *  replaces the whole list on PUT, so saving from an unknown base would delete
 *  every label that is already stored. */
export const DISPOSAL_LABELS_UNAVAILABLE_MESSAGE =
  "Disposal labels could not be loaded. Reload before editing.";

/** Reads the stored disposal labels. `null` means the read failed (HTTP error,
 *  network failure, or a body that is not JSON) and the caller must not edit:
 *  an empty array means the read succeeded and nothing is stored. */
export async function fetchDisposalLabels(): Promise<DisposalLabelEntry[] | null> {
  try {
    const response = await fetch("/api/investing/disposal-labels");
    if (!response.ok) return null;
    const body = (await response.json()) as { entries?: unknown };
    return validateDisposalLabels(body.entries);
  } catch {
    return null;
  }
}

export async function saveDisposalLabels(entries: readonly DisposalLabelEntry[]): Promise<boolean> {
  try {
    const response = await fetch("/api/investing/disposal-labels", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ entries }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export function withDisposalLabel(
  entries: readonly DisposalLabelEntry[],
  disposalId: string,
  category: DisposalLabelCategory,
  note?: string,
  updatedAt?: string,
): DisposalLabelEntry[] {
  const rest = entries.filter((entry) => entry.disposalId !== disposalId);
  const trimmedNote = note?.trim() ?? "";
  return [
    ...rest,
    {
      disposalId,
      category,
      ...(trimmedNote ? { note: trimmedNote } : {}),
      ...(updatedAt ? { updatedAt } : {}),
    },
  ];
}

export function withoutDisposalLabel(
  entries: readonly DisposalLabelEntry[],
  disposalId: string,
): DisposalLabelEntry[] {
  return entries.filter((entry) => entry.disposalId !== disposalId);
}
