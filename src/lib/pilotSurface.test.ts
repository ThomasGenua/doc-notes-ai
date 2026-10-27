import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { viewRegistry, viewSurface } from '../../build/viewSurface.mjs';
import { VIEW_READINESS, isViewEnabled } from './viewReadiness';

/**
 * The build plugin and the bundle check derive the shipped surface from
 * viewReadiness.ts by reading the file, because a Vite config cannot import
 * application TypeScript. That parse is the weak point: if it ever stopped
 * matching the registry's shape it would ship the whole surface again, or strip
 * screens the product needs, with every other check still green.
 *
 * So the parse is checked against the registry as the application loads it,
 * and the surface against the gate the application itself applies.
 */
describe('the surface a build ships', () => {
  const { shipped, stripped } = viewSurface();

  it('reads every view the application registers', () => {
    expect(viewRegistry().views.map((v) => v.key).sort()).toEqual(Object.keys(VIEW_READINESS).sort());
  });

  it('ships exactly the screens the application opens', () => {
    const opened = new Set(Object.entries(VIEW_READINESS).filter(([key]) => isViewEnabled(key)).map(([, v]) => v.component));
    expect(shipped).toEqual([...opened].sort());
  });

  it('strips the rest, which is how a broken parse would not look', () => {
    expect(stripped.length).toBeGreaterThan(30);
    for (const component of stripped) expect(shipped).not.toContain(component);
  });

  it('never strips a pilot screen', () => {
    const pilot = Object.values(VIEW_READINESS).filter((v) => v.status === 'pilot').map((v) => v.component);
    expect(pilot.length).toBeGreaterThan(0);
    for (const component of pilot) expect(stripped).not.toContain(component);
  });

  it('ships every screen but disabled and demo ones when legacy views are on', () => {
    const legacy = viewSurface({ legacy: true });
    const closed = new Set(Object.values(VIEW_READINESS).filter((v) => v.status === 'disabled' || v.status === 'demo').map((v) => v.component));
    for (const component of legacy.stripped) expect(closed.has(component)).toBe(true);
  });

  it('reads the registry rather than a copied list', () => {
    // A second hand-written list of screen names is a list that drifts, and
    // the drift would be silent. Neither the plugin nor the reader has one.
    for (const file of ['build/pilotSurfacePlugin.ts', 'build/viewSurface.mjs']) {
      const src = readFileSync(file, 'utf8');
      for (const component of stripped.slice(0, 20)) expect(src, file).not.toContain(component);
    }
  });
});
