import {expect,it} from 'vitest';
import {medicationQuestionLabel} from './MedicationUseCheckin';
import {medicationCheckinQuestions} from '@/lib/medicationCheckinQuestions';
it('shows the full snapshot rather than truncating dose or frequency from a long entry',()=>{
  const label='Synthetic name '.repeat(20)+'SYNTHETIC DOSE AND FREQUENCY',snapshot={sourceHash:'h',items:[{key:'chart:abc',label}]};
  for(const suffix of ['status','details'])expect(medicationQuestionLabel({key:`chart:abc:${suffix}`,label:'Compact question'},snapshot)).toContain(label);
  expect(medicationQuestionLabel({key:'unrelated',label:'Original clinician question'},snapshot)).toBe('Original clinician question');
});
it('keeps stored questions in the explicit English template and previews full medication entries',()=>{
  const items=[{key:'chart:abc',label:'Synthetic medicine '.repeat(20)+'DOSE 123'}];
  const original=structuredClone(items);
  const questions=medicationCheckinQuestions(items);
  expect(questions.map(q=>q.key)).toEqual(['chart:abc:status','chart:abc:details','medication:additional']);
  expect(questions.every(q=>q.label.length<=180)).toBe(true);
  expect(medicationQuestionLabel(questions[0],{sourceHash:'h',items})).toContain('DOSE 123');
  expect(questions[2].label).toBe('Other medicines, non-prescription products, supplements or questions (or none / not known)');
  expect(items).toEqual(original);
});
