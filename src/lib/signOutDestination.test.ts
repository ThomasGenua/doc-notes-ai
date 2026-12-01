import { describe, expect, it } from 'vitest';
import { signInPageAfterSignOut } from './signOutDestination';

describe('where a sign-out lands', () => {
  it('comes back to the front desk and the console, which have their own sign-in', () => {
    expect(signInPageAfterSignOut('/front-desk')).toBe('/auth?next=front-desk');
    expect(signInPageAfterSignOut('/admin')).toBe('/auth?next=admin');
  });

  it('is the clinician’s sign-in everywhere else, and never an address it was handed', () => {
    for (const path of ['/app', '/setup', '/', '/front-desk/x', '/administrator', '//evil.example/front-desk']) {
      expect(signInPageAfterSignOut(path)).toBe('/auth');
    }
  });
});
