import { useEffect, useState } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { getSession, type SessionState } from "../lib/auth-client";
import { setAlertsOwner } from "../lib/alertsResource";
import { setDashboardOwner } from "../lib/dashboardResource";
import { setLayoutOwner } from "../lib/layoutResource";
import { scopeUserScopedCaches } from "../lib/userScope";

/* Gates the routes nested under it behind a signed-in session.
 *
 * "unconfigured" (no DATABASE_URL / BETTER_AUTH_SECRET) is local/self-hosted
 * dev without an auth backend at all — apps/server answers every /api/auth/*
 * call with 503 there, so this renders through unguarded, matching how the
 * app behaved before sign-up existed. Only a configured backend with no
 * session redirects to /sign-in. */
export function RequireAuth() {
  const [state, setState] = useState<SessionState | "loading">("loading");
  const location = useLocation();

  useEffect(() => {
    let current = true;
    void getSession().then((next) => {
      if (!current) return;
      const owner =
        next.status === "authenticated"
          ? next.user.id
          : next.status === "unconfigured"
            ? "local"
            : null;
      /* A different account means every user-scoped cache in module scope is
       * holding the previous one's portfolio, chats and sync snapshot. This
       * covers a switch from A to B without a sign-out in between, which the
       * sign-out hook alone cannot see. */
      scopeUserScopedCaches(owner);
      setDashboardOwner(owner);
      setLayoutOwner(owner);
      setAlertsOwner(owner);
      setState(next);
    });
    return () => {
      current = false;
    };
  }, []);

  if (state === "loading") return null;
  if (state.status === "anonymous")
    return <Navigate to="/sign-in" state={{ from: location }} replace />;
  return <Outlet />;
}
