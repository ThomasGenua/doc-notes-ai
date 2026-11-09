// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiPost: api.post }));
import { NoteIntakeInsert } from './NoteIntakeInsert';
import { PATIENT_REPORTED_HEADING } from '@/lib/intakeNote';

afterEach(() => { cleanup(); api.post.mockReset(); });

describe('adding pre-visit intake to a typed note', () => {
  it('loads this visit’s intake and adds only the ticked answers, labelled patient-reported', async () => {
    api.post.mockResolvedValue({ data: { items: [{
      id: 'i1', language: 'en', created_at: '2026-11-08T14:00:00Z', reviewed_at: null,
      answers: { concerns: 'Cough for a week', timeline: '', medications: 'Ramipril', allergies: '', changes: '', questions: '' },
    }] } });
    const onInsert = vi.fn();
    render(<NoteIntakeInsert patientId="p1" appointmentId="a1" onInsert={onInsert} />);

    fireEvent.click(screen.getByRole('button', { name: /Load patient intake/ }));
    await screen.findByText('Cough for a week');
    expect(api.post).toHaveBeenCalledWith('/clinical/connected/intake/list', { patientId: 'p1', appointmentId: 'a1' });
    expect(onInsert).not.toHaveBeenCalled();

    fireEvent.click(screen.getAllByRole('checkbox')[1]); // untick medications
    fireEvent.click(screen.getByRole('button', { name: 'Add to Subjective' }));
    const block = onInsert.mock.calls[0][0] as string;
    expect(block.startsWith(PATIENT_REPORTED_HEADING)).toBe(true);
    expect(block).toContain('- Main concerns: Cough for a week');
    expect(block).not.toContain('Ramipril');
  });

  it('says so when no intake was submitted for the visit', async () => {
    api.post.mockResolvedValue({ data: { items: [] } });
    render(<NoteIntakeInsert patientId="p1" appointmentId="a1" onInsert={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Load patient intake/ }));
    await waitFor(() => expect(screen.getByText('No intake was submitted for this visit.')).toBeTruthy());
  });
});
