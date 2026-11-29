import type { CSSProperties } from "react";
import IssueFlag from "../ui/IssueFlag.js";
import type { CardTileModel, TileFlag } from "./cardTileModel.js";

/* The user's cards as tiles, in the same card-art as the Kaarten block on Home
 * (`.bank-card` and the four `--card-face-*` tokens). Every fact on a tile is a
 * figure LaVega holds; a fact it does not hold is a warning flag that opens
 * the place to fill it in. */

const FACES = [
  "var(--card-face-1)",
  "var(--card-face-2)",
  "var(--card-face-3)",
  "var(--card-face-4)",
];

const PLACEHOLDER: CSSProperties = {
  background: "var(--surface-2)",
  border: "1px dashed var(--line)",
  color: "var(--ink)",
};

/* Flags sit on a card face, so they carry their own surface: the warning colour
 * is only guaranteed to read on the app background. */
const FLAG_ON_CARD = "bg-surface";

export default function CardTiles({
  cards,
  label,
  onOpenAccounts,
  onIdentify,
  assumedLabel,
}: {
  cards: readonly CardTileModel[];
  label: string;
  onOpenAccounts?: () => void;
  /** Opens the "which card is this" question for a connected account. */
  onIdentify?: (accountKey: string) => void;
  assumedLabel: string;
}) {
  if (cards.length === 0) return null;
  const flag = (f: TileFlag, accountKey: string | undefined, testId: string) => {
    const onFix =
      f.fix === "accounts"
        ? onOpenAccounts
        : accountKey !== undefined && onIdentify
          ? () => onIdentify(accountKey)
          : undefined;
    return (
      <IssueFlag
        key={f.label + f.detail}
        label={f.label}
        detail={f.detail}
        data-testid={testId}
        className={FLAG_ON_CARD}
        {...(onFix ? { onFix } : {})}
      />
    );
  };
  return (
    <div
      role="list"
      aria-label={label}
      data-testid="optimalisatie-card-tiles"
      className="flex gap-4 overflow-x-auto pb-2 [scroll-snap-type:x_proximity]"
    >
      {cards.map((card, i) => (
        <article
          role="listitem"
          key={card.id}
          data-testid="card-tile"
          data-tone={card.tone}
          className="bank-card"
          style={
            card.tone === "placeholder"
              ? PLACEHOLDER
              : {
                  background: FACES[i % FACES.length],
                  ...(card.tone === "recommended"
                    ? { outline: "2px solid var(--card-text)", outlineOffset: "-2px" }
                    : {}),
                }
          }
        >
          <header className="flex items-baseline justify-between gap-3">
            <span
              className="font-bold text-[0.95rem] overflow-hidden text-ellipsis whitespace-nowrap"
              title={card.name}
            >
              {card.name}
            </span>
            <span className="flex-none font-mono text-[0.6rem] tracking-[0.1em] uppercase opacity-75">
              {card.tag}
            </span>
          </header>

          {card.facts.length > 0 && (
            <dl className="m-0 grid gap-1 text-[0.85rem] tabular-nums">
              {card.facts.map((fact) => (
                <div key={fact.key} className="flex items-center justify-between gap-3">
                  <dt className="font-mono text-[0.6rem] tracking-[0.1em] uppercase opacity-75">
                    {fact.label}
                  </dt>
                  <dd className="m-0 text-right" title={fact.hint}>
                    {fact.value === null ? (
                      flag(fact.flag, card.accountKey, `tile-flag-${fact.key}`)
                    ) : (
                      <>
                        {fact.value}
                        {fact.assumed && (
                          <span className="ml-1 opacity-75 text-[0.75rem]">({assumedLabel})</span>
                        )}
                      </>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          )}

          <footer className="flex items-center gap-2 flex-wrap text-[0.85rem]">
            {card.issues.map((f) => flag(f, card.accountKey, "tile-flag-card"))}
            {card.net !== undefined && <span className="font-semibold">{card.net}</span>}
            {card.marker !== undefined && (
              <span data-testid="tile-marker" className="opacity-75 text-[0.75rem]">
                {card.marker}
              </span>
            )}
          </footer>
        </article>
      ))}
    </div>
  );
}
