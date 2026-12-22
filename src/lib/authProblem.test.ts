import { describe, expect, it } from 'vitest';
import { AUTH_PROBLEMS, authProblemText } from './authProblem';
import { translatorFor } from './uiMessages';

const en = translatorFor('en');
const fr = translatorFor('fr');

describe('what a refused sign-in says', () => {
  it('is in the reader’s language, by the server’s code and not its wording', () => {
    const refused = { message: 'Invalid email or password', code: 'invalid_credentials', status: 401 };
    expect(authProblemText(refused, en)).toBe('Invalid email or password');
    expect(authProblemText(refused, fr)).toBe('Adresse courriel ou mot de passe incorrect');
    for (const code of Object.keys(AUTH_PROBLEMS)) {
      const problem = { message: 'server text', code, status: 401 };
      expect(authProblemText(problem, fr), code).not.toBe(authProblemText(problem, en));
      expect(authProblemText(problem, fr), code).not.toBe('server text');
    }
  });

  it('says how long a lockout lasts, rounded up, and fifteen minutes when it is not told', () => {
    const locked = { message: 'Too many failed sign-in attempts.', code: 'too_many_attempts', status: 429 };
    expect(authProblemText({ ...locked, retryAfterSeconds: 61 }, en)).toContain('Wait 2 min');
    expect(authProblemText(locked, en)).toContain('Wait 15 min');
  });

  it('does not show the browser’s own words when nothing answered', () => {
    expect(authProblemText({ message: 'Failed to fetch' }, en)).toBe('The server could not be reached. Check your connection and try again.');
  });

  it('leaves a refusal it does not know as the server wrote it', () => {
    expect(authProblemText({ message: 'Use the partner sign-in.', code: 'something_new', status: 403 }, fr)).toBe('Use the partner sign-in.');
    // An inherited name is not a code we know.
    expect(authProblemText({ message: 'As written.', code: 'toString', status: 400 }, fr)).toBe('As written.');
  });
});
