import { describe, it, expect } from 'vitest';
import { readFileSync, globSync, existsSync } from 'node:fs';
import { join, dirname, resolve, relative } from 'node:path';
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
 * THE FIRST VERSION OF THIS TEST HAD THE BUG IT WAS WRITTEN TO CATCH. It
 * checked two files by name — DashboardView and GlobalSearch — and reported
 * green while the dashboard still had dead links, because the widgets it
 * renders navigate on their own: AbnormalLabsWidget opens `labs` and
 * PrescriptionRenewalQueue opens `prescriptions`, and neither is in the pilot.
 * A hand-written list of files to check is a list that goes stale the first
 * time a component is extracted.
 *
 * So the file list is derived instead. Every pilot view's component tree is
 * walked through the import graph, and every literal navigation target found
 * anywhere in it must either be in the pilot or sit in a file that guards with
 * isViewEnabled.
 *
 * What it still cannot see: a target assembled at runtime. Those are reported
 * as a count rather than passed over silently, because a checker that analyses
 * part of the tree while printing "no problems" is the failure this file has
 * already made once.
 */

const SRC = 'src';

/**
 * Resolves an import specifier to a file, or null for a package.
 *
 * Always returns a path relative to the working directory. `@/` and `./`
 * otherwise resolve to different shapes — one relative, one absolute — and the
 * same file reached both ways would be walked twice and compared unequal.
 */
function resolveImport(fromFile: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith('@/')) base = join(SRC, spec.slice(2));
  else if (spec.startsWith('.')) base = relative(process.cwd(), resolve(dirname(fromFile), spec));
  else return null;
  // node:path emits backslashes on Windows; every literal this file compares
  // against is written with forward slashes, so normalize once at the source.
  base = base.replace(/\\/g, '/');
  for (const ext of ['.tsx', '.ts', '/index.tsx', '/index.ts']) {
    if (existsSync(base + ext)) return base + ext;
  }
  return existsSync(base) ? base : null;
}

/** Everything reachable from a file through relative and @/ imports. */
function closure(entry: string): Set<string> {
  const seen = new Set<string>([entry]);
  const stack = [entry];
  while (stack.length) {
    const file = stack.pop()!;
    let source: string;
    try {
      source = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    for (const m of source.matchAll(/(?:from\s*|import\s*\(\s*)["']([^"']+)["']/g)) {
      const next = resolveImport(file, m[1]);
      if (next && !seen.has(next)) {
        seen.add(next);
        stack.push(next);
      }
    }
  }
  return seen;
}

/** Literal view keys a file navigates to. */
function navigationTargets(source: string): string[] {
  return [
    ...new Set(
      [...source.matchAll(/(?:onNavigate|setCurrentView)\(\s*['"]([a-z0-9-]+)['"]/g)].map((m) => m[1]),
    ),
  ];
}

/** Navigation calls whose destination is not a string literal. */
function unresolvableNavigations(source: string): number {
  const all = [...source.matchAll(/(?:onNavigate|setCurrentView)\(/g)].length;
  const literal = [...source.matchAll(/(?:onNavigate|setCurrentView)\(\s*['"][a-z0-9-]+['"]/g)].length;
  return all - literal;
}

/**
 * Everything a pilot user can be shown.
 *
 * Seeded from the pilot views themselves plus the chrome Index.tsx renders
 * outside the gated block. NOT from Index.tsx, which lazy-imports every view
 * in the application and would pull the whole tree in regardless of the gate.
 */
function pilotReachableFiles(): string[] {
  const index = readFileSync('src/pages/Index.tsx', 'utf8');

  const importOf = new Map<string, string>();
  for (const m of index.matchAll(
    /(?:const\s+([A-Za-z0-9]+)\s*=\s*lazy\(\s*\(\)\s*=>\s*import\(|import\s+\{?\s*([A-Za-z0-9]+)\s*\}?\s+from\s+)["']([^"']+)["']/g,
  )) {
    const name = m[1] ?? m[2];
    if (name && !importOf.has(name)) importOf.set(name, m[3]);
  }

  const dispatch = new Map<string, string>();
  for (const m of index.matchAll(/currentView === ["']([a-z0-9-]+)["']\s*&&/g)) {
    const tag = index.slice(m.index!, m.index! + 400).match(/<([A-Z][A-Za-z0-9]*)/);
    if (tag && !dispatch.has(m[1])) dispatch.set(m[1], tag[1]);
  }

  const CHROME = ['Sidebar', 'MobileClinicNav', 'TwoFactorNudge', 'KeyboardShortcutsDialog', 'SessionTimeoutWarning', 'OnboardingWizard'];
  const seeds = [
    ...CHROME.map((name) => importOf.get(name)),
    ...PILOT_VIEWS.map((key) => importOf.get(dispatch.get(key) ?? '')),
  ];

  const files = new Set<string>();
  for (const spec of seeds) {
    if (!spec) continue;
    const entry = resolveImport('src/pages/Index.tsx', spec);
    if (entry) for (const f of closure(entry)) files.add(f);
  }
  return [...files].filter((f) => f.endsWith('.tsx'));
}

describe('in-app navigation under the pilot gate', () => {
  const reachable = pilotReachableFiles();

  it('walks a real component tree', () => {
    // Without this the checks below pass by iterating over nothing, which is
    // exactly how the first version of this file reported green while the
    // dashboard was full of dead ends.
    expect(reachable.length).toBeGreaterThan(20);
    expect(reachable.some((file) => file.split('\\').join('/').endsWith('src/components/medical/DashboardView.tsx'))).toBe(true);
    // Rendered by Today rather than dispatched, which is the case a
    // hand-written file list would miss.
    expect(reachable.some((file) => file.split('\\').join('/').endsWith('src/components/medical/OnboardingChecklist.tsx'))).toBe(true);
  });

  it('offers no route the gate would refuse', () => {
    const offenders: string[] = [];

    for (const file of reachable) {
      const source = readFileSync(file, 'utf8');
      const guards = source.includes('isViewEnabled');
      for (const target of navigationTargets(source)) {
        if (!VIEW_READINESS[target]) {
          offenders.push(`${file}: navigates to "${target}", which no view provides`);
        } else if (!PILOT_VIEWS.includes(target) && !guards) {
          offenders.push(`${file}: navigates to gated "${target}" with no isViewEnabled guard`);
        }
      }
    }

    expect(
      offenders,
      'Navigation a pilot user can reach that the gate will refuse. Guard it with ' +
        'isViewEnabled, or do not offer it.',
    ).toEqual([]);
  });

  it('reports how much it cannot see', () => {
    // Runtime-assembled targets. Counted rather than ignored: if this grows,
    // the check above is covering proportionally less than it appears to.
    const unresolvable = reachable
      .map((f) => [f, unresolvableNavigations(readFileSync(f, 'utf8'))] as const)
      .filter(([, n]) => n > 0);

    const total = unresolvable.reduce((sum, [, n]) => sum + n, 0);
    // Deliberately an assertion on a known number rather than a console line
    // nobody reads. If it moves, someone looks at why.
    expect(total, `Navigations with a non-literal target:\n${unresolvable.map(([f, n]) => `  ${f}: ${n}`).join('\n')}`).toBeLessThanOrEqual(12);
  });

  it('every navigation target in the tree names a real view', () => {
    // Wider than the pilot: a target with no entry in VIEW_READINESS is a view
    // nothing dispatches, which empties the main pane with no error at all.
    // One such entry — "SDOH Referrals" — was already found and removed by hand.
    const files = globSync('src/components/**/*.tsx', { cwd: process.cwd() })
      // Archived components are not part of the application tree. They are
      // kept for history, not audited for links they can no longer render.
      .filter((f) => !f.split('\\').join('/').includes('/_archive/'));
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
