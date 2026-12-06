import { setAlertsOwner } from "./alertsResource";
import { forgetDashboards } from "./dashboardResource";
import { forgetLayout } from "./layoutResource";
import { forgetPortfolioChats } from "./portfolioAgents";
import { resetSyncSession } from "./syncSession";

/* Everything this app keeps in module scope belongs to exactly one signed-in
 * account: the cached dashboard, the layout save queue, the dismissed alerts,
 * the portfolio chats and threads, and the sync snapshot plus its poll loop.
 * They outlive a route, so a sign-out or a switch to another account has to
 * drop them explicitly — otherwise the next person in this tab inherits the
 * previous owner's portfolio, conversations and in-flight poll. */

/** Drops every user-scoped cache. Order matters only in that the sync session
 *  goes first: its generation guard stops a poll already on the wire from
 *  republishing the old owner's state around the resets below.
 *
 *  Pass `keepOwner` when scoping a newly resolved session so any other
 *  account's persisted dashboard is erased while the incoming account keeps
 *  its own `localStorage` entry right before `setDashboardOwner` reads it. */
export function resetUserScopedCaches(options: { keepOwner?: string | null } = {}): void {
  resetSyncSession();
  forgetPortfolioChats();
  setAlertsOwner(null);
  forgetDashboards(options.keepOwner);
  forgetLayout();
}

/* The account the module-level caches were last scoped to. `undefined` means
 * "never scoped", which is not the same as anonymous: the first resolution of
 * a session still has to reset whatever a previous mount left behind (a sign-in
 * into another account without an unmount in between). */
let scopedOwner: string | null | undefined;

/** Scopes the module-level caches to `userId`, resetting in-memory caches and
 *  purging any other account's persisted dashboard when the owner changes.
 *  Returns whether it reset. */
export function scopeUserScopedCaches(userId: string | null): boolean {
  if (scopedOwner === userId) return false;
  scopedOwner = userId;
  resetUserScopedCaches({ keepOwner: userId });
  return true;
}
