import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSelect } from './select.js';

/**
 * The embed grammar, which two screens got wrong in a way nothing noticed.
 *
 * FeeScheduleView and PaymentPostingView both write their select across
 * several lines:
 *
 *   .select(`*,
 *     payers (name)
 *   `)
 *
 * The part is trimmed, but the space between `payers` and `(` is inside it, so
 * the embed was looked up under the name "payers " and rejected. Both screens
 * failed to load anything and reported "Failed to load" — a message indis-
 * tinguishable from an empty table to anyone reading it.
 */

test('an embed name is matched with surrounding whitespace ignored', () => {
  const spaced = parseSelect('*,\n  payers (name)\n');
  assert.equal(spaced.embeds.length, 1);
  assert.equal(spaced.embeds[0]?.table, 'payers');
  assert.deepEqual(spaced.embeds[0]?.columns, ['name']);

  const tight = parseSelect('*,payers(name)');
  assert.deepEqual(tight.embeds, spaced.embeds);
});

test('the three permitted embeds join on their own key column', () => {
  assert.equal(parseSelect('*,patients(first_name)').embeds[0]?.localColumn, 'patient_id');
  assert.equal(parseSelect('*,payers(name)').embeds[0]?.localColumn, 'payer_id');
  assert.equal(parseSelect('*,claims(patient_name)').embeds[0]?.localColumn, 'claim_id');
});

test('an embed that is not permitted is refused, whitespace or not', () => {
  // The trim must not become a way to reach a relation the list omits.
  assert.throws(() => parseSelect('*, profiles (id)'), /not permitted/);
  assert.throws(() => parseSelect('*,profiles(id)'), /not permitted/);
});

test('!inner survives the trim', () => {
  const parsed = parseSelect('*, patients!inner (first_name)');
  assert.equal(parsed.embeds[0]?.table, 'patients');
  assert.equal(parsed.embeds[0]?.inner, true);
});

test('a plain column list is unaffected', () => {
  assert.deepEqual(parseSelect('id, patient_name').columns, ['id', 'patient_name']);
  assert.equal(parseSelect('*').columns, '*');
  assert.equal(parseSelect(undefined).columns, '*');
});

test('an embed selecting nothing is an error rather than an empty projection', () => {
  assert.throws(() => parseSelect('*, patients ()'), /selects no columns/);
});
