import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { directorySearchTerm, escapeIlike } from './ilike.js';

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

describe('directory search terms', () => {
  it('keeps a province code and a city', () => {
    assert.equal(directorySearchTerm('ON'), 'ON');
    assert.equal(directorySearchTerm('  Ottawa  '), 'Ottawa');
  });

  it('drops a one-character filter, including a bare wildcard', () => {
    assert.equal(directorySearchTerm('a'), null);
    assert.equal(directorySearchTerm('%'), null);
    assert.equal(directorySearchTerm('_'), null);
    assert.equal(directorySearchTerm('  '), null);
    assert.equal(directorySearchTerm(1), null);
  });
});
