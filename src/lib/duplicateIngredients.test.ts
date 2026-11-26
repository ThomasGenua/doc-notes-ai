import { describe, expect, it } from 'vitest';
import { findDuplicateIngredients, ingredientsOf } from './duplicateIngredients';

describe('local duplicate ingredient checks', () => {
  it('normalizes case and splits combination products on + and /', () => {
    expect(ingredientsOf({ name: 'Amoxicillin/Clavulanate' })).toEqual([
      'amoxicillin',
      'clavulanate',
    ]);
    expect(ingredientsOf({ name: 'Trimethoprim + Sulfamethoxazole' })).toEqual([
      'trimethoprim',
      'sulfamethoxazole',
    ]);
  });

  it('flags two medications that share an ingredient', () => {
    const findings = findDuplicateIngredients([
      { name: 'Amoxicillin' },
      { name: 'Amoxicillin/Clavulanate', din: '00000002' },
    ]);
    expect(findings).toContainEqual({
      kind: 'ingredient',
      label: 'amoxicillin',
      drugs: ['Amoxicillin', 'Amoxicillin/Clavulanate (DIN 00000002)'],
    });
  });

  it('prefers an explicit ingredient over the brand name', () => {
    const findings = findDuplicateIngredients([
      { name: 'Tylenol', ingredient: 'acetaminophen' },
      { name: 'Acetaminophen', ingredient: 'Acetaminophen' },
    ]);
    expect(findings).toEqual([
      {
        kind: 'ingredient',
        label: 'acetaminophen',
        drugs: ['Tylenol', 'Acetaminophen'],
      },
    ]);
  });

  it('flags the same DIN entered twice', () => {
    const findings = findDuplicateIngredients([
      { name: 'Synthetic product', din: '00000042' },
      { name: 'Synthetic product', din: '00000042' },
    ]);
    expect(findings).toContainEqual({
      kind: 'din',
      label: '00000042',
      drugs: ['Synthetic product (DIN 00000042)', 'Synthetic product (DIN 00000042)'],
    });
  });

  it('does not strip a dose suffix into a false duplicate', () => {
    // "Tylenol 3" is a codeine combination; it must not match plain Tylenol.
    expect(
      findDuplicateIngredients([{ name: 'Tylenol' }, { name: 'Tylenol 3' }]),
    ).toEqual([]);
  });

  it('returns nothing for unrelated medications', () => {
    expect(
      findDuplicateIngredients([{ name: 'Warfarin' }, { name: 'Amiodarone' }]),
    ).toEqual([]);
  });
});
