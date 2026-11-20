import type {EvidenceSource} from './researchWorkbench';
export interface FollowupClaim {pmid:string;quote:string;answer?:string}
const stop=new Set('a an and are as at about be by can could did do does for from how i in into is it its me of on or that the their them these they this those to was we were what which who why with would tell show say said paper papers study studies source sources abstract abstracts reported report mention any evidence there'.split(' '));
const topics=[
  /^(?:age|aged|ages|older|elderly|adults?|population|participants?|enroll\w*|includ\w*|eligib\w*)$/,
  /^(?:harms?|safety|adverse|toxicity|complications?|tolerability)$/,
  /^(?:durations?|followup|followed|weeks?|months?|years?)$/,
  /^(?:limitations?|bias|uncertainty|imprecis\w*|confound\w*)$/,
  /^(?:design|randomi[sz]\w*|cohorts?|blinded|placebo)$/,
];
const terms=(s:string)=>(s.toLowerCase().replace(/follow[ -]up/g,'followup').match(/[\p{L}\p{N}]+/gu)??[]).filter(t=>!stop.has(t));
/** Retrieval, not inference: return only complete verbatim passages; don't manufacture an answer from keyword overlap. */
export function findResearchPassages(question:string,sources:Pick<EvidenceSource,'pmid'|'abstract'>[]):FollowupClaim[]{
  const keys=[...new Set(terms(question))],numbers=keys.filter(k=>/^\d+$/.test(k));
  const focus=topics.filter(group=>keys.some(k=>group.test(k)));
  if(!keys.length)return [];
  return sources.flatMap(s=>{
    const sentences=s.abstract.split(/(?<=[.!?])\s+|\n+/u);
    const matches=sentences.map((part,index)=>{
      const quote=part.trim(),words=new Set(terms(quote)),direct=keys.filter(k=>words.has(k)).length;
      const topicHits=focus.filter(group=>[...words].some(w=>group.test(w))).length;
      // Numeric questions need their actual number, not just a sentence about age or time.
      const score=numbers.every(n=>words.has(n))?direct*3+topicHits:0;
      return {quote,index,score};
    }).filter(m=>m.score>0&&m.quote.length>=12&&m.quote.length<=1400).sort((a,b)=>b.score-a.score||a.index-b.index);
    return matches.slice(0,2).map(({quote})=>({pmid:s.pmid,quote}));
  });
}
