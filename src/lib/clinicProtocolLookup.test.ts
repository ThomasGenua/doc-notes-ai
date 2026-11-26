import {test,expect} from 'vitest';
import {rankPassages} from './clinicProtocolLookup';
const s={id:'r',name:'Cardiology referrals',version:2,revision:'v2',province:'Ontario',owner:'Synthetic',body:'Please attach the report unless it is unavailable.\n\nUse the clinic directory.',url:'https://example.invalid',published:'2025-01-01',reviewBy:'2027-01-01'};
test('returns the intact source paragraph, including its exception, for a free-form question',()=>{
  expect(rankPassages('What do cardiology referrals need with the report?',[s])[0]?.text).toBe('Please attach the report unless it is unavailable.');
  expect(rankPassages('different oncology test',[s])).toEqual([]);expect(rankPassages('What does our clinic do?',[s])).toEqual([]);
});
