// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Patient } from '@/types/medical';

const seen = vi.hoisted(() => ({ props: null as null | Record<string, unknown> }));
vi.mock('./BookAppointmentDialog', () => ({
  BookAppointmentDialog: (props: Record<string, unknown>) => {
    seen.props = props;
    return props.open ? <div>booking open</div> : null;
  },
}));
import { BookNextVisit } from './BookNextVisit';

const patient = {
  id: 'pat-1',
  firstName: 'Margaret',
  lastName: 'Adeyemi',
  allergies: ['Penicillin'],
  medicalHistory: [],
  currentMedications: [],
} as Patient;

afterEach(() => {
  cleanup();
  seen.props = null;
});

it('opens the booking dialog for this patient and says the note is unchanged', () => {
  render(<BookNextVisit patient={patient} />);
  expect(screen.getByText(/does not change this note/)).toBeTruthy();
  expect(screen.queryByText('booking open')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Book next visit' }));
  expect(screen.getByText('booking open')).toBeTruthy();
  expect(seen.props).toMatchObject({ presetPatientId: 'pat-1', patients: [patient] });
});

it('does not offer booking for an archived chart', () => {
  render(<BookNextVisit patient={{ ...patient, archivedAt: new Date('2026-01-01') }} />);
  expect(screen.queryByRole('button', { name: 'Book next visit' })).toBeNull();
});
