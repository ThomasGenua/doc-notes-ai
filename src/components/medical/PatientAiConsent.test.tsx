// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ resolve: null as null | ((value: unknown) => void) }));

vi.mock('@/lib/api/client', () => ({
  fetchPatientAiConsent: () => new Promise((resolve) => { mocks.resolve = resolve; }),
  recordPatientAiConsent: vi.fn(),
}));
vi.mock('./ScribeConsent', () => ({ ScribeConsent: () => <div>consent form</div> }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { PatientAiConsent } from './PatientAiConsent';
import { act } from '@testing-library/react';

afterEach(cleanup);

describe('the chart’s consent card', () => {
  it('does not say there is no consent on file while it is still checking', async () => {
    render(<PatientAiConsent patientId="p" />);
    expect(screen.getByText('Checking consent status...')).toBeTruthy();
    expect(screen.queryByText(/No AI processing consent on file/)).toBeNull();

    await act(async () => { mocks.resolve!({ data: { active: false, latest: null, history: [] }, error: null }); });
    expect(screen.getByText(/No AI processing consent on file/)).toBeTruthy();
    expect(screen.queryByText('Checking consent status...')).toBeNull();
  });
});
