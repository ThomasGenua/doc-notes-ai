import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connectedRateBucket } from './rate-policy.js';
test('PDF draft reads do not spend the rendering/write allowance',()=>{
  for(const action of ['drafts','open-draft','history','list'])assert.equal(connectedRateBucket('pdf',action),'read');
  assert.equal(connectedRateBucket('pdf','save-draft'),'autosave');
});
test('expensive PDF operations and unknown actions keep the stricter allowance',()=>{
  for(const action of ['inspect','preview','export','reexport','draft','save','original','template','unknown'])assert.equal(connectedRateBucket('pdf',action),'workflow');
  assert.equal(connectedRateBucket('unknown','open-draft'),'workflow');
});
test('other existing queue reads and autosaves retain their budgets',()=>{
  assert.equal(connectedRateBucket('research','sources'),'read');
  assert.equal(connectedRateBucket('document-intake','position'),'autosave');
  assert.equal(connectedRateBucket('document-messages','save'),'autosave');
  assert.equal(connectedRateBucket('conversations','send'),'workflow');
});
