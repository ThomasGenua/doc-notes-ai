import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import { viewSurface } from "./viewSurface.mjs";

/**
 * Compiles the screens a build does not ship out of it.
 *
 * `isViewEnabled` refuses to RENDER a screen outside the shipped surface, which
 * was never the whole job: Index.tsx names every screen in a
 * `lazy(() => import(...))`, so the bundler emitted all of them regardless. A
 * production build then carried billing, interoperability and clinical-decision
 * code the running application refuses to open — code nobody had reviewed,
 * sitting in an artifact handed to a clinic.
 *
 * This resolves those modules to a stub at build time, so the code is absent
 * rather than merely unreachable. The surface is the pilot screens plus the V1
 * launch list (build/viewSurface.mjs reads both from viewReadiness.ts), so a
 * screen is shipped exactly when the application would open it.
 */
const MEDICAL_DIR = fileURLToPath(new URL("../src/components/medical/", import.meta.url));

export function pilotSurfacePlugin({ fullSurface, legacy }: { fullSurface: boolean; legacy: boolean }): Plugin {
  const blocked = new Set(viewSurface({ legacy }).stripped);
  return {
    name: "pilot-surface",
    apply: "build",
    enforce: "pre",
    resolveId(source, importer) {
      if (fullSurface) return null;
      if (!importer) return null;
      const name = source.split("/").pop();
      if (!name || !blocked.has(name)) return null;
      if (!source.startsWith("@/components/medical/") && !source.includes("/components/medical/")) return null;
      return `\0pilot-stub:${name}`;
    },
    load(id) {
      if (!id.startsWith("\0pilot-stub:")) return null;
      const name = id.slice("\0pilot-stub:".length);
      // The name is pasted into the generated module as an identifier. Strip
      // anything that is not an identifier character, then require that nothing
      // was stripped and that the first character can start an identifier.
      const identifier = name.replace(/[^A-Za-z0-9_$]/g, "");
      if (identifier !== name || !/^[A-Za-z_$]/.test(identifier)) return null;
      // Rendered only if dispatch is ever reached for a screen the gate should
      // already have refused. It says so rather than failing blank.
      return `import { ViewNotInPilot } from ${JSON.stringify(MEDICAL_DIR + "ViewNotInPilot")};
export const ${identifier} = () => ViewNotInPilot({ viewKey: ${JSON.stringify(identifier)} });
export default ${identifier};
`;
    },
  };
}
