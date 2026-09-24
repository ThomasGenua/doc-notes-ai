import { describe, expect, it } from 'vitest';
import { cleanTwoFactorCode, twoFactorCodeComplete } from './twoFactorCode';

describe('two-factor code input', () => {
  it('takes six digits from the authenticator', () => {
    expect(cleanTwoFactorCode('12 34 56 7', false)).toBe('123456');
    expect(twoFactorCodeComplete('123456', false)).toBe(true);
    expect(twoFactorCodeComplete('12345', false)).toBe(false);
  });

  it('takes a backup code in the shape the server issues, whatever the case', () => {
    // The dialogs stripped everything but digits, so a backup code could not
    // even be typed — and backup codes are the recovery path.
    expect(cleanTwoFactorCode('ab12-cd34', true)).toBe('AB12-CD34');
    expect(twoFactorCodeComplete('AB12-CD34', true)).toBe(true);
    expect(twoFactorCodeComplete('AB12CD34', true)).toBe(true);
    expect(twoFactorCodeComplete('AB12-CD3', true)).toBe(false);
  });
});
