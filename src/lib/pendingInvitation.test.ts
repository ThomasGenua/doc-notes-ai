// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { forgetPendingInvitation, invitationIdFromHash, invitationLink, pendingInvitationId, rememberInvitationLink } from './pendingInvitation';

const ID = '0b5c6a3e-8f43-4c1e-9d7a-2a6b1f0c9e11';
const DAY = 86_400_000;

describe('a clinic invitation link opened before signing in', () => {
  afterEach(() => forgetPendingInvitation());

  it('is kept through sign-up and setup, and read back once signed in', () => {
    rememberInvitationLink(`#practice-invitation=${ID}`, 1_000);
    expect(pendingInvitationId(1_000 + DAY)).toBe(ID);
  });

  it('is dropped after the seven days an invitation lasts, and when answered', () => {
    rememberInvitationLink(`#practice-invitation=${ID}`, 0);
    expect(pendingInvitationId(7 * DAY)).toBeNull();
    rememberInvitationLink(`#practice-invitation=${ID}`, 0);
    forgetPendingInvitation();
    expect(pendingInvitationId(1)).toBeNull();
  });

  it('keeps nothing from an address that is not an invitation link', () => {
    rememberInvitationLink('#practice-invitation=not-an-id', 0);
    rememberInvitationLink('#somewhere-else', 0);
    expect(pendingInvitationId(1)).toBeNull();
    expect(invitationIdFromHash(`#practice-invitation=${ID.toUpperCase()}`)).toBe(ID);
  });

  it('ignores a stored value that was tampered with', () => {
    window.localStorage.setItem('gptdoc.pendingPracticeInvitation', JSON.stringify({ id: '<script>', at: 0 }));
    expect(pendingInvitationId(1)).toBeNull();
    window.localStorage.setItem('gptdoc.pendingPracticeInvitation', '{not json');
    expect(pendingInvitationId(1)).toBeNull();
  });
});

describe('the link an invitation is shared as', () => {
  it('sends office staff to the front desk and everybody else to the dashboard', () => {
    expect(invitationLink('https://app.example', 'staff', ID)).toBe(`https://app.example/front-desk#practice-invitation=${ID}`);
    expect(invitationLink('https://app.example', 'provider', ID)).toBe(`https://app.example/app#practice-invitation=${ID}`);
    expect(invitationLink('https://app.example', 'admin', ID)).toBe(`https://app.example/app#practice-invitation=${ID}`);
  });

  it('is read back by either page', () => {
    for (const role of ['staff', 'provider']) {
      expect(invitationIdFromHash(new URL(invitationLink('https://app.example', role, ID)).hash)).toBe(ID);
    }
  });
});
