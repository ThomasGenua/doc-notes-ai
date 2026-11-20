// @vitest-environment jsdom
import {useState} from 'react';
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
const {post}=vi.hoisted(()=>({post:vi.fn()}));
vi.mock('@/lib/api/client',()=>({apiPost:post}));
import {QuestionWatch,ResearchWatchInbox} from './ResearchWatch';
import {ResearchFollowup} from './ResearchFollowup';
import {ResearchEvidenceBrief} from './ResearchEvidenceBrief';
import {findResearchPassages} from '@/lib/researchPassages';
import type {QuestionEntry} from '@/lib/researchNotebook';
import type {ResearchWatchStatus} from '@/lib/api/database.types';
const source={pmid:'123',title:'Synthetic cohort',abstract:'Participants aged 75 or older were not included. Follow-up was 12.5 weeks.',journal:'Test',date:'2025',url:'https://pubmed.ncbi.nlm.nih.gov/123/',authors:[],publicationTypes:[],notices:[],hash:'a'.repeat(64)};
const entry:QuestionEntry={id:'ab',name:'Age and follow-up',version:1,content:{archived:false,question:{population:'Adults',intervention:'Walking',comparison:'',outcome:'',design:'any',since:''}}};
afterEach(()=>{cleanup();vi.resetAllMocks();});
it('requires separate consent for the exact saved search; unsubscribes with the watch generation',async()=>{
  const watch={generation:'gen',query:'(Adults) AND (Walking)',start_day:'2026-11-20',state:'active',checked_through:null};
  post.mockImplementation(async(path:string)=>({data:path.endsWith('/follow')?watch:{ok:true}}));
  function Panel(){const [w,setW]=useState<ResearchWatchStatus|null>(null);return <QuestionWatch entry={{...entry,watch:w}} onChange={setW}/>;}
  render(<Panel/>);
  expect(post).not.toHaveBeenCalled();expect((screen.getByText('Follow this question') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(screen.getByText('Follow this question'));
  fireEvent.click(await screen.findByRole('button',{name:'Unfollow question'}));
  await screen.findByText('Follow this question');
  expect(post.mock.calls.map(([,b])=>b)).toEqual([{id:'ab',query:watch.query,confirmed:true,noPatientData:true},{id:'ab',generation:'gen'}]);
});
it('loads the inbox, distinguishes discovered records from notices, and acknowledges only the chosen event',async()=>{
  const common={question_name:'Study question',query:'(Adults) AND (Walking)',detected_at:'2026-11-20T12:00:00Z',read_at:null,notices:[]};
  post.mockImplementation(async(path:string)=>({data:path.endsWith('/list')?{items:[{...common,id:'2',pmid:'12',kind:'notice',title:'Correction'},{...common,id:'1',pmid:'13',kind:'new',title:'New trial'}],nextCursor:null}:{read_at:'2026-11-20'}}));
  render(<ResearchWatchInbox/>);await screen.findByRole('heading',{name:'New PubMed records'});expect(screen.getByRole('heading',{name:/Corrections, retractions/})).toBeTruthy();
  expect(screen.getByRole('link',{name:/Correction/}).getAttribute('href')).toBe('https://pubmed.ncbi.nlm.nih.gov/12/');
  fireEvent.click(screen.getAllByText('Mark as read')[0]);await screen.findByText('Read');expect(post.mock.calls.at(-1)?.[1]).toEqual({id:'2'});
});
it('answers locally with verbatim passages, keeps negation and decimals, and abstains rather than inventing a subgroup',()=>{
  expect(findResearchPassages('Did they include adults over 75?',[source])).toEqual([{pmid:'123',quote:'Participants aged 75 or older were not included.'}]);
  expect(findResearchPassages('How long was follow-up?',[source])[0].quote).toBe('Follow-up was 12.5 weeks.');
  render(<ResearchFollowup sources={[source]} model={false} host=""/>);
  fireEvent.change(screen.getByLabelText('Follow-up question'),{target:{value:'Did they include people aged 95?'}});
  fireEvent.click(screen.getByText('Find passages in selected abstracts'));expect(screen.getByText(/No matching passage found/)).toBeTruthy();
  expect(post).not.toHaveBeenCalled();expect(screen.queryByText('Ask the model about these sources')).toBeNull();
});
it('never sends local-only questions to the model and resets approval after changes',async()=>{
  post.mockResolvedValue({data:{claims:[]}});
  render(<ResearchFollowup sources={[source]} model host="test.invalid"/>);
  const ask=(v:string)=>fireEvent.change(screen.getByLabelText('Follow-up question'),{target:{value:v}});
  ask('Private local question');fireEvent.click(screen.getByText('Find passages in selected abstracts'));
  ask('What follow-up duration?');fireEvent.click(screen.getByRole('checkbox'));ask('What was the duration?');
  expect((screen.getByText('Ask the model about these sources') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(screen.getByText('Ask the model about these sources'));
  await screen.findByText('The selected abstracts do not directly answer this question.');
  expect(post.mock.calls[0][1]).toEqual({question:'What was the duration?',previousQuestions:[],sources:[{pmid:'123',hash:source.hash}],confirmed:true,noPatientData:true});
  ask('And was it measured weekly?');fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(screen.getByText('Ask the model about these sources'));
  await waitFor(()=>expect(post.mock.calls[1][1].previousQuestions).toEqual(['What was the duration?']));
});
it('drops late model responses when the selected source set changes',async()=>{
  let complete!:(r:unknown)=>void;
  post.mockImplementation((path:string)=>path.endsWith('/follow-up')?new Promise(r=>{complete=r;}):Promise.resolve({data:path.endsWith('/search')?{sources:[source],retrievedAt:'2026-11-20',total:'1',queryTranslation:'test'}:{synthesisEnabled:false,followupsEnabled:true,gatewayHost:'test.invalid'}}));
  render(<ResearchEvidenceBrief scope="test" query="General test" approved/>);fireEvent.click(screen.getByText('Retrieve PubMed sources'));
  fireEvent.click(await screen.findByLabelText('Include this source'));fireEvent.change(screen.getByLabelText('Follow-up question'),{target:{value:'What durations?'}});
  fireEvent.click(screen.getByLabelText(/Send this patient-free question/));fireEvent.click(screen.getByText('Ask the model about these sources'));
  fireEvent.click(screen.getByLabelText('Include this source'));complete({data:{claims:[{pmid:'123',answer:'stale answer',quote:source.abstract}]}});
  fireEvent.click(screen.getByLabelText('Include this source'));expect(screen.queryByText('stale answer')).toBeNull();expect((screen.getByLabelText('Follow-up question') as HTMLInputElement).value).toBe('');
});
