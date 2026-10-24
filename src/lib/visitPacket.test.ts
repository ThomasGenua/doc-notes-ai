import { describe, it, expect } from 'vitest';
import { emptySelection, formatBytes, packetFileName, selectionCount } from './visitPacket';

describe('emptySelection', () => {
  it('starts with nothing chosen', () => {
    expect(selectionCount(emptySelection())).toBe(0);
  });
});

describe('selectionCount', () => {
  it('counts the note and every id across every list', () => {
    expect(
      selectionCount({
        includeNote: true,
        addendumIds: ['a', 'b'],
        instructionIds: ['c'],
        attachmentIds: ['d', 'e', 'f'],
      }),
    ).toBe(7);
  });
});

describe('formatBytes', () => {
  it('picks bytes, KB or MB by magnitude', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(3 * 1024 * 1024)).toBe('3.0 MB');
  });
});

describe('packetFileName', () => {
  it('builds a safe file name from the patient name and build date', () => {
    expect(packetFileName('Margaret Adeyemi', '2026-09-20T15:00:00Z')).toBe('visit-packet-Margaret-Adeyemi-2026-09-20.zip');
  });

  it('falls back to a plain name when the patient name has no usable characters', () => {
    expect(packetFileName('   ', '2026-09-20T15:00:00Z')).toBe('visit-packet-visit-2026-09-20.zip');
  });

  it('falls back to a plain date stamp when builtAt does not parse', () => {
    expect(packetFileName('A B', 'not-a-date')).toBe('visit-packet-A-B-packet.zip');
  });
});
