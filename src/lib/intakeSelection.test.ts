import {describe,it,expect} from 'vitest';
import {parseIntakeRange} from './intakeSelection';
describe('explicit intake page ranges',()=>{
  it('sorts and deduplicates only specified pages',()=>{expect(parseIntakeRange('3, 1-2, 2',5,new Set())).toEqual([1,2,3]);expect(parseIntakeRange('',5,new Set())).toEqual([]);});
  it('rejects invalid, out of bounds and already-filed pages without partial selection',()=>{for(const range of ['0','2-1','1-6','1,','all','1;2'])expect(()=>parseIntakeRange(range,5,new Set())).toThrow();expect(()=>parseIntakeRange('1-3',5,new Set([2]))).toThrow(/already filed/);});
});
