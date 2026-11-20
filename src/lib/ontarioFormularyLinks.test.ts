import {expect,it} from 'vitest';
import {ONTARIO_FORMULARY,ontarioFormularyLinks} from './provinces';
it('builds only Ontario authority links from exact identifiers',()=>{
  expect(ontarioFormularyLinks('00123456','081800412')).toEqual({product:ONTARIO_FORMULARY+'detail.xhtml?drugId=00123456',criteria:ONTARIO_FORMULARY+'limitedUseNotes.xhtml?pcg9Id=081800412'});
  expect(ontarioFormularyLinks('x','https://other.example')).toEqual({product:ONTARIO_FORMULARY,criteria:null});
});
