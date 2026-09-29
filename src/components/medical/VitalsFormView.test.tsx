// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Patient } from '@/types/medical';

const mocks = vi.hoisted(() => ({ user: { id: 'doc' }, insert: vi.fn() }));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock('@/hooks/useAuditLog', () => ({ useAuditLog: () => ({ logAction: vi.fn().mockResolvedValue(true) }) }));
vi.mock('@/hooks/useVoiceDictation', () => ({
  useVoiceDictation: () => ({ isListening: false, transcript: '', interimTranscript: '', isSupported: false, toggleListening: vi.fn(), clearTranscript: vi.fn() }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { from: () => ({ insert: (row: unknown) => { mocks.insert(row); return { select: () => ({ single: async () => ({ data: { id: 'v1' }, error: null }) }) }; } }) },
}));

import { VitalsFormView } from './VitalsFormView';

const patient = (id: string, dob?: Date): Patient => ({
  id, firstName: 'Sam', lastName: 'Lee', dateOfBirth: dob, allergies: [], medicalHistory: [], currentMedications: [], createdAt: new Date(), updatedAt: new Date(),
});

beforeEach(() => mocks.insert.mockReset());
afterEach(cleanup);

describe('the vitals entry form', () => {
  it('names the value that put a reading in a critical range', () => {
    render(<VitalsFormView patients={[]} onBack={() => {}} />);
    fireEvent.change(document.getElementById('oxygenSaturation')!, { target: { value: '86' } });
    fireEvent.change(document.getElementById('heartRate')!, { target: { value: '32' } });
    expect(screen.getByText('Oxygen saturation 86% is in a critical range.')).toBeTruthy();
    expect(screen.getByText('Heart rate 32 bpm is in a critical range.')).toBeTruthy();
  });

  it('asks for acknowledgement for a heart rate of 32, and not for 44', () => {
    render(<VitalsFormView patients={[]} onBack={() => {}} />);
    const hr = document.getElementById('heartRate')!;
    fireEvent.change(hr, { target: { value: '44' } });
    expect(screen.queryByText(/is in a critical range/)).toBeNull();
    fireEvent.change(hr, { target: { value: '32' } });
    expect(screen.getByText(/is in a critical range/)).toBeTruthy();
  });

  it('shows a date of birth beside each patient, so two of the same name can be told apart', () => {
    render(
      <VitalsFormView
        patients={[patient('p1', new Date(2010, 4, 1)), patient('p2', new Date(1982, 4, 1)), patient('p3')]}
        onBack={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole('combobox', { name: /Patient/ }));
    expect(screen.getByRole('option', { name: 'Sam Lee (DOB May 1, 2010)' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Sam Lee (DOB May 1, 1982)' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Sam Lee (no date of birth)' })).toBeTruthy();
  });
});
