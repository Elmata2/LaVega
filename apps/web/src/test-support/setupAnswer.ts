const roleRows = (root: ParentNode): Element[] =>
  [...root.querySelectorAll('[data-testid="setup-lines"] > [data-testid^="setup-line-"]')].filter(
    (r) => r.getAttribute("data-testid") !== "setup-line-total",
  );

/** The best-setup answer as one string: the empty-state line, else the sentence of each role
 *  row (label and figure left out, so it reads like the old one-sentence answer; figures are
 *  asserted through `setup-line-{role}-figure`). */
export const answerText = (root: ParentNode): string => {
  const empty = root.querySelector('[data-testid="setup-recommendation"]');
  if (empty) return empty.textContent ?? "";
  return roleRows(root)
    .map((r) => r.children[1]?.textContent ?? "")
    .join(" ");
};

/** The element that holds the answer: the rows, or the empty-state line. */
export const answerEl = (root: ParentNode): HTMLElement | null =>
  root.querySelector<HTMLElement>(
    '[data-testid="setup-lines"], [data-testid="setup-recommendation"]',
  );
