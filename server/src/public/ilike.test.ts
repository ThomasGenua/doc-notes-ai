import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { escapeIlike } from './ilike.js';

describe('directory search literals', () => {
  it('leaves an ordinary place name alone', () => {
    assert.equal(escapeIlike('Ottawa'), 'Ottawa');
  });

  it('makes % and _ literal, so they cannot match every listing', () => {
    assert.equal(escapeIlike('%'), '\\%');
    assert.equal(escapeIlike('_'), '\\_');
    assert.equal(escapeIlike('100%'), '100\\%');
  });

  it('escapes a backslash before the wildcards it would otherwise unescape', () => {
    assert.equal(escapeIlike('a\\b'), 'a\\\\b');
    assert.equal(escapeIlike('\\%'), '\\\\\\%');
  });
});
