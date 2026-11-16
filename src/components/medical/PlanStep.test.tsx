// @vitest-environment jsdom
import { cleanup, fireEvent, render as rtlRender, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LanguageProvider } from '@/hooks/useLanguage';
import { uiMessage } from '@/lib/uiMessages';

const { status } = vi.hoisted(() => ({ status: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api: { billing: { status } } }));
import { PlanStep } from './PlanStep';

const render = (element: ReactElement) => rtlRender(element, { wrapper: LanguageProvider });
const PLANS = [
  { key: 'pro_monthly', name: 'Professional', amount: 50, currency: 'cad', interval: 'month', monthlyNoteLimit: null, monthlyAudioMinutes: null, features: [] },
  { key: 'pro_yearly', name: 'Professional', amount: 500, currency: 'cad', interval: 'year', monthlyNoteLimit: null, monthlyAudioMinutes: null, features: [] },
];
const answer = (access: { level: string; reason: string }, trial: unknown = null, plans: unknown[] = PLANS) =>
  status.mockResolvedValue({ data: { plans, access: { ...access, paymentDueBy: null }, trial }, error: null });
const TRIAL = { noteLimit: 10, notesUsed: 0, notesLeft: 10, endedAt: null, finishUntil: null };

beforeEach(() => { vi.clearAllMocks(); localStorage.clear(); });
afterEach(cleanup);

it('tells a new account how many notes are free and what it costs afterwards, and lets it start', async () => {
  answer({ level: 'full', reason: 'trial' }, TRIAL);
  const start = vi.fn(); const plans = vi.fn();
  render(<PlanStep onContinue={start} onSeePlans={plans} />);
  expect(await screen.findByRole('heading', { name: 'Your first 10 notes are free' })).toBeTruthy();
  expect(screen.getByText(/No card is needed to start\./)).toBeTruthy();
  expect(screen.getByText('After that, GPTDoc is CAD 50 a month or CAD 500 a year.')).toBeTruthy();
  expect(start).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Start with my free notes' }));
  expect(start).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: 'See plans' }));
  expect(plans).toHaveBeenCalledOnce();
});

it('says a plan is needed when no free notes are on offer, and still lets the clinician look around', async () => {
  answer({ level: 'none', reason: 'no_plan' });
  const start = vi.fn(); const plans = vi.fn();
  render(<PlanStep onContinue={start} onSeePlans={plans} />);
  expect(await screen.findByRole('heading', { name: 'Choose a plan to start documenting' })).toBeTruthy();
  expect(screen.getByText(/GPTDoc is CAD 50 a month or CAD 500 a year\./)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'See plans' }));
  expect(plans).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: 'Look around first' }));
  expect(start).toHaveBeenCalledOnce();
});

it('does not quote a price it was not given', async () => {
  answer({ level: 'full', reason: 'trial' }, TRIAL, []);
  render(<PlanStep onContinue={vi.fn()} onSeePlans={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Your first 10 notes are free' });
  expect(screen.queryByText(/After that, GPTDoc is/)).toBeNull();
});

it('is not in the way of an account that already has a plan, or when the plan cannot be read', async () => {
  for (const reason of ['subscription', 'superadmin', 'lapsed', 'trial_ended']) {
    answer({ level: 'full', reason });
    const start = vi.fn();
    render(<PlanStep onContinue={start} onSeePlans={vi.fn()} />);
    await waitFor(() => expect(start).toHaveBeenCalledOnce());
    expect(screen.queryByRole('heading')).toBeNull();
    cleanup();
  }
  status.mockResolvedValue({ data: null, error: { message: 'billing is down' } });
  const start = vi.fn();
  render(<PlanStep onContinue={start} onSeePlans={vi.fn()} />);
  await waitFor(() => expect(start).toHaveBeenCalledOnce());
});

it('is written in the interface language, with the price placed as that language places it', async () => {
  localStorage.setItem('gptdoc-lang', 'fr');
  answer({ level: 'full', reason: 'trial' }, TRIAL);
  render(<PlanStep onContinue={vi.fn()} onSeePlans={vi.fn()} />);
  expect(await screen.findByRole('heading', { name: uiMessage('fr', 'Your first {count} notes are free', { count: 10 }) })).toBeTruthy();
  expect(screen.getByText(/50\s*CAD par mois ou 500\s*CAD par an/)).toBeTruthy();
});

it('tells a clinician whose clinic invited them to review the invitation before subscribing', async () => {
  localStorage.setItem('gptdoc.pendingPracticeInvitation', JSON.stringify({ id: '0b5c6a3e-8f43-4c1e-9d7a-2a6b1f0c9e11', at: Date.now() }));
  answer({ level: 'full', reason: 'trial' }, TRIAL);
  render(<PlanStep onContinue={vi.fn()} onSeePlans={vi.fn()} />);
  expect(await screen.findByText(/A clinic invitation is waiting for you\./)).toBeTruthy();
});

it('says what a clinic plan costs, and goes straight through for a clinician on a clinic seat', async () => {
  status.mockResolvedValue({ data: { plans: PLANS, access: { level: 'full', reason: 'trial', paymentDueBy: null }, trial: TRIAL,
    clinic: { plan: { amount: 45, currency: 'cad', interval: 'month', features: [] }, checkoutAvailable: true, coveredBy: null, practices: [] } }, error: null });
  render(<PlanStep onContinue={vi.fn()} onSeePlans={vi.fn()} />);
  expect(await screen.findByText(/A clinic plan is CAD 45 per clinician a month/)).toBeTruthy();
  cleanup();

  answer({ level: 'full', reason: 'clinic' });
  const start = vi.fn();
  render(<PlanStep onContinue={start} onSeePlans={vi.fn()} />);
  await waitFor(() => expect(start).toHaveBeenCalledOnce());
});
