// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render as renderRaw, screen, waitFor, cleanup, fireEvent, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { DemoModeProvider } from '@/hooks/useDemoMode';
import type { PatientNote } from '@/types/medical';

/**
 * The review-effort line in the sign dialog, and the number approval records.
 *
 * A failed read of the note's review sessions used to come back as a total of
 * zero, so the dialog said the note had been reviewed for a minute and approval
 * recorded 0 ms. It now comes back as "not available", and approval falls back
 * to this visit's own clock. Under a minute says so instead of rounding up to
 * one.
 */

const render = (ui: ReactElement) => renderRaw(<DemoModeProvider>{ui}</DemoModeProvider>);

const MIN = 60_000;
const seen = vi.hoisted(() => ({
  sessions: [] as Array<Record<string, unknown>>,
  sessionsFail: false,
  metrics: [] as Array<{ event: string; fields: Record<string, unknown> }>,
  clockMs: 0,
}));

function query(table?: string): Record<string, unknown> {
  const failing = table === 'note_review_sessions' && seen.sessionsFail;
  const rows = table === 'note_review_sessions' ? seen.sessions : [];
  const builder: Record<string, unknown> = {
    then: (resolve: (v: { data: unknown[] | null; error: { message: string } | null }) => unknown) =>
      Promise.resolve(resolve(failing ? { data: null, error: { message: 'boom' } } : { data: rows, error: null })),
  };
  for (const method of ['select', 'insert', 'update', 'delete', 'upsert', 'eq', 'neq', 'is', 'in', 'gt', 'gte', 'lt', 'lte', 'not', 'or', 'order', 'limit', 'range']) {
    builder[method] = () => builder;
  }
  builder.single = async () => ({ data: null, error: null });
  builder.maybeSingle = async () => ({ data: null, error: null });
  return builder;
}

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    functions: { invoke: vi.fn() },
    storage: { from: () => ({ createSignedUrl: vi.fn() }) },
    channel: () => ({
      on: function () { return this; },
      subscribe: function () { return this; },
      send: async () => {},
      track: async () => {},
      unsubscribe: async () => {},
    }),
    removeChannel: () => {},
    getChannels: () => [],
    from: (table: string) => query(table),
    rpc: async () => ({ data: null, error: null }),
  },
}));

/** The signed-in clinician. Set per test; the sign dialog reads who is signing from here. */
vi.mock('@/lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/client')>()),
  api: (await import('@/integrations/supabase/client')).supabase,
}));

const signer = vi.hoisted(() => ({ user: { id: 'phys-1' } as Record<string, unknown> }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: signer.user }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/hooks/useAuditLog', () => ({ useAuditLog: () => ({ logAction: async () => true }) }));
vi.mock('@/hooks/useVoiceDictation', () => ({
  useVoiceDictation: () => ({
    isListening: false, transcript: '', interimTranscript: '', isSupported: true, toggleListening: vi.fn(), clearTranscript: vi.fn(),
  }),
}));
// The clock this visit kept, independent of the rows in the database.
vi.mock('@/hooks/useReviewSessionSync', () => ({
  useReviewSessionSync: () => ({ activity: () => {}, read: () => seen.clockMs, closeForApproval: async () => {} }),
}));
vi.mock('@/lib/pilotMetrics', async () => {
  const actual = await vi.importActual<typeof import('@/lib/pilotMetrics')>('@/lib/pilotMetrics');
  return { ...actual, emitPilotMetric: (_id: unknown, event: string, fields: Record<string, unknown>) => seen.metrics.push({ event, fields }) };
});

const { NoteDetailView } = await import('./NoteDetailView');

const draft: PatientNote = {
  id: 'note-1',
  patientId: 'pat-1',
  patientName: 'A Patient',
  chiefComplaint: 'Cough',
  notes: 'Subjective:\nCough.\n\nPlan:\nFluids.',
  createdAt: new Date('2026-03-04T14:00:00Z'),
  updatedAt: new Date('2026-03-04T14:00:00Z'),
  status: 'pending_review',
  version: 1,
};

/** Days apart, minutes long — the case that used to report 16 instead of 31. */
const row = (id: string, device: string, day: number, hour: number, spanMin: number, activeMin: number) => {
  const opened = Date.UTC(2026, 2, day, hour);
  return {
    id,
    device_id: device,
    opened_at: new Date(opened).toISOString(),
    last_heartbeat_at: new Date(opened + spanMin * MIN).toISOString(),
    closed_at: new Date(opened + spanMin * MIN).toISOString(),
    active_ms: activeMin * MIN,
  };
};

const openSignDialog = async (onSave: () => Promise<boolean> = async () => true) => {
  render(<NoteDetailView note={draft} onBack={() => {}} onSave={onSave} />);
  fireEvent.click(screen.getAllByRole('button', { name: 'Sign and lock' })[0]!);
  return { dialog: await screen.findByRole('dialog'), onSave };
};

beforeEach(() => {
  signer.user = { id: 'phys-1' };
  seen.sessions = [];
  seen.sessionsFail = false;
  seen.metrics.length = 0;
  seen.clockMs = 0;
});

afterEach(() => cleanup());

describe('NoteDetailView — review effort in the sign dialog', () => {
  it('adds visits on different days and devices: 8 + 8 on a workstation and 15 on a laptop is 31 minutes', async () => {
    seen.sessions = [
      row('s1', 'workstation', 4, 14, 20, 8),
      row('s2', 'laptop', 4, 20, 30, 15),
      row('s3', 'workstation', 5, 14, 20, 8),
    ];
    const { dialog } = await openSignDialog();
    const summary = await within(dialog).findByTestId('review-effort-summary');
    await waitFor(() => expect(summary.textContent).toContain('Reviewed for 31 min across 3 visit(s) before signing'));
  });

  it('says "under a minute" rather than rounding a few seconds up to one', async () => {
    seen.sessions = [row('s1', 'workstation', 4, 14, 2, 0.4)];
    const { dialog } = await openSignDialog();
    const summary = await within(dialog).findByTestId('review-effort-summary');
    await waitFor(() => expect(summary.textContent).toContain('Reviewed for under a minute across 1 visit(s) before signing'));
    expect(summary.textContent).not.toMatch(/1 min/);
  });

  it('says the time is not available when the read failed, instead of a minute of review', async () => {
    seen.sessionsFail = true;
    const { dialog } = await openSignDialog();
    const summary = await within(dialog).findByTestId('review-effort-summary');
    await waitFor(() => expect(summary.textContent).toContain('Review time is not available for this note'));
    expect(summary.textContent).not.toMatch(/Reviewed for/);
  });

  it('says the same when no session was ever recorded', async () => {
    seen.sessions = [];
    const { dialog } = await openSignDialog();
    const summary = await within(dialog).findByTestId('review-effort-summary');
    await waitFor(() => expect(summary.textContent).toContain('Review time is not available for this note'));
  });
});

describe('NoteDetailView — the review time approval records', () => {
  const approve = async (onSave: () => Promise<boolean>) => {
    const { dialog } = await openSignDialog(onSave);
    await within(dialog).findByTestId('review-effort-summary');
    fireEvent.click(within(dialog).getByRole('checkbox'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sign and lock' }));
    await waitFor(() => expect(seen.metrics.some((m) => m.event === 'note_approved')).toBe(true));
    return seen.metrics.find((m) => m.event === 'note_approved')!.fields;
  };

  it('records the merged total across visits when the read worked', async () => {
    seen.sessions = [row('s1', 'workstation', 4, 14, 20, 8), row('s2', 'laptop', 4, 20, 30, 15), row('s3', 'workstation', 5, 14, 20, 8)];
    seen.clockMs = 3 * MIN;
    const fields = await approve(async () => true);
    expect(fields.durationMs).toBe(31 * MIN);
    expect(fields.durationSessions).toBe(3);
  });

  it('falls back to this visit\'s clock, not zero, when the read failed', async () => {
    seen.sessionsFail = true;
    seen.clockMs = 7 * MIN;
    const fields = await approve(async () => true);
    expect(fields.durationMs).toBe(7 * MIN);
    expect(fields.durationSessions).toBeNull();
  });

  it('does the same when no session row exists', async () => {
    seen.sessions = [];
    seen.clockMs = 5 * MIN;
    const fields = await approve(async () => true);
    expect(fields.durationMs).toBe(5 * MIN);
    expect(fields.durationSessions).toBeNull();
  });
});

describe('who the sign dialog says is signing', () => {
  // It read back the account's email: a clinician attesting to a record was
  // shown an address rather than the name the note is signed under.
  it('names the clinician, with the account beside it', async () => {
    signer.user = { id: 'phys-1', email: 'alice@clinic.ca', user_metadata: { full_name: 'Alice Okonkwo' } };
    const { dialog } = await openSignDialog();
    const row = within(dialog).getByText('Clinician').nextElementSibling!;
    expect(row.textContent).toBe('Alice Okonkwoalice@clinic.ca');
    expect(within(row as HTMLElement).getByText('Alice Okonkwo', { exact: false })).toBeTruthy();
  });

  it('falls back to the email when the account has no name', async () => {
    signer.user = { id: 'phys-1', email: 'alice@clinic.ca', user_metadata: { full_name: '  ' } };
    const { dialog } = await openSignDialog();
    expect(within(dialog).getByText('Clinician').nextElementSibling!.textContent).toBe('alice@clinic.ca');
  });
});

it('returns from signing to the exact medication passage and clears the attestation', async () => {
  const line = 'Continue ramipril 5 mg weekly';
  const notes = `${draft.notes}\n${line}.`;
  const onSave = vi.fn();
  render(<NoteDetailView note={{ ...draft, notes, aiDraft: notes.replace('weekly', 'daily') }} onBack={vi.fn()} onSave={onSave} />);
  const start = () => fireEvent.click(screen.getAllByRole('button', { name: 'Sign and lock' })[0]!);
  start();
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByText('Dosing frequency')).toBeTruthy();
  fireEvent.click(dialog.getByRole('checkbox'));
  fireEvent.click(dialog.getByRole('button', { name: 'Find in note' }));
  const field = document.querySelector<HTMLTextAreaElement>('#notes')!;
  await waitFor(() => expect(document.activeElement === field).toBe(true));
  expect(field.value.slice(field.selectionStart, field.selectionEnd)).toBe(line);
  expect(onSave).not.toHaveBeenCalled();
  start();
  expect(within(await screen.findByRole('dialog')).getByRole('checkbox').getAttribute('aria-checked')).toBe('false');
});
