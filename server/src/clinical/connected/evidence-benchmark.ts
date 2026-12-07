import { z } from 'zod';

export const benchmarkRegion = z.enum(['CA','US','GB','international']);
export type BenchmarkRegion = z.infer<typeof benchmarkRegion>;

// Four questions about the relevant local sources, then the same 21 questions
// across regions so access to the underlying literature can be compared.
const regionalQuestions: Record<BenchmarkRegion,string[]> = {
  CA: [
    "Which colorectal cancer screening test is recommended for average-risk adults in Ontario?",
    "How does Ontario cervical screening follow-up vary by HPV result?",
    "Which family history findings change eligibility for high-risk breast screening in Ontario?",
    "What eligibility criteria does Ontario use for lung cancer screening?"
],
  US: [
    'What does the USPSTF recommend for colorectal cancer screening in average-risk adults?',
    'How do US cervical screening recommendations differ by age and screening method?',
    'Which family histories warrant US referral for hereditary breast cancer risk assessment?',
    'Who qualifies for lung cancer screening under current USPSTF guidance?',
  ],
  GB: [
    'How do UK bowel screening invitations differ between the four nations?',
    'How does NHS cervical screening follow-up vary by HPV result?',
    'Which family history findings warrant specialist breast cancer referral under NICE guidance?',
    'Who is eligible for targeted lung cancer screening in England?',
  ],
  international: [
    'What evidence supports different colorectal cancer screening approaches across health systems?',
    'How does WHO guidance address HPV-based cervical screening?',
    'How should family history inform hereditary breast cancer risk assessment across care settings?',
    'What evidence guides selection for lung cancer screening in different health systems?',
  ],
};
const commonQuestions = [
  "When should primary care offer abdominal aortic aneurysm screening?",
  "Which older adults benefit most from an RSV vaccine?",
  "What evidence supports recombinant zoster vaccination during immunosuppressive therapy?",
  "Which pneumococcal vaccination schedules apply to previously vaccinated older adults?",
  "What is the evidence for home blood pressure monitoring before diagnosing hypertension?",
  "How should albuminuria affect cardiovascular and kidney risk assessment in type 2 diabetes?",
  "What evidence supports SGLT2 inhibitors in chronic kidney disease without diabetes?",
  "What evidence guides statin initiation for primary prevention after age 75?",
  "What are the benefits and harms of anticoagulation for device-detected atrial fibrillation?",
  "When is a delayed antibiotic prescription appropriate for acute respiratory infection?",
  "How does vaginal estrogen affect recurrent urinary tract infection after menopause?",
  "Which primary care interventions reduce falls among community-dwelling older adults?",
  "Which patients should have bone mineral density testing after a fragility fracture?",
  "What evidence supports deprescribing proton pump inhibitors for uncomplicated reflux?",
  "How should primary care assess response to oral iron in iron deficiency anemia?",
  "What evidence guides the choice of initial controller therapy for mild adult asthma?",
  "Which patients with COPD benefit from adding inhaled corticosteroids?",
  "What evidence supports collaborative care for depression in primary care?",
  "How effective is cognitive behavioural therapy for chronic insomnia in older adults?",
  "What are the benefits and harms of initiating buprenorphine in primary care?",
  "Which postpartum follow-up strategies improve diabetes screening after gestational diabetes?"
];

export const benchmarkCase = z.object({
  question: z.string().trim().min(5).max(800),
  decisiveSource: z.string().trim().max(1200),
  confirmedPatientFree: z.boolean(),
  decisivePmid: z.string().regex(/^([1-9]\d{0,8})?$/),
  supportingPassage: z.string().trim().max(12000),
  reviewedAnswer: z.string().trim().max(16000),
  answerSupported: z.boolean().nullable(),
  missingFeedOrPublisher: z.string().trim().max(240),
}).strict().refine(v => v.answerSupported === null || !!v.reviewedAnswer, 'Record the answer being judged.');
export const benchmarkPacket = z.array(benchmarkCase).length(25).refine(items => new Set(items.map(i => i.question)).size === 25, 'Use 25 distinct questions.');
export const benchmarkSnapshot = z.object({
  queryUsed: z.string().max(5000), total:z.string().regex(/^\d+$/), retrievedAt:z.string().datetime(),
  sources:z.array(z.object({
    pmid:z.string().regex(/^[1-9]\d{0,8}$/),title:z.string().max(3000),abstract:z.string().max(60000),
    openAccessExcerpt:z.string().max(12000).nullable(),hash:z.string().regex(/^[a-f0-9]{64}$/),url:z.string().url(),
    publicationTypes:z.array(z.string()),notices:z.array(z.string()),
  })).max(8),
}).refine(v => v.total === '0' || v.sources.length > 0, 'No source records could be read.');
export type BenchmarkCase = z.infer<typeof benchmarkCase>;
export type BenchmarkSnapshot = z.infer<typeof benchmarkSnapshot>;
export const benchmarkFile = z.object({
  format:z.literal('gptdoc-evidence-review-v1'), region:benchmarkRegion,
  cases:benchmarkPacket,
  snapshots:z.array(z.object({question:z.string(),snapshot:benchmarkSnapshot})).max(25),
}).strict().refine(file => {
  const seen = new Set(file.snapshots.map(s => s.question));
  return seen.size === file.snapshots.length && file.snapshots.every(s => file.cases.some(c => c.question === s.question && c.confirmedPatientFree && c.decisiveSource));
}, 'A snapshot needs its original confirmed question.');
export function prepareBenchmark(region: BenchmarkRegion): BenchmarkCase[] {
  return [...regionalQuestions[region],...commonQuestions].map(question=>({
    question, decisiveSource:'', decisivePmid:'', confirmedPatientFree:false, supportingPassage:'',
    reviewedAnswer:'', answerSupported:null, missingFeedOrPublisher:'',
  }));
}

export function scoreBenchmark(items: BenchmarkCase[], snapshots: ReadonlyMap<string,BenchmarkSnapshot>) {
  const feeds = new Map<string,number>();
  const results = items.map((item,index) => {
    const data = snapshots.get(item.question);
    const source = data?.sources.find(s => s.pmid === item.decisivePmid);
    const passage = item.supportingPassage;
    const matched = !!source && !!passage && [source.abstract,source.openAccessExcerpt].some(text=>text?.includes(passage));
    const flagged = !!source && (source.notices.length > 0 || source.publicationTypes.some(t=>/erratum|retract|expression of concern/i.test(t)));
    if (data && item.missingFeedOrPublisher) feeds.set(item.missingFeedOrPublisher, (feeds.get(item.missingFeedOrPublisher) ?? 0)+1);
    return {
      case:index+1, question:item.question, decisiveSource:item.decisiveSource, retrieved:!!data,
      decisivePmidFound:data && item.decisivePmid ? !!source : null, passageVerified:source && passage ? matched : null,
      missingFeedOrPublisher:item.missingFeedOrPublisher, reviewedAnswer:item.reviewedAnswer,
      clinicianJudgment:item.answerSupported, sourceFlagged:source ? flagged : null,
      supportedByVerifiedPassage:matched && !flagged && item.answerSupported === true,
    };
  });
  return {
    total:items.length, retrieved:results.filter(r=>r.retrieved).length,
    reviewed:results.filter(r=>r.retrieved && r.clinicianJudgment !== null).length,
    verifiedAndSupported:results.filter(r=>r.supportedByVerifiedPassage).length,
    missingFeeds:[...feeds].sort((a,b)=>b[1]-a[1] || a[0].localeCompare(b[0])).map(([name,cases])=>({name,cases})), results,
  };
}
