// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '@/hooks/useLanguage';
import type { FrontDeskInvitation } from '@/lib/api/client';
import { forgetPendingInvitation, pendingInvitationId, rememberInvitationLink } from '@/lib/pendingInvitation';

const { desk, toast } = vi.hoisted(() => ({
  desk: { answerInvitation: vi.fn() },
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('@/lib/api/client', () => ({ api: { frontDesk: desk } }));
vi.mock('sonner', () => ({ toast }));
import { FrontDeskInvitations } from './FrontDeskInvitations';

const INVITATION: FrontDeskInvitation = {
  id: '0b5c6a3e-8f43-4c1e-9d7a-2a6b1f0c9e11', practiceName: 'Maple Clinic', senderEmail: 'owner@maple.test', expiresAt: '2026-12-03T15:00:00.000Z',
};
const onAnswered = vi.fn();
const open = () => render(<LanguageProvider><FrontDeskInvitations invitations={[INVITATION]} onAnswered={onAnswered} /></LanguageProvider>);

beforeEach(() => {
  vi.clearAllMocks();
  rememberInvitationLink(`#practice-invitation=${INVITATION.id}`);
});
afterEach(() => { cleanup(); forgetPendingInvitation(); });

describe('an office staff invitation at the front desk', () => {
  it('says who sent it and when it expires', () => {
    open();
    expect(screen.getByText('owner@maple.test invited you to the clinic’s front desk. The invitation expires on December 3, 2026.')).toBeTruthy();
  });

  it('accepts, forgets the kept link and asks the page again', async () => {
    desk.answerInvitation.mockResolvedValue({ data: { id: INVITATION.id, state: 'accepted' }, error: null });
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Accept invitation' }));
    await waitFor(() => expect(onAnswered).toHaveBeenCalledTimes(1));
    expect(desk.answerInvitation).toHaveBeenCalledWith(INVITATION.id, 'accept');
    expect(toast.success).toHaveBeenCalledWith('You joined Maple Clinic as office staff.');
    expect(pendingInvitationId()).toBeNull();
  });

  it('declines only after asking, since the clinic would have to send a new one', async () => {
    desk.answerInvitation.mockResolvedValue({ data: { id: INVITATION.id, state: 'declined' }, error: null });
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    expect(desk.answerInvitation).not.toHaveBeenCalled();
    expect(screen.getByText('Decline this invitation? The clinic will have to send a new one.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep the invitation' }));
    expect(screen.getByRole('button', { name: 'Accept invitation' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, decline' }));
    await waitFor(() => expect(onAnswered).toHaveBeenCalledTimes(1));
    expect(desk.answerInvitation).toHaveBeenCalledWith(INVITATION.id, 'decline');
    expect(toast.success).toHaveBeenCalledWith('Invitation declined.');
  });

  it('says what to do when the invitation cannot be accepted, and keeps it on screen', async () => {
    const cases: Array<[string | undefined, string]> = [
      ['invitation_closed', 'This invitation has expired, was withdrawn or was already answered. Ask the clinic for a new one.'],
      ['already_member', 'This account is already a member of that clinic.'],
      ['invitation_not_found', 'This invitation is not for this account. Sign in with the email address it was sent to.'],
      [undefined, 'The invitation could not be answered. Try again.'],
    ];
    for (const [code, said] of cases) {
      desk.answerInvitation.mockResolvedValueOnce({ data: null, error: { message: 'server words', code } });
      open();
      fireEvent.click(screen.getByRole('button', { name: 'Accept invitation' }));
      expect((await screen.findByRole('alert')).textContent).toBe(said);
      expect(onAnswered).not.toHaveBeenCalled();
      expect(pendingInvitationId()).toBe(INVITATION.id);
      cleanup();
    }
  });

  it('is in the interface language', async () => {
    window.localStorage.setItem('gptdoc-lang', 'fr');
    try {
      open();
      expect(screen.getByRole('button', { name: 'Accepter l’invitation' })).toBeTruthy();
    } finally {
      window.localStorage.removeItem('gptdoc-lang');
    }
  });
});
