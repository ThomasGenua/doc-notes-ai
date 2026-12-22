import { describe, expect, it } from 'vitest';
import { sessionEnd, signInPageAfterSignOut } from './signOutDestination';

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

  it('carries why the session ended, only when it was not asked for', () => {
    expect(signInPageAfterSignOut('/app', 'idle')).toBe('/auth?ended=idle');
    expect(signInPageAfterSignOut('/app', 'idle-note')).toBe('/auth?ended=idle-note');
    expect(signInPageAfterSignOut('/front-desk', 'idle')).toBe('/auth?next=front-desk&ended=idle');
    expect(sessionEnd('idle-note')).toBe('idle-note');
    for (const other of [null, '', 'expired', '<b>']) expect(sessionEnd(other)).toBeNull();
  });
});
