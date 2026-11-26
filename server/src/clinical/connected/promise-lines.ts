import {createHash} from 'node:crypto';

// Precision-first, offline discovery, not an assertion that all work was found.
// A sentence containing a qualification must never become a firm commitment.
const clinic=/^(?:[-*•]\s*)?(?:(?:plan|follow[- ]?up)\s*:\s*)?(?:(?:we|I)(?:\s+will|['’]ll)|(?:our (?:clinic|office|team)|the clinic)\s+will)\s+(?:call|phone|contact|refer|arrange|book|schedule|order|send|review|check|repeat|follow[ -]up|fax|request|reassess|monitor)\b/i;
const uncertain=/\b(?:if|unless|depending|consider(?:ing)?|possibly|might|maybe|declined|cancelled|canceled|instead|not|never|would|may|could|only if)\b|["“”]|[?]/i;
export function promiseLines(notes:string|null,plan:string|null,language:string|null){
  if(language&&!/^(en(?:[-_].*)?|english)$/i.test(language))return [];
  const found=new Map<string,string>();
  for(const block of [plan??'',notes??'']){
    let attributed=false,quoted=false;
    for(const line of block.split(/\r?\n/)){
      // A transcript-style speaker label can apply to *following* lines too.
      if(/^\s*(?:patient|family|caregiver|mother|father)(?:\s+(?:said|says|reports?|states?))?\s*:/i.test(line))attributed=true;
      if(/^\s*(?:clinician|doctor|physician|plan|assessment and plan|follow[- ]?up)\s*:/i.test(line))attributed=false;
      const wasQuoted=quoted;
      for(const c of line.match(/["“”]/g)??[])quoted=c==='“'?true:c==='”'?false:!quoted;
      if(attributed||wasQuoted||quoted)continue;
      // Do not lift a clause out of quoted speech, a conditional, or an attributed report.
      if(uncertain.test(line)||/\b(?:patient|family|caregiver)\s+(?:said|says|reports?|states?)\b/i.test(line))continue;
      for(const part of line.split(/(?<=[.!])\s+(?=[A-Z])/)){
        const quote=part.trim();
        if(quote.length>500||!clinic.test(quote))continue;
        const key=createHash('sha256').update(quote).digest('hex');
        found.set(key,quote);
      }
    }
  }
  return Array.from(found,([key,quote])=>({key,quote}));
}
