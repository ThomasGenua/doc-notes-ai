export interface EncounterPayload {
  agenda:Array<{id:string;label:string;state:'open'|'discussed'|'deferred'|'follow-up';outcome:string}>;
  followup:{priorId:string|null;priorHash:string|null;since:string;findings:string;next:string};
  pack:{id:string;version:number}|null;
}
export interface EncounterSource {hash:string;note:{id:string;notes:string|null;chief_complaint:string|null;created_at:string;version:number};addenda:Array<{id:string;body:string;reason:string}>}
export interface EncounterRead {source:EncounterSource;workspace:{version:number;payload:EncounterPayload};identity:{first_name:string;last_name:string;date_of_birth:string|null};patientIdentityHash:string}
export interface CorrectionCandidate {id:string;kind:'letter'|'instructions';label:string;version:number;before:string;after:string;eligible:boolean;reason:string;hash:string}
export interface EncounterPack {id:string;name:string;version:number;forms?:Array<{id:string;name:string}>;content:{instructions:string;questions:Array<{key:string;label:string}>;noteSections?:string[];letterChecklist?:string[];formTemplateIds?:string[];reviewBy:string}}
export interface EncounterBoard {
  noteId:string;patientId:string;noteVersion:number;checkedAt:string;today:string;liveEmr:false;
  handoff:{status:string;destination:string;method:string|null;failure_code:string|null;confirmed_at:string|null;attempted_at:string|null;matches_current:boolean}|null;
  signed:boolean;agenda:EncounterPayload['agenda'];
  drafts:Array<{id:string;kind:'letter'|'instructions';letterKind:'referral_letter'|'work_note'|null;label:string;review:'current'|'changed'|'not_checked'}>;
  letters:Array<{id:string;kind:'referral_letter'|'work_note';title:string;sent_at:string|null;report_received_at:string|null;acknowledged_at:string|null;provider_confirmed_at:string|null;recipient_confirmed_at:string|null}>;
  instructions:Array<{id:string;title:string;status:string;reviewed:boolean;released_to_patient:boolean}>;
  packets:Array<{id:string;status:string;download_count:number}>;limited:boolean;
  tasks:Array<{id:string;title:string;status:string;due_date:string|null;source_changed?:boolean}>;
}
