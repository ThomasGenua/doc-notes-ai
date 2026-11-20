import {expect,it} from 'vitest';
import {evidenceStrength} from './evidenceStrength';
const get=(abstract:string,publicationTypes:string[]=[],notices:string[]=[])=>evidenceStrength({abstract,publicationTypes,notices});
it('separates indexed design, exact reported outcome-specific certainty and directness',()=>{
  const p=get('PARTICIPANTS: Volunteers from one city. RESULTS: Attendance improved. CERTAINTY OF EVIDENCE: Low for attendance. LIMITATIONS: Short follow-up.',['Meta-Analysis','Journal Article']);
  expect(p.designs.map(d=>d.label)).toEqual(['Evidence synthesis']);
  expect(p.fields.find(f=>f.label==='Source-reported certainty')?.excerpts).toEqual([{heading:'CERTAINTY OF EVIDENCE',text:'Low for attendance.'}]);
  expect(p.fields[0].excerpts[0].text).toBe('Volunteers from one city.');
  expect(p.fields[1].excerpts).toEqual([]);
});
it('never invents a grade or population from keywords, an unstructured abstract, or a trial label',()=>{
  const p=get('We describe a randomized trial with high attendance and moderate uptake.',['Randomized Controlled Trial']);
  expect(p.designs[0].label).toBe('Randomized trial');expect(p.fields.every(f=>!f.excerpts.length)).toBe(true);
  expect(get('systematic review').designs).toEqual([]);expect(get('',[],['Correction']).flagged).toBe(true);
  expect(get('',['Retracted Publication']).flagged).toBe(true);
});
it('preserves outcome-specific certainty wording and its negation instead of rating the study',()=>{
  const text='There was no high-certainty evidence for outcome A. For outcome B the certainty of the evidence was low.';
  const p=get(text,['Systematic Review']);expect(p.fields[4].excerpts.map(e=>e.text)).toEqual(text.split(/(?<=\.) /));
  expect(p.fields[4].excerpts.every(e=>text.includes(e.text))).toBe(true);
});
