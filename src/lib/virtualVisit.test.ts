import { describe, expect, it } from 'vitest';
import {
  callLinkProblem,
  captureModeFor,
  missingVirtualVisitDetails,
  safeCallLink,
  virtualVisitBlock,
  visitModality,
  withVirtualVisitBlock,
  type VirtualVisitDetails,
} from './virtualVisit';
import { translatorFor } from './uiMessages';

const details: VirtualVisitDetails = {
  modality: 'video',
  location: 'home, Ottawa, Ontario',
  consent: true,
  identityConfirmed: true,
  othersPresent: '',
  start: '',
  end: '',
};

describe('the kind of visit', () => {
  it('reads video from the type video visits have always been booked as, and phone from its own', () => {
    expect(visitModality('telehealth')).toBe('video');
    expect(visitModality('phone')).toBe('phone');
    expect(visitModality('follow-up')).toBeNull();
    expect(visitModality(undefined)).toBeNull();
  });

  it('listens to the call for a video visit and to the microphone otherwise', () => {
    // A phone visit on a desk phone is heard through the speaker.
    expect(captureModeFor('video', true)).toBe('telehealth');
    expect(captureModeFor('phone', true)).toBe('microphone');
    expect(captureModeFor(null, true)).toBe('microphone');
    // A browser that cannot capture a call (a phone's) records the room.
    expect(captureModeFor('video', false)).toBe('microphone');
  });
});

describe('a call link', () => {
  it('accepts an https link and nothing that could run or mislead', () => {
    expect(safeCallLink('https://zoom.us/j/123456789?pwd=abc')).toBe('https://zoom.us/j/123456789?pwd=abc');
    expect(safeCallLink('  https://teams.microsoft.com/l/meetup-join/x  ')).toBe('https://teams.microsoft.com/l/meetup-join/x');
    for (const bad of ['http://zoom.us/j/1', 'javascript:alert(1)', 'zoom.us/j/1', 'https://user:pw@zoom.us/j/1', 'https://zoom.us/j/1 extra', '', null, 42]) {
      expect(safeCallLink(bad), String(bad)).toBeNull();
    }
  });

  it('says why a link cannot be saved, and says nothing about an empty one', () => {
    expect(callLinkProblem('')).toBeNull();
    expect(callLinkProblem('https://doxy.me/clinic')).toBeNull();
    expect(callLinkProblem('http://doxy.me/clinic')).toBe('Paste the https link from your video platform.');
    expect(callLinkProblem(`https://example.com/${'a'.repeat(2048)}`)).toBe('That link is too long.');
  });
});

describe('the note paragraph', () => {
  it('needs the location, consent and identity before it can be written', () => {
    expect(missingVirtualVisitDetails(details)).toEqual([]);
    expect(missingVirtualVisitDetails({ ...details, location: ' ', consent: false, identityConfirmed: false }))
      .toEqual(['location', 'consent', 'identity']);
  });

  it('writes what was confirmed and leaves out what was not entered', () => {
    expect(virtualVisitBlock(details)).toBe([
      'Virtual visit (video).',
      'Patient location: home, Ottawa, Ontario.',
      'Consent to a virtual visit obtained. Patient identity confirmed.',
    ].join('\n'));
    expect(virtualVisitBlock({ ...details, modality: 'phone', othersPresent: 'daughter', start: '10:02', end: '10:19' })).toBe([
      'Virtual visit (phone).',
      'Patient location: home, Ottawa, Ontario.',
      'Consent to a virtual visit obtained. Patient identity confirmed.',
      'Others present: daughter.',
      'Call: 10:02–10:19.',
    ].join('\n'));
    expect(virtualVisitBlock({ ...details, start: '10:02' })).toContain('Call started at 10:02.');
    expect(virtualVisitBlock({ ...details, end: '10:19' })).toContain('Call ended at 10:19.');
  });

  it('is written in the note language', () => {
    const block = virtualVisitBlock(details, translatorFor('fr'));
    expect(block.split('\n')[0]).not.toBe('Virtual visit (video).');
    // What the clinician typed is the record, not interface text.
    expect(block).toContain('home, Ottawa, Ontario');
  });

  it('goes at the top of the note, and replaces itself rather than stacking', () => {
    const body = 'S: cough for five days.\n\n\nP: rest and fluids.';
    const once = withVirtualVisitBlock(body, virtualVisitBlock(details));
    expect(once).toBe(`${virtualVisitBlock(details)}\n\n${body}`);
    const changed = virtualVisitBlock({ ...details, modality: 'phone' });
    const twice = withVirtualVisitBlock(once, changed);
    // The rest of the note is exactly as it was, blank lines included.
    expect(twice).toBe(`${changed}\n\n${body}`);
    expect(withVirtualVisitBlock('', changed)).toBe(changed);
    expect(withVirtualVisitBlock(virtualVisitBlock(details), changed)).toBe(changed);
  });
});
