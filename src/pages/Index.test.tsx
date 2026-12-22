// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import type { PatientNote } from '@/types/medical';
import * as readiness from '@/lib/viewReadiness';

/**
 * The shell's own behaviour: what it fetches and when, how it opens a note it
 * has not listed, where "New Consultation" goes in the pilot, and what happens
 * to the screen when a background permission refresh fails. The views are
 * stubbed to the handles the shell gives them; the views have their own tests.
 */

const USER = { id: 'phys-1' };
let noteRows: Array<Record<string, unknown>> = [];
let byIdRow: Record<string, unknown> | null = null;
let byIdError: { message: string } | null = null;
const reads: string[] = [];
let patientReads = 0;
let noteListReads = 0;
let deleteResult: { error: { message: string } | null } = { error: null };
const toastMock = vi.fn();

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      let byId = false;
      const chain: Record<string, unknown> = {};
      for (const method of ['select', 'is', 'order', 'neq', 'in', 'gte', 'lt', 'limit', 'range']) chain[method] = () => chain;
      chain.eq = (column: string) => { if (column === 'id') byId = true; return chain; };
      chain.maybeSingle = async () => { reads.push(`${table}:id`); return { data: table === 'patient_notes' ? byIdRow : null, error: byIdError }; };
      chain.delete = () => ({ eq: async () => deleteResult });
      chain.then = (resolve: (v: unknown) => void) => {
        if (table === 'patient_notes' && !byId) { noteListReads++; reads.push('patient_notes:list'); resolve({ data: noteRows, error: null }); }
        else if (table === 'patients') { patientReads++; reads.push('patients:list'); resolve({ data: [], error: null }); }
        else resolve({ data: [], error: null });
      };
      return chain;
    },
    storage: { from: () => ({ remove: async () => ({ error: null }) }) },
  },
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: USER, loading: false }) }));
vi.mock('@/hooks/useDemoMode', () => ({ useDemoMode: () => ({ isDemoMode: false, exitDemoMode: vi.fn() }), DEMO_USER: { id: 'demo' } }));
vi.mock('@/hooks/useAuditLog', () => ({ useAuditLog: () => ({ logAction: vi.fn() }) }));
vi.mock('@/hooks/useMedicalChat', () => ({ useMedicalChat: () => ({ messages: [], isLoading: false, error: null, sendMessage: vi.fn(), clearMessages: vi.fn() }) }));
vi.mock('@/hooks/useSessionTimeout', () => ({ useSessionTimeout: () => ({ showWarning: false, remainingSeconds: 0, extendSession: vi.fn(), logout: vi.fn() }) }));
vi.mock('@/hooks/useSecurityPreferences', () => ({ useSecurityPreferences: () => ({ sessionTimeoutMinutes: 30 }) }));
vi.mock('@/hooks/useKeyboardShortcuts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useKeyboardShortcuts')>()),
  useKeyboardShortcuts: () => undefined,
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: toastMock }) }));

let roles: { permissions: string[]; loading: boolean; error: string | null; revalidationError: string | null; retry: () => void } = {
  permissions: [], loading: false, error: null, revalidationError: null, retry: vi.fn(),
};
vi.mock('@/hooks/useRoleAccess', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useRoleAccess')>()),
  useRoleAccess: () => roles,
}));

// The shell around the views, and the views the tests reach, as stubs.
vi.mock('@/components/medical/Sidebar', () => ({
  Sidebar: (props: { onNewChat: () => void; onNewNote: () => void; onViewChange: (v: string) => void }) => (
    <nav>
      <button onClick={props.onNewChat}>New Consultation</button>
      <button onClick={props.onNewNote}>New Note</button>
      <button onClick={() => props.onViewChange('vitals-form')}>go vitals form</button>
      <button onClick={() => props.onViewChange('daily-schedule')}>go schedule</button>
      <button onClick={() => props.onViewChange('notes')}>go notes</button>
      <button onClick={() => props.onViewChange('voice-notes')}>go scribe</button>
    </nav>
  ),
}));
vi.mock('@/components/medical/MobileClinicNav', () => ({ MobileClinicNav: () => null }));
vi.mock('@/components/medical/GlobalSearch', () => ({ GlobalSearch: () => null }));
vi.mock('@/components/medical/KeyboardShortcutsDialog', () => ({ KeyboardShortcutsDialog: () => null }));
vi.mock('@/components/medical/SessionTimeoutWarning', () => ({ SessionTimeoutWarning: () => null }));
vi.mock('@/components/auth/TwoFactorNudge', () => ({ TwoFactorNudge: () => null }));
vi.mock('@/components/DemoBanner', () => ({ DemoBanner: () => null }));
vi.mock('@/components/medical/PlanAccessNotices', () => ({
  PlanAccessNotices: ({ view, onSeePlans }: { view: string; onSeePlans: () => void }) => (
    <button data-testid="plan-notices" data-view={view} onClick={onSeePlans}>plans</button>
  ),
}));
vi.mock('@/components/medical/DashboardView', () => ({
  DashboardView: (props: { onOpenNote: (id: string) => void }) => (
    <button onClick={() => props.onOpenNote('note-new')}>open note note-new</button>
  ),
}));
vi.mock('@/components/medical/NotesListView', () => ({
  NotesListView: (props: { notes: PatientNote[]; onSelectNote: (n: PatientNote) => void }) => (
    <ul>{props.notes.map(n => <li key={n.id}><button onClick={() => props.onSelectNote(n)}>{`list ${n.id}`}</button></li>)}</ul>
  ),
}));
vi.mock('@/components/medical/NoteDetailView', () => ({
  NoteDetailView: (props: { note: PatientNote | null; onDelete?: (id: string) => Promise<boolean | void> }) => (
    <div>
      <p>{`note ${props.note?.id}: sections=${(props.note?.sections ?? []).map(s => s.heading).join('|')}; template=${props.note?.templateName}; lang=${props.note?.noteLanguage}/${props.note?.encounterLanguage}`}</p>
      <button onClick={() => void props.onDelete?.(props.note!.id)}>delete this note</button>
    </div>
  ),
}));
vi.mock('@/components/medical/VoiceNotesView', () => ({
  VoiceNotesView: (props: { onAttached?: (id: string) => void; onOpenNote?: (id: string) => void }) => (
    <div>
      <p>scribe view</p>
      <button onClick={() => props.onAttached?.('note-new')}>attach done</button>
      <button onClick={() => props.onOpenNote?.('note-new')}>open attached</button>
    </div>
  ),
}));
vi.mock('@/components/medical/VitalsFormView', () => ({ VitalsFormView: () => <p>vitals form</p> }));
vi.mock('@/components/medical/DailyScheduleView', () => ({ DailyScheduleView: () => <p>schedule</p> }));
vi.mock('@/components/medical/ChatView', () => ({ ChatView: () => <p>chat view</p> }));
vi.mock('@/components/medical/SubscriptionView', () => ({ SubscriptionView: () => <p>subscription view</p> }));

const { default: Index } = await import('./Index');
const { planStatusStore } = await import('@/lib/planStatusStore');
const { onPlanRefused } = await import('@/lib/planAccess');

const row = (id: string, over: Record<string, unknown> = {}) => ({
  ai_draft: null, appointment_id: null, audio_duration_seconds: null, audio_path: null, chief_complaint: 'Cough', content_hash: null,
  created_at: '2026-09-01T10:00:00Z', diagnosis: null, encounter_language: 'fr', follow_up_date: null, id, note_language: 'fr', notes: 'Subjective:\nToux',
  patient_id: 'pat-1', patient_name: 'Ada Okoye', physician_id: 'phys-1', regenerated_at: null, rejection_reason: null,
  sections: [{ heading: 'Subjective', text: 'Toux' }], signed_at: null, signed_by: null, status: 'soap_pending', template_name: 'Consultation',
  transcript: null, transcript_turns: null, treatment_plan: null, updated_at: '2026-09-01T10:05:00Z', version: 1, ...over,
});

const mount = (at = '/app') => render(<HelmetProvider><MemoryRouter initialEntries={[at]}><Index /></MemoryRouter></HelmetProvider>);

beforeEach(() => {
  noteRows = []; byIdRow = null; byIdError = null; reads.length = 0; patientReads = 0; noteListReads = 0; deleteResult = { error: null };
  toastMock.mockReset();
  roles = { permissions: ['view_dashboard', 'view_notes', 'view_patients', 'view_vitals', 'view_appointments', 'create_notes', 'edit_notes'], loading: false, error: null, revalidationError: null, retry: vi.fn() };
});
afterEach(async () => {
  cleanup();
  // Let any request a test started settle while the environment still exists.
  // currentPracticeId logs a failed lookup, and a console call that arrives
  // after the worker tears down is an EnvironmentTeardownError that fails the
  // whole file even though every case passed.
  await new Promise((resolve) => setTimeout(resolve, 0));
});

describe('the way to the Subscription screen', () => {
  it('opens on the dashboard, and on Subscription when Stripe or setup sends the clinician back', async () => {
    mount();
    expect((await screen.findByTestId('plan-notices')).getAttribute('data-view')).toBe('dashboard');
    cleanup();
    for (const address of ['/app?billing=success&session_id=cs_test_1', '/app?billing=cancelled', '/app?billing=plans']) {
      mount(address);
      await screen.findByText('subscription view');
      expect(screen.getByTestId('plan-notices').getAttribute('data-view')).toBe('subscription');
      cleanup();
    }
  });

  it('takes the clinician there from the plan notice', async () => {
    mount();
    fireEvent.click(await screen.findByTestId('plan-notices'));
    await screen.findByText('subscription view');
  });
});

describe('opening a note the list has not read', () => {
  it('reads the row itself instead of silently doing nothing', async () => {
    byIdRow = row('note-new', { sections: [{ heading: 'Plan', text: 'Rest' }], template_name: 'Physio', note_language: 'pt-BR' });
    mount();
    await waitFor(() => expect(noteListReads).toBeGreaterThan(0));
    fireEvent.click(await screen.findByText('open note note-new'));
    await screen.findByText(/note note-new: sections=Plan; template=Physio; lang=pt-BR\/fr/);
    expect(reads).toContain('patient_notes:id');
  });

  it('says so when the note cannot be opened, in the clinician\'s language', async () => {
    byIdRow = null;
    mount();
    fireEvent.click(await screen.findByText('open note note-new'));
    await waitFor(() => expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({ title: 'That note could not be opened', variant: 'destructive' })));
    expect(screen.queryByText(/^note note-new/)).toBeNull();
  });

  it('tells a failed read from a missing note', async () => {
    byIdError = { message: 'offline' };
    mount();
    fireEvent.click(await screen.findByText('open note note-new'));
    await waitFor(() => expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({ description: expect.stringContaining('could not be loaded') })));
  });

  it('opens a note that is already listed without another read', async () => {
    noteRows = [row('note-new')];
    mount();
    await waitFor(() => expect(noteListReads).toBeGreaterThan(0));
    // Let the list settle into state before the dashboard asks for the note.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    fireEvent.click(await screen.findByText('open note note-new'));
    await screen.findByText(/note note-new:/);
    expect(reads).not.toContain('patient_notes:id');
  });
});

describe('the notes list keeps what the note was saved with', () => {
  it('carries sections, template name and both languages through to the note screen', async () => {
    noteRows = [row('note-1', { sections: [{ heading: 'Subjective', text: 'Toux' }, { heading: 'Plan', text: 'Repos' }], template_name: 'Consultation', note_language: 'fr', encounter_language: 'es' })];
    mount();
    fireEvent.click(await screen.findByText('go notes'));
    fireEvent.click(await screen.findByText('list note-1'));
    await screen.findByText('note note-1: sections=Subjective|Plan; template=Consultation; lang=fr/es');
  });
});

describe('after a note is attached from the scribe', () => {
  it('reads the list again, so the note is there without a reload', async () => {
    mount();
    await waitFor(() => expect(noteListReads).toBe(1));
    fireEvent.click(await screen.findByText('go scribe'));
    fireEvent.click(await screen.findByText('attach done'));
    await waitFor(() => expect(noteListReads).toBe(2));
  });
});

describe('New Consultation', () => {
  it('opens the scribe while chat is not part of the pilot', async () => {
    const realIsEnabled = readiness.isViewEnabled;
    const gate = vi.spyOn(readiness, 'isViewEnabled').mockImplementation(key => key !== 'chat' && realIsEnabled(key));
    try {
      mount();
      fireEvent.click(await screen.findByText('New Consultation'));
      await screen.findByText('scribe view');
      expect(screen.queryByText('chat view')).toBeNull();
    } finally { gate.mockRestore(); }
  });

  it('opens chat when the current V1 deployment enables it', async () => {
    expect(readiness.isViewEnabled('chat')).toBe(true);
    mount();
    fireEvent.click(await screen.findByText('New Consultation'));
    await screen.findByText('chat view');
    expect(screen.queryByText('scribe view')).toBeNull();
  });
});

describe('New Note', () => {
  afterEach(() => planStatusStore.clear());

  it('is refused before anything is typed when the plan would refuse the note', async () => {
    // It was refused at Save, once the visit had been written up.
    const refused = vi.fn();
    const stop = onPlanRefused(refused);
    try {
      planStatusStore.set({ access: { level: 'finishing', reason: 'trial_ended', paymentDueBy: null }, trial: null } as never);
      mount();
      fireEvent.click(await screen.findByText('New Note'));
      expect(refused).toHaveBeenCalledWith({ code: 'trial_ended', acted: true, asked: true });
      expect(screen.queryByText(/^note undefined/)).toBeNull();
    } finally { stop(); }
  });

  it('opens while the plan allows it, and while the plan is not known', async () => {
    mount();
    fireEvent.click(await screen.findByText('New Note'));
    expect(await screen.findByText(/^note undefined/)).toBeTruthy();
  });
});

describe('the patient list used by pickers', () => {
  it('is read again on entering the vitals form, the scribe and the schedule', async () => {
    mount();
    await waitFor(() => expect(patientReads).toBe(1));
    fireEvent.click(await screen.findByText('go vitals form'));
    await waitFor(() => expect(patientReads).toBe(2));
    fireEvent.click(screen.getByText('go schedule'));
    await waitFor(() => expect(patientReads).toBe(3));
    fireEvent.click(screen.getByText('go scribe'));
    await waitFor(() => expect(patientReads).toBe(4));
    // Not on a screen that does not pick one.
    fireEvent.click(screen.getByText('go notes'));
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(patientReads).toBe(4);
  });
});

describe('deleting a note', () => {
  it('does not report a foreign-key refusal as a missing record', async () => {
    noteRows = [row('note-1')];
    deleteResult = { error: { message: 'That change references a record that does not exist' } };
    mount();
    fireEvent.click(await screen.findByText('go notes'));
    fireEvent.click(await screen.findByText('list note-1'));
    fireEvent.click(await screen.findByText('delete this note'));
    await waitFor(() => expect(toastMock).toHaveBeenCalled());
    const toast = toastMock.mock.calls.at(-1)![0];
    expect(toast.title).toBe('Could not delete note');
    expect(toast.description).not.toMatch(/does not exist/);
    expect(toast.description).toMatch(/still linked to other records/);
  });
});

describe('a failed background permission refresh', () => {
  it('leaves the open screen alone and shows a strip with a retry', async () => {
    const retry = vi.fn();
    roles = { ...roles, revalidationError: 'token refresh blip', retry };
    mount();
    fireEvent.click(await screen.findByText('go scribe'));
    await screen.findByText('scribe view');
    expect(screen.getByText(/Your permissions could not be refreshed/)).toBeTruthy();
    expect(screen.getByText('scribe view')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalled();
  });

  it('still replaces the screen when the first load of permissions failed', async () => {
    roles = { ...roles, permissions: [], error: 'first load failed' };
    mount();
    await screen.findByText(/Your permissions could not be loaded/);
  });
});
