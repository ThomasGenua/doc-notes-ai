import {guidanceTopics} from './canadianGuidanceCatalog';
import {relatedGuidance} from './guidanceDiscovery';

// Only constants from public vocabulary leave this function. Matching is for
// navigation, never a diagnosis, eligibility assessment or de-identification.
const topics:[RegExp,string][]=[
  [/\b(hypertension|blood pressure|antihypertensive)\b/i,'What Canadian guidance addresses blood pressure monitoring?'],
  [/\b(renal|kidney|egfr|creatinine)\b/i,'What Canadian guidance addresses kidney function monitoring?'],
  [/\b(diabetes|diabetic|a1c|hba1c)\b/i,'What Canadian guidance addresses monitoring in diabetes?'],
  [/\b(colorectal|colonoscopy)\b/i,'What Canadian guidance addresses colorectal screening?'],
  [/\b(mammogram|mammography|breast screening)\b/i,'What Canadian guidance addresses breast screening?'],
  [/\b(vaccine|vaccination|immunization)\b/i,'What Canadian guidance addresses immunization?'],
  [/\b(osteoporosis|fracture prevention)\b/i,'What Canadian guidance addresses fracture prevention?'],
];
export function visitEvidenceTopics(selection:string):string[]{
  if(!selection.trim()||selection.length>2000)return [];
  const exact=guidanceTopics.filter(t=>!t.withdrawn&&[t.question,...t.aliases].some(q=>q.toLowerCase()===selection.trim().toLowerCase())).map(t=>t.question);
  return [...new Set([...exact,...relatedGuidance(selection).map(t=>t.question),...topics.filter(([re])=>re.test(selection)).map(([,q])=>q)])].slice(0,4);
}
