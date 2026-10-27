// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const toast = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));

import { PrescriptionDraftsCard } from './PrescriptionDraftsCard';

const sections = [{ heading: 'Assessment' }, { heading: 'Plan', role: 'plan' as const }];
const note = [
  'Assessment:',
  'Takes metformin 500 mg BID; type 2 diabetes not at target.',
  'Plan:',
  '- Increase metformin to 1000 mg BID, dispense 180, 2 refills',
  '- Start empagliflozin 10 mg daily',
  '- Stop glyburide 5 mg',
  '- Ibuprofen 400 mg PO q6h PRN pain, max 1200 mg/day',
].join('\n');

let writeText: ReturnType<typeof vi.fn>;
beforeEach(() => {
  toast.mockReset();
  writeText = vi.fn(async () => undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
});
afterEach(cleanup);

describe('prescriptions in the signed plan', () => {
  it('lists each prescription the plan writes, and none it stops or the patient already takes', () => {
    render(<PrescriptionDraftsCard noteText={note} sections={sections} hasCorrections={false} />);
    expect(screen.getByText('metformin 1000 mg — BID — Dispense: 180 — Refills: 2')).toBeTruthy();
    expect(screen.getByText('empagliflozin 10 mg — daily')).toBeTruthy();
    expect(screen.queryByText(/glyburide/)).toBeNull();
    expect(screen.queryByText(/^metformin 500 mg/)).toBeNull();
    expect(screen.getByText('Dose or drug change')).toBeTruthy();
    expect(screen.getByText('New prescription')).toBeTruthy();
  });

  it('names what the plan leaves out, and copies a line with more than the fields as written', () => {
    render(<PrescriptionDraftsCard noteText={note} sections={sections} hasCorrections={false} />);
    // Empagliflozin and ibuprofen both leave out the quantity and refills.
    expect(screen.getAllByText('Not stated in the plan: quantity or duration, refills')).toHaveLength(2);
    // The maximum daily dose would be lost from the fields, so the sentence itself is the line.
    expect(screen.getByText('Ibuprofen 400 mg PO q6h PRN pain, max 1200 mg/day')).toBeTruthy();
    expect(screen.getByText(/Copied as written/)).toBeTruthy();
  });

  it('copies one line, or all of them, exactly as shown', async () => {
    render(<PrescriptionDraftsCard noteText={note} sections={sections} hasCorrections={false} />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Copy' })[1]!);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('empagliflozin 10 mg — daily'));
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Prescription copied' }));
    await screen.findByRole('button', { name: 'Copied' });

    fireEvent.click(screen.getByRole('button', { name: 'Copy all' }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith([
      'metformin 1000 mg — BID — Dispense: 180 — Refills: 2',
      'empagliflozin 10 mg — daily',
      'Ibuprofen 400 mg PO q6h PRN pain, max 1200 mg/day',
    ].join('\n')));
    expect(toast).toHaveBeenLastCalledWith(expect.objectContaining({ title: '3 prescriptions copied' }));
  });

  it('drafts nothing from a corrected note, and says why', () => {
    render(<PrescriptionDraftsCard noteText={note} sections={sections} hasCorrections />);
    expect(screen.getByText(/This note has corrections, so no prescriptions are drafted from it/)).toBeTruthy();
    expect(screen.queryByText(/empagliflozin/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Copy/ })).toBeNull();
  });

  it('shows nothing when the plan writes no prescription', () => {
    const { container } = render(
      <PrescriptionDraftsCard noteText={'Plan:\nRest and fluids. Return if worse.'} sections={sections} hasCorrections={false} />,
    );
    expect(container.textContent).toBe('');
  });

  it('says so when the clipboard is unavailable, and marks nothing copied', async () => {
    writeText.mockRejectedValueOnce(new Error('denied'));
    render(<PrescriptionDraftsCard noteText={note} sections={sections} hasCorrections={false} />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Copy' })[0]!);
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Clipboard unavailable', variant: 'destructive' })));
    expect(screen.queryByRole('button', { name: 'Copied' })).toBeNull();
  });
});
