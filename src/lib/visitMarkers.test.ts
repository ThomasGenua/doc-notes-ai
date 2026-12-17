import { describe, expect, it } from 'vitest';
import {
  markerLimit,
  playbackStart,
  reanchorMarkers,
  selectionRange,
  transcriptMatches,
  type VisitMarker,
} from './visitMarkers';

describe('visit bookmarks', () => {
  const marker: VisitMarker = {
    id: 'm',
    kind: 'question',
    reviewed: true,
    recording: { capture: 'clip', second: 25 },
    range: { start: 4, end: 10 },
  };
  it('selects nonblank transcript characters and bounds the passage', () => {
    expect(selectionRange('   abc  ', 0, 8)).toEqual({ start: 3, end: 6 });
    expect(selectionRange(' ', 0, 1)).toBeNull();
    expect(selectionRange('a'.repeat(601), 0, 601)).toBeNull();
    expect(markerLimit).toBe(50);
  });
  it('matches literal text in both directions without interpreting regex or breaking Unicode offsets', () => {
    expect(transcriptMatches('🗒 [a+] vs [A+]', '[a+]')).toEqual([
      { start: 3, end: 7 },
      { start: 11, end: 15 },
    ]);
    expect(transcriptMatches('α'.repeat(1100), 'α')).toHaveLength(1000);
    expect(transcriptMatches('notes', '  ')).toEqual([]);
  });
  it('moves unique passages and invalidates the review if removed or ambiguous', () => {
    const before = 'ask review today';
    const markers = [marker];
    expect(reanchorMarkers(markers, before, before + '\nagain')).toBe(markers);
    expect(reanchorMarkers(markers, before, 'please ' + before)[0].range).toEqual({ start: 11, end: 17 });
    for (const after of ['changed', 'review twice review']) {
      const revised = reanchorMarkers(markers, before, after)[0];
      expect(revised).toEqual({ ...marker, reviewed: false, range: null });
      expect(JSON.stringify(revised)).not.toContain('today');
    }
  });
  it('drops ambiguous and changed doses and reopens review after a nearby edit', () => {
    const dose = { ...marker, range: { start: 4, end: 9 } };
    const text = 'use 10 mg';
    for (const [before, after] of [
      [text, text + 'g'],
      [text, 'use 110 mg'],
      [text + ' or 10 mg', 'or 10 mg'],
    ]) {
      expect(reanchorMarkers([dose], before, after)[0]).toMatchObject({ reviewed: false, range: null });
    }
    expect(reanchorMarkers([dose], text, 'do not ' + text)[0]).toMatchObject({
      reviewed: false,
      range: { start: 11, end: 16 },
    });
  });
  it('only seeks in the original capture with a bounded pre-roll', () => {
    const audio = { captureId: 'clip', durationSeconds: 30 };
    expect(playbackStart(marker, audio)).toBe(20);
    expect(playbackStart({ ...marker, recording: { capture: 'clip', second: 2 } }, audio)).toBe(0);
    expect(playbackStart(marker, { ...audio, captureId: 'next' })).toBeNull();
    expect(playbackStart(marker, { ...audio, durationSeconds: 3 })).toBeNull();
    expect(playbackStart(marker, null)).toBeNull();
  });
});
