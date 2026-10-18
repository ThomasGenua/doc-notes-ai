import {it} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {validateEmrDocument,inspectEmrReceipt} from './emr-contract.js';
const now=new Date('2026-10-18T12:00:00Z'),content='Synthetic reviewed note',hash=createHash('sha256').update(content).digest('hex');
const document={noteId:'synthetic-note',content,documentHash:hash,reviewedHash:hash,idempotencyKey:'synthetic-key',patient:{localPatientId:'local',externalPatientId:'external',clinicId:'clinic',verifiedAt:now.toISOString()}};
it('qualifies an exact reviewed snapshot without enabling live filing',()=>{assert.deepEqual(validateEmrDocument(document,now),{readyForSandbox:true,problems:[],live:false});assert.equal(validateEmrDocument({...document,content:'edited'},now).readyForSandbox,false);assert.equal(validateEmrDocument({...document,patient:{...document.patient,verifiedAt:'2026-10-18T11:00:00Z'}},now).readyForSandbox,false);});
it('treats missing or mismatched receipts as unresolved and never permits blind retry',()=>{assert.equal(inspectEmrReceipt(document,null).state,'unknown');assert.equal(inspectEmrReceipt(document,{externalDocumentId:'receipt',documentHash:'wrong',acceptedAt:now.toISOString()}).state,'receipt-mismatch');assert.deepEqual(inspectEmrReceipt(document,{externalDocumentId:'receipt',documentHash:hash,acceptedAt:now.toISOString()}),{state:'receipt-matched',retryAllowed:false});});
