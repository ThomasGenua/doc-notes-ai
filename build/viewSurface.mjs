import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Which screens a build ships, read from src/lib/viewReadiness.ts.
 *
 * It mirrors isViewEnabled() with no flags set: a screen ships when its status
 * is 'pilot', or when it is listed in V1_ENABLED_VIEWS and is neither
 * 'disabled' nor 'demo'. VITE_ENABLE_LEGACY_VIEWS=true opens every screen
 * that is neither. A component behind any shipped screen is shipped; every
 * other screen component is stripped from the build.
 *
 * The registry is read as text rather than imported because the Vite config
 * cannot load application TypeScript (it reads import.meta.env). That parse is
 * held against the registry the application loads in src/lib/pilotSurface.test.ts.
 */
export const REGISTRY = fileURLToPath(new URL('../src/lib/viewReadiness.ts', import.meta.url));

export function viewRegistry(source = readFileSync(REGISTRY, 'utf8')) {
  const views = [];
  const entry = /'([a-z0-9-]+)':\s*\{\s*status:\s*'(\w+)',\s*component:\s*'(\w+)'/g;
  for (let m = entry.exec(source); m; m = entry.exec(source)) views.push({ key: m[1], status: m[2], component: m[3] });
  const set = /const V1_ENABLED_VIEWS = new Set\(\[([\s\S]*?)\]\)/.exec(source);
  const v1 = set ? [...set[1].matchAll(/'([a-z0-9-]+)'/g)].map((m) => m[1]) : [];
  return { views, v1 };
}

export function viewSurface({ legacy = false } = {}, registry = viewRegistry()) {
  const v1 = new Set(registry.v1);
  const opens = (view) => {
    if (view.status === 'disabled' || view.status === 'demo') return false;
    return legacy || view.status === 'pilot' || v1.has(view.key);
  };
  const shipped = new Set(registry.views.filter(opens).map((view) => view.component));
  const stripped = new Set(registry.views.map((view) => view.component).filter((component) => !shipped.has(component)));
  return { shipped: [...shipped].sort(), stripped: [...stripped].sort() };
}
