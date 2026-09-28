import { it } from 'node:test';
import assert from 'node:assert/strict';
import { phraseInput, workspacePayload } from './validation.js';
import { emrReadiness, requireEmrAdapter } from '../interop/emr-adapter.js';
export const emptyWorkspace = { transcript: '', note: '', aiDraft: '', turns: [], preferences: { templateId: null, encounterLanguage: 'mul', noteLanguage: 'fr' },
  sections: [{ heading: 'Plan', role: 'plan' }], templateName: null, isDraft: false, lockedSections: [], includedRecordingIds: [], review: null };
it('bounds workspaces and accepts supported encounter language choices', () => {
  assert.ok(workspacePayload.safeParse(emptyWorkspace).success);
  assert.ok(workspacePayload.safeParse({ ...emptyWorkspace, preferences: { ...emptyWorkspace.preferences, encounterLanguage: 'pa' } }).success);
  assert.equal(workspacePayload.safeParse({ ...emptyWorkspace, transcript: 'x'.repeat(200001) }).success, false);
  assert.equal(workspacePayload.safeParse({ ...emptyWorkspace, surprise: true }).success, false);
  assert.equal(workspacePayload.safeParse({ ...emptyWorkspace, turns: [{ speaker: 'patient', text: 'words', participant: 'x'.repeat(81) }] }).success, false);
});
it('validates phrase shortcut and body without inventing defaults', () => {
  assert.ok(phraseInput.safeParse({ shortcut: '.followup', body: 'Review {{interval}}' }).success);
  for (const shortcut of ['followup', '.UPPER', '.a b', '']) assert.equal(phraseInput.safeParse({ shortcut, body: 'text' }).success, false);
});
it('never confuses an export profile with an approved live EMR adapter', () => {
  assert.equal(emrReadiness().live, false);
  assert.deepEqual(emrReadiness().configuredVendors, []);
  assert.throws(() => requireEmrAdapter('oscar-pro'), { status: 503 });
});
