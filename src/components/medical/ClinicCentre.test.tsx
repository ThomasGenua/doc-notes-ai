// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { WeeklyRecovery } from './WeeklyRecovery';
import { DocumentationQuality } from './DocumentationQuality';
import { ClinicalCourse } from './ClinicalCourse';
import { RefillReview } from './RefillReview';
import { ClinicCentre } from './ClinicCentre';
import { HypeSetup } from './HypeSetup';
import { recoveryCsv } from '@/lib/recoveryWeeks';

const { post } = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiPost: post }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'owner' } }) }));
vi.mock('./TeamHandoffPanel', () => ({
  TeamHandoffPanel: ({ initialTaskId }: { initialTaskId: string }) => <span>{initialTaskId}</span>,
}));
const result = (data: unknown) => ({ data, error: null });
const find = (label: string) => screen.findByText(label, {}, { timeout: 4000 });
const click = async (label: string) => fireEvent.click(await find(label));
const clinic = { id: 'clinic', name: 'Example Practice', role: 'owner' };
const week = {
  start: '2026-11-23',
  finish: '2026-11-27',
  clinicians: 2,
  missing: 1,
  unsigned: 2,
  visits: 502,
  conflicts: 0,
  rejected: 1,
  outstanding: 7000,
  recovered: 1150,
  submissions: 4,
};
afterEach(() => {
  cleanup();
  post.mockReset();
});

it('opens only the clinician’s own service week and exports fixed numeric columns', async () => {
  const onWeek = vi.fn();
  post
    .mockResolvedValueOnce(result({ clinic, manager: true, ontario: true, shared: [] }))
    .mockResolvedValueOnce(result({ clinic, weeks: [week] }));
  render(<WeeklyRecovery onWeek={onWeek} />);
  expect(post).not.toHaveBeenCalled();
  await click('Weekly OHIP recovery');
  await click('2026-11-23 – 2026-11-27');
  expect(onWeek).toHaveBeenCalledWith(week.start, week.finish);
  const augmented = { ...week, patient: '=PRIVATE()' };
  expect(recoveryCsv([augmented])).toContain('2026-11-23,2026-11-27,502,2,1,0,1,4,7000,1150,2');
  expect(recoveryCsv([augmented])).not.toContain('PRIVATE');
  expect(() => recoveryCsv([{ ...week, start: '=PRIVATE()' }])).toThrow();
});

it('hides Ontario billing outside Ontario and sends only the selected sharing scope', async () => {
  const provider = { clinic: { ...clinic, role: 'provider' }, manager: false, ontario: false, shared: [] };
  post
    .mockResolvedValueOnce(result(provider))
    .mockResolvedValueOnce(result({ ...provider, shared: ['capacity'] }));
  render(<ClinicCentre />);
  await click('Clinic reviews');
  await find('Example Practice');
  expect(screen.queryByText('Production readiness')).toBeNull();
  expect(screen.queryByText(/weekly billing totals/)).toBeNull();
  fireEvent.click(screen.getByLabelText(/workload counts/));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/clinical/connected/clinic-outcomes/centre-sharing', {
      practiceId: 'clinic',
      scope: 'capacity',
      enabled: true,
    }),
  );
  expect((screen.getByLabelText(/workload counts/) as HTMLInputElement).checked).toBe(true);
});

it('shows aging work and requires a deliberate choice to open the task handoff', async () => {
  post
    .mockResolvedValueOnce(result({ clinic, manager: true, ontario: true, shared: [] }))
    .mockResolvedValueOnce(
      result({
        clinic,
        counts: [
          {
            mine: true,
            name: 'Reviewer',
            open: 25,
            late: 3,
            waiting: 2,
            followups: 1,
            incoming: 1,
            aging: 4,
            flagged: 1,
          },
        ],
        tasks: [{ id: 'own-id', title: 'Own task', age: 9 }],
        limited: false,
      }),
    );
  render(<ClinicCentre />);
  await click('Clinic reviews');
  await click('Team workload');
  await find('High workload');
  expect(screen.queryByText('own-id')).toBeNull();
  fireEvent.change(screen.getByLabelText(/Hand off one/), { target: { value: 'own-id' } });
  expect(screen.getByText('own-id')).toBeTruthy();
});

it('opens a chart from the clinical alert without passing a patient to research', async () => {
  const chart = vi.fn(),
    research = vi.fn();
  post
    .mockResolvedValueOnce(result({ clinic: null }))
    .mockResolvedValueOnce(
      result({
        protocols: [],
        templates: [],
        handouts: [
          {
            notice: 'alert',
            instructionId: 'i',
            patientId: 'chart',
            title: 'Handout',
            patient: 'Synthetic',
            pmid: '1234',
            protocol: 'Pathway',
          },
        ],
      }),
    );
  render(<ClinicCentre onOpenPatient={chart} onResearch={research} />);
  await click('Clinic reviews');
  await find('No active clinic');
  await click('Evidence updates');
  await click('Open chart');
  expect(chart).toHaveBeenCalledWith('chart');
  fireEvent.click(screen.getByRole('button', { name: 'Open research' }));
  expect(research.mock.calls).toEqual([[]]);
});

it('requires explicit answers, invalidates confirmation on change and submits only ratings and identifiers', async () => {
  const group = {
    template: 'Follow-up',
    edited: 1,
    median: null,
    timed: 0,
    sections: [],
    fields: { dose: 1 },
    flagged: 1,
    reviewed: 0,
    omissions: 0,
    directions: 0,
    samples: [{ id: 'note', signed: '2026-05-01', flagged: true, reviewed: false }],
  };
  post
    .mockResolvedValueOnce(result({ groups: [group] }))
    .mockResolvedValueOnce(
      result({
        id: 'note',
        stamp: 'pair',
        version: 1,
        original: 'Example draft',
        final: 'Example signed',
        omission: null,
        directions: null,
      }),
    )
    .mockResolvedValueOnce(result({ saved: true }))
    .mockResolvedValueOnce(result({ groups: [] }));
  render(<DocumentationQuality />);
  await find('Compare draft and signed note');
  fireEvent.change(screen.getByLabelText(/Compare draft/), { target: { value: 'note' } });
  await find('Example draft');
  const check = screen.getByRole('checkbox') as HTMLInputElement;
  expect(check.disabled).toBe(true);
  const answers = screen.getAllByRole('combobox').slice(-2);
  for (const field of answers) fireEvent.change(field, { target: { value: 'false' } });
  fireEvent.click(check);
  fireEvent.change(answers[0], { target: { value: 'true' } });
  expect(check.checked).toBe(false);
  fireEvent.click(check);
  await click('Save review');
  await find('Review saved');
  expect(post).toHaveBeenCalledWith('/clinical/connected/documentation/rate', {
    noteId: 'note',
    stamp: 'pair',
    version: 1,
    omission: true,
    directions: false,
    confirmed: true,
  });
});

it('ignores late chart data when switching patients and hides stale treatment conclusions', async () => {
  let finish!: (v: unknown) => void;
  const old = new Promise((resolve) => {
    finish = resolve;
  });
  const course = {
    at: '2026-01-01',
    problems: [],
    items: [],
    handouts: [],
    visits: [],
    treatments: [{ id: 'r', state: 'open', course: null }],
  };
  post
    .mockReturnValueOnce(old)
    .mockResolvedValueOnce(
      result({ ...course, patientId: 'second', problems: [{ id: 'q', label: 'Current problem' }] }),
    );
  const { rerender } = render(<ClinicalCourse patientId="first" />);
  await click('Patient course');
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  rerender(<ClinicalCourse patientId="second" />);
  await find('Current problem');
  await act(async () =>
    finish(result({ ...course, patientId: 'first', problems: [{ id: 'p', label: 'Earlier chart' }] })),
  );
  expect(screen.queryByText('Earlier chart')).toBeNull();
  expect(screen.getByText('Current problem')).toBeTruthy();
  expect(screen.getByText(/sources changed or are unavailable/)).toBeTruthy();
});

it('blocks duplicate aliases and never sends the synthetic claim or a destination from the browser', async () => {
  const mapping = {
    requestId: 'requestId',
    day: 'day',
    amount: 'amount',
    diagnosis: 'diagnosis',
    units: 'units',
    code: 'code',
  };
  const checklist = { privacy: false, transport: false, receipt: false, corrections: false };
  const data = { clinic, version: 3, mapping, checklist, example: [{ code: 'fiction' }], stages: [] };
  post
    .mockResolvedValueOnce(result(data))
    .mockResolvedValueOnce(
      result({ ...data, version: 4, result: { connection: 'unconfigured', cases: [] } }),
    );
  render(<HypeSetup practiceId="clinic" />);
  await find('Field mapping');
  const code = screen.getByLabelText('Fee code'),
    save = screen.getByRole('button', { name: 'Save and run rehearsal' }) as HTMLButtonElement;
  fireEvent.click(screen.getByLabelText(/checked the mapping/));
  fireEvent.change(code, { target: { value: 'DAY' } });
  expect(save.disabled).toBe(true);
  expect(screen.getByRole('alert')).toBeTruthy();
  fireEvent.change(code, { target: { value: 'fee' } });
  expect(save.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText(/checked the mapping/));
  fireEvent.click(save);
  await screen.findByText(/Synthetic payments/);
  expect(post).toHaveBeenLastCalledWith('/clinical/connected/clinic-outcomes/centre-sandbox-test', {
    practiceId: 'clinic',
    version: 3,
    mapping: { ...mapping, code: 'fee' },
    checklist,
    confirmed: true,
  });
});

it('records a previously given refill only after matching, documenting and confirming it', async () => {
  const rx = {
    medication_name: 'Example',
    dosage: '5 mg',
    frequency: 'daily',
    refills_remaining: 1,
    current: true,
    status: 'active',
  };
  const snapshot = {
    patient: { id: 'patient', first_name: 'Synthetic', last_name: 'Test' },
    request: { label: 'Request', content: 'Please review' },
    version: 2,
    stamp: 'source',
    reviewed: true,
    form: {
      medication: 'Example',
      dose: '5 mg',
      pharmacy: '',
      reason: 'Reviewed',
      decision: 'prepared',
      dueOn: null,
    },
    medications: [
      { ...rx, id: 'rx' },
      { ...rx, id: 'expired', current: false },
      { ...rx, id: 'empty', refills_remaining: 0 },
    ],
    visits: [],
    labs: [],
    chart: {},
  };
  post.mockResolvedValueOnce(result(snapshot)).mockResolvedValueOnce(result({ recorded: true, version: 3 }));
  render(<RefillReview patientId="patient" kind="portal" sourceId="source-id" />);
  await click('Review this refill request');
  await find('Record a refill already given');
  const select = screen.getByLabelText(/^Chart prescription/) as HTMLSelectElement;
  expect(select.options).toHaveLength(2);
  const confirm = screen.getByLabelText(/already given. Deduct/) as HTMLInputElement;
  expect(confirm.disabled).toBe(true);
  fireEvent.change(select, { target: { value: 'rx' } });
  fireEvent.change(screen.getByLabelText('Outcome'), { target: { value: 'Confirmed externally' } });
  fireEvent.click(confirm);
  await click('Record refill and close review');
  await find('Refill recorded and review closed.');
  expect(post).toHaveBeenLastCalledWith('/clinical/connected/refill-review/record', {
    patientId: 'patient',
    kind: 'portal',
    sourceId: 'source-id',
    stamp: 'source',
    version: 2,
    prescriptionId: 'rx',
    outcome: 'Confirmed externally',
    confirmed: true,
    mutationId: expect.any(String),
  });
  expect(screen.queryByText('Record refill and close review')).toBeNull();
});
