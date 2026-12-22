// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  inserts: [] as Array<{ table: string; row: Record<string, unknown> }>,
  insertError: null as { message: string } | null,
  readError: null as { message: string } | null,
  toast: vi.fn(),
}));

vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock('@/utils/screeningPdf', () => ({ generateScreeningPdf: vi.fn() }));
vi.mock('@/components/medical/CombinedPdfFilterButton', () => ({ default: () => null }));
vi.mock('@/lib/api/client', () => ({
  api: {
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'order']) chain[method] = () => chain;
      chain.insert = async (row: Record<string, unknown>) => { mocks.inserts.push({ table, row }); return { error: mocks.insertError }; };
      chain.then = (resolve: (value: unknown) => unknown) => resolve({ data: mocks.readError ? null : [], error: mocks.readError });
      return chain;
    },
  },
}));

import PatientScreenings from './PatientScreenings';
import { PHQ9_QUESTIONS, SOCIAL_NEEDS_QUESTIONS } from '@/lib/portalScreenings';

beforeEach(() => { mocks.inserts = []; mocks.insertError = null; mocks.readError = null; mocks.toast.mockReset(); });
afterEach(cleanup);

/** Opens the nth questionnaire offered. */
const start = (index: number) => {
  render(<PatientScreenings patientId="p1" />);
  fireEvent.click(screen.getAllByRole('button', { name: 'Start' })[index]!);
};
/** The answer group under a question. */
const group = (question: string) => within(screen.getByText((text) => text.endsWith(question)).parentElement!);

const answerPhq9 = (last: string) => {
  PHQ9_QUESTIONS.forEach((question, index) => {
    fireEvent.click(group(question).getByLabelText(index === PHQ9_QUESTIONS.length - 1 ? last : 'Not at all'));
  });
};

describe('answering a questionnaire on the portal', () => {
  it('names someone who answers now, as soon as self-harm is reported and again once sent', async () => {
    start(0);
    expect(screen.queryByRole('link', { name: 'Call 988' })).toBeNull();
    answerPhq9('Several days');
    expect(screen.getByRole('link', { name: 'Call 988' }).getAttribute('href')).toBe('tel:988');
    expect(screen.getByRole('link', { name: 'Call 911' }).getAttribute('href')).toBe('tel:911');

    fireEvent.click(screen.getByRole('button', { name: 'Submit screening' }));
    expect(await screen.findByText('Your answers were sent to your clinic.')).toBeTruthy();
    expect(screen.getByText(/Nobody is watching for them right now/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Text 988' }).getAttribute('href')).toBe('sms:988');
    expect(mocks.inserts[0]).toMatchObject({ table: 'behavioral_screenings', row: { patient_id: 'p1', completed_by: 'patient', total_score: 1 } });
    expect((mocks.inserts[0]!.row.responses as Record<string, number>).q9).toBe(1);
  });

  it('shows no crisis information when the answer is "Not at all"', async () => {
    start(0);
    answerPhq9('Not at all');
    fireEvent.click(screen.getByRole('button', { name: 'Submit screening' }));
    expect(await screen.findByText('Your answers were sent to your clinic.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Call 988' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back to questionnaires' }));
    expect(screen.getAllByRole('button', { name: 'Start' })).toHaveLength(3);
  });

  it('points a patient who is not safe at home to help near them', () => {
    start(2);
    const safety = SOCIAL_NEEDS_QUESTIONS.find((question) => question.key === 'interpersonal_safety')!;
    fireEvent.click(group(safety.label).getByLabelText('No'));
    expect(screen.getByRole('link', { name: 'Call 211' }).getAttribute('href')).toBe('tel:211');
  });

  it('never says the answers were sent when they were not', async () => {
    mocks.insertError = { message: 'offline' };
    start(0);
    answerPhq9('Several days');
    fireEvent.click(screen.getByRole('button', { name: 'Submit screening' }));
    await vi.waitFor(() => expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Could not submit' })));
    expect(screen.queryByText('Your answers were sent to your clinic.')).toBeNull();
    expect(screen.getByRole('link', { name: 'Call 988' })).toBeTruthy();
  });
});
