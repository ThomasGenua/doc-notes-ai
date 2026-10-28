import {it} from 'node:test';
import assert from 'node:assert/strict';
import {medicationQuestions,medicationUse,validateMedicationAssignment,validateMedicationAnswers} from './medication-checkin.js';
const item={key:'chart:abc123',label:'Synthetic medicine — recorded directions'},snapshot={sourceHash:'a'.repeat(64),items:[item]};
it('binds the selected list and question labels to the reviewed snapshot',()=>{
  const questions=medicationQuestions(snapshot.items);validateMedicationAssignment(snapshot,snapshot,questions);
  assert.throws(()=>validateMedicationAssignment({...snapshot,sourceHash:'b'.repeat(64)},snapshot,questions),/changed/);
  assert.throws(()=>validateMedicationAssignment({...snapshot,items:[{...item,label:'Altered dose'}]},snapshot,questions),/changed/);
  assert.throws(()=>validateMedicationAssignment({...snapshot,items:[item,item]},snapshot,questions),/changed/);
  assert.throws(()=>validateMedicationAssignment(snapshot,snapshot,[{key:'unexpected',label:'unexpected'}]),/exact/);
});
it('accepts uncertainty, rejects free-text status and bounds the assignment',()=>{
  validateMedicationAnswers(snapshot,{[`${item.key}:status`]:'unsure'});
  assert.throws(()=>validateMedicationAnswers(snapshot,{[`${item.key}:status`]:'Increase dose'}),/status/);
  assert.equal(medicationUse.safeParse({...snapshot,items:Array(13).fill(item)}).success,false);
  assert.equal(medicationQuestions(Array(12).fill(item)).length,25);
});
