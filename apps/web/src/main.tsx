import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/modules.css";
import "./styles/shell.css";
import "./styles/charts.css";
import "./styles/blocks.css";
import "./styles/worldmap.css";
import "./styles/landing.css";
import "./styles/wizard.css";
import Root from "./Root";
import { initWebSentry } from "./observability";
import posthog, { posthogConfigured } from "./posthog";

void initWebSentry();

/* Both are analytics beacons that render nothing visible. Loading them as their
 * own chunks keeps them out of the entry a user needs to see the page. */
const Analytics = lazy(() =>
  import("@vercel/analytics/react").then((m) => ({ default: m.Analytics })),
);
const SpeedInsights = lazy(() =>
  import("@vercel/speed-insights/react").then((m) => ({ default: m.SpeedInsights })),
);

if (posthogConfigured) {
  posthog.logger.info("web client started", { event: "web_client_started", render_mode: "spa" });
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
    <Suspense fallback={null}>
      <Analytics />
      <SpeedInsights />
    </Suspense>
  </StrictMode>,
);
