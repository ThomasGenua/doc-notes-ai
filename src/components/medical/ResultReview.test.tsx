// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { FeeRulePreview } from './FeeRulePreview';
import { ResultReviewButton, ResultReviewHost } from './ResultReviewDialog';
import { ReferralMonitor } from './ReferralMonitor';
import { unsavedWork } from '@/lib/unsavedWork';

const run = vi.hoisted(() => vi.fn());
vi.mock('@/lib/connectedWorkflows', () => ({
  useWorkflowClient: () => ({ run, busy: false, error: '', setError: vi.fn() }),
}));
afterEach(() => {
  cleanup();
  unsavedWork.abandon();
  run.mockReset();
});
const button = (name: string) => screen.getByRole('button', { name });
const click = (name: string) => fireEvent.click(button(name));
const set = (name: string, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } });
const target = { patientId: 'p', referralId: 'r', snapshot: 'original' };
const row = {
  id: 'r',
  patientId: 'p',
  name: 'Test patient',
  specialist: 'Test office',
  created: '2026-01-01',
  stage: 'booking',
  due: '2026-01-08',
  deadline: '2026-01-08',
  snapshot: 'original',
  history: [],
};
const page = { today: '2026-01-05', latest: '2026-02-04', total: 1, offset: 0, overdue: 0, items: [row] };
const report = {
  patient: { first_name: 'Test', last_name: 'patient', date_of_birth: '1970-01-01' },
  content: 'Approved text',
  title: 'Consult',
  uploaded: '2026-01-04',
  proof: 'reviewed',
  canAcknowledge: false,
};
it('requires fresh confirmation after changing receipt date and refreshes the review queue after linking', async () => {
  run
    .mockResolvedValueOnce({ ...page, items: [] })
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce({
      items: [{ id: 'd', day: '2026-01-04', label: 'Consult' }],
      offset: 0,
      more: false,
    })
    .mockResolvedValueOnce(report)
    .mockResolvedValueOnce({ saved: true })
    .mockResolvedValueOnce({
      ...page,
      items: [{ ...row, document: 'd', stage: 'review', received: '2026-01-04' }],
    });
  render(<ReferralMonitor />);
  await screen.findByText(/Matching referrals/);
  click('Charts with new documents');
  await screen.findByText('Test patient');
  expect(run).toHaveBeenLastCalledWith('continuity/referral-queue', { filter: 'documents', offset: 0 });
  click('Review follow-up');
  click('Find documents');
  fireEvent.click(await screen.findByRole('button', { name: /Consult/ }));
  await screen.findByText('Approved text');
  expect(run).toHaveBeenLastCalledWith('continuity/referral-report', { ...target, documentId: 'd' });
  const confirm = screen.getByLabelText(/I verified this patient, referral/);
  const submit = button('Link report and record receipt') as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  set('Received on', '2026-01-05');
  fireEvent.click(confirm);
  set('Received on', '2026-01-04');
  expect(submit.disabled).toBe(true);
  fireEvent.click(confirm);
  fireEvent.click(submit);
  await screen.findByText('Report linked and awaiting clinical review.');
  expect(run).toHaveBeenNthCalledWith(5, 'continuity/referral-receive', {
    ...target,
    documentId: 'd',
    proof: 'reviewed',
    receivedOn: '2026-01-04',
    confirmed: true,
  });
  expect(run).toHaveBeenLastCalledWith('continuity/referral-queue', { filter: 'review', offset: 0 });
});
it('allows a late scan to be linked without editing the recorded receipt', async () => {
  const receivedOn = '2026-01-03';
  const onReportChange = vi.fn();
  run
    .mockResolvedValueOnce({
      ...page,
      items: [{ ...row, stage: 'review', received: receivedOn, document: null }],
    })
    .mockResolvedValueOnce({ items: [{ id: 'd', day: '2026-01-04', label: 'Scan' }], offset: 0, more: false })
    .mockResolvedValueOnce(report)
    .mockResolvedValueOnce({ saved: true })
    .mockResolvedValueOnce({ ...page, items: [] });
  render(<ReferralMonitor onReportChange={onReportChange} />);
  await screen.findByText('Test patient');
  click('Review follow-up');
  click('Find documents');
  fireEvent.click(await screen.findByRole('button', { name: /Scan/ }));
  await screen.findByText('Approved text');
  const date = screen.getByLabelText('Received on') as HTMLInputElement;
  expect(date.readOnly).toBe(true);
  expect(date.value).toBe(receivedOn);
  fireEvent.click(screen.getByLabelText(/I verified this patient, referral/));
  click('Link report and keep receipt date');
  await waitFor(() => expect(onReportChange).toHaveBeenCalledTimes(1));
  expect(run).toHaveBeenNthCalledWith(4, 'continuity/referral-receive', {
    ...target,
    documentId: 'd',
    proof: 'reviewed',
    receivedOn,
    confirmed: true,
  });
});
it('opens only the linked source and rechecks the referral after returning without tracking', async () => {
  run
    .mockResolvedValueOnce({
      ...page,
      items: [{ ...row, document: 'd', stage: 'review', received: '2026-01-04' }],
    })
    .mockResolvedValueOnce(report)
    .mockResolvedValueOnce({ content: 'Current report', hash: 'hash' })
    .mockResolvedValueOnce(report);
  render(
    <ResultReviewHost>
      <ReferralMonitor />
    </ResultReviewHost>,
  );
  await screen.findByText('Test patient');
  click('Review follow-up');
  click('Open linked report');
  await screen.findByText('Approved text');
  expect(screen.queryByText('Acknowledge and close referral')).toBeNull();
  click('Results follow-up');
  await screen.findByText('Current report');
  expect(run).toHaveBeenLastCalledWith('results/source', {
    patientId: 'p',
    kind: 'document',
    sourceId: 'd',
    fromReview: true,
  });
  expect((button('Add result to worklist') as HTMLButtonElement).disabled).toBe(true);
  click('Close result follow-up');
  await screen.findByText('Approved text');
  expect(run).toHaveBeenLastCalledWith('continuity/referral-report', { ...target, documentId: 'd' });
  expect(run).toHaveBeenCalledTimes(4);
});
it('reuses tracked labs without starting a new record or discarding a draft on close', async () => {
  const onReturn = vi.fn();
  run.mockResolvedValueOnce({ existingId: 'tracked' }).mockResolvedValueOnce({
    sourceCurrent: true,
    source: { content: 'Lab data', hash: 'hash' },
    events: [],
    item: {
      id: 'tracked',
      patient_id: 'p',
      state: 'received',
      title: 'Lab',
      plan: '',
      communication: '',
      due_date: null,
      version: 1,
    },
  });
  render(
    <ResultReviewHost>
      <ResultReviewButton
        tracked
        onReturn={onReturn}
        patientId="p"
        patient="Test"
        source={{ id: 'lab', kind: 'lab', day: '2026-01-03', label: 'Lab' }}
      />
    </ResultReviewHost>,
  );
  click('Resume follow-up');
  await screen.findByText('Lab data');
  expect(run.mock.calls).toEqual([
    ['results/source', { patientId: 'p', kind: 'lab', sourceId: 'lab', fromReview: true }],
    ['results/read', { patientId: 'p', id: 'tracked', fromReview: true }],
  ]);
  expect(screen.queryByText('Refresh result worklist')).toBeNull();
  expect(screen.queryByText('Add result to worklist')).toBeNull();
  set('Follow-up plan or completion outcome', 'Synthetic draft');
  click('Close result follow-up');
  await unsavedWork.decide('stay');
  expect(onReturn).not.toHaveBeenCalled();
  expect(screen.getByDisplayValue('Synthetic draft')).toBeTruthy();
  click('Close result follow-up');
  await act(() => unsavedWork.decide('discard'));
  await waitFor(() => expect(onReturn).toHaveBeenCalledTimes(1));
});
it.each([{ schedule: ['new'] }, { restore: 'archive' }])(
  'checks identical generated examples for a fee book preview %j without saving',
  async (input) => {
    const book = {
      version: 'active',
      periods: [{ from: '2025-01-01', through: '2025-12-31', source: 'Example', fees: 3, diagnoses: 0 }],
    };
    const info = { source: 'Test', fees: 3, configured: 1, shared: 0, missingRate: 0 };
    const rule = {
      code: 'K030A',
      description: 'Test service',
      phrases: ['First', 'Second'],
      phrase: 0,
      bases: ['A001A', 'A002A'],
      base: 'A001A',
      cases: [{ kind: 'performed', current: [], proposed: ['K030A'] }],
    };
    const data = { current: info, proposed: info, rule, comparing: true };
    run
      .mockResolvedValueOnce(data)
      .mockResolvedValueOnce({ ...data, rule: { ...rule, phrase: 1 } })
      .mockResolvedValueOnce({ ...data, rule: { ...rule, phrase: 1, base: 'A002A' } });
    render(
      <FeeRulePreview
        practiceId="office"
        book={book}
        preview={{ ...book, input, hash: 'hash', checksum: 'check', differences: [] }}
      />,
    );
    fireEvent.click(screen.getByText('Test fee suggestions'));
    set('Service date', '2025-04-02');
    set('Fee code', 'k030a');
    click('Run examples');
    const match = within(await screen.findByRole('row', { name: /Documented service/ }));
    expect(match.getByText('No match')).toBeTruthy();
    expect(match.getByText('K030A')).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox', { name: /Review phrase/ }), { target: { value: '1' } });
    await screen.findByDisplayValue('Second');
    fireEvent.change(screen.getByRole('combobox', { name: /Base fee/ }), { target: { value: 'A002A' } });
    await screen.findByDisplayValue('A002A');
    expect(run).toHaveBeenCalledTimes(3);
    expect(run).toHaveBeenLastCalledWith('ohip/fee-probe', {
      practiceId: 'office',
      version: 'active',
      proposal: { ...input, checksum: 'check' },
      day: '2025-04-02',
      code: 'K030A',
      base: 'A002A',
      phrase: 1,
    });
    set('Service date', '2025-04-03');
    expect(screen.queryByText('Documented service')).toBeNull();
  },
);
