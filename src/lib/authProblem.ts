import type { Translate } from './uiMessages';

/**
 * What the server answers at sign-in, by its code.
 *
 * Its own sentences were shown as they came, so the one refusal everybody meets
 * was "Invalid email or password" in English, under a form in French.
 */
export const AUTH_PROBLEMS = {
  invalid_credentials: 'Invalid email or password',
  account_inactive: 'This account has been deactivated.',
  invalid_pending_token: 'This sign-in has expired. Sign in again.',
  invalid_2fa_code: 'That code is not right, or it has expired.',
  invalid_token: 'This link is invalid or has expired.',
  rate_limited: 'Too many requests. Please wait a moment and try again.',
} as const;

export interface AuthProblem {
  message: string;
  code?: string;
  status?: number;
  retryAfterSeconds?: number;
}

/** A sign-in refusal in the reader's language; the server's own words when it is one we do not know. */
export function authProblemText(problem: AuthProblem, ui: Translate): string {
  if (problem.code === 'too_many_attempts') {
    const minutes = Math.max(1, Math.ceil((problem.retryAfterSeconds ?? 15 * 60) / 60));
    return ui('Too many failed attempts. Wait {minutes} min and try again.', { minutes });
  }
  if (problem.code && Object.keys(AUTH_PROBLEMS).includes(problem.code)) {
    return ui(AUTH_PROBLEMS[problem.code as keyof typeof AUTH_PROBLEMS]);
  }
  // No status and no code: nothing answered. The browser's own text for that
  // is "Failed to fetch".
  if (problem.status === undefined && !problem.code) {
    return ui('The server could not be reached. Check your connection and try again.');
  }
  return problem.message;
}
