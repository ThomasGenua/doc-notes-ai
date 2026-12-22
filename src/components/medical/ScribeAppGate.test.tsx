// @vitest-environment jsdom
import { Suspense } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetPendingInvitation, pendingInvitationId } from '@/lib/pendingInvitation';

const { auth, setup, desk } = vi.hoisted(() => ({
  auth: { user: { id: 'u-1', email: 'someone@example.test' } as { id: string; email: string } | null, loading: false },
  setup: { current: { isPending: false, isError: false, isSuccess: true, data: null as null | { status: 'completed' | 'skipped' }, error: null, refetch: () => undefined } },
  desk: { account: vi.fn() },
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('@/hooks/useDemoMode', () => ({ useDemoMode: () => ({ isDemoMode: false }) }));
vi.mock('@/hooks/useScribeOnboarding', () => ({ useScribeOnboarding: () => setup.current }));
vi.mock('@/lib/api/client', () => ({ api: { frontDesk: desk } }));
vi.mock('./OnboardingWizard', () => ({ OnboardingWizard: () => <p>clinician setup</p> }));
vi.mock('./PlanStep', () => ({ PlanStep: () => <p>plan step</p> }));
vi.mock('@/pages/Index', () => ({ default: () => <p>clinician workspace</p> }));
import ScribeAppGate from './ScribeAppGate';

const ID = '0b5c6a3e-8f43-4c1e-9d7a-2a6b1f0c9e11';

function Where() {
  const location = useLocation();
  return <p>at {location.pathname}</p>;
}
const open = (entry = '/app') => render(
  <QueryClientProvider client={new QueryClient()}>
    <MemoryRouter initialEntries={[entry]}>
      <Suspense fallback={<p>loading</p>}>
        <Routes>
          <Route path="/app" element={<ScribeAppGate />} />
          <Route path="/setup" element={<ScribeAppGate revisit />} />
          <Route path="/front-desk" element={<Where />} />
          <Route path="/auth" element={<Where />} />
        </Routes>
      </Suspense>
    </MemoryRouter>
  </QueryClientProvider>,
);

beforeEach(() => {
  vi.clearAllMocks();
  auth.user = { id: 'u-1', email: 'someone@example.test' };
  setup.current = { ...setup.current, isSuccess: true, data: null };
  desk.account.mockResolvedValue({ data: { arrival: 'workspace', invitations: [] }, error: null });
});
afterEach(() => { cleanup(); forgetPendingInvitation(); });

describe('where an account starts', () => {
  it('sends office staff, or somebody invited as staff, to the front desk instead of the clinician setup', async () => {
    desk.account.mockResolvedValue({ data: { arrival: 'front-desk', invitations: [] }, error: null });
    open();
    expect(await screen.findByText('at /front-desk')).toBeTruthy();
    expect(screen.queryByText('clinician setup')).toBeNull();
  });

  it('opens the clinician setup for everybody else, and when the answer cannot be read', async () => {
    open();
    expect(await screen.findByText('clinician setup')).toBeTruthy();
    cleanup();
    desk.account.mockResolvedValue({ data: null, error: { message: 'offline' } });
    open();
    expect(await screen.findByText('clinician setup')).toBeTruthy();
    cleanup();
    desk.account.mockRejectedValue(new Error('network'));
    open();
    expect(await screen.findByText('clinician setup')).toBeTruthy();
  });

  it('does not ask about a clinician whose setup is finished', async () => {
    setup.current = { ...setup.current, data: { status: 'completed' } };
    open();
    expect(await screen.findByText('clinician workspace')).toBeTruthy();
    expect(desk.account).not.toHaveBeenCalled();
  });

  it('still asks after a skipped setup: skipping it is not being a clinician', async () => {
    setup.current = { ...setup.current, data: { status: 'skipped' } };
    desk.account.mockResolvedValue({ data: { arrival: 'front-desk', invitations: [] }, error: null });
    open();
    expect(await screen.findByText('at /front-desk')).toBeTruthy();
  });

  it('always opens setup at /setup, for somebody who is office staff and a clinician too', async () => {
    desk.account.mockResolvedValue({ data: { arrival: 'front-desk', invitations: [] }, error: null });
    open('/setup');
    expect(await screen.findByText('clinician setup')).toBeTruthy();
    expect(desk.account).not.toHaveBeenCalled();
  });

  it('keeps a clinic invitation link through sign-in', async () => {
    auth.user = null;
    open(`/app#practice-invitation=${ID}`);
    expect(await screen.findByText('at /auth')).toBeTruthy();
    expect(pendingInvitationId()).toBe(ID);
  });

  it('keeps it through a setup that is not finished, and not once setup is', async () => {
    // Signed in, but still being set up: finishing reloads the page without
    // the link, and the clinic they were joining was never mentioned again.
    open(`/app#practice-invitation=${ID}`);
    expect(await screen.findByText('clinician setup')).toBeTruthy();
    expect(pendingInvitationId()).toBe(ID);
    cleanup();
    forgetPendingInvitation();
    // The dashboard reads the address itself.
    setup.current = { ...setup.current, data: { status: 'completed' } };
    open(`/app#practice-invitation=${ID}`);
    expect(await screen.findByText('clinician workspace')).toBeTruthy();
    expect(pendingInvitationId()).toBeNull();
  });
});
