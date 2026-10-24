import {describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {PDFDocument} from 'pdf-lib';
import type {DocumentActionItem} from './document-actions.js';
process.env.DATABASE_URL ??= 'postgres://user:pw@localhost:5432/db';
process.env.JWT_SIGNING_KEY ??= 'synthetic-unit-tests-signing-key-only';
const {buildFormPack,FORM_PACKS}=await import('./form-packs.js');
const {fillOriginalPdf,inspectPdf}=await import('./pdf.js');
const {actionFingerprint,documentActionItem,requireDecisions}=await import('./document-actions.js');
const {calendarDay}=await import('./referral-exceptions.js');
describe('reviewed clinic actions',()=>{
  const item:DocumentActionItem={id:randomUUID(),kind:'task',title:'Follow-up',text:'Clinician wording',quote:'Arrange documented follow-up with the clinic.',dueDate:null,decision:'pending'};
  it('rejects impossible dates and unknown action types',()=>{assert.equal(calendarDay.safeParse('2026-02-30').success,false);assert.equal(calendarDay.safeParse('2028-02-29').success,true);assert.equal(documentActionItem.safeParse({...item,kind:'prescribe'}).success,false);});
  it('requires individual decisions and rejects duplicate approvals',()=>{assert.throws(()=>requireDecisions([]));assert.throws(()=>requireDecisions([item]));assert.deepEqual(requireDecisions([{...item,decision:'reject'}]),[]);assert.throws(()=>requireDecisions([{...item,decision:'approve'},{...item,id:randomUUID(),decision:'approve'}]));});
  it('normalizes evidence whitespace for duplicate checks, not the clinician decision',()=>{assert.equal(actionFingerprint(item),actionFingerprint({...item,quote:'  Arrange   documented follow-up with the clinic.  ',text:'Edited wording'}));assert.notEqual(actionFingerprint(item),actionFingerprint({...item,kind:'message'}));});
  for(const pack of FORM_PACKS)it(`renders editable, deterministic ${pack.key} v${pack.version} with canonical blank fields`,async()=>{
    const built=await buildFormPack(pack.key,pack.version),again=await buildFormPack(pack.key,pack.version);assert.deepEqual(built.original,again.original);
    const inspected=await inspectPdf(built.original);assert.equal(inspected.pages.length,2);assert.equal(inspected.fields.length,8);
    const answer=Object.fromEntries(built.fields.map(field=>[field.name,`Synthetic reviewed value for ${field.name}.`]));
    const filled=await fillOriginalPdf(built.original,built.fields,answer,true),reopened=await PDFDocument.load(filled);
    for(const field of built.fields){const actual=reopened.getForm().getTextField(field.name);assert.equal(actual.getText(),answer[field.name]);assert.ok(actual.acroField.getWidgets().every(widget=>widget.getNormalAppearance()));}
    for(const field of built.fields.filter(f=>['attestation','restrictions','duration','assessment','functional_assessment'].includes(f.name)))assert.equal(field.answerKind,'judgment');
  });
});
