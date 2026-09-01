import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import { fileURLToPath } from "node:url";
import { componentTagger } from "lovable-tagger";
import { pilotSurfacePlugin } from "./build/pilotSurfacePlugin";

// https://vitejs.dev/config/
/**
 * The full view surface is a TEST artifact, never a shippable one.
 *
 * The end-to-end suite needs a build containing screens the pilot does not
 * ship, because prescribing-safety covers a gate that lives on one of them.
 * That build is produced deliberately, under its own mode, and a production
 * build carrying the same flag is refused here rather than being allowed to
 * reach a clinic looking like the product.
 *
 * Refusing at CONFIGURE time is the point. A runtime check inside the
 * application cannot help: by then the unreviewed screens are already in the
 * artifact, which is the thing this is meant to prevent.
 */
function resolveFullSurface(mode: string): boolean {
  const requested = !!process.env.VITE_ENABLE_ALL_VIEWS;
  if (requested && mode === "production") {
    throw new Error(
      "VITE_ENABLE_ALL_VIEWS is set for a production build. The full view surface " +
        "includes screens nobody has reviewed and must never ship. Use " +
        "`npm run build:full-surface`, which builds the same bundle under a mode " +
        "that marks it as a test artifact.",
    );
  }
  return requested;
}

export default defineConfig(({ mode }) => ({
  server: {
    host: "::",
    port: 8080,
  },
  plugins: [
    pilotSurfacePlugin(resolveFullSurface(mode)),
    react(),
    mode === "development" && componentTagger(),
  ].filter(Boolean),
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
}));
