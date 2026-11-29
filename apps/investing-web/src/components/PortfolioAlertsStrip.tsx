import { useId, useState } from "react";
import { Link } from "react-router-dom";
import type { PortfolioAlert, PortfolioAlertAction, PortfolioAlertAgentAction } from "@lavega/core";
import { dismissAlert, useDismissedAlerts } from "../lib/alertsResource.js";

/** Dismissals are presentation choices, so the strip is the only place that
 *  hides an alert. Order comes from the server's deterministic sort. */
export function PortfolioAlertsStrip({
  alerts,
  onAgentAction,
}: {
  alerts: readonly PortfolioAlert[];
  onAgentAction?: (action: PortfolioAlertAgentAction) => void;
}) {
  const dismissed = useDismissedAlerts();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const active = alerts.filter((alert) => !dismissed.has(alert.id));
  if (active.length === 0) return null;
  const lead = active[0]!;
  const hasWarning = active.some((alert) => alert.severity === "warning");
  const action = (alert: PortfolioAlert, className: string) =>
    renderAction(alert.action, className, onAgentAction);

  return (
    <div
      data-portfolio-alerts="strip"
      className={`rounded-tile border px-4 py-3 text-sm ${
        hasWarning ? "border-warning/30 bg-warning/10" : "border-border bg-card"
      }`}
    >
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <p className="min-w-0 flex-1 break-words">
          <span className="font-semibold">{lead.title}.</span>{" "}
          <span className="text-muted-foreground">{lead.detail}</span>
        </p>
        <div className="flex shrink-0 items-center gap-3">
          {action(lead, "font-semibold text-accent underline-offset-2 hover:underline")}
          {active.length > 1 && (
            <button
              type="button"
              aria-expanded={open}
              aria-controls={panelId}
              onClick={() => setOpen((value) => !value)}
              className="rounded-chip px-2 py-1 text-xs font-semibold text-muted-foreground hover:text-foreground"
            >
              {open ? "Hide" : `${active.length} alerts`}
            </button>
          )}
          <DismissButton alert={lead} />
        </div>
      </div>
      {active.length > 1 && (
        <ul
          id={panelId}
          hidden={!open}
          className="mt-3 space-y-3 border-t border-border pt-3 text-sm"
        >
          {active.slice(1).map((alert) => (
            <li key={alert.id} className="space-y-1">
              <p className="break-words">
                <span className="font-semibold">{alert.title}.</span>{" "}
                <span className="text-muted-foreground">{alert.detail}</span>
              </p>
              <div className="flex flex-wrap items-center gap-3">
                {action(
                  alert,
                  "text-xs font-semibold text-accent underline-offset-2 hover:underline",
                )}
                <DismissButton alert={alert} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function DismissButton({ alert }: { alert: PortfolioAlert }) {
  return (
    <button
      type="button"
      aria-label={`Dismiss: ${alert.title}`}
      onClick={() => dismissAlert(alert.id)}
      className="rounded-chip px-2 py-1 text-xs font-semibold text-muted-foreground hover:text-foreground"
    >
      Dismiss
    </button>
  );
}

function renderAction(
  action: PortfolioAlertAction,
  className: string,
  onAgentAction: ((action: PortfolioAlertAgentAction) => void) | undefined,
) {
  if (action.kind === "position")
    return (
      <Link to={`/positions/${encodeURIComponent(action.symbol)}`} className={className}>
        {action.label}
      </Link>
    );
  return (
    <button type="button" onClick={() => onAgentAction?.(action)} className={className}>
      {action.label}
    </button>
  );
}
