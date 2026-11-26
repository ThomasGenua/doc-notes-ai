import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { VIEW_READINESS, PILOT_VIEWS, isArchivedView, isViewEnabled } from './viewReadiness';
import { VIEW_PERMISSIONS, hasViewPermission } from '@/hooks/useRoleAccess';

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
    // Archived entries are the deliberate exception: Index.tsx no longer
    // imports or dispatches them. Everything else must still have a branch.
    const stale = Object.keys(VIEW_READINESS).filter(
      (key) => !dispatched.includes(key) && !isArchivedView(key),
    );
    expect(
      stale,
      'VIEW_READINESS entries for views Index.tsx no longer dispatches. Remove them, ' +
        'or mark them archived if the component moved to _archive/.',
    ).toEqual([]);
  });

  it('dispatches no screen it says it archived', () => {
    // An archived screen is a deleted screen that stays legible in the
    // inventory. If a branch comes back, the archive is a label rather than a
    // fact — and the bundle ships code nobody maintains again.
    const archived = Object.keys(VIEW_READINESS).filter(isArchivedView).sort();
    expect(archived).toEqual([
      'ar-aging',
      'batch-eligibility',
      'ccda-import',
      'edi-export',
      'era-import',
      'mips-dashboard',
      'patient-kiosk',
    ]);
    for (const key of archived) {
      expect(VIEW_READINESS[key].status, key).toBe('disabled');
      expect(dispatched, `${key} is archived but Index.tsx still renders it`).not.toContain(key);
      expect(isViewEnabled(key), `${key} is archived but the gate would open it`).toBe(false);
    }
  });

  it('keeps the disabled screens that still explain themselves in the dispatcher', () => {
    // These two are deliberately gated, not archived: the screen exists to say
    // why it is off. They are the reason the archive check above is scoped to
    // the "Archived 2026-11:" marker rather than every disabled entry.
    for (const key of ['device-integrations', 'direct-messaging']) {
      expect(VIEW_READINESS[key].status, key).toBe('disabled');
      expect(isArchivedView(key), key).toBe(false);
      expect(dispatched, key).toContain(key);
      expect(isViewEnabled(key), key).toBe(false);
    }
  });

  it('ships a pilot surface that is the scribe workflow', () => {
    // Named explicitly. If a screen is added to the pilot, that is a decision
    // about what the product sells and it should be visible in a diff here
    // rather than only in the registry.
    expect([...PILOT_VIEWS].sort()).toEqual([
      // Practice modules clinically approved for the pilot on 2026-11-08,
      // covered by e2e/practice-modules.spec.ts.
      'annual-exam',
      'daily-schedule',
      'dashboard',
      'day-closeout',
      'econsults',
      'group-visits',
      'note-detail',
      'notes',
      'patient-detail',
      'patients',
      // What follows the note: a referral letter to a specialist, written from
      // the chart and a signed note (docs/referral-letters.md).
      'referral-letter',
      'reports',
      // Not part of the documentation workflow, but a build that ships no way
      // to enable two-factor authentication or change a password is not a
      // product for health records. The nudge that prompts for 2FA pointed at
      // a screen the gate was refusing.
      'security-settings',
      'settings',
      'vitals',
      'vitals-form',
      'voice-notes',
      // What a patient takes to an employer or a school (docs/work-notes.md).
      'work-note',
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
    // was not. The last one was reminder-settings, which now persists through
    // /reminders/settings and is acted on by the hourly job. Zero is the
    // correct count from here: a new demo is the defect re-entering.
    const demos = Object.entries(VIEW_READINESS).filter(([, v]) => v.status === 'demo');
    expect(demos, 'a demo screen reports success and stores nothing').toEqual([]);
    expect(demos.some(([key]) => PILOT_VIEWS.includes(key))).toBe(false);
  });

  it('has no remaining partial screens', () => {
    // The last partial was PDF template prefs in localStorage. A new partial
    // is a known defect re-entering the inventory — name it, do not omit it.
    const leftover = Object.entries(VIEW_READINESS)
      .filter(([, v]) => v.status === 'partial')
      .map(([key]) => key);
    expect(leftover).toEqual([]);
  });
});

describe('the pilot gate', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('opens the pilot and the consultation tools the launch surface enables', () => {
    const reachable = Object.keys(VIEW_READINESS).filter((key) => isViewEnabled(key));
    for (const key of PILOT_VIEWS) expect(reachable).toContain(key);
    expect(reachable).toContain('chat');
    expect(reachable).toContain('appointment-calendar');
    expect(reachable).not.toContain('billing-dashboard');
    expect(reachable).not.toContain('patient-kiosk');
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

  it('opens the whole surface when VITE_ENABLE_ALL_VIEWS is set, except what was archived', () => {
    vi.stubEnv('VITE_ENABLE_ALL_VIEWS', '1');
    expect(isViewEnabled('prescriptions')).toBe(true);
    expect(isViewEnabled('reminder-settings')).toBe(true);
    // Archived screens were removed from the dispatcher, so there is no screen
    // for the flag to open. It must not claim one is reachable.
    expect(isViewEnabled('patient-kiosk')).toBe(false);
    expect(isViewEnabled('batch-eligibility')).toBe(false);
  });
});

/**
 * The permission table now fails CLOSED — a view with no entry is refused.
 *
 * That is only safe because of the first test below. Without it, forgetting an
 * entry stops being a silent "allowed" and becomes a screen nobody can open,
 * which is a worse failure and just as quiet. The rule and its coverage have to
 * ship together.
 */
describe('view permissions', () => {
  const dispatched = dispatchedViews(index);

  it('gives every dispatched view a rule', () => {
    const missing = dispatched.filter((key) => !(key in VIEW_PERMISSIONS));
    expect(
      missing,
      'View(s) with no VIEW_PERMISSIONS entry. Absent means DENIED, so this ' +
        'would be a screen nobody can reach. Use [] for "open to any signed-in user".',
    ).toEqual([]);
  });

  it('denies a view it has never heard of', () => {
    expect(hasViewPermission('not-a-real-view', ['view_patients'])).toBe(false);
  });

  it('treats an empty requirement as open, and a listed one as required', () => {
    expect(hasViewPermission('dashboard', [])).toBe(true);
    expect(hasViewPermission('patients', [])).toBe(false);
    expect(hasViewPermission('patients', ['view_patients'])).toBe(true);
    // Any-of, not all-of.
    expect(hasViewPermission('patients', ['view_patients', 'something_else'])).toBe(true);
  });

  it('gates the chart, the note and prescribing — the ones that had no rule at all', () => {
    // Named explicitly because these eleven were the gap: absent meant allowed,
    // so the permission model did not apply to the chart or the note.
    expect(hasViewPermission('patient-detail', [])).toBe(false);
    expect(hasViewPermission('patient-detail', ['view_patients'])).toBe(true);
    expect(hasViewPermission('note-detail', [])).toBe(false);
    expect(hasViewPermission('note-detail', ['view_notes'])).toBe(true);
    // Creating a prescription needs more than being allowed to read them.
    expect(hasViewPermission('prescription-form', ['view_prescriptions'])).toBe(false);
    expect(hasViewPermission('prescription-form', ['edit_prescriptions'])).toBe(true);
  });
});
