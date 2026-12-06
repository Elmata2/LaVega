/** The one "still reading" line the dashboard pages show while their data
 *  loads: one shape, one announcement, one wording. */
export function LoadingCard() {
  return (
    <div
      role="status"
      className="rounded-card border border-border bg-secondary/30 p-6 text-sm text-muted-foreground"
    >
      Loading dashboard…
    </div>
  );
}
