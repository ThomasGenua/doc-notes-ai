// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BillingStatus } from '@/lib/api/client';
import { announcePlanRefused, announcePlanUsageChanged } from '@/lib/planAccess';
import { planStatusStore } from '@/lib/planStatusStore';
import { uiMessage } from '@/lib/uiMessages';

const { status, auth, demo, language } = vi.hoisted(() => ({
  status: vi.fn(),
  auth: { user: { id: 'clinician-a' } as { id: string } | null },
  demo: { isDemoMode: false },
  language: { code: 'en' as 'en' | 'fr' },
}));
vi.mock('@/lib/api/client', () => ({ api: { billing: { status } } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('@/hooks/useDemoMode', () => ({ useDemoMode: () => demo }));
vi.mock('@/hooks/useUiTranslation', async () => {
  const { uiMessage: translate } = await import('@/lib/uiMessages');
  return {
    useUiLanguage: () => language.code,
    useUiTranslation: () => (source: string, params?: Record<string, string | number>) => translate(language.code, source, params),
  };
});
import { PlanAccessNotices } from './PlanAccessNotices';

function plan(over: Partial<Pick<BillingStatus, 'access' | 'trial'>>): BillingStatus {
  return {
    plans: [],
    subscription: { plan_key: null, status: 'inactive', current_period_start: null, current_period_end: null, cancel_at_period_end: false },
    usage: { notesUsed: 0, audioSecondsUsed: 0 },
    checkoutAvailable: true,
    portalAvailable: false,
    access: { level: 'full', reason: 'subscription', paymentDueBy: null },
    trial: null,
    ...over,
  };
}
const TRIAL = (notesUsed: number, finishUntil: string | null = null) => ({
  noteLimit: 10, notesUsed, notesLeft: Math.max(0, 10 - notesUsed), endedAt: finishUntil ? '2099-01-01T15:00:00.000Z' : null, finishUntil,
});
const answer = (value: BillingStatus | null) => status.mockResolvedValue(value ? { data: value, error: null } : { data: null, error: { message: 'down' } });

const seePlans = vi.fn();
const show = (view = 'dashboard') => render(<PlanAccessNotices view={view} onSeePlans={seePlans} />);

beforeEach(() => {
  vi.clearAllMocks();
  planStatusStore.clear();
  auth.user = { id: 'clinician-a' };
  demo.isDemoMode = false;
  language.code = 'en';
});
afterEach(cleanup);

describe('the standing plan notice', () => {
  it('says nothing to a paying account', async () => {
    answer(plan({}));
    show();
    await waitFor(() => expect(planStatusStore.get().settled).toBe(true));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('counts the free notes left where a visit starts, and nowhere else', async () => {
    answer(plan({ access: { level: 'full', reason: 'trial', paymentDueBy: null }, trial: TRIAL(7) }));
    show('dashboard');
    expect((await screen.findByRole('status')).textContent).toContain('Free notes left: 3 of 10.');
    fireEvent.click(screen.getByRole('button', { name: 'See plans' }));
    expect(seePlans).toHaveBeenCalledOnce();
    cleanup();

    show('notes');
    await waitFor(() => expect(planStatusStore.get().settled).toBe(true));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('tells a used-up trial what it can still do and until when, on every screen but Subscription', async () => {
    answer(plan({ access: { level: 'finishing', reason: 'trial_ended', paymentDueBy: null }, trial: TRIAL(10, '2099-03-04T17:00:00.000Z') }));
    show('notes');
    expect((await screen.findByRole('status')).textContent).toContain(
      'Your free notes are used. You can still edit and sign what you wrote until March 4, 2099. Subscribe to document new visits.',
    );
    cleanup();
    show('subscription');
    await waitFor(() => expect(planStatusStore.get().settled).toBe(true));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('warns of a failed payment with the date access ends, and offers billing, not plans', async () => {
    answer(plan({ access: { level: 'full', reason: 'subscription', paymentDueBy: '2099-03-04T17:00:00.000Z' } }));
    show('notes');
    expect((await screen.findByRole('status')).textContent).toContain('Update your billing details by March 4, 2099');
    expect(screen.getByRole('button', { name: 'Update billing' })).toBeTruthy();
  });

  it('is written in the clinician\'s language, date included', async () => {
    language.code = 'fr';
    answer(plan({ access: { level: 'read_only', reason: 'lapsed', paymentDueBy: null } }));
    show('notes');
    expect((await screen.findByRole('status')).textContent).toContain(
      uiMessage('fr', 'Your subscription is not active. Your records stay available to read. Update billing to keep documenting.'),
    );
    expect(screen.getByRole('button', { name: 'Mettre à jour la facturation' })).toBeTruthy();
  });

  it('holds nothing back when the plan cannot be read, in demo mode, or signed out', async () => {
    answer(null);
    show();
    await waitFor(() => expect(planStatusStore.get().settled).toBe(true));
    expect(planStatusStore.get().status).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
    cleanup();

    status.mockClear();
    demo.isDemoMode = true;
    show();
    auth.user = null;
    demo.isDemoMode = false;
    show();
    expect(status).not.toHaveBeenCalled();
  });

  it('updates the count as soon as a note is saved', async () => {
    answer(plan({ access: { level: 'full', reason: 'trial', paymentDueBy: null }, trial: TRIAL(8) }));
    show();
    await screen.findByText('Free notes left: 2 of 10.');
    answer(plan({ access: { level: 'full', reason: 'trial', paymentDueBy: null }, trial: TRIAL(9) }));
    act(() => announcePlanUsageChanged());
    await screen.findByText('Free notes left: 1 of 10.');
  });
});

describe('the prompt when something was refused', () => {
  beforeEach(() => {
    answer(plan({ access: { level: 'finishing', reason: 'trial_ended', paymentDueBy: null }, trial: TRIAL(10, '2099-03-04T17:00:00.000Z') }));
  });

  it('says what happened to the action and what is still possible, and leads to the plans', async () => {
    show('voice-notes');
    await screen.findByRole('status');
    act(() => announcePlanRefused({ code: 'trial_ended', acted: true }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('Your free notes are used');
    expect(dialog.textContent).toContain('That last action was not carried out.');
    expect(dialog.textContent).toContain('edit and sign it until March 4, 2099');
    fireEvent.click(screen.getByRole('button', { name: 'See plans' , hidden: false }));
    expect(seePlans).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  it('names the reason: a subscription that ended is sent to billing, a spent allowance to the plans', async () => {
    show('notes');
    await screen.findByRole('status');
    act(() => announcePlanRefused({ code: 'subscription_inactive', acted: true }));
    expect((await screen.findByRole('alertdialog')).textContent).toContain('Your subscription is not active');
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());

    act(() => announcePlanRefused({ code: 'trial_ai_allowance_used', acted: true }));
    expect((await screen.findByRole('alertdialog')).textContent).toContain('This trial has used its AI allowance');
  });

  it('does not interrupt for a refused read, or again for a reason just dismissed', async () => {
    show('notes');
    await screen.findByRole('status');
    act(() => announcePlanRefused({ code: 'trial_ended', acted: false }));
    expect(screen.queryByRole('alertdialog')).toBeNull();

    act(() => announcePlanRefused({ code: 'trial_ended', acted: true }));
    await screen.findByRole('alertdialog');
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    // A live draft retried in the background must not put the prompt back.
    act(() => announcePlanRefused({ code: 'trial_ended', acted: true }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('answers a button every time it is pressed, however recently the reason was dismissed', async () => {
    show('notes');
    await screen.findByRole('status');
    for (let press = 0; press < 2; press++) {
      act(() => announcePlanRefused({ code: 'trial_ended', acted: true, asked: true }));
      await screen.findByRole('alertdialog');
      fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    }
  });
});
