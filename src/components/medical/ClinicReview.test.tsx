// @vitest-environment jsdom
import { afterEach, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { EvidenceDifferences } from './EvidenceDifferences';
import { DenialReview } from './DenialReview';
import { VisitCourseReview } from './VisitCourseReview';
import { SpecialtyReview } from './SpecialtyReview';
import { PracticeValue } from './PracticeValue';
import { practiceValue } from '@/lib/practiceValue';
import { createRef } from 'react';

const post = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ apiPost: post }));
afterEach(() => {
  cleanup();
  post.mockReset();
});

it('starts with the workspace region and switches public reference links without transmitting a topic', () => {
  render(<EvidenceDifferences region="US" sources={[]} />);
  fireEvent.click(screen.getByText('Compare conflicting evidence'));
  fireEvent.click(screen.getByText('Find public sources by region'));
  expect(screen.getByRole('link', { name: 'USPSTF recommendations' })).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Shared outcome or topic'), { target: { value: 'Test phrase' } });
  fireEvent.change(screen.getByLabelText('Reference sources'), { target: { value: 'CA' } });
  expect(screen.queryByRole('link', { name: 'USPSTF recommendations' })).toBeNull();
  expect(screen.getAllByRole('link', { name: /BC Cancer/ }).length).toBeGreaterThan(0);
  for (const link of screen.getAllByRole('link')) {
    expect(link.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(link.getAttribute('href')).not.toContain('Test');
  }
  expect(post).not.toHaveBeenCalled();
});

it('shows only matching prior fee outcomes and removes a warning after the code changes', () => {
  const history = [{ code: 'A007A', total: 3, rejected: 1, reasons: [{ code: 'EX', count: 1 }] }];
  const view = render(
    <DenialReview codes={['a007a', 'A007A']} history={history} reasons={{ EX: 'Review documentation' }} />,
  );
  expect(screen.getAllByText('A007A')).toHaveLength(1);
  expect(screen.getByText(/EX × 1/).textContent).toContain('Review documentation');
  view.rerender(<DenialReview codes={['B001B']} history={history} />);
  expect(screen.queryByRole('status')).toBeNull();
});

it('discards a history response across chart switches and never sends a search term', async () => {
  let answer!: (value: unknown) => void;
  post.mockReturnValueOnce(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  const view = render(<VisitCourseReview patientId="a" key="a" />);
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Compare recent visits' }));
  view.rerender(<VisitCourseReview patientId="b" key="b" />);
  answer({ data: { visits: [{ id: 'a', label: 'Prior patient' }], pending: [], prescriptions: [] } });
  post.mockResolvedValueOnce({
    data: {
      visits: [{ id: 'b', label: 'New patient', at: '2026-01-02', body: 'Synthetic symptom.' }],
      pending: [],
      prescriptions: [],
    },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Compare recent visits' }));
  fireEvent.change(await screen.findByRole('searchbox'), { target: { value: 'synthetic' } });
  expect(screen.queryByText(/Prior patient/)).toBeNull();
  expect(post.mock.calls).toEqual([
    ['/clinical/connected/continuity/course', { patientId: 'a' }],
    ['/clinical/connected/continuity/course', { patientId: 'b' }],
  ]);
});

it('never reuses review checks across specialties or draft edits', () => {
  const editor = createRef<HTMLTextAreaElement>();
  const view = render(<SpecialtyReview body="Reason for visit" editor={editor} />);
  fireEvent.click(screen.getByText('Specialty review'));
  const first = screen.getAllByRole('checkbox')[0] as HTMLInputElement;
  fireEvent.click(first);
  expect(first.checked).toBe(true);
  view.rerender(<SpecialtyReview body="New concern" editor={editor} />);
  expect(first.checked).toBe(false);
  fireEvent.click(first);
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'psych' } });
  expect((screen.getAllByRole('checkbox')[0] as HTMLInputElement).checked).toBe(false);
});

it('keeps cost estimates local and omits the calculator without a measured baseline', () => {
  const view = render(<PracticeValue total={practiceValue([])} />);
  fireEvent.click(screen.getByText('Review effort and return on time'));
  expect(screen.queryByRole('spinbutton')).toBeNull();
  view.rerender(
    <PracticeValue
      total={practiceValue([
        {
          name: 'A',
          mine: true,
          sharing: false,
          signed: 5,
          assisted: 5,
          saved: 60,
          samples: 3,
          outstanding: 1,
          recovered: '500',
        },
      ])}
    />,
  );
  fireEvent.change(screen.getByLabelText('Value per hour'), { target: { value: '100' } });
  fireEvent.change(screen.getByLabelText('Cost for these observations'), { target: { value: '50' } });
  expect(screen.getByText(/50.00 \(100.0%\)/)).toBeTruthy();
  expect(post).not.toHaveBeenCalled();
});
