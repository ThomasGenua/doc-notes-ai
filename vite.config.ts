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

/**
 * The public bridge is refused at runtime, but a production build that ships
 * with it enabled is still a footgun: someone sets VITE_ALLOW_PUBLIC_BRIDGE
 * for a demo and forgets to unset it, and the clinic's artifact silently
 * allows consultations on meet.jit.si. Refs #12.
 *
 * Refusing at CONFIGURE time is the point, same as the full-surface guard
 * above — by the time the bundle exists it is too late. Demos may still set
 * the flag, but only under a non-production mode (build:dev / full-surface).
 */
function refusePublicBridgeInProduction(mode: string, env: Record<string, string>): void {
  const allowed = (process.env.VITE_ALLOW_PUBLIC_BRIDGE ?? env.VITE_ALLOW_PUBLIC_BRIDGE) === "true";
  if (allowed && mode === "production") {
    throw new Error(
      "VITE_ALLOW_PUBLIC_BRIDGE=true is set for a production build. That permits " +
        "video visits on the public meet.jit.si bridge, where the room name is the " +
        "only access control there is. Set VITE_JITSI_DOMAIN to a private bridge and " +
        "leave VITE_ALLOW_PUBLIC_BRIDGE unset for any build that sees patients.",
    );
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  const legacy = (process.env.VITE_ENABLE_LEGACY_VIEWS ?? env.VITE_ENABLE_LEGACY_VIEWS) === "true";
  refusePublicBridgeInProduction(mode, env);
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
