import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { changeSpeakerReview } from './speaker-review.js';
describe('explicit cross-minute speaker continuity', () => {
  const available = ['0:A', '1:A', '1:B'];
  it('never groups matching provider labels by itself', () => {
    const next = changeSpeakerReview(available, { roles: {}, links: {} }, { action: 'assign', speakerIds: ['0:A'], role: 'clinician' });
    assert.deepEqual(next, { roles: { '0:A': 'clinician' }, links: {} });
  });
  it('links only explicit selections and assigns a role across the confirmed group', () => {
    const linked = changeSpeakerReview(available, { roles: {}, links: {} }, { action: 'link', speakerIds: ['0:A', '1:A'], role: 'patient' });
    assert.equal(linked.links['0:A'], linked.links['1:A']); assert.equal(linked.links['1:B'], undefined);
    const assigned = changeSpeakerReview(available, linked, { action: 'assign', speakerIds: ['1:A'], role: 'caregiver' });
    assert.deepEqual(assigned.roles, { '0:A': 'caregiver', '1:A': 'caregiver' });
    assert.deepEqual(changeSpeakerReview(available, linked, { action: 'unlink', speakerIds: ['0:A'] }).links, {});
  });
  it('requires explicit resolution of conflicting roles and rejects invented/duplicate voices', () => {
    assert.throws(() => changeSpeakerReview(available, { roles: { '0:A': 'patient', '1:A': 'clinician' }, links: {} }, { action: 'link', speakerIds: ['0:A', '1:A'] }), { status: 409 });
    for (const ids of [['0:A', '0:A'], ['0:A', '90:invented'], []]) assert.throws(() => changeSpeakerReview(available, { roles: {}, links: {} }, { action: 'link', speakerIds: ids }), { status: 400 });
  });
  it('merges complete existing groups, supports clearing roles, and does not mutate prior state', () => {
    const voices = ['0:A','1:A','2:B','3:B'];
    const original = { roles: { '0:A': 'patient' as const, '1:A': 'patient' as const, '2:B': 'clinician' as const, '3:B': 'clinician' as const },
      links: { '0:A': 'group-1', '1:A': 'group-1', '2:B': 'group-2', '3:B': 'group-2' } };
    const next = changeSpeakerReview(voices, original, { action: 'link', speakerIds: ['0:A','2:B'], role: null });
    assert.equal(new Set(Object.values(next.links)).size, 1); assert.deepEqual(next.roles, {});
    assert.equal(original.roles['0:A'], 'patient'); assert.equal(original.links['0:A'], 'group-1');
    assert.throws(() => changeSpeakerReview(voices, original, { action: 'assign', speakerIds: ['0:A'], role: 'invented' }), { status: 400 });
    assert.throws(() => changeSpeakerReview(Array.from({ length: 91 }, (_, i) => `${i}:A`), { roles: {}, links: {} },
      { action: 'link', speakerIds: Array.from({ length: 91 }, (_, i) => `${i}:A`) }), { status: 400 });
  });
});
