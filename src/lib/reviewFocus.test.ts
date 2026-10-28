import {expect,it} from 'vitest';
import {focusedFindings,nextUnreviewed} from './reviewFocus';
import {buildFindings,markReviewed,reviewProgress} from './reviewFindings';
const findings=buildFindings([{status:'unsupported',text:'Unknown claim',section:'plan',evidence:''},{status:'contradicted',text:'Another claim',section:'plan',evidence:'Different'}],[],[],'Unknown claim. Another claim');
it('filters do not discard findings or change overall review counts',()=>{const marks=markReviewed(new Map(),findings[0]!);expect(focusedFindings(findings,marks,'open')).toHaveLength(1);expect(focusedFindings(findings,marks,'contradicted')).toHaveLength(1);expect(reviewProgress(findings,marks)).toEqual({total:2,reviewed:1,open:1});});
it('next-unreviewed wraps and stops when everything is marked',()=>{expect(nextUnreviewed(findings,new Map(),1)).toBe(0);const marks=markReviewed(markReviewed(new Map(),findings[0]!),findings[1]!);expect(nextUnreviewed(findings,marks,0)).toBeNull();expect(nextUnreviewed([],marks,0)).toBeNull();});
