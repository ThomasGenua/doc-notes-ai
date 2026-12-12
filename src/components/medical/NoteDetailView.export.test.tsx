// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render as renderRaw, screen, waitFor, cleanup, fireEvent } from '@testing-library/react';
import type { ReactElement } from 'react';
import { DemoModeProvider } from '@/hooks/useDemoMode';
import type { PatientNote } from '@/types/medical';

/**
 * What leaves the note screen: print, the PDF exports, the EMR copy, the
 * follow-up review and the patient-instruction pre-fill.
 *
 * Every one of them used to read either the note body alone (dropping the
 * corrections written after signing) or the diagnosis / treatment_plan columns
 * (the AI draft as it was attached, never updated by an edit). Kept in its own
 * file so the scaffolding it needs — addenda rows, the export seams — does not
 * grow the other note-screen test.
 */

const render = (ui: ReactElement) => renderRaw(<DemoModeProvider>{ui}</DemoModeProvider>);

const seen = vi.hoisted(() => ({
  addendaRows: [] as Array<{ id: string; body: string; reason: string; created_at: string }>,
  cosignRows: [] as Array<{ id: string; physician_id: string; attested_by: string; signed_at: string }>,
  printed: [] as Array<{ title: string; html: string }>,
  attempts: [] as Array<Record<string, unknown>>,
  pdfCalls: [] as Array<{ note: PatientNote; format: string; addenda: unknown[] }>,
  followUp: null as null | { noteText: string },
  instructions: null as null | { defaultText?: string },
  emrCard: null as null | { addenda?: unknown[]; exportNote: { encounterDate: string } },
  packetPanel: null as null | { noteId: string; refreshKey: string },
  coding: null as null | { diagnosis?: string },
}));

function query(table?: string): Record<string, unknown> {
  const rows = table === 'note_addenda' ? seen.addendaRows : table === 'note_cosignatures' ? seen.cosignRows : [];
  const builder: Record<string, unknown> = {
    then: (resolve: (v: { data: unknown[]; error: null }) => unknown) => Promise.resolve(resolve({ data: rows, error: null })),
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

// Follow-up tasks and the document panels also load on mount. Keep their
// reads local so an API response cannot outlive the test window.
vi.mock('@/lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/client')>()),
  api: (await import('@/integrations/supabase/client')).supabase,
  fetchPatientAiConsent: async () => ({ data: { active: false }, error: null }),
  apiPost: async (path: string) => {
    if (path === '/clinical/letters/draft-for-note') return { data: { drafts: [], saved: [] }, error: null };
    if (path === '/clinical/connected/visit-documents/list') return { data: { items: [] }, error: null };
    throw new Error(`Unexpected export fixture request: ${path}`);
  },
}));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'phys-1', user_metadata: { full_name: 'Dr Okafor' } } }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/hooks/useAuditLog', () => ({ useAuditLog: () => ({ logAction: async () => true }) }));
vi.mock('@/hooks/useVoiceDictation', () => ({
  useVoiceDictation: () => ({
    isListening: false, transcript: '', interimTranscript: '', isSupported: true, toggleListening: vi.fn(), clearTranscript: vi.fn(),
  }),
}));

vi.mock('@/utils/printUtils', () => ({
  printContent: (title: string, html: string) => seen.printed.push({ title, html }),
}));
vi.mock('@/lib/emrHandoff', async () => {
  const actual = await vi.importActual<typeof import('@/lib/emrHandoff')>('@/lib/emrHandoff');
  return {
    ...actual,
    recordEmrExportAttempt: async (args: Record<string, unknown>) => {
      seen.attempts.push(args);
      return { data: { id: 'h1' }, error: null };
    },
  };
});
vi.mock('@/utils/pdfGenerator', async () => {
  const actual = await vi.importActual<typeof import('@/utils/pdfGenerator')>('@/utils/pdfGenerator');
  return {
    ...actual,
    generateClinicalNotePdf: async (data: (typeof seen.pdfCalls)[number]) => {
      seen.pdfCalls.push(data);
      return { id: 'r1', patientName: data.note.patientName, template: data.format, templateLabel: 'Clinical Note Summary', fileName: 'x.pdf', exportedAt: new Date().toISOString() };
    },
  };
});
vi.mock('./FollowUpReviewDialog', () => ({
  FollowUpReviewDialog: (props: NonNullable<typeof seen.followUp>) => { seen.followUp = props; return null; },
}));
vi.mock('@/components/medical/TranslatedInstructionsButton', () => ({
  TranslatedInstructionsButton: (props: NonNullable<typeof seen.instructions>) => { seen.instructions = props; return null; },
}));
// The coding widget is offered only where the deployment runs clinical-decision
// AI functions (the pilot's refuse them), so this suite says they are on.
vi.mock('@/hooks/useAiClinicalFunctions', () => ({ useAiClinicalFunctions: () => true }));
vi.mock('./AICodingSuggestionsWidget', () => ({
  AICodingSuggestionsWidget: (props: NonNullable<typeof seen.coding>) => { seen.coding = props; return null; },
}));
vi.mock('./VisitPacketPanel', () => ({
  VisitPacketPanel: (props: NonNullable<typeof seen.packetPanel>) => { seen.packetPanel = props; return null; },
}));
vi.mock('./EmrHandoffCard', () => ({
  EmrHandoffCard: (props: NonNullable<typeof seen.emrCard>) => { seen.emrCard = props; return null; },
}));

const { NoteDetailView } = await import('./NoteDetailView');

const SIGNED_TEXT = 'Subjective:\nCough for three days.\n\nAssessment:\nViral URTI.\n\nPlan:\nFluids and rest.';

const signedNote: PatientNote = {
  id: 'note-1',
  patientId: 'pat-1',
  patientName: 'A Patient',
  chiefComplaint: 'Cough',
  notes: SIGNED_TEXT,
  // Set once when the scribe attached the draft; the clinician has since edited
  // the note and these have not followed.
  diagnosis: 'AI draft: community-acquired pneumonia',
  treatmentPlan: 'AI draft: amoxicillin 500 mg',
  sections: [
    { heading: 'Subjective', text: 'AI text' },
    { heading: 'Assessment', text: 'AI text' },
    { heading: 'Plan', text: 'AI text' },
  ],
  // 21:30 on 4 March in Toronto, which is already 5 March in UTC.
  createdAt: new Date('2026-03-05T02:30:00Z'),
  updatedAt: new Date('2026-06-01T09:00:00Z'),
  status: 'approved',
  signedAt: new Date('2026-03-05T03:00:00Z'),
  signedBy: 'phys-1',
  contentHash: 'hash-1',
  version: 2,
};

const noop = () => {};
const renderSigned = (note: PatientNote = signedNote) => render(<NoteDetailView note={note} onBack={noop} onSave={noop} />);
const network = vi.fn().mockRejectedValue(new Error('Use a local fixture for note export tests'));

beforeEach(() => {
  network.mockClear();
  vi.stubGlobal('fetch', network);
  seen.addendaRows = [
    { id: 'a1', body: 'Dose corrected to ramipril 2.5 mg.', reason: 'Transcription error', created_at: '2026-03-06T15:00:00Z' },
    { id: 'a2', body: 'Patient called back; no change.', reason: 'Phone follow-up', created_at: '2026-03-07T15:00:00Z' },
  ];
  seen.cosignRows = [];
  seen.printed.length = 0;
  seen.attempts.length = 0;
  seen.pdfCalls.length = 0;
  seen.followUp = null;
  seen.instructions = null;
  seen.emrCard = null;
  seen.packetPanel = null;
  seen.coding = null;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  expect(network).not.toHaveBeenCalled();
});

describe('NoteDetailView — print', () => {
  it('prints the corrections after the signed text, dated and with their reasons', async () => {
    renderSigned();
    // Corrections load with the note; print only after they have.
    await waitFor(() => expect(seen.emrCard?.addenda).toHaveLength(2));

    fireEvent.click(screen.getByTitle('Print Note'));

    expect(seen.printed).toHaveLength(1);
    const html = seen.printed[0]!.html;
    expect(html).toContain('Fluids and rest.');
    expect(html).toContain('Dose corrected to ramipril 2.5 mg.');
    expect(html).toContain('Reason for correction: Transcription error');
    expect(html).toContain('Patient called back; no change.');
    expect(html).toContain('signed and then corrected 2 times');
    // After the signed text, never folded into it, and in order.
    expect(html.indexOf('Fluids and rest.')).toBeLessThan(html.indexOf('Dose corrected'));
    expect(html.indexOf('Dose corrected')).toBeLessThan(html.indexOf('Patient called back'));
    // The frozen AI draft is not what a printout says.
    expect(html).not.toContain('AI draft');

    // Printing a signed note is still a handoff attempt.
    await waitFor(() => expect(seen.attempts).toHaveLength(1));
    expect(seen.attempts[0]).toMatchObject({ noteId: 'note-1', method: 'print' });
  });

  it('prints no addenda block for a note that has none', async () => {
    seen.addendaRows = [];
    renderSigned();
    fireEvent.click(screen.getByTitle('Print Note'));
    expect(seen.printed[0]!.html).not.toContain('Addenda');
  });
});

describe('NoteDetailView — PDF export', () => {
  const exportSummary = async () => {
    renderSigned();
    await waitFor(() => expect(seen.emrCard?.addenda).toHaveLength(2));
    fireEvent.click(screen.getByTitle('Download Note PDF'));
    fireEvent.click(await screen.findByRole('button', { name: /Clinical Note Summary/ }));
    await waitFor(() => expect(seen.pdfCalls).toHaveLength(1));
    return seen.pdfCalls[0]!;
  };

  it('exports a signed note as signed, with the headings it was written under and its corrections', async () => {
    const call = await exportSummary();
    // Without signedAt the document said "Unsigned draft" under a signed note.
    expect(call.note.signedAt).toEqual(signedNote.signedAt);
    expect(call.note.signedBy).toBe('phys-1');
    expect(call.note.contentHash).toBe('hash-1');
    expect(call.note.sections?.map((s: { heading: string }) => s.heading)).toEqual(['Subjective', 'Assessment', 'Plan']);
    expect(call.addenda).toHaveLength(2);
  });

  it('keeps the visit date: createdAt is the visit, updatedAt is not rebuilt as "now"', async () => {
    const call = await exportSummary();
    expect(call.note.createdAt).toEqual(signedNote.createdAt);
    expect(call.note.updatedAt).toEqual(signedNote.updatedAt);
  });

  it('records the EMR handoff attempt only for a document that is the note', async () => {
    await exportSummary();
    await waitFor(() => expect(seen.attempts).toHaveLength(1));
    expect(seen.attempts[0]).toMatchObject({ noteId: 'note-1', method: 'download', documentHash: 'hash-1' });
  });
});

describe('NoteDetailView — what is read from the note', () => {
  it('extracts follow-up actions from the note body only, not the frozen AI plan or section text', async () => {
    renderSigned();
    await waitFor(() => expect(seen.followUp).not.toBeNull());
    expect(seen.followUp!.noteText).toBe(SIGNED_TEXT);
    expect(seen.followUp!.noteText).not.toContain('amoxicillin');
    expect(seen.followUp!.noteText).not.toContain('AI text');
  });

  it('pre-fills the patient instructions with the reviewed plan, not the AI draft', async () => {
    renderSigned();
    await waitFor(() => expect(seen.instructions).not.toBeNull());
    expect(seen.instructions!.defaultText).toBe('Fluids and rest.');
  });

  it('falls back to the chief complaint when the body has no plan of its own', async () => {
    renderSigned({ ...signedNote, notes: 'Seen for a cough. Plan to rest.', sections: undefined });
    await waitFor(() => expect(seen.instructions).not.toBeNull());
    expect(seen.instructions!.defaultText).toBe('Cough');
  });

  it('codes from the assessment in the note, not the stored AI diagnosis', async () => {
    renderSigned();
    await waitFor(() => expect(seen.coding).not.toBeNull());
    expect(seen.coding!.diagnosis).toBe('Viral URTI.');
    expect(String(seen.coding!.diagnosis)).not.toContain('AI draft');
  });

  it('gives the EMR the clinic\'s calendar day for the encounter, not the UTC date', async () => {
    renderSigned();
    await waitFor(() => expect(seen.emrCard).not.toBeNull());
    expect(seen.emrCard!.exportNote.encounterDate).toBe('2026-03-04');
  });
});

describe('NoteDetailView — co-signatures', () => {
  it('offers no way to record one during the pilot', async () => {
    // A note is readable only by its author, who cannot co-sign it, so the form
    // could only fail (and, before migration 0029, could name another physician).
    renderSigned();
    await waitFor(() => expect(seen.emrCard?.addenda).toHaveLength(2));
    expect(screen.queryByLabelText(/co-signer user id/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /record co-signature/i })).toBeNull();
    expect(screen.queryByText('Co-signature')).toBeNull();
  });

  it('still shows the co-signatures on the record, with who signed and who recorded them', async () => {
    seen.cosignRows = [
      { id: 'c1', physician_id: 'phys-2', attested_by: 'phys-2', signed_at: '2026-03-06T12:00:00Z' },
      // The shape the old function allowed: recorded by one physician in another's name.
      { id: 'c2', physician_id: 'phys-3', attested_by: 'phys-1', signed_at: '2026-03-07T12:00:00Z' },
    ];
    renderSigned();
    expect(await screen.findByText('Co-signature')).toBeTruthy();
    expect(screen.getByText(/^Co-signed by another clinician on /)).toBeTruthy();
    expect(screen.getByText(/^Co-signature recorded by you in the name of another clinician on /)).toBeTruthy();
  });
});

describe('NoteDetailView — visit packet panel', () => {
  it('is told when the note is signed or corrected, so it reads its sources again', async () => {
    seen.addendaRows = [];
    const unsigned: PatientNote = { ...signedNote, signedAt: undefined, signedBy: undefined, status: 'pending_review' };
    const { unmount } = render(<NoteDetailView note={unsigned} onBack={noop} onSave={noop} />);
    await waitFor(() => expect(seen.packetPanel).not.toBeNull());
    const draftKey = seen.packetPanel!.refreshKey;
    expect(seen.packetPanel!.noteId).toBe('note-1');
    unmount();

    seen.packetPanel = null;
    const signed = render(<NoteDetailView note={signedNote} onBack={noop} onSave={noop} />);
    await waitFor(() => expect(seen.packetPanel).not.toBeNull());
    const signedKey = seen.packetPanel!.refreshKey;
    expect(signedKey).not.toBe(draftKey);
    signed.unmount();

    // A correction changes it again.
    seen.addendaRows = [{ id: 'a1', body: 'Dose corrected.', reason: 'Transcription error', created_at: '2026-03-06T15:00:00Z' }];
    seen.packetPanel = null;
    render(<NoteDetailView note={signedNote} onBack={noop} onSave={noop} />);
    await waitFor(() => expect(seen.packetPanel!.refreshKey).not.toBe(signedKey));
  });
});
