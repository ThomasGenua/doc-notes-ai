// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Patient } from '@/types/medical';

const mocks = vi.hoisted(() => ({
  user: { id: 'doc' },
  ai: null as boolean | null,
  evidenceEnabled: false,
  toast: vi.fn(),
  logAction: vi.fn(),
  generatePdf: vi.fn(),
  events: [] as string[],
  queries: [] as Array<{ table: string; filters: string[]; head: boolean }>,
  updates: [] as Array<Record<string, unknown>>,
  failTable: null as string | null,
  draftCount: 0,
  alertsState: { alerts: [], loading: false, loadFailed: false, criticalCount: 2, warningCount: 1, fetchAlerts: vi.fn(), generateAlerts: vi.fn(), dismissAlert: vi.fn() },
  widgetProps: null as null | Record<string, unknown>,
  photoProps: null as null | Record<string, unknown>,
  findAutoFireOffer: vi.fn(),
  fireProps: null as null | { onOpenChange: (open: boolean) => void } & Record<string, unknown>,
}));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock('@/hooks/useAuditLog', () => ({ useAuditLog: () => ({ logAction: mocks.logAction }) }));
vi.mock('@/hooks/useAiClinicalFunctions', () => ({ useAiClinicalFunctions: () => mocks.ai }));
vi.mock('@/hooks/useClinicalAlerts', () => ({ useClinicalAlerts: () => mocks.alertsState }));
vi.mock('@/lib/viewReadiness', () => ({ isViewEnabled: (key: string) => (key === 'evidence' ? mocks.evidenceEnabled : true) }));
vi.mock('@/utils/pdfGenerator', () => ({ generatePatientSummaryPdf: (...args: unknown[]) => { mocks.events.push('generate'); mocks.generatePdf(...args); } }));
vi.mock('@/utils/patientAccessExport', () => ({ buildPatientAccessBundle: vi.fn(), downloadAccessBundle: vi.fn() }));
vi.mock('./PreChartBriefDialog', () => ({ PreChartBriefDialog: () => null }));
vi.mock('./PatientTimeline', () => ({ PatientTimeline: () => null }));
vi.mock('./PatientCommunicationLog', () => ({ PatientCommunicationLog: () => null }));
vi.mock('./PatientInsuranceView', () => ({ PatientInsuranceView: () => null }));
vi.mock('./PatientAiConsent', () => ({ PatientAiConsent: () => null }));
vi.mock('./PatientScreeningResults', () => ({ PatientScreeningResults: ({ patientId }: { patientId: string }) => <div>portal questionnaires of {patientId}</div> }));
vi.mock('./AIInsightsPanel', () => ({ AIInsightsPanel: () => <div>ai panel</div> }));
vi.mock('./ClinicalAlertsWidget', () => ({ ClinicalAlertsWidget: (props: Record<string, unknown>) => { mocks.widgetProps = props; return <div>alerts list</div>; } }));
vi.mock('./PatientPhotoUpload', () => ({ PatientPhotoUpload: (props: Record<string, unknown>) => { mocks.photoProps = props; return <div>photo upload</div>; } }));
vi.mock('@/lib/orderSetAutoFire', () => ({ findAutoFireOffer: (...args: unknown[]) => mocks.findAutoFireOffer(...args) }));
vi.mock('./OrderSetFireDialog', () => ({ OrderSetFireDialog: (props: { onOpenChange: (open: boolean) => void } & Record<string, unknown>) => { mocks.fireProps = props; return <div>order set offer</div>; } }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    rpc: vi.fn(),
    from: (table: string) => {
      let head = false;
      let isUpdate = false;
      let values: Record<string, unknown> = {};
      const filters: string[] = [];
      const chain: Record<string, unknown> = {};
      chain.select = (_c?: string, options?: { head?: boolean }) => { head = Boolean(options?.head); return chain; };
      chain.eq = (c: string, v: unknown) => { filters.push(`${c}=${v}`); return chain; };
      chain.neq = (c: string, v: unknown) => { filters.push(`${c}<>${v}`); return chain; };
      for (const m of ['order', 'gte', 'lte', 'limit']) chain[m] = () => chain;
      chain.maybeSingle = () => chain;
      chain.update = (v: Record<string, unknown>) => { isUpdate = true; values = v; return chain; };
      chain.then = (resolve: (value: unknown) => unknown) => {
        if (isUpdate) { mocks.updates.push(values); return resolve({ data: null, error: null }); }
        mocks.events.push(`query ${table}`);
        mocks.queries.push({ table, filters: [...filters], head });
        if (mocks.failTable === table) return resolve({ data: null, count: null, error: { message: 'boom' } });
        if (head) return resolve({ data: null, count: mocks.draftCount, error: null });
        const data = table === 'patient_notes'
          ? [{ id: 'n1', patient_id: 'p1', patient_name: 'Ada Okoye', chief_complaint: 'Cough', notes: 'Signed text', diagnosis: 'AI', treatment_plan: 'AI', follow_up_date: '2026-07-01', created_at: '2026-05-01T10:00:00Z', updated_at: '2026-05-01T10:00:00Z', status: 'approved' }]
          : table === 'profiles' ? { full_name: 'Dr. Who' } : [];
        return resolve({ data, error: null });
      };
      return chain;
    },
  },
}));

import { PatientDetailView } from './PatientDetailView';
import { unsavedWork } from '@/lib/unsavedWork';

const chart = (over: Partial<Patient> = {}): Patient => ({
  id: 'p1', firstName: 'Ada', lastName: 'Okoye', dateOfBirth: new Date(1962, 3, 11), allergies: [], medicalHistory: [], currentMedications: [],
  createdAt: new Date(), updatedAt: new Date(), photoUrl: 'doc/photo.jpg', retentionUntil: new Date(2033, 11, 31), ...over,
});

let printWindow: { closed: boolean; close: ReturnType<typeof vi.fn>; document: { write: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> } };

beforeEach(() => {
  mocks.ai = null;
  mocks.evidenceEnabled = false;
  mocks.toast.mockReset();
  mocks.logAction.mockReset();
  mocks.logAction.mockImplementation(async () => { mocks.events.push('audit'); return true; });
  mocks.generatePdf.mockReset();
  mocks.events = [];
  mocks.queries = [];
  mocks.updates = [];
  mocks.failTable = null;
  mocks.draftCount = 0;
  mocks.widgetProps = null;
  mocks.photoProps = null;
  mocks.findAutoFireOffer.mockReset();
  mocks.findAutoFireOffer.mockResolvedValue(null);
  mocks.fireProps = null;
  printWindow = { closed: false, close: vi.fn(), document: { write: vi.fn(), close: vi.fn() } };
  vi.stubGlobal('open', vi.fn(() => { mocks.events.push('open'); return printWindow; }));
});
afterEach(() => { unsavedWork.abandon(); cleanup(); vi.unstubAllGlobals(); });

const show = (props: Partial<React.ComponentProps<typeof PatientDetailView>> = {}) =>
  render(<PatientDetailView patient={chart()} onBack={() => {}} {...props} />);

describe('booking the next visit from the chart', () => {
  it('opens the booking dialog for this patient and hides it on an archived chart', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Book next visit' }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'New Appointment' })).toBeTruthy();
    expect((screen.getByLabelText('Date') as HTMLInputElement).value).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    cleanup();
    show({ patient: chart({ archivedAt: new Date() }) });
    expect(screen.queryByRole('button', { name: 'Book next visit' })).toBeNull();
  });
});

describe('what the patient answered on the portal', () => {
  it('is at the top of the chart, and not on a chart being created', () => {
    show();
    expect(screen.getByText('portal questionnaires of p1')).toBeTruthy();
    cleanup();
    show({ patient: null });
    expect(screen.queryByText(/portal questionnaires/)).toBeNull();
  });
});

describe('documenting from the chart', () => {
  it('opens the scribe for this patient and hides the action on an archived chart', () => {
    const onDocumentVisit = vi.fn();
    show({ onDocumentVisit });
    fireEvent.click(screen.getByRole('button', { name: 'Document visit' }));
    expect(onDocumentVisit).toHaveBeenCalledTimes(1);
    cleanup();
    show({ onDocumentVisit, patient: chart({ archivedAt: new Date() }) });
    expect(screen.queryByRole('button', { name: 'Document visit' })).toBeNull();
  });
});

describe('entry points that only fail in the pilot', () => {
  it('hides "Evidence for this patient" unless the evidence screen is enabled', () => {
    show({ onOpenEvidence: vi.fn() });
    expect(screen.queryByRole('button', { name: /Evidence for this patient/ })).toBeNull();
    cleanup();
    mocks.evidenceEnabled = true;
    show({ onOpenEvidence: vi.fn() });
    expect(screen.getByRole('button', { name: /Evidence for this patient/ })).toBeTruthy();
  });

  it.each([[null], [false]])('hides the AI Insights tab when clinical-decision functions are %s', (value) => {
    mocks.ai = value;
    show();
    expect(screen.queryByRole('tab', { name: /AI Insights/ })).toBeNull();
  });

  it('shows the AI Insights tab when the server says the functions run', () => {
    mocks.ai = true;
    show();
    expect(screen.getByRole('tab', { name: /AI Insights/ })).toBeTruthy();
  });
});

describe('the alerts tab', () => {
  it('counts and lists from one shared set of alerts', () => {
    show();
    expect(screen.getByRole('tab', { name: /Alerts/ }).textContent).toContain('3');
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Alerts/ }));
    fireEvent.click(screen.getByRole('tab', { name: /Alerts/ }));
    expect(mocks.widgetProps?.alertsState).toBe(mocks.alertsState);
  });
});

describe('the legal-hold banner', () => {
  it('says what the hold blocks on an active chart', () => {
    show({ patient: chart({ legalHold: true }) });
    expect(screen.getByText('Legal hold is on. This chart cannot be archived or merged until the hold is released.')).toBeTruthy();
  });

  it('does not say "cannot be archived" of a chart that is already archived', () => {
    show({ patient: chart({ legalHold: true, archivedAt: new Date() }) });
    expect(screen.getByText('Legal hold is on. This chart cannot be reactivated or merged until the hold is released.')).toBeTruthy();
    expect(screen.queryByText(/cannot be archived/)).toBeNull();
  });
});

describe('saving the chart', () => {
  it('leaves the photo alone when it was not touched, and keeps the date of birth on its day', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mocks.updates).toHaveLength(1));
    expect('photo_url' in mocks.updates[0]!).toBe(false);
    expect('retention_until' in mocks.updates[0]!).toBe(false);
    expect(mocks.updates[0]!.date_of_birth).toBe('1962-04-11');
  });

  it('opens the form with the chart’s photo and retention date', () => {
    show();
    expect(mocks.photoProps).toMatchObject({ currentPhotoUrl: 'doc/photo.jpg', savedPhotoUrl: 'doc/photo.jpg' });
    expect((screen.getByLabelText('Retain until') as HTMLInputElement).value).toBe('2033-12-31');
    expect((screen.getByLabelText('Date of Birth') as HTMLInputElement).value).toBe('1962-04-11');
  });

  it('saves a retention date typed into the form when Save is pressed', async () => {
    show();
    fireEvent.change(screen.getByLabelText('Retain until'), { target: { value: '2040-06-30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mocks.updates).toHaveLength(1));
    expect(mocks.updates[0]!.retention_until).toBe('2040-06-30');
  });
});

describe('leaving a chart with something typed', () => {
  const type = (id: string, value: string) => fireEvent.change(document.getElementById(id)!, { target: { value } });

  it('asks first, saves when told to, and has nothing left to ask about', async () => {
    // It went without a word: a new patient half typed in was simply gone.
    const leave = vi.fn();
    show();
    expect(unsavedWork.hasDirty()).toBe(false);
    type('phone', '416-555-0101');
    expect(unsavedWork.hasDirty()).toBe(true);
    void unsavedWork.request(leave);
    expect(leave).not.toHaveBeenCalled();
    await act(async () => { await unsavedWork.decide('save'); });
    expect(mocks.updates).toHaveLength(1);
    expect(mocks.updates[0]!.phone).toBe('416-555-0101');
    expect(leave).toHaveBeenCalledOnce();
    expect(unsavedWork.hasDirty()).toBe(false);
  });

  it('stays when the chart cannot be saved, and puts the chart back when the typing is thrown away', async () => {
    const leave = vi.fn();
    show();
    type('firstName', ' ');
    void unsavedWork.request(leave);
    await act(async () => { await unsavedWork.decide('save'); });
    expect(mocks.updates).toHaveLength(0);
    expect(leave).not.toHaveBeenCalled();
    await act(async () => { await unsavedWork.decide('discard'); });
    expect(leave).toHaveBeenCalledOnce();
    expect((document.getElementById('firstName') as HTMLInputElement).value).toBe('Ada');
  });

  it('does not ask on a change of tab, which loses nothing', () => {
    show();
    type('phone', '416-555-0101');
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Alerts/ }));
    fireEvent.click(screen.getByRole('tab', { name: /Alerts/ }));
    expect(screen.getByText('alerts list')).toBeTruthy();
    expect(unsavedWork.hasDirty()).toBe(true);
  });

  it('writes the chart once, however fast Save is pressed', async () => {
    const onBack = vi.fn();
    show({ onBack });
    const save = screen.getByRole('button', { name: 'Save' });
    fireEvent.click(save);
    fireEvent.click(save);
    await waitFor(() => expect(onBack).toHaveBeenCalledOnce());
    expect(mocks.updates).toHaveLength(1);
  });
});

describe('auto-fire order sets when a problem is added', () => {
  const offer = {
    matches: [{ id: 'dm', name: 'New Diabetes Workup', icd_code: 'E11.9', diagnosis: 'Type 2 Diabetes Mellitus', orders: [{ type: 'medication', name: 'Metformin' }] }],
    problems: ['Type 2 diabetes'],
  };
  const addProblemAndSave = () => {
    fireEvent.change(screen.getByPlaceholderText('Conditions, one per line'), { target: { value: 'Hypertension\nType 2 diabetes' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  };

  it('offers a matching order set after saving, and leaves the chart only once the offer is closed', async () => {
    mocks.findAutoFireOffer.mockResolvedValue(offer);
    const onBack = vi.fn();
    show({ onBack, patient: chart({ medicalHistory: ['Hypertension'] }) });
    addProblemAndSave();
    await screen.findByText('order set offer');
    expect(mocks.findAutoFireOffer).toHaveBeenCalledWith('doc', 'p1', ['Type 2 diabetes']);
    expect(mocks.fireProps).toMatchObject({ open: true, matches: offer.matches, patientId: 'p1', patientName: 'Ada Okoye', triggerReason: 'Added to the problem list: Type 2 diabetes' });
    expect(mocks.fireProps!.manual).toBeFalsy();
    expect(onBack).not.toHaveBeenCalled();
    mocks.fireProps!.onOpenChange(false);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('does not look for order sets when no problem was added', async () => {
    const onBack = vi.fn();
    show({ onBack, patient: chart({ medicalHistory: ['Hypertension'] }) });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onBack).toHaveBeenCalled());
    expect(mocks.findAutoFireOffer).not.toHaveBeenCalled();
  });

  it('says so when order sets could not be checked, and still saves', async () => {
    mocks.findAutoFireOffer.mockRejectedValue(new Error('boom'));
    const onBack = vi.fn();
    show({ onBack, patient: chart({ medicalHistory: ['Hypertension'] }) });
    addProblemAndSave();
    await waitFor(() => expect(onBack).toHaveBeenCalled());
    expect(mocks.updates).toHaveLength(1);
    expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Order sets not checked', variant: 'destructive' }));
    expect(mocks.fireProps).toBeNull();
  });
});

describe('exporting the chart summary', () => {
  const clickExport = () => fireEvent.click(screen.getByRole('button', { name: /Export PDF/ }));

  it('opens the window inside the click, before any data is fetched', async () => {
    show();
    clickExport();
    await waitFor(() => expect(mocks.generatePdf).toHaveBeenCalled());
    expect(mocks.events[0]).toBe('open');
    expect(mocks.events.indexOf('open')).toBeLessThan(mocks.events.indexOf('query patient_notes'));
  });

  it('exports signed notes only, and says how many drafts were left out', async () => {
    mocks.draftCount = 3;
    show();
    clickExport();
    await waitFor(() => expect(mocks.generatePdf).toHaveBeenCalled());
    const signedQuery = mocks.queries.find((q) => q.table === 'patient_notes' && !q.head)!;
    expect(signedQuery.filters).toContain('status=approved');
    const draftQuery = mocks.queries.find((q) => q.table === 'patient_notes' && q.head)!;
    expect(draftQuery.filters).toContain('status<>approved');
    const [data, target] = mocks.generatePdf.mock.calls[0]!;
    expect(data.omittedDraftCount).toBe(3);
    expect(data.notes.map((n: { notes: string }) => n.notes)).toEqual(['Signed text']);
    // The AI draft fields are not carried into the summary.
    expect(data.notes[0].diagnosis).toBeUndefined();
    expect(target).toBe(printWindow);
    expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ description: expect.stringContaining('3 unsigned or rejected draft note(s) were left out') }));
  });

  it('records the export only once it is going ahead, and before the window is filled', async () => {
    show();
    clickExport();
    await waitFor(() => expect(mocks.generatePdf).toHaveBeenCalled());
    expect(mocks.logAction).toHaveBeenCalledWith(expect.objectContaining({ action: 'export', patientId: 'p1' }));
    expect(mocks.events.indexOf('audit')).toBeLessThan(mocks.events.indexOf('generate'));
  });

  it('with the pop-up blocked: says so, fetches nothing, logs nothing', async () => {
    vi.stubGlobal('open', vi.fn(() => null));
    show();
    clickExport();
    await waitFor(() => expect(mocks.toast).toHaveBeenCalled());
    expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'PDF not generated', variant: 'destructive' }));
    // (The chart's own look-ahead for an upcoming visit is not part of the export.)
    expect(mocks.queries.filter((q) => q.table !== 'appointments')).toHaveLength(0);
    expect(mocks.logAction).not.toHaveBeenCalled();
    expect(mocks.generatePdf).not.toHaveBeenCalled();
  });

  it('when a query fails: closes the window, shows an error, writes no audit entry and no success', async () => {
    mocks.failTable = 'lab_results';
    show();
    clickExport();
    await waitFor(() => expect(mocks.toast).toHaveBeenCalled());
    expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'PDF not generated', variant: 'destructive' }));
    expect(mocks.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: 'PDF Generated' }));
    expect(printWindow.close).toHaveBeenCalled();
    expect(mocks.logAction).not.toHaveBeenCalled();
    expect(mocks.generatePdf).not.toHaveBeenCalled();
  });

  it('when the tab was closed while loading: no audit entry and no success toast', async () => {
    show();
    printWindow.closed = true;
    clickExport();
    await waitFor(() => expect(mocks.toast).toHaveBeenCalled());
    expect(mocks.logAction).not.toHaveBeenCalled();
    expect(mocks.generatePdf).not.toHaveBeenCalled();
    expect(mocks.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: 'PDF Generated' }));
  });

  it('when the export cannot be recorded: it is not made', async () => {
    mocks.logAction.mockResolvedValue(false);
    show();
    clickExport();
    await waitFor(() => expect(mocks.toast).toHaveBeenCalled());
    expect(mocks.generatePdf).not.toHaveBeenCalled();
    expect(printWindow.close).toHaveBeenCalled();
  });
});
