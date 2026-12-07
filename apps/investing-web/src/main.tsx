import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { App } from "./app";
import "./styles/tokens.css";
import "./styles/mobile.css";

/* Telemetry widgets are not part of the first paint: each loads its own small
 * chunk after render, so analytics never sits between the shell and the data. */
const Analytics = lazy(() =>
  import("@vercel/analytics/react").then((module) => ({ default: module.Analytics })),
);
const SpeedInsights = lazy(() =>
  import("@vercel/speed-insights/react").then((module) => ({ default: module.SpeedInsights })),
);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, "") || undefined}>
      <App />
    </BrowserRouter>
    <Suspense fallback={null}>
      <Analytics />
      <SpeedInsights />
    </Suspense>
  </StrictMode>,
);

/* Error reporting is a side effect, not a render dependency. Loading it after
 * the first render keeps the Sentry SDK out of the entry chunk, so the shell
 * paints without waiting for it. `observability.ts` is unchanged and still
 * no-ops without a DSN. */
void import("./observability").then(({ initInvestingWebSentry }) => initInvestingWebSentry());
