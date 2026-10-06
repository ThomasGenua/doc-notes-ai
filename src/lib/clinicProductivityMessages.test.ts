import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { CLINIC_PRODUCTIVITY_MESSAGES } from './clinicProductivityMessages';
import { UI_MESSAGES, uiMessage } from './uiMessages';
describe('new clinic productivity interface catalog', () => {
  it('covers the static labels in each new workflow and preserves interpolations in six locales', () => {
    for (const name of ['DocumentReviewInbox', 'TeamHandoffPanel', 'AudioSpeakerReview', 'ListeningIndexPanel']) {
      const source = readFileSync(resolve('src/components/medical', `${name}.tsx`), 'utf8');
      for (const match of source.matchAll(/ui\('([^']*)'/g)) expect(Object.prototype.hasOwnProperty.call(UI_MESSAGES, match[1]!)).toBe(true);
    }
    for (const [key, row] of Object.entries(CLINIC_PRODUCTIVITY_MESSAGES)) {
      expect(row).toHaveLength(6);
      for (const text of row) { expect(text.trim()).not.toBe('');
        expect([...text.matchAll(/\{\w+\}/g)].map(m => m[0]).sort()).toEqual([...key.matchAll(/\{\w+\}/g)].map(m => m[0]).sort()); }
    }
    expect(uiMessage('fr', 'Clinician-linked voices: {voices}', { voices: '0:A' })).toContain('0:A');
  });
  it('does not overwrite another catalog entry', () => {
    for (const file of readdirSync('src/lib').filter(file => file.endsWith('Messages.ts') && file !== 'clinicProductivityMessages.ts')) {
      const source = ts.createSourceFile(file, readFileSync(resolve('src/lib', file), 'utf8'), ts.ScriptTarget.Latest, true);
      const visit = (node: ts.Node) => {
        if (ts.isPropertyAssignment(node) && ts.isStringLiteralLike(node.name)) expect(Object.prototype.hasOwnProperty.call(CLINIC_PRODUCTIVITY_MESSAGES, node.name.text), `${file}: ${node.name.text}`).toBe(false);
        ts.forEachChild(node, visit);
      }; visit(source);
    }
  });
});
