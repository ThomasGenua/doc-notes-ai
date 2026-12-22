import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { birthDatesIn, cardKey, FOLD_FROM, FOLD_TO, foldName, nameKey } from './patient-match.js';

describe('names at the front desk', () => {
  it('compares names without accents, capitals or punctuation', () => {
    assert.equal(foldName('Côté'), 'cote');
    assert.equal(foldName('FRANÇOISE Bélanger'), 'francoise belanger');
    assert.equal(foldName("O'Brien"), 'obrien');
    assert.equal(foldName('O’Brien'), 'obrien');
    assert.equal(foldName('St. Pierre'), 'st pierre');
    assert.equal(foldName('Saint-Jean  Baptiste'), 'saint jean baptiste');
    assert.equal(foldName('Søren Łukasz Đặng'), 'soren lukasz dang');
    assert.equal(foldName('Nguyễn Thị'), 'nguyen thi');
  });

  it('reads an accent stored as a separate mark as the same name', () => {
    assert.equal(foldName('Co\u0302te\u0301'), foldName('Côté'));
  });

  it('leaves a name in another script as it is, so two of them are never taken for one', () => {
    assert.equal(foldName('王 小明'), '王 小明');
    assert.notEqual(nameKey('王小明'), nameKey('李小龙'));
    assert.notEqual(nameKey('Иван Петров'), '');
  });

  it('does not count spaces and hyphens when two charts are compared', () => {
    assert.equal(nameKey('Marie-Ève Tremblay'), nameKey('marie eve tremblay'));
    assert.equal(nameKey('Mac Donald'), nameKey('MacDonald'));
  });

  it('gives the database a table it reads the same way: every letter has its counterpart, and what is deleted comes last', () => {
    assert.equal(new Set(FOLD_FROM).size, FOLD_FROM.length, 'no letter is listed twice');
    assert.ok(FOLD_TO.length < FOLD_FROM.length);
    assert.match(FOLD_TO, /^[A-Za-z ]+$/);
    // What SQL translate() deletes is punctuation and separate accents, never a letter of a name.
    const deleted = FOLD_FROM.slice(FOLD_TO.length);
    assert.match(deleted, /^(?:['\u2018\u2019\u02bc`\u00b4.,]|[\u0300-\u036f])+$/u);
    for (let mark = 0x0300; mark <= 0x036f; mark++) {
      assert.ok(deleted.includes(String.fromCodePoint(mark)), `missing combining mark U+${mark.toString(16)}`);
    }
  });
});

describe('dates of birth typed into a search', () => {
  it('reads the ways a date is written', () => {
    for (const typed of ['1988-07-09', '1988/07/09', '1988.7.9', '19880709', ' 1988 07 09 ']) assert.deepEqual(birthDatesIn(typed), ['1988-07-09'], typed);
  });

  it('reads a day and month both ways round, and once when only one way is a date', () => {
    assert.deepEqual(birthDatesIn('09/07/1988').sort(), ['1988-07-09', '1988-09-07']);
    assert.deepEqual(birthDatesIn('25/12/1970'), ['1970-12-25']);
    assert.deepEqual(birthDatesIn('5/5/2001'), ['2001-05-05']);
  });

  it('finds no date in a name, a card number or a day that does not exist', () => {
    for (const typed of ['tremblay', '1234567890', '1990-02-31', '31/02/1990', '18991231', '1988-07']) assert.deepEqual(birthDatesIn(typed), [], typed);
  });
});

describe('health cards', () => {
  it('is the same Ontario card with a new version code, or none', () => {
    assert.equal(cardKey('1234-567-890 AB'), '1234567890');
    assert.equal(cardKey('1234567890'), cardKey('1234567890XY'));
  });

  it('compares every other card whole', () => {
    assert.equal(cardKey('abcd 1234 5678'), 'ABCD12345678');
    assert.notEqual(cardKey('123456789'), cardKey('1234567890'));
  });
});
