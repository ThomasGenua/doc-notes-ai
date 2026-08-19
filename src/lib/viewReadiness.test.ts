import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { VIEW_READINESS, PILOT_VIEWS, isViewEnabled } from './viewReadiness';

/**
 * The registry has to describe the application that exists, not the one it
 * described when it was written.
 *
 * An inventory nothing checks decays the same way types.ts did: a view gets
 * added and is silently absent, or gets deleted and lingers as an entry
 * claiming a screen is ready when there is no screen. Either way the file
 * stops being evidence and starts being decoration — and the whole point of
 * it is that somebody can trust what it says.
 */

const index = readFileSync('src/pages/Index.tsx', 'utf8');

/** Every `{currentView === "key" && …}` guard in the dispatcher. */
function dispatchedViews(source: string): string[] {
  return [...new Set([...source.matchAll(/currentView === ["']([a-z0-9-]+)["']\s*&&/g)].map((m) => m[1]))];
}

describe('the view readiness inventory', () => {
  const dispatched = dispatchedViews(index);

  it('parses a real dispatcher', () => {
    // Without this the two tests below pass by comparing two empty sets, which
    // is how an inventory check quietly stops checking anything at all.
    expect(dispatched.length).toBeGreaterThan(100);
  });

  it('classifies every view the application can render', () => {
    const missing = dispatched.filter((key) => !VIEW_READINESS[key]);
    expect(
      missing,
      'New view(s) with no entry in VIEW_READINESS. Classify them — a new screen ' +
        'is off by default, and "unreviewed" is a legitimate answer.',
    ).toEqual([]);
  });

  it('describes no view the application cannot render', () => {
    const stale = Object.keys(VIEW_READINESS).filter((key) => !dispatched.includes(key));
    expect(
      stale,
      'VIEW_READINESS entries for views Index.tsx no longer dispatches. Remove them.',
    ).toEqual([]);
  });

  it('ships a pilot surface that is the scribe workflow', () => {
    // Named explicitly. If a screen is added to the pilot, that is a decision
    // about what the product sells and it should be visible in a diff here
    // rather than only in the registry.
    expect([...PILOT_VIEWS].sort()).toEqual([
      'dashboard',
      'note-detail',
      'notes',
      'patient-detail',
      'patients',
      'settings',
      'voice-notes',
    ]);
  });

  it('gives every entry a reason', () => {
    const unexplained = Object.entries(VIEW_READINESS)
      .filter(([, v]) => v.note.trim().length < 20)
      .map(([key]) => key);
    expect(unexplained, 'A status with no evidence behind it is an opinion.').toEqual([]);
  });

  it('leaves no screen that reports success and stores nothing in the pilot', () => {
    const shipped = PILOT_VIEWS.map((key) => VIEW_READINESS[key]);
    expect(shipped.every((v) => v.status === 'pilot')).toBe(true);
    // demo screens are the ones that tell a user something was saved when it
    // was not. None of them may be reachable in the shipped default.
    const demos = Object.entries(VIEW_READINESS).filter(([, v]) => v.status === 'demo');
    expect(demos.length).toBeGreaterThan(0);
    expect(demos.some(([key]) => PILOT_VIEWS.includes(key))).toBe(false);
  });
});

describe('the pilot gate', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('refuses every view outside the pilot by default', () => {
    const reachable = Object.keys(VIEW_READINESS).filter((key) => isViewEnabled(key));
    expect(reachable.sort()).toEqual([...PILOT_VIEWS].sort());
  });

  it('refuses a view it has never heard of', () => {
    // The default has to be "no". A typo'd or newly added key that fell
    // through to `true` would reopen the whole surface silently.
    expect(isViewEnabled('some-view-that-does-not-exist')).toBe(false);
  });

  it('names screens it is actually holding back', () => {
    // Guards the guard: if the registry were empty, or every view were marked
    // pilot, the assertions above would still pass while gating nothing.
    const blocked = Object.keys(VIEW_READINESS).filter((key) => !isViewEnabled(key));
    expect(blocked.length).toBeGreaterThan(100);
    expect(blocked).toContain('prescriptions');
    expect(blocked).toContain('patient-kiosk');
  });

  it('opens the whole surface when VITE_ENABLE_ALL_VIEWS is set', () => {
    vi.stubEnv('VITE_ENABLE_ALL_VIEWS', '1');
    expect(isViewEnabled('prescriptions')).toBe(true);
    expect(isViewEnabled('patient-kiosk')).toBe(true);
  });
});
