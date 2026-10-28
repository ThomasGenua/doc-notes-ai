import type {ReviewFinding,ReviewMarks} from './reviewFindings';
export type ReviewFocus='all'|'open'|'contradicted'|'omission'|'unsupported'|'intake';
export const REVIEW_FOCUS_LABELS:Record<ReviewFocus,string>={all:'All findings',open:'Not yet reviewed',contradicted:'Contradictions',omission:'Possible omissions',unsupported:'Unsupported statements',intake:'Patient attribution'};
export function focusedFindings(findings:readonly ReviewFinding[],marks:ReviewMarks,focus:ReviewFocus) {
  return findings.filter(f=>focus==='all'||(focus==='open'?!marks.has(f.id):f.kind===focus));
}
export function nextUnreviewed(findings:readonly ReviewFinding[],marks:ReviewMarks,current:number) {
  for(let offset=1;offset<=findings.length;offset++){const index=(current+offset)%findings.length;if(!marks.has(findings[index]!.id))return index;}
  return null;
}
