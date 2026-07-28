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
