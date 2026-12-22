import type { Translate } from './uiMessages';

/**
 * What the server refuses about answering a clinic invitation, word for word
 * (server/src/clinical/connected/invitations.ts), so that it can be said in the
 * reader's language. Any other message is shown as it came.
 */
export const INVITATION_PROBLEMS = [
  'This invitation has expired, was withdrawn or was already answered. Ask the clinic for a new one.',
  'This invitation is not for this account. Sign in with the email address it was sent to.',
  'This account is already a member of that clinic.',
  'You were removed from this clinic earlier, and a new invitation cannot bring you back. Ask the clinic’s owner to restore you on their Subscription screen.',
] as const;

export function invitationProblemText(message: string, ui: Translate): string {
  const known = INVITATION_PROBLEMS.indexOf(message as (typeof INVITATION_PROBLEMS)[number]);
  return known === -1 ? message : ui(INVITATION_PROBLEMS[known]);
}
