import { describe, expect, it } from 'vitest';
import { companionBuildAllowed, companionBuildRefusal } from './gate';

describe('phone capture production gate matrix', () => {
  it('refuses a production bundle without the build flag', () => {
    expect(companionBuildAllowed(true, undefined)).toBe(false);
    expect(companionBuildAllowed(true, '0')).toBe(false);
    expect(companionBuildRefusal(true, undefined)).toMatch(/VITE_PHONE_COMPANION=1/);
  });

  it('allows production only with the explicit build flag', () => {
    expect(companionBuildAllowed(true, '1')).toBe(true);
    expect(companionBuildRefusal(true, '1')).toBeNull();
  });

  it('allows development for qualification without the flag', () => {
    expect(companionBuildAllowed(false, undefined)).toBe(true);
    expect(companionBuildRefusal(false, undefined)).toBeNull();
  });
});
