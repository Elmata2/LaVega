import { useAppLocale } from "../appLocale.js";
import { shellCopy } from "../copy/shell.js";
import type { ShellNotice } from "../shellNotice.js";
import StatusLine, { type StatusTone } from "./ui/StatusLine.js";

const wentWell = (n: ShellNotice) => n.kind === "bank-linked" || n.kind === "bank-refreshed";

/** What went well and what did not, each in its own tone: a bank that was read must not look
 *  like an error, also when another bank failed. */
export default function NoticeLines({
  notices,
  tone,
  className,
}: {
  notices: readonly ShellNotice[];
  /** The tone of the notices that did not go well. */
  tone: Exclude<StatusTone, "success">;
  className?: string;
}) {
  const [locale] = useAppLocale();
  const text = (list: readonly ShellNotice[]) =>
    list.map((n) => shellCopy[locale].notice(n)).join(" ");
  const good = notices.filter(wentWell);
  const bad = notices.filter((n) => !wentWell(n));
  return (
    <>
      {good.length > 0 && (
        <StatusLine tone="success" role="status" className={className}>
          {text(good)}
        </StatusLine>
      )}
      {bad.length > 0 && (
        <StatusLine tone={tone} role="alert" className={className}>
          {text(bad)}
        </StatusLine>
      )}
    </>
  );
}
