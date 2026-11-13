import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react-swc";
import { fileURLToPath } from "node:url";
import { pilotSurfacePlugin } from "./build/pilotSurfacePlugin";
import { buildIdentity } from './build/buildIdentity';
import { prerenderPreviewPlugin } from './build/prerenderPreviewPlugin';

/**
 * The full view surface is a TEST artifact, never a shippable one.
 *
 * The end-to-end suite needs a build containing screens the product does not
 * ship, because some tests cover gates that live on those screens. That build
 * is produced deliberately, under its own mode, and a production build
 * carrying the same flag is refused here rather than being allowed to reach a
 * clinic looking like the product.
 *
 * Refusing at CONFIGURE time is the point. A runtime check inside the
 * application cannot help: by then the unreviewed screens are already in the
 * artifact, which is the thing this is meant to prevent.
 */
function resolveFullSurface(mode: string, env: Record<string, string>): boolean {
  const requested = !!(process.env.VITE_ENABLE_ALL_VIEWS || env.VITE_ENABLE_ALL_VIEWS);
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

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  const legacy = (process.env.VITE_ENABLE_LEGACY_VIEWS ?? env.VITE_ENABLE_LEGACY_VIEWS) === "true";
  return {
    define: { __GPTDOC_BUILD__: JSON.stringify(buildIdentity()) },
    build: { manifest: true },
    server: {
      host: "::",
      port: 5173,
    },
    plugins: [
      prerenderPreviewPlugin(),
      pilotSurfacePlugin({ fullSurface: resolveFullSurface(mode, env), legacy }),
      react(),
    ],
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
      },
    },
  };
});
