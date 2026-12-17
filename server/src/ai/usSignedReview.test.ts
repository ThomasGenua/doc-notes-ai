import assert from 'node:assert/strict';
import { it } from 'node:test';
import { supportedSuggestions, confirmedReview } from './usSignedReview.js';
import { US_SIGNED_CODING_PROMPT } from './codingJurisdiction.js';

it('shows only source excerpts and clinician-supplied CPT candidates', () => {
  const note = 'Discussed right wrist pain today.';
  const diagnosis = { system: 'ICD-10-CM', code: 'M25.531', quote: 'right wrist pain' };
  const cpt = { system: 'CPT', code: '99213', quote: 'Discussed right wrist pain' };
  const fixture = { suggestions: [diagnosis, cpt, {...cpt, code:'99215'}, {...diagnosis, quote:'left wrist pain'}, {code:'x'}] };
  assert.deepEqual(supportedSuggestions(fixture,note,['99213']), [diagnosis,cpt]);
  assert.deepEqual(supportedSuggestions({raw:'bad'},note,[]), []);
  assert.match(US_SIGNED_CODING_PROMPT,/supplied CPT candidates/);
  assert.equal(confirmedReview.safeParse({date:'2026-02-30',pos:'11',codes:[diagnosis]}).success,false);
  assert.equal(confirmedReview.safeParse({date:'2026-02-28',pos:'11',codes:[cpt]}).success,false);
});
