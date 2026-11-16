import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ownsKey } from './keys.js';

const me = '6f1c2a8e-0b7d-4c1e-9a3f-2d5e8b7c4a10';
const other = '0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d';

describe('ownsKey', () => {
  it('accepts a key under the physician\'s own prefix', () => {
    assert.equal(ownsKey(`${me}/recording.webm`, me), true);
    assert.equal(ownsKey(`${me}/nested/segment-1.webm`, me), true);
  });

  it('refuses another physician\'s key', () => {
    assert.equal(ownsKey(`${other}/recording.webm`, me), false);
  });

  it('matches the first segment exactly, not as a prefix', () => {
    assert.equal(ownsKey(`${me}-other/recording.webm`, me), false);
    assert.equal(ownsKey(`${me.slice(0, 8)}/recording.webm`, me), false);
  });

  it('refuses traversal and absolute keys', () => {
    assert.equal(ownsKey(`${me}/../${other}/recording.webm`, me), false);
    assert.equal(ownsKey(`/${me}/recording.webm`, me), false);
  });

  it('refuses a bare id or an empty key', () => {
    assert.equal(ownsKey('', me), false);
    assert.equal(ownsKey(other, me), false);
  });
});
