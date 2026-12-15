import { useRef, useState, type ReactNode } from "react";
import { cn } from "@lavega/ui";
import CardArt from "../ui/CardArt.js";
import CardFeeEditor from "../ui/CardFeeEditor.js";
import IssueFlag from "../ui/IssueFlag.js";
import SaldoInput from "../ui/SaldoInput.js";
import { Table, TableWrap, Th, Td } from "../ui/Table.js";
import type { NetCell, SetupColumn } from "./bestSetupModel.js";
import type { TileFact, TileFlag } from "./cardTileModel.js";

/* "Jouw beste opstelling": the comparison table, one column per product, the
 * way plan-comparison pages lay out their tiers. It prints the model and
 * computes nothing. A fact that is not known is an IssueFlag in its cell. */

type Labels = {
  tableLabel: string;
  fee: string;
  fx: string;
  cashback: string;
  rate: string;
  net: string;
  assumed: string;
  terms: string;
  product: string;
  rateEdit: string;
  rateEditLabel: (name: string) => string;
  feeEdit: string;
  feeIncluded: string;
  feeCardIncludedNote: string;
  feeIncludedSource: string;
  packagePlaceholder: string;
  packageOf: (bank: string) => string;
  feeEditLabel: (name: string) => string;
  feeUnknownEditDetail: (name: string) => string;
};

/* The rate of an own account is an estimate unless he set it. Clicking it opens a
 * small input that saves through the same writer as before (blank clears it). */
function RateEditor({
  col,
  display,
  labels,
  onCommit,
  bare,
}: {
  col: SetupColumn;
  /** The closed state; a flag brings its own button, a value gets one here. */
  display: (open: () => void) => ReactNode;
  bare?: boolean;
  labels: Labels;
  onCommit: (key: string, value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const initial =
    col.rateManualPct !== undefined ? String(col.rateManualPct).replace(".", ",") : "";
  const [draft, setDraft] = useState(initial);
  // Escape closes without saving, even if the browser sends a blur on unmount.
  const cancelled = useRef(false);
  if (open) {
    return (
      <SaldoInput
        data-testid="setup-rate-input"
        inputMode="decimal"
        autoFocus
        aria-label={labels.rateEditLabel(col.name)}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          // An untouched field changes nothing: blank would clear the user's own rate.
          if (!cancelled.current && draft !== initial) onCommit(col.rateKey!, draft);
          cancelled.current = false;
          setOpen(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") {
            cancelled.current = true;
            setDraft(initial);
            setOpen(false);
          }
        }}
      />
    );
  }
  if (bare === true) return <>{display(() => setOpen(true))}</>;
  return (
    <button
      type="button"
      data-testid="setup-rate-edit"
      title={labels.rateEdit}
      aria-label={`${labels.rateEdit}: ${col.name}`}
      className="cursor-pointer underline decoration-dotted bg-transparent border-0 p-0 text-inherit font-inherit"
      onClick={() => setOpen(true)}
    >
      {display(() => setOpen(true))}
    </button>
  );
}

export default function BestSetupTable({
  columns,
  labels,
  onOpenAccounts,
  onIdentify,
  onRateCommit,
  onFeeCommit,
  onPickPackage,
}: {
  columns: readonly SetupColumn[];
  labels: Labels;
  onOpenAccounts?: () => void;
  onIdentify?: (accountKey: string) => void;
  onRateCommit?: (key: string, value: string) => void;
  onFeeCommit?: (accountKey: string, cents: number | undefined) => Promise<void>;
  /** The person picked which package of `bank` the account is in. */
  onPickPackage?: (bank: string, id: string) => Promise<void>;
}) {
  if (columns.length === 0) return null;
  const flag = (f: TileFlag, accountKey: string | undefined, testId: string): ReactNode => {
    const onFix =
      f.fix === "accounts"
        ? onOpenAccounts
        : f.fix === "identify" && accountKey !== undefined && onIdentify
          ? () => onIdentify(accountKey)
          : undefined;
    return (
      <IssueFlag
        key={f.label + f.detail}
        label={f.label}
        detail={f.detail}
        data-testid={testId}
        {...(onFix ? { onFix } : {})}
      />
    );
  };
  const cell = (fact: TileFact, col: SetupColumn): ReactNode =>
    fact.value === null ? (
      flag(fact.flag, col.accountKey, `setup-flag-${fact.key}`)
    ) : (
      <span>
        {fact.value}
        {fact.assumed === true && (
          <span className="ml-1 text-[0.75rem] text-muted">({labels.assumed})</span>
        )}
        {fact.note !== undefined && (
          <span className="ml-1 text-[0.75rem] text-muted" data-testid="setup-rate-source">
            ({fact.note})
          </span>
        )}
      </span>
    );
  const rateCell = (col: SetupColumn): ReactNode => {
    if (onRateCommit === undefined || col.rateKey === undefined) return cell(col.rate, col);
    if (col.rate.value === null) {
      return (
        <RateEditor
          bare
          col={col}
          labels={labels}
          onCommit={onRateCommit}
          display={(open) => (
            <IssueFlag
              label={col.rate.flag.label}
              detail={col.rate.flag.detail}
              data-testid="setup-flag-rate"
              onFix={open}
            />
          )}
        />
      );
    }
    return (
      <RateEditor
        col={col}
        labels={labels}
        onCommit={onRateCommit}
        display={() => cell(col.rate, col)}
      />
    );
  };
  /* A fee no source states can be typed where an account stands behind the column; the
   * typed value is saved on the account, so the plan's card list shows the same figure. */
  const feeCell = (col: SetupColumn): ReactNode => {
    if (col.feeIncluded !== undefined) {
      return (
        <span data-testid="setup-fee-included">
          {labels.feeIncluded}
          <span className="block text-muted text-[0.75rem]">
            <a href={col.feeIncluded.sourceUrl} target="_blank" rel="noopener noreferrer">
              {labels.feeIncludedSource}
            </a>
          </span>
        </span>
      );
    }
    if (col.cardIncluded !== undefined) {
      return (
        <span data-testid="setup-card-included">
          {cell(col.fee, col)}
          {col.packagePick !== undefined && onPickPackage !== undefined && (
            <select
              data-testid="setup-package-pick"
              aria-label={labels.packageOf(col.packagePick.bank)}
              className="block mt-1 max-w-full text-[0.8rem]"
              value={col.packagePick.selectedId ?? ""}
              onChange={(e) => {
                const id = e.target.value;
                if (id !== "") void onPickPackage(col.packagePick!.bank, id);
              }}
            >
              <option value="">{labels.packagePlaceholder}</option>
              {col.packagePick.options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          )}
          <span className="block text-muted text-[0.75rem]">
            {/* The flag above already says "card included" when the package price is unknown. */}
            {col.fee.value === null ? null : <>{labels.feeCardIncludedNote} · </>}
            <a href={col.cardIncluded.sourceUrl} target="_blank" rel="noopener noreferrer">
              {labels.feeIncludedSource}
            </a>
          </span>
        </span>
      );
    }
    const key = col.feeKey;
    if (onFeeCommit === undefined || key === undefined) return cell(col.fee, col);
    if (col.fee.value !== null && col.feeUserCents === undefined) return cell(col.fee, col);
    return (
      <CardFeeEditor
        cents={col.feeUserCents}
        inputLabel={labels.feeEditLabel(col.name)}
        testId="setup-fee-input"
        onCommit={(cents) => onFeeCommit(key, cents)}
        display={(open) =>
          col.fee.value === null ? (
            <IssueFlag
              label={col.fee.flag.label}
              detail={labels.feeUnknownEditDetail(col.name)}
              data-testid="setup-flag-fee"
              onFix={open}
            />
          ) : (
            <button
              type="button"
              data-testid="setup-fee-edit"
              title={labels.feeEdit}
              aria-label={`${labels.feeEdit}: ${col.name}`}
              className="cursor-pointer underline decoration-dotted bg-transparent border-0 p-0 text-inherit font-inherit"
              onClick={open}
            >
              {cell(col.fee, col)}
            </button>
          )
        }
      />
    );
  };
  const netCellNode = (n: NetCell, col: SetupColumn): ReactNode =>
    n.kind === "unknown" ? (
      flag(n.flag, col.accountKey, "setup-flag-net")
    ) : n.kind === "exact" ? (
      <strong data-testid="setup-net">{n.text}</strong>
    ) : (
      <strong data-testid="setup-net" data-bound={n.kind}>
        {n.flag === undefined ? n.text : flag(n.flag, col.accountKey, "setup-flag-net-bound")}
      </strong>
    );
  const rows: { key: string; label: string; render: (c: SetupColumn) => ReactNode }[] = [
    { key: "fee", label: labels.fee, render: (c) => feeCell(c) },
    { key: "fx", label: labels.fx, render: (c) => cell(c.fx, c) },
    { key: "cashback", label: labels.cashback, render: (c) => cell(c.cashback, c) },
    { key: "rate", label: labels.rate, render: (c) => rateCell(c) },
  ];
  return (
    <TableWrap tabIndex={0} role="region" aria-label={labels.tableLabel}>
      <Table data-testid="best-setup-table">
        <thead>
          <tr>
            <Th scope="col">
              <span className="sr-only">{labels.product}</span>
            </Th>
            {columns.map((c) => (
              <Th
                key={c.id}
                scope="col"
                data-testid="setup-col"
                data-tone={c.tone}
                className={cn(c.tone === "recommended" && "text-ink")}
              >
                <div className="setup-col-head">
                  {c.art !== undefined && (
                    <CardArt
                      product={c.art.product ?? c.name}
                      {...(c.art.bank === undefined ? {} : { bank: c.art.bank })}
                      {...(c.art.network === undefined ? {} : { network: c.art.network })}
                    />
                  )}
                  <div className="font-medium text-ink normal-case text-[0.85rem] [overflow-wrap:anywhere] max-w-full">
                    {c.name}
                  </div>
                  {c.sub !== undefined && <div className="cell-sub normal-case">{c.sub}</div>}
                  <div className="cell-sub normal-case">{c.tag}</div>
                </div>
              </Th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} data-testid={`setup-row-${r.key}`}>
              <Th scope="row">{r.label}</Th>
              {columns.map((c) => (
                <Td key={c.id}>{r.render(c)}</Td>
              ))}
            </tr>
          ))}
          <tr data-testid="setup-row-net">
            <Th scope="row">{labels.net}</Th>
            {columns.map((c) => (
              <Td key={c.id}>
                {netCellNode(c.net, c)}
                {c.marker !== undefined && (
                  <div className="cell-sub" data-testid="setup-marker">
                    {c.marker}
                  </div>
                )}
                {(c.conditions !== undefined || c.sourceNote !== undefined) && (
                  <details data-testid="setup-conditions" className="cell-sub">
                    <summary>{labels.terms}</summary>
                    {(c.conditions ?? []).map((line) => (
                      <p key={line} lang="nl" className="m-0">
                        {line}
                      </p>
                    ))}
                    {c.sourceNote !== undefined && (
                      <p data-testid="setup-source-note" className="m-0">
                        {c.sourceNote}
                      </p>
                    )}
                  </details>
                )}
                {c.issues.map((f) => flag(f, c.accountKey, "setup-flag-card"))}
              </Td>
            ))}
          </tr>
        </tbody>
      </Table>
    </TableWrap>
  );
}
