import type { CareSource } from './careCases';
import type {StudyComparison} from '../../server/src/clinical/connected/research-comparison-model';
import type {CanadianReference} from '../../server/src/clinical/connected/research-canadian-reference';
export type WorkbenchStep='review'|'documents'|'evidence'|'consultation';
export interface ReviewRow {id:string;date:string|null;problem:string;treatment:string;response:string;recommendation:string;question:string;conflict:boolean;sourceId:string;quote:string}
export interface LinkedDraft {id:string;kind:'note'|'referral'|'instructions';title:string;body:string;rowIds:string[]}
export interface WorkbenchPayload {sources:Pick<CareSource,'id'|'kind'|'hash'>[];library:{id:string;hash:string}[];rows:ReviewRow[];documents:LinkedDraft[];
  brief:{question:string;entries:{id:string;libraryId:string;quote:string;summary:string}[];disagreements:string;limitations:string};recipeId:string|null;questions:string[]}
export interface AppraisalReview { previousId: string; reviewedOn: string; note: string }
export interface LibraryItem {id:string;family_id:string;version:number;kind:'playbook'|'evidence'|'recipe';name:string;hash:string;approved:boolean;withdrawn:boolean;usable:boolean;is_owner:boolean;practice_id:string|null;
  content:{body:string;noteHeadings?:string;sourceUrl:string;revision:string;province:string;owner:string;publishedOn:string;reviewBy:string;approvalReference:string;permissionConfirmed:true;noPatientData:true;steps:WorkbenchStep[];requiredSources:CareSource['kind'][];studyComparison?:StudyComparison[];pubmedReview?:AppraisalReview;canadianReference?:CanadianReference}}
export const reviewTarget = (item: LibraryItem) => ({ libraryId: item.id, libraryHash: item.hash });
export interface PreparedDraft {text:string;hash:string}
/** Reference only: no patient text is carried through routing or browser storage. */
export interface WorkbenchEditorSeed {ownerId:string;patientId:string;id:string;version:number;documentId:string;candidateHash:string;patientIdentityHash:string;kind:LinkedDraft['kind']}
export interface Workbench {id:string;title:string;version:number;payload:WorkbenchPayload;prepared:Record<string,PreparedDraft>;approvals:Record<string,string>}
export interface WorkbenchRead {item:Workbench|null;sources:CareSource[];stale:string[];unavailable:boolean;library:LibraryItem[];candidates:Record<string,PreparedDraft>;recipeSteps:{step:WorkbenchStep;index:number;reviewed:boolean;blockers:string[]}[]}
export const emptyWorkbench=():WorkbenchPayload=>({sources:[],library:[],rows:[],documents:[],brief:{question:'',entries:[],disagreements:'',limitations:''},recipeId:null,questions:[]});
export function linkWorkbenchSource(payload:WorkbenchPayload,source:CareSource):WorkbenchPayload {
  return {...payload,sources:[...payload.sources.filter(s=>s.id!==source.id),{id:source.id,kind:source.kind,hash:source.hash}]};
}
export function linkedDraftChanged(read:WorkbenchRead,documentId:string){return read.item?.prepared[documentId]?.hash!==read.candidates[documentId]?.hash;}
export const workbenchSteps=[['review','Review table'],['documents','Linked drafts'],['evidence','Evidence brief'],['consultation','Consultation packet']] as const;
export const reviewColumns=[['problem','Documented problem'],['treatment','Documented treatment'],['response','Documented response'],['recommendation','Specialist recommendation'],['question','Unresolved question']] as const;
