import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { nonPilotComponents } from '../../build/pilotSurfacePlugin';
import { VIEW_READINESS } from './viewReadiness';

/**
 * The build plugin derives its blocklist from viewReadiness.ts by reading the
 * file, because a Vite config cannot import application TypeScript. That parse
 * is the weak point: if it ever stopped matching the registry's shape it would
 * return an empty list and quietly ship the whole surface again, with every
 * other check still green.
 *
 * So the parse is checked against the registry as the application actually
 * loads it.
 */
describe('the surface the pilot build compiles out', () => {
  const registryNonPilot = Object.values(VIEW_READINESS)
    .filter((v) => v.status !== 'pilot')
    .map((v) => v.component)
    .sort();

  it('matches the registry the application itself reads', () => {
    expect(nonPilotComponents().sort()).toEqual(registryNonPilot);
  });

  it('is not empty, which is how a broken parse would look', () => {
    expect(nonPilotComponents().length).toBeGreaterThan(50);
  });

  it('never blocks a screen the pilot ships', () => {
    const blocked = new Set(nonPilotComponents());
    const pilot = Object.values(VIEW_READINESS)
      .filter((v) => v.status === 'pilot')
      .map((v) => v.component);
    expect(pilot.length).toBeGreaterThan(0);
    for (const component of pilot) {
      expect(blocked.has(component)).toBe(false);
    }
  });

  it('reads the registry rather than a copied list', () => {
    // A second hand-written list of 114 names is a list that drifts, and the
    // drift would be silent. This asserts the plugin has no such list.
    const src = readFileSync('build/pilotSurfacePlugin.ts', 'utf8');
    for (const component of registryNonPilot.slice(0, 20)) {
      expect(src).not.toContain(component);
    }
  });
});
