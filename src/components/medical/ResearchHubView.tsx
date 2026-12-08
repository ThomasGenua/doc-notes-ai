import {lazy,Suspense,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useAuth} from '@/hooks/useAuth';
import {useWorkspaceRegion} from '@/hooks/useWorkspaceRegion';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {unsavedWork} from '@/lib/unsavedWork';
import type {LibraryItem} from '@/lib/clinicalWorkbench';
import {ResearchWorkbench} from './ResearchWorkbench';
import {ResearchReviewInbox} from './ResearchReviewInbox';
import {ResearchWatchInbox} from './ResearchWatch';
import {ProtocolSourceReviews} from './ProtocolSourceReviews';
import {GuidanceTopicRequests} from './GuidanceTopicRequests';
import {ResearchLearningJournal} from './ResearchLearningJournal';
const Benchmark = lazy(()=>import('./EvidenceBenchmark').then(m=>({default:m.EvidenceBenchmark})));
export function ResearchHubView(){const {user}=useAuth();return user?<ResearchHub key={user.id} ownerId={user.id}/>:null;}
function ResearchHub({ownerId}:{ownerId:string}){
  const {region, province, ready, failed, reload} = useWorkspaceRegion();
  const [benchmarkOpen,setBenchmarkOpen] = useState(false);
  const ui=useUiTranslation(),[tab,setTab]=useState<'research'|'review'|'learning'>('research'),[source,setSource]=useState<LibraryItem|null>(null);
  return <main className="h-full overflow-y-auto p-4 sm:p-6 space-y-4 min-w-0 [&_button]:whitespace-normal [&_button]:h-auto [&_button]:min-h-10"><h1 className="text-2xl font-semibold">{ui('Research')}</h1>
    <p>{ui('Patient-free research, saved evidence and personal learning. No patient chart is opened or changed.')}</p>
    <nav aria-label={ui('Research tools')} className="flex flex-wrap gap-2">{([['research','Research workspace'],['review','Evidence review inbox'],['learning','Personal learning journal']] as const).map(([value,label])=><Button key={value} variant={tab===value?'default':'outline'} aria-pressed={tab===value} onClick={()=>setTab(value)}>{ui(label)}</Button>)}</nav>
    {/* Keep editors mounted when switching tabs; app navigation retains the unsaved-work guard. */}
    <div hidden={tab!=='research'}><ResearchWorkbench region={region} province={region === 'CA' ? province : null} scope={`standalone:${ownerId}`} standalone/>
      <details className="mt-4 rounded border p-3" onToggle={e=>{if(e.currentTarget.open)setBenchmarkOpen(true);}}>
        <summary>{ui('Review a regional benchmark')}</summary>
        {failed && !ready && <Button variant="outline" onClick={reload}>{ui('Retry region lookup')}</Button>}
        {ready && benchmarkOpen && <Suspense fallback={<p role="status">{ui('Loading…')}</p>}><Benchmark initialRegion={region}/></Suspense>}
      </details></div>
    {tab==='review'&&<><ResearchWatchInbox/><ProtocolSourceReviews/>{region === 'CA' && <GuidanceTopicRequests inbox/>}</>}
    <div hidden={tab!=='review'}><ResearchReviewInbox onLearn={item=>{if(source?.id===item.id){setTab('learning');return;}void unsavedWork.request(()=>{setSource(item);setTab('learning');});}}/></div>
    <div hidden={tab!=='learning'}><ResearchLearningJournal region={region} source={source} onChoose={()=>setTab('review')}/></div>
  </main>;
}
