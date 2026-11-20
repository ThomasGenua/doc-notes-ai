import { z } from 'zod';

const cases=['decimal-dose','companion-attribution','results-pending'] as const;
const measure=z.number().int().min(0).max(86_400).nullable();
const arm=z.object({
  clinician:z.enum(['A','B']), fixture:z.enum(cases), workflow:z.enum(['usual','gptdoc']),
  filing:z.enum(['NOT_RUN','CONFIRMED_TEST_CHART','UNCONFIRMED','WRONG_TEST_CHART']),
  writeSeconds:measure, reviewSeconds:measure, fileSeconds:measure, importantCorrections:measure,
}).strict();
const schema=z.object({schema:z.literal(1), revision:z.string().regex(/^[a-f0-9]{40}$/),
  fixtureHash:z.string().regex(/^[a-f0-9]{64}$/), sessions:z.array(arm).length(12)}).strict();
type Session=z.infer<typeof arm>;
export function pairedPilot(revision:string,fixtureHash:string) {
  const sessions:Session[]=[];
  for(const clinician of ['A','B'] as const) for(const pass of [0,1]) {
    cases.forEach((fixture,i)=>sessions.push({clinician,fixture,
      workflow:(i+pass+(clinician==='A'?0:1))%2===0?'usual':'gptdoc',filing:'NOT_RUN',
      writeSeconds:null,reviewSeconds:null,fileSeconds:null,importantCorrections:null}));
  }
  return schema.parse({schema:1,revision,fixtureHash,sessions});
}
const median=(values:number[])=>{
  if(!values.length)return null;
  const sorted=[...values].sort((a,b)=>a-b),mid=Math.floor(sorted.length/2);
  return sorted.length%2?sorted[mid]!:(sorted[mid-1]!+sorted[mid]!)/2;
};
export function summarizePairedPilot(input:unknown) {
  const packet=schema.parse(input), totals=new Map<string,number>();
  const planned=pairedPilot(packet.revision,packet.fixtureHash).sessions;
  const outcomes={usual:{confirmed:0,unconfirmed:0,wrongChart:0,notRun:0,reportedImportantCorrections:0,assessedArms:0},
    gptdoc:{confirmed:0,unconfirmed:0,wrongChart:0,notRun:0,reportedImportantCorrections:0,assessedArms:0}};
  packet.sessions.forEach((s,i)=>{
    const p=planned[i]!;
    if(s.clinician!==p.clinician || s.fixture!==p.fixture || s.workflow!==p.workflow)throw new Error('Unexpected paired schedule');
    const times=[s.writeSeconds,s.reviewSeconds,s.fileSeconds],stats=outcomes[s.workflow];
    if(s.filing==='NOT_RUN' && [...times,s.importantCorrections].some(n=>n!==null))throw new Error('Unperformed run has measurements');
    if(s.importantCorrections!==null){stats.assessedArms++;stats.reportedImportantCorrections+=s.importantCorrections;}
    if(s.filing==='CONFIRMED_TEST_CHART'){
      if(times.some(n=>n===null) || s.importantCorrections===null)throw new Error('Confirmed run lacks measurements');
      const total=times.reduce<number>((a,n)=>a+n!,0);
      if(total===0) throw new Error('No active time recorded');
      totals.set([s.clinician,s.fixture,s.workflow].join('/'),total);stats.confirmed++;
    }else if(s.filing==='NOT_RUN')stats.notRun++; else if(s.filing==='WRONG_TEST_CHART')stats.wrongChart++; else stats.unconfirmed++;
  });
  const deltas:number[]=[];
  for(const clinician of ['A','B'])for(const fixture of cases){
    const key=clinician+'/'+fixture+'/', usual=totals.get(key+'usual'), app=totals.get(key+'gptdoc');
    if(usual!==undefined&&app!==undefined)deltas.push(usual-app);
  }
  return {revision:packet.revision,fixtureHash:packet.fixtureHash,plannedPairs:6,completedPairs:deltas.length,
    outcomes,medianPairedActiveSecondsUsualMinusGptdoc:median(deltas),clinicalReleaseReady:false};
}
