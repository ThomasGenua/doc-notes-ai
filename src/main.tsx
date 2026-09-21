import { installClientFaultShield } from '@/lib/clientFaultShield';
installClientFaultShield();
import { createRoot } from "react-dom/client";
import { HelmetProvider } from "react-helmet-async";
import App from "./App.tsx";
import "./index.css";
import { installGlobalErrorHandlers } from "./lib/errorTracker";
import { registerServiceWorker } from "./lib/serviceWorker";

installGlobalErrorHandlers();
registerServiceWorker();

createRoot(document.getElementById("root")!).render(
  <HelmetProvider>
    <App />
  </HelmetProvider>
);
