import { before, it } from 'node:test';
import assert from 'node:assert/strict';
import { emrReadiness, requireEmrAdapter } from '../interop/emr-adapter.js';
let phraseInput: typeof import('./validation.js').phraseInput;
let workspacePayload: typeof import('./validation.js').workspacePayload;
before(async () => {
  // validation.ts reaches db.ts through the intake schema, and db.ts validates
  // the environment at import; the API server job runs with none.
  process.env.DATABASE_URL ??= 'postgres://user:pw@localhost:5432/db';
  process.env.JWT_SIGNING_KEY ??= 'a-signing-key-that-is-at-least-32-bytes-long';
  ({ phraseInput, workspacePayload } = await import('./validation.js'));
});
export const emptyWorkspace = { transcript: '', note: '', aiDraft: '', turns: [], preferences: { templateId: null, encounterLanguage: 'mul', noteLanguage: 'fr' },
  sections: [{ heading: 'Plan', role: 'plan' }], templateName: null, isDraft: false, lockedSections: [], includedRecordingIds: [], review: null };
it('validates visit bookmarks against the actual transcript and never accepts duplicated text', () => {
  const id = '12345678-1234-4abc-babc-123456789012';
  const marker = { id, kind: 'review', reviewed: false, recording: { capture: id, second: 12 }, range: { start: 0, end: 6 } };
  const draft = { ...emptyWorkspace, transcript: 'Sample transcript' };
  assert.deepEqual(workspacePayload.parse({ ...draft, markers: [marker] }).markers, [marker]);
  assert.ok(workspacePayload.safeParse({ ...emptyWorkspace, markers: [{ ...marker, range: null }] }).success);
  for (const markers of [[marker, marker], [{ ...marker, text: 'Sample' }], [{ ...marker, range: { start: 6, end: 6 } }],
    [{ ...marker, range: { start: 0, end: 99 } }], [{ ...marker, recording: { capture: id, second: -1 } }],
    Array.from({ length: 51 }, (_, i) => ({ ...marker, id: id.slice(0, -2) + String(i).padStart(2, '0') }))]) {
    assert.equal(workspacePayload.safeParse({ ...draft, markers }).success, false);
  }
});
it('bounds workspaces and accepts supported encounter language choices', () => {
  assert.ok(workspacePayload.safeParse(emptyWorkspace).success);
  assert.ok(workspacePayload.safeParse({ ...emptyWorkspace, preferences: { ...emptyWorkspace.preferences, encounterLanguage: 'pa' } }).success);
  assert.equal(workspacePayload.safeParse({ ...emptyWorkspace, transcript: 'x'.repeat(200001) }).success, false);
  assert.equal(workspacePayload.safeParse({ ...emptyWorkspace, surprise: true }).success, false);
  assert.equal(workspacePayload.safeParse({ ...emptyWorkspace, turns: [{ speaker: 'patient', text: 'words', participant: 'x'.repeat(81) }] }).success, false);
});
it('preserves only a bounded, appointment-bound selection of patient intake fields', () => {
  const selection = { id: '0b3f6a52-7e44-4b0e-9d4c-1a1f7e1d2c33', appointmentId: '1b3f6a52-7e44-4b0e-9d4c-1a1f7e1d2c33', hash: 'a'.repeat(64), fields: ['concerns'] };
  assert.deepEqual(workspacePayload.parse({ ...emptyWorkspace, intakeSelection: selection }).intakeSelection, selection);
  assert.equal(workspacePayload.safeParse({ ...emptyWorkspace, intakeSelection: { ...selection, fields: ['concerns', 'concerns'] } }).success, false);
  assert.equal(workspacePayload.safeParse({ ...emptyWorkspace, intakeSelection: { ...selection, appointmentId: null } }).success, false);
});
it('accepts a long visit with the transcript held three times, and per-recording segment counts', () => {
  const transcript = 'x'.repeat(120000);
  const value = { ...emptyWorkspace, transcript, turns: [{ speaker: 'other', text: transcript }],
    review: { sourceKey: transcript, checkedNote: '', claims: [], omissions: [], inconclusive: false, marks: [] },
    includedRecordingIds: ['0b3f6a52-7e44-4b0e-9d4c-1a1f7e1d2c33'], includedSegments: { '0b3f6a52-7e44-4b0e-9d4c-1a1f7e1d2c33': 4 } };
  assert.ok(workspacePayload.safeParse(value).success);
  assert.equal(workspacePayload.safeParse({ ...value, includedSegments: { 'not-a-uuid': 1 } }).success, false);
  assert.equal(workspacePayload.safeParse({ ...value, includedSegments: { '0b3f6a52-7e44-4b0e-9d4c-1a1f7e1d2c33': -1 } }).success, false);
  // The ceiling is bytes, matching the table's own octet limit, so CJK text cannot slip past it.
  assert.equal(workspacePayload.safeParse({ ...emptyWorkspace, transcript: '記'.repeat(200000), note: '記'.repeat(100000), aiDraft: '記'.repeat(100000), turns: [{ speaker: 'other', text: '記'.repeat(200000) }] }).success, false);
});
it('rejects a whitespace-only participant name, so the client has to drop it', () => {
  assert.equal(workspacePayload.safeParse({ ...emptyWorkspace, turns: [{ speaker: 'patient', text: 'words', participant: '   ' }] }).success, false);
});
it('validates phrase shortcut and body without inventing defaults', () => {
  assert.ok(phraseInput.safeParse({ shortcut: '.followup', body: 'Review {{interval}}' }).success);
  for (const shortcut of ['followup', '.UPPER', '.a b', '']) assert.equal(phraseInput.safeParse({ shortcut, body: 'text' }).success, false);
});
it('accepts clinician topic agendas, including an empty setup, but rejects duplicates and heading-breaking labels', () => {
  for (const problemVisit of [null, [], ['Cough', 'Blood pressure review']]) assert.equal(workspacePayload.safeParse({ ...emptyWorkspace, problemVisit }).success, true);
  for (const problemVisit of [['A', 'a'], ['A:B'], ['A\nB'], ['x'.repeat(49)], ['1','2','3','4','5','6']]) assert.equal(workspacePayload.safeParse({ ...emptyWorkspace, problemVisit }).success, false);
});
it('never confuses an export profile with an approved live EMR adapter', () => {
  assert.equal(emrReadiness().live, false);
  assert.deepEqual(emrReadiness().configuredVendors, []);
  assert.throws(() => requireEmrAdapter('oscar-pro'), { status: 503 });
});
