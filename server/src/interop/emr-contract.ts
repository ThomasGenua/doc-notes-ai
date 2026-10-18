import {createHash} from 'node:crypto';
import type {EmrReceipt,ReviewedEmrDocument} from './emr-adapter.js';

/** Pure qualification checks, not a connector and never a filing operation. */
export function validateEmrDocument(document:ReviewedEmrDocument,now=new Date()){
  const problems:string[]=[],hash=createHash('sha256').update(document.content).digest('hex');
  if(!document.content.trim())problems.push('empty-document');
  if(document.documentHash!==hash||document.reviewedHash!==hash)problems.push('reviewed-content-mismatch');
  if(!document.noteId||!document.idempotencyKey)problems.push('missing-document-or-retry-identity');
  if(!document.patient.localPatientId||!document.patient.externalPatientId||!document.patient.clinicId)problems.push('incomplete-patient-link');
  const verified=Date.parse(document.patient.verifiedAt);
  if(!Number.isFinite(verified)||verified>now.getTime()||now.getTime()-verified>15*60_000)problems.push('patient-link-reconfirmation-required');
  return {readyForSandbox:problems.length===0,problems,live:false as const};
}
export function inspectEmrReceipt(document:ReviewedEmrDocument,receipt:EmrReceipt|null){
  if(!receipt)return {state:'unknown' as const,retryAllowed:false};
  if(!receipt.externalDocumentId||receipt.documentHash!==document.documentHash||!Number.isFinite(Date.parse(receipt.acceptedAt)))return {state:'receipt-mismatch' as const,retryAllowed:false};
  return {state:'receipt-matched' as const,retryAllowed:false};
}
export const EMR_SANDBOX_SCENARIOS=['wrong-patient','wrong-clinic','changed-note-after-review','expired-patient-match','duplicate-retry','timeout-reconciliation','receipt-hash-mismatch','revoked-consent','revoked-vendor-access'] as const;
