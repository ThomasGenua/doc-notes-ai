// Public bibliographic metadata and original, short paraphrases. No publisher text is reproduced.
// A clinician's current release binds BOTH sides and the interpretation, not just the URLs.
import type {GuidanceRelease} from './canadianGuidanceCatalog';
import {parseCalendarDate} from './calendarDate';
export type ComparisonSource = {
  issuer:string; jurisdiction:string; title:string; url:string; version:string|null; scope:string;
  boundary:string; position:string;
};
export type GuidelinePair = {
  id:string; question:string; checked:string; sources:readonly [ComparisonSource,ComparisonSource];
  distinction:string; conclusion:string;
};
const on='https://www.cancercareontario.ca/en/guidelines-advice/cancer-continuum/screening/';
const bc='https://www.bccancer.bc.ca/screening/';
const provincial=(province:'Ontario'|'BC',title:string,path:string,scope:string,boundary:string,position:string,version:string|null=null):ComparisonSource=>({
  issuer:province==='Ontario'?'Ontario Health (Cancer Care Ontario)':'BC Cancer',jurisdiction:province==='BC'?'British Columbia':province,
  title,url:(province==='Ontario'?on:bc)+path,scope,boundary,position,version,
});
export const guidelinePairs:readonly GuidelinePair[]=[
  {id:'compare-colorectal-screening',question:'When does average-risk colorectal screening start?',checked:'2026-11-20',
    sources:[
      provincial('Ontario','ColonCancerCheck recommendations','resources-healthcare-providers/colorectal-cancer-screening-summary','People without symptoms in the Ontario screening program.','Prior colorectal disease and certain family histories require a different pathway.','Ontario’s average-risk FIT program begins at 45 and continues through 74.','Program change: July 1, 2026'),
      provincial('BC','Colon screening eligibility','colon/who-should-screen','People without symptoms in the BC screening program.','Personal and first-degree family history can change which test or pathway applies.','BC describes average-risk FIT screening from 50 through 74.'),
    ],distinction:'Two provincial programs; confirm local eligibility rather than transferring a rule across provinces.',
    conclusion:'The starting ages differ: the Ontario program includes ages 45–49 while the BC average-risk pathway starts at 50. This is a jurisdictional difference, not a disagreement about an individual patient.'},
  {id:'compare-breast-screening',question:'How do programs approach breast screening in the forties?',checked:'2026-11-20',
    sources:[
      provincial('Ontario','Breast screening recommendations','breast-screening-recommendations-summary','Average-risk program and a separate high-risk program.','Breast symptoms and high-risk referrals are not the average-risk decision.','Ontario describes an informed choice at 40–49, with mammography usually every two years for those choosing screening.'),
      provincial('BC','Breast screening eligibility','breast/who-should-screen','Age- and family-history-specific screening pathways.','The no-family-history pathway must not be applied to those meeting higher-risk criteria.','For ages 40–49 without a family history, BC describes discussing benefits and limitations and offers two-yearly screening if chosen.'),
    ],distinction:'The sources organize risk groups differently. Check that the groups being compared actually overlap.',
    conclusion:'For the overlapping average-risk group without a family history, both describe a choice, not automatic screening. Their high-risk pathways need separate review.'},
  {id:'compare-cervical-screening',question:'Which cervical screening and sample-collection pathways do the programs describe?',checked:'2026-11-20',
    sources:[
      provincial('Ontario','Cervical screening recommendations','resources-healthcare-providers/cervical-screening-recommendations-summary','Ontario Cervical Screening Program; provider-facing eligibility and test pathway.','Symptoms, prior abnormal results and removal of the cervix require separate consideration.','Ontario’s clinician summary describes HPV testing with reflex cytology for eligible asymptomatic people with a cervix.'),
      provincial('BC','Cervix screening eligibility','cervix/who-should-screen','BC program entry and choice of collection pathway.','Not everyone is eligible for self-collection; review symptoms, cervix status and follow-up history.','BC describes self-screening and provider screening; the appropriate collection method depends on personal history.'),
    ],distinction:'A clinician testing algorithm and a patient program-entry guide answer different parts of the question.',
    conclusion:'BC explicitly offers a self-collection pathway. Ontario’s cited clinician summary describes provider testing; its silence about another route is not a prohibition.'},
  {id:'compare-lung-screening',question:'Does meeting lung screening referral criteria mean someone qualifies for CT?',checked:'2026-11-20',
    sources:[
      provincial('Ontario','Lung screening referrals and eligibility','lung-cancer-screening-information/referrals','Referral into Ontario’s high-risk screening assessment.','Symptoms are not addressed by routine screening; referral is not final eligibility.','Ontario distinguishes referral, including an older-age pathway, from the program’s subsequent risk assessment.'),
      provincial('BC','Lung screening eligibility','lung/who-should-screen','Program entry for people with a significant history of tobacco smoking.','People with symptoms need a diagnostic pathway, not this screening intake.','BC’s entry page describes ages 55–74 with a significant smoking history; a phone risk assessment determines eligibility.'),
    ],distinction:'Compare program entry separately from authorization for a scan.',
    conclusion:'Neither source treats initial criteria as an order for CT. The age pathways differ; do not substitute the BC entry window for Ontario’s referral criteria.'},
  {id:'compare-fracture-screening',question:'Should fracture-risk assessment or bone density testing come first?',checked:'2026-11-20',
    sources:[
      {issuer:'Canadian Task Force on Preventive Health Care',jurisdiction:'Canada',title:'Fragility fracture screening',url:'https://canadiantaskforce.ca/guidelines/published-guidelines/fragility-fractures/',version:'2023 guideline',scope:'Population screening among community-dwelling adults.',boundary:'Not a treatment-monitoring pathway for people already receiving preventive medication.',position:'For females 65 and older in scope, the Task Force starts with clinical fracture-risk estimation, then considers BMD after discussion.'},
      {issuer:'Osteoporosis Canada',jurisdiction:'Canada',title:'Fracture prevention: quick reference guide',url:'https://osteoporosis.ca/quick-reference-guide-clinical-practice-guideline/',version:'2023 guideline',scope:'Primary-care assessment of postmenopausal females and males aged 50 or older.',boundary:'Its case-finding and management remit extends beyond population screening.',position:'The guideline suggests BMD testing based on age and clinical risk factors, including age 70 or older without an additional risk-factor requirement.'},
    ],distinction:'A population screening recommendation and an osteoporosis management guideline do not have identical remits.',
    conclusion:'They use different entry points for BMD and do not cover identical populations. Identify whether the visit concerns screening or targeted assessment before applying either approach.'},
];

export async function pairDigest(pair:GuidelinePair){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(pair)));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
export async function reviewedPair(pair:GuidelinePair,today:string,releases:readonly GuidanceRelease[]){
  const matches=releases.filter(r=>r.topicId===pair.id);
  const day=(s:string)=>/^\d{4}-\d\d-\d\d$/.test(s)&&!!parseCalendarDate(s);
  if(matches.length!==1 || !day(today))return null;
  const r=matches[0];
  if(!r.reviewRecord.trim()||!day(r.reviewedOn)||!day(r.expiresOn)
    ||r.reviewedOn<pair.checked||r.reviewedOn>today||today>=r.expiresOn)return null;
  try{return (await pairDigest(pair))===r.sha256?r:null;}catch{return null;}
}
