import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connectedRateBucket } from './rate-policy.js';
test('draft reads and the booking receipt list use the read allowance; mutations do not',()=>{
  for(const action of ['draft-status','draft-load'])assert.equal(connectedRateBucket('coverage-paperwork',action),'read');
  assert.equal(connectedRateBucket('visit-booking','mine'),'read');
  assert.equal(connectedRateBucket('visit-booking','send'),'workflow');
  assert.equal(connectedRateBucket('coverage-paperwork','draft-save'),'workflow');
});
test('PDF draft reads do not spend the rendering/write allowance',()=>{
  for(const action of ['drafts','open-draft','history','list'])assert.equal(connectedRateBucket('pdf',action),'read');
  assert.equal(connectedRateBucket('pdf','save-draft'),'autosave');
});
test('expensive PDF operations and unknown actions keep the stricter allowance',()=>{
  for(const action of ['inspect','preview','export','reexport','draft','save','original','template','unknown'])assert.equal(connectedRateBucket('pdf',action),'workflow');
  assert.equal(connectedRateBucket('unknown','open-draft'),'workflow');
});
test('OHIP recovery views and review events use separate budgets', () => {
  for (const action of ['recovery','remittance-lines']) assert.equal(connectedRateBucket('ohip',action),'read');
  assert.equal(connectedRateBucket('ohip','review-line'),'workflow');
  assert.equal(connectedRateBucket('ohip','payment-plan'),'workflow');
});
test('other existing queue reads and autosaves retain their budgets',()=>{
  assert.equal(connectedRateBucket('result-communication','callback-prepare'),'read');
  assert.equal(connectedRateBucket('result-communication','callback'),'workflow');
  assert.equal(connectedRateBucket('visit-scan','verify'),'read');
  assert.equal(connectedRateBucket('visit-scan','extract'),'workflow');
  assert.equal(connectedRateBucket('research','sources'),'read');
  assert.equal(connectedRateBucket('document-intake','position'),'autosave');
  assert.equal(connectedRateBucket('document-messages','save'),'autosave');
  assert.equal(connectedRateBucket('conversations','send'),'workflow');
});
test('OHIP visit review stays separate from the posting and file allowance',()=>{
  for(const action of ['open','preview','books','deposits','period','corrections','payments','payment'])assert.equal(connectedRateBucket('ohip',action),'read');
  for(const action of ['book','export','download','worksheet','submitted','advice','save','reconcile','discard','cancelled','deposit','reverse-deposit','eligibility','follow-up','payment-report','statement','reverse-statement','audit-package','close-period'])assert.equal(connectedRateBucket('ohip',action),'workflow');
});

test('chart safety reads keep financial and correction mutations on their write limit', () => {
  assert.equal(connectedRateBucket('postvisit','delivery'),'read');
  assert.equal(connectedRateBucket('postvisit','delivery-review'),'workflow');
  assert.equal(connectedRateBucket('continuity','safety-inbox'),'read');
  assert.equal(connectedRateBucket('continuity','resolve-impact'),'workflow');
  assert.equal(connectedRateBucket('visit-accounts','audit'),'workflow');
  assert.equal(connectedRateBucket('clinic-outcomes','finance'),'workflow');
});

test('referral checks and service decisions use the write allowance',()=>{
  for(const a of ['result-checks','result-comparison','referral-queue','referral-documents','referral-report','measurement-window'])assert.equal(connectedRateBucket('continuity',a),'read');
  for (const action of ['referral-check', 'referral-receive', 'referral-acknowledge'])
    assert.equal(connectedRateBucket('continuity', action), 'workflow');
  for (const a of ['fee-probe','fee-impact','impact-evidence']) assert.equal(connectedRateBucket('ohip',a), 'read');
  assert.equal(connectedRateBucket('ohip','service-evidence'),'read');
  assert.equal(connectedRateBucket('ohip','review-service'),'workflow');
});

test('research reviews keep external requests and renewals on the workflow allowance', () => {
  assert.equal(connectedRateBucket('research', 'review-history'), 'read');
  for (const operation of ['check-appraisals', 'recheck', 'renew-appraisal']) {
    assert.equal(connectedRateBucket('research', operation), 'workflow');
  }
});
