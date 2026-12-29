// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TranscriptTrace } from './TranscriptTrace';
import { DrugReferencePanel } from './DrugReferencePanel';
import { ReceptionRequests } from './ReceptionRequests';
import { PreVisitBrief } from './PreVisitBrief';
import { ClinicFinancePanel } from './ClinicFinancePanel';
import { ResearchWatchInbox } from './ResearchWatch';
import { formatClinicTime } from '@/lib/clinicTime';

const { post, run } = vi.hoisted(() => ({ post: vi.fn(), run: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiPost: post }));
vi.mock('@/lib/connectedWorkflows', () => ({
  useWorkflowClient: () => ({ run, busy: false, invalidate: vi.fn() }),
}));
afterEach(() => {
  cleanup();
  post.mockReset();
  run.mockReset();
});
const checked = '2026-12-01T17:15:00Z';

it('binds the brief to the appointment and displays prior plans without inserting them', async () => {
  const props = { patientId: 'chart', appointmentId: 'slot' };
  const data = {
    ...props,
    checked,
    chart: { signedAt: checked, plan: 'Prior plan', allergies: ['Synthetic A'], medications: null },
    changes: {
      items: [
        {
          kind: 'lab',
          id: 'lab',
          label: 'Fixture lab',
          detail: 'Fixture value',
          pending: false,
          at: checked,
        },
      ],
    },
  };
  post.mockResolvedValueOnce({ data: { ...data, patientId: 'other' } }).mockResolvedValueOnce({ data });
  render(<PreVisitBrief {...props} />);
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Pre-visit brief'));
  await screen.findByRole('alert');
  expect(screen.queryByText('Prior plan')).toBeNull();
  fireEvent.click(screen.getByText('Pre-visit brief'));
  await screen.findByText('Prior plan');
  expect(screen.getByText('Fixture lab')).toBeTruthy();
  fireEvent.click(screen.getByText('Close'));
  expect(screen.queryByText('Synthetic A')).toBeNull();
});

it('drops sentence review marks when the transcript changes', () => {
  const props = {
    current: 'Reports no pain.',
    original: 'Reports no pain.',
    transcript: 'Reports pain.',
    listen: () => null,
  };
  const { rerender } = render(<TranscriptTrace {...props} />);
  fireEvent.click(screen.getByText(/Sentence review/));
  const box = screen.getByRole('checkbox') as HTMLInputElement;
  expect(screen.getByText('Similar wording only', { exact: false })).toBeTruthy();
  fireEvent.click(box);
  expect(box.checked).toBe(true);
  rerender(<TranscriptTrace {...props} transcript={props.current} />);
  expect(box.checked).toBe(false);
  expect(screen.getByText(/Exact wording/)).toBeTruthy();
});
it('keeps renal values local, clears values across units and treats the upper bound as exclusive', async () => {
  post.mockResolvedValueOnce({
    data: {
      din: '00000001',
      contraindications: ['Fixture warning'],
      name: 'Synthetic',
      source: 'https://example.invalid',
      renal: [
        { metric: 'CrCl', lower: 0, upper: 1, text: 'A' },
        { metric: 'eGFR', lower: 0, upper: 2, text: 'B' },
      ],
    },
  });
  render(<DrugReferencePanel din="00000001" />);
  fireEvent.click(screen.getByText('Renal guidance and contraindications'));
  await screen.findByText('Fixture warning');
  const field = screen.getByRole('textbox') as HTMLInputElement;
  fireEvent.change(field, { target: { value: '0,5' } });
  expect(screen.getByText(/Matching range/)).toBeTruthy();
  fireEvent.change(field, { target: { value: '1' } });
  expect(screen.getByRole('alert')).toBeTruthy();
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'eGFR' } });
  expect(field.value).toBe('');
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith('/terminology/drug-reference', { din: '00000001' });
});

it('requires a second action for texts and posts only the clinic, source, snapshot and attestation', async () => {
  const t = {
    id: 'slot',
    snapshot: 'hash',
    kind: 'opening',
    name: 'Example',
    dob: '1970-01-01',
    at: checked,
    phone: '+14165550199',
  };
  const data = { calls: [], accounts: [], texts: { items: [t], open: true } };
  post
    .mockResolvedValueOnce({ data })
    .mockResolvedValueOnce({ data: { state: 'accepted' } })
    .mockResolvedValueOnce({
      data: { ...data, texts: { items: [{ ...t, state: 'accepted' }], open: true } },
    });
  render(<ReceptionRequests practiceId="p" clinicians={[{ id: 'c', name: 'Provider' }]} onBook={vi.fn()} />);
  fireEvent.click(screen.getByText('Phone requests and billing follow-up'));
  fireEvent.click(screen.getByText('Load recent items'));
  fireEvent.click(await screen.findByText('Review text'));
  expect(post).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('Consent verified · send text'));
  await screen.findByText('Accepted by carrier');
  expect(post).toHaveBeenNthCalledWith(2, '/front-desk/text', {
    practiceId: 'p',
    clinicianId: 'c',
    source: 'slot',
    kind: 'opening',
    snapshot: 'hash',
    consent: true,
  });
  expect(screen.queryByText('No matching items')).toBeNull();
});

it('totals only qualified forecast rows', async () => {
  const row = {
    name: 'A',
    mine: true,
    sharing: false,
    claims: 1,
    drafts: 0,
    rejected: 0,
    conflicts: 0,
    billed: 4200,
    paid: 0,
    outstanding: 1,
    balance: 4200,
    additional: 0,
    cases: 0,
    submitted: 1,
    pending: 4200,
    samples: 12,
    rate: 90,
    forecast: 3780,
  };
  run.mockResolvedValueOnce({
    month: formatClinicTime(new Date(), 'yyyy-MM'),
    rows: [row, { ...row, name: 'B', mine: false, samples: 9, rate: null, forecast: null }],
  });
  render(<ClinicFinancePanel practiceId="clinic" />);
  fireEvent.click(screen.getByText('Review billing'));
  await screen.findByText('Needs 10 decided claims');
  expect(screen.getByText(/Estimate for eligible clinicians/).textContent).toContain('37.80');
});

it('separates different watches of the same query and flags overdue checks', async () => {
  const watches = ['one', 'two'].map((generation) => ({
    generation,
    name: generation,
    unread: 1,
    query: 'same',
    behind: generation === 'one',
  }));
  const items = watches.map((w) => ({
    ...w,
    pmid: '123',
    title: 'Trial ' + w.name,
    id: w.generation,
    kind: 'new',
    notices: [],
    detected_at: checked,
    question_name: w.name,
  }));
  run.mockResolvedValueOnce({ watches, items, nextCursor: null });
  render(<ResearchWatchInbox />);
  fireEvent.click(await screen.findByRole('button', { name: /Check watch status/ }));
  expect(screen.queryByText(/Trial two/)).toBeNull();
  run.mockResolvedValueOnce({ read_at: checked });
  fireEvent.click(screen.getByText('Mark as read'));
  await waitFor(() => expect(screen.getByRole('button', { name: /one/ }).textContent).toContain('0'));
});
