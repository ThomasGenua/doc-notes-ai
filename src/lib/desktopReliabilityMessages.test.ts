import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { DESKTOP_RELIABILITY_MESSAGES } from './desktopReliabilityMessages';
import { UI_MESSAGES } from './uiMessages';
it('covers new static interface copy in all six locales without translating patient data', () => {
  for (const file of ['CallLink', 'CallAudioCheck', 'DesktopRecoveryPanel']) {
    const source = readFileSync(`src/components/medical/${file}.tsx`, 'utf8');
    for (const match of source.matchAll(/ui\('([^']*)'/g)) expect(Object.prototype.hasOwnProperty.call(UI_MESSAGES, match[1])).toBe(true);
  }
  for (const [source, row] of Object.entries(DESKTOP_RELIABILITY_MESSAGES)) {
    expect(row).toHaveLength(6); expect(UI_MESSAGES[source as keyof typeof UI_MESSAGES]).toEqual(row);
    for (const translated of row) { expect(translated.trim()).not.toBe(''); expect([...translated.matchAll(/\{\w+\}/g)].map(m => m[0])).toEqual([...source.matchAll(/\{\w+\}/g)].map(m => m[0])); }
  }
});
