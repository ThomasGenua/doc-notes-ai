import type {ResearchQuestion} from './researchWorkbench';
import type {ResearchWatchStatus} from './api/database.types';
export interface QuestionEntry {id:string;name:string;version:number;watch?:ResearchWatchStatus|null;content:{question:ResearchQuestion;archived:boolean}}
export interface LearningEntry {id:string;name:string;version:number;source_available:boolean;content:{question:string;reflection:string;minutes:number;learnedOn:string;libraryId:string;libraryHash:string;sourceName:string;sourceVersion:number;sourceUrl:string;archived:boolean;accredited:false}}
export function learningExport(entries:LearningEntry[]){
  return ['PERSONAL LEARNING JOURNAL — displayed entries only; self-reported time, not accredited credits',`Entries: ${entries.length}; self-reported minutes: ${entries.reduce((n,e)=>n+e.content.minutes,0)}`,
    ...entries.map(e=>[e.name,`Date: ${e.content.learnedOn}; minutes: ${e.content.minutes}`,`Question: ${e.content.question}`,`Reflection: ${e.content.reflection}`,`Reference: ${e.content.sourceName} v${e.content.sourceVersion}`,e.content.sourceUrl,`Saved evidence ID: ${e.content.libraryId}; hash: ${e.content.libraryHash}`,`Source currently available: ${e.source_available?'yes — not clinical validation':'no — review independently'}`].join('\n'))].join('\n\n');
}
export function downloadLearning(entries:LearningEntry[]){
  const url=URL.createObjectURL(new Blob([learningExport(entries)],{type:'text/plain;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download='personal-learning-journal.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
