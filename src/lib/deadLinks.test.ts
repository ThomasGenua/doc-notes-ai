import { describe, it, expect } from 'vitest';
import { readFileSync, globSync } from 'node:fs';
import { VIEW_READINESS, PILOT_VIEWS } from './viewReadiness';

/**
 * Navigation that leads somewhere the build will refuse.
 *
 * The pilot gate refuses non-pilot views at dispatch, which is correct, and it
 * made every in-app link to one of them a dead end. The sidebar was filtered
 * from the start; nothing else was. The dashboard — the landing screen — had
 * two of four stat tiles, three of four quick actions and two whole sections
 * pointing at gated views, and the global search returned prescriptions, labs,
 * immunizations and documents, none of which would open.
 *
 * That shape of bug is invisible to the other tests here. The gate refuses
 * correctly, the permission table is right, every unit test passes, and the
 * product still hands a clinician a tile that goes nowhere.
 *
 * This test does not try to find every dead link by static analysis — a
 * navigation target can be computed, and a checker that quietly analysed the
 * easy half while reporting green would be the same failure it is meant to
 * catch. It holds the two files that were actually fixed to the rule they now
 * follow, so a new unguarded link there fails the build and anywhere else is
 * still a matter of review.
 */

const GUARDED_FILES = [
  'src/components/medical/DashboardView.tsx',
  'src/components/medical/GlobalSearch.tsx',
];

/** Literal view keys a file navigates to. */
function navigationTargets(source: string): string[] {
  return [
    ...new Set(
      [...source.matchAll(/onNavigate\(\s*['"]([a-z0-9-]+)['"]/g)].map((m) => m[1]),
    ),
  ];
}

describe('in-app navigation under the pilot gate', () => {
  it('reads the files it claims to check', () => {
    // Without this the loop below passes by iterating over nothing, which is
    // how a guard stops guarding after a rename.
    for (const file of GUARDED_FILES) {
      const source = readFileSync(file, 'utf8');
      expect(source.length, file).toBeGreaterThan(500);
      expect(source, file).toContain('isViewEnabled');
    }
  });

  it('offers no route the gate would refuse, in the files that were fixed', () => {
    const offenders: string[] = [];

    for (const file of GUARDED_FILES) {
      const source = readFileSync(file, 'utf8');
      for (const target of navigationTargets(source)) {
        if (!VIEW_READINESS[target]) {
          offenders.push(`${file}: navigates to "${target}", which no view provides`);
          continue;
        }
        // A gated target is allowed only where the file guards it. Both files
        // route every gated destination through an isViewEnabled filter rather
        // than guarding each call site, so the presence of the target in a
        // filtered table is what makes it safe.
        if (!PILOT_VIEWS.includes(target) && !source.includes('isViewEnabled')) {
          offenders.push(`${file}: navigates to gated "${target}" with no isViewEnabled guard`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  it('every navigation target names a real view', () => {
    // Wider than the two files above, and the one thing worth checking
    // everywhere: a target with no entry in VIEW_READINESS is a view that does
    // not exist, which empties the main pane with no error at all. One such
    // entry — "SDOH Referrals" — was already found and removed by hand.
    const files = globSync('src/components/**/*.tsx', { cwd: process.cwd() });
    expect(files.length).toBeGreaterThan(100);

    const unknown: string[] = [];
    for (const file of files) {
      for (const target of navigationTargets(readFileSync(file, 'utf8'))) {
        if (!VIEW_READINESS[target]) unknown.push(`${file} → "${target}"`);
      }
    }

    expect(unknown, 'Navigation to a view key nothing dispatches.').toEqual([]);
  });
});
