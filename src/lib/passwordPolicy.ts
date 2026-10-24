export const PASSWORD_MIN_LENGTH = 8;

/**
 * Returns a user-facing error message if the password doesn't meet the
 * minimum bar for a new/changed password, or null if it passes.
 * Sign-in isn't validated against this — only signup and password changes,
 * so existing accounts with older/weaker passwords are never locked out.
 */
export function validatePassword(password: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`;
  }
  if (!/[a-z]/.test(password)) {
    return 'Password must contain a lowercase letter.';
  }
  if (!/[A-Z]/.test(password)) {
    return 'Password must contain an uppercase letter.';
  }
  if (!/[0-9]/.test(password)) {
    return 'Password must contain a number.';
  }
  return null;
}

/**
 * A problem from validatePassword, in the interface language. Each message is
 * written out so the catalog check can see it; anything else (a server's own
 * wording) is shown as it came.
 */
export function passwordProblemText(problem: string, ui: (source: string) => string): string {
  switch (problem) {
    case `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`:
      return ui('Password must be at least 8 characters.');
    case 'Password must contain a lowercase letter.':
      return ui('Password must contain a lowercase letter.');
    case 'Password must contain an uppercase letter.':
      return ui('Password must contain an uppercase letter.');
    case 'Password must contain a number.':
      return ui('Password must contain a number.');
    default:
      return problem;
  }
}
