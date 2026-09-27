import { describe, expect, it } from 'vitest';
import { possibleDuplicateCommitments } from './possibleDuplicateCommitments';
describe('possible duplicate warnings', () => {
  it('spots reordered and retitled work without changing either record', () => {
    const existing = Object.freeze([{ title: 'Refer to cardiology' }]);
    expect(possibleDuplicateCommitments({ title: 'Cardiology referral' }, existing)).toEqual(existing);
    expect(existing[0].title).toBe('Refer to cardiology');
  });
  it('does not warn solely because two tasks are referrals', () => {
    expect(possibleDuplicateCommitments({ title: 'Refer to cardiology' }, [{ title: 'Refer to dermatology' }])).toEqual([]);
  });
  it('normalizes Unicode and leaves unmatched wording alone', () => {
    expect(possibleDuplicateCommitments({ title: '心臓科 紹介' }, [{ title: '心臓科　紹介' }])).toHaveLength(1);
    expect(possibleDuplicateCommitments({ title: '' }, [{ title: '' }])).toEqual([]);
  });
});
