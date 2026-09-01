import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

/**
 * Compiles the unreviewed surface out of a pilot build.
 *
 * `isViewEnabled` refuses to RENDER a screen outside the pilot, which is the
 * right runtime behaviour and was never the whole job: Index.tsx still names
 * every screen in a `lazy(() => import(...))`, so the bundler emitted all 114
 * of them regardless. A production build therefore shipped ~1.2 MB of billing,
 * interoperability and clinical-decision code that the running application
 * would refuse to open — code nobody had reviewed, sitting in an artifact
 * handed to a clinic.
 *
 * This resolves those modules to a stub at build time, so the code is absent
 * rather than merely unreachable. The list is derived from VIEW_READINESS
 * itself rather than maintained beside it, because a second hand-written list
 * of 114 names is a list that drifts, and the drift would be silent.
 */
const REGISTRY = fileURLToPath(new URL("../src/lib/viewReadiness.ts", import.meta.url));
const MEDICAL_DIR = fileURLToPath(new URL("../src/components/medical/", import.meta.url));

export function nonPilotComponents(): string[] {
  const src = readFileSync(REGISTRY, "utf8");
  const re = /'[a-z0-9-]+':\s*\{\s*status:\s*'(\w+)',\s*component:\s*'(\w+)'/g;
  const out: string[] = [];
  for (let m = re.exec(src); m; m = re.exec(src)) {
    if (m[1] !== "pilot") out.push(m[2]);
  }
  return out;
}

export function pilotSurfacePlugin(fullSurface: boolean): Plugin {
  const blocked = new Set(nonPilotComponents());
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
      // Rendered only if dispatch is ever reached for a screen the gate should
      // already have refused. It says so rather than failing blank.
      return `import { ViewNotInPilot } from ${JSON.stringify(MEDICAL_DIR + "ViewNotInPilot")};
export const ${name} = () => ViewNotInPilot({ viewKey: ${JSON.stringify(name)} });
export default ${name};
`;
    },
  };
}
