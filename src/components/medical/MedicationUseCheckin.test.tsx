import {expect,it} from 'vitest';
import {medicationQuestionLabel} from './MedicationUseCheckin';
it('shows the full snapshot rather than truncating dose or frequency from a long entry',()=>{
  const label='Synthetic name '.repeat(20)+'SYNTHETIC DOSE AND FREQUENCY',snapshot={sourceHash:'h',items:[{key:'chart:abc',label}]};
  for(const suffix of ['status','details'])expect(medicationQuestionLabel({key:`chart:abc:${suffix}`,label:'Compact question'},snapshot)).toContain(label);
  expect(medicationQuestionLabel({key:'unrelated',label:'Original clinician question'},snapshot)).toBe('Original clinician question');
});
