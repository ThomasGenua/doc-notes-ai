import { installClientFaultShield } from '@/lib/clientFaultShield';
installClientFaultShield();
import { createRoot } from "react-dom/client";
import { Suspense, type ComponentType } from "react";
import Root from './Root';
import { HelmetProvider } from "react-helmet-async";
import "./index.css";
import { installGlobalErrorHandlers } from "./lib/errorTracker";
import { registerServiceWorker } from "./lib/serviceWorker";

// A document boundary, not another view inside the authenticated clinical app.
// /practice never mounts auth, profile sync, query caches, telemetry or sockets.
const practice = window.location.pathname.replace(/\/+$/, '') === '/practice';
if (!practice) {
  installGlobalErrorHandlers();
  registerServiceWorker();
}
// Back/forward must not resurrect a suspended clinical shell or its old cache.
window.addEventListener('pageshow', event => { if (event.persisted) window.location.reload(); });

// Keep the clinical application out of the rehearsal's module graph entirely.
// Resolved before mounting: a lazy() entry would first commit a "Loading…"
// fallback over the prerendered document, blanking it and leaving a window with
// neither the static nor the live controls. A failed chunk load reaches the
// client fault shield's unhandled-rejection handler.
const entry: Promise<{ default: ComponentType }> = practice ? import('./pages/PracticeEncounter') : import('./App');
void entry.then(({ default: Entry }) => createRoot(document.getElementById("root")!).render(
  <HelmetProvider>
    <Suspense fallback={<p role="status" className="p-8">Loading…</p>}><Root Entry={Entry} /></Suspense>
  </HelmetProvider>
));
