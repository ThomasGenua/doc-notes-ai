/** What an account proves itself with, as it is typed. */
export interface IdentityProof {
  password: string;
  code: string;
}
export const NO_PROOF: IdentityProof = { password: '', code: '' };

/** Something was entered. Only the server knows which of the two the account has. */
export const proofGiven = (proof: IdentityProof) => Boolean(proof.password || proof.code);

/**
 * What the server answers when an account has to prove itself again before
 * something that cannot be undone (server/src/account/reauth.ts), and what it
 * answers when an account cannot be deleted, by code. Catalog source strings,
 * translated where they are shown: the server's own words are in English.
 */
export const REAUTH_PROBLEMS: Record<string, string> = {
  password_required: 'Enter your password to confirm.',
  bad_password: 'That password is not correct.',
  code_required: 'Enter a code from your authenticator app, or a backup code.',
  code_already_used: 'That code was just used. Wait for the next one and enter it.',
  bad_code: 'Invalid verification code',
  no_second_proof: 'This cannot be undone, so being signed in is not enough. Set a password or turn on two-factor authentication first.',
  no_account: 'Sign in again to continue.',
  rate_limited: 'Too many attempts. Try again in an hour.',
};

export const ACCOUNT_DELETION_PROBLEMS: Record<string, string> = {
  clinic_has_clinicians: 'You own a clinic that other clinicians work in. Make one of them its owner on the Subscription screen, then delete your account.',
  billing_not_stopped: 'Your subscription could not be cancelled, so nothing was deleted. Try again in a few minutes.',
};
