import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { claimsAttachment } from './attachments.js';

describe('attachment claims', () => {
  it('rejects a positive claim and allows an explicit denial', () => {
    assert.equal(claimsAttachment('Results attached'), true);
    assert.equal(claimsAttachment('Please see the attached records'), true);
    assert.equal(claimsAttachment('Nothing is attached'), false);
    assert.equal(claimsAttachment('No documents attached'), false);
    assert.equal(claimsAttachment('Documents included\nlab.pdf'), false);
  });
});
