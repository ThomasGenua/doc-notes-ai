// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiPost: api.post }));
import { PreChartQueue } from './PreChartQueue';
import { PATIENT_REPORTED_HEADING } from '@/lib/intakeNote';
import { unfilledBlanks } from '@/lib/smartPhrases';

afterEach(() => { cleanup(); api.post.mockReset(); });

const visit = {
  appointmentId: 'a1', patientId: 'p1', patientName: 'Pat Example', scheduledAt: '2026-11-18T14:00:00Z', appointmentType: 'urgent',
  intakeId: 'i1', answers: { concerns: 'Cough for a week', timeline: '', medications: 'Ramipril', allergies: '', changes: '', questions: '' },
  language: 'en', hash: 'h'.repeat(64), submittedAt: '2026-11-15T10:00:00Z', corrected: false, reviewed: false,
  noteId: null, noteStatus: null, noteHash: null,
};

describe('portal pre-charting queue', () => {
  it('files an unsigned draft from the suggested starter with only ticked answers, labelled patient-reported, then opens it', async () => {
    api.post.mockImplementation(async (path: string, body: { id: string }) =>
      path.endsWith('prechart-queue') ? { data: { items: [visit] } } : { data: { noteId: body.id } });
    const onOpenNote = vi.fn();
    render(<PreChartQueue onOpenNote={onOpenNote} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Pre-chart' }));
    expect(api.post).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getAllByRole('checkbox')[1]); // untick medications
    fireEvent.click(screen.getByRole('button', { name: 'Create draft note' }));

    await waitFor(() => expect(onOpenNote).toHaveBeenCalled());
    const [path, body] = api.post.mock.calls[1] as [string, { id: string; notes: string; templateName: string; selection: { fields: string[]; hash: string } }];
    expect(path).toBe('/clinical/connected/intake/prechart');
    expect(body.templateName).toBe('Acute visit');
    expect(body.selection).toMatchObject({ fields: ['concerns'], hash: visit.hash });
    expect(body.notes).toContain(`${PATIENT_REPORTED_HEADING}, submitted 2026-11-15:\n- Main concerns: Cough for a week`);
    expect(body.notes).toContain('Presenting complaint: ***');
    expect(body.notes).not.toContain('Ramipril');
    expect(unfilledBlanks(body.notes)).toBeGreaterThan(0);
    expect(onOpenNote).toHaveBeenCalledWith(body.id);
  });

  it('opens the existing note and flags a report corrected after pre-charting', async () => {
    api.post.mockResolvedValue({ data: { items: [{ ...visit, noteId: 'n1', noteStatus: 'draft', noteHash: 'old' }] } });
    const onOpenNote = vi.fn();
    render(<PreChartQueue onOpenNote={onOpenNote} />);
    expect(await screen.findByText(/Patient corrected the report after pre-charting/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Pre-chart' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open the note' }));
    expect(onOpenNote).toHaveBeenCalledWith('n1');
  });

  it('shows nothing when no upcoming visit has a portal report', async () => {
    api.post.mockResolvedValue({ data: { items: [] } });
    const { container } = render(<PreChartQueue onOpenNote={vi.fn()} />);
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });
});
