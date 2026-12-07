import { EmptyState } from "./EmptyState.js";

/** One dashboard read failed: the same empty state everywhere it is shown, so
 *  the shell and the lazy agent view do not fork the copy. */
export function DashboardError({ message }: { message: string }) {
  return <EmptyState title="Dashboard unavailable" description={message} />;
}
