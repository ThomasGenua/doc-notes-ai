// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
const {post}=vi.hoisted(()=>({post:vi.fn()}));
vi.mock('@/lib/api/client',()=>({apiPost:post}));vi.mock('@/hooks/useUnsavedWork',()=>({useUnsavedWork:vi.fn()}));
import {ResearchQuestions} from './ResearchQuestions';
import {ResearchLearningJournal} from './ResearchLearningJournal';
import {ResearchReviewCard} from './ResearchReviewInbox';
import {learningExport,type LearningEntry} from '@/lib/researchNotebook';
import type {LibraryItem} from '@/lib/clinicalWorkbench';
import {emptyResearchQuestion} from '@/lib/researchWorkbench';
const question={...emptyResearchQuestion(),population:'Adults',intervention:'Exercise'};
const source:LibraryItem={id:'source',family_id:'family',hash:'a'.repeat(64),version:1,name:'Synthetic appraisal',kind:'evidence',approved:false,withdrawn:false,usable:false,is_owner:true,practice_id:null,content:{body:'Original appraisal',sourceUrl:'https://pubmed.ncbi.nlm.nih.gov/123/',revision:'Synthetic',province:'Ontario',owner:'Synthetic',publishedOn:'2026-10-29',reviewBy:'2026-10-29',approvalReference:'',permissionConfirmed:true,noPatientData:true,steps:[],requiredSources:[]}};
afterEach(()=>{cleanup();vi.resetAllMocks();});
it('saves exact private questions with stable retries and loads without searching',async()=>{
  const onLoad=vi.fn(),onSaved=vi.fn();post.mockRejectedValueOnce(new Error('lost response')).mockResolvedValueOnce({data:{id:'saved'},error:null}).mockResolvedValueOnce({data:{items:[{id:'saved',name:'Saved question',version:1,content:{question,archived:false}}],nextCursor:null},error:null});
  render(<ResearchQuestions scope="test" question={question} onLoad={onLoad} onSaved={onSaved}/>);fireEvent.click(screen.getByText('Saved research questions',{selector:'summary'}));
  fireEvent.change(screen.getByLabelText('Question name'),{target:{value:'General question'}});fireEvent.click(screen.getByLabelText('This exact question contains no patient-identifying information.'));const save=screen.getByRole('button',{name:'Save private question'});fireEvent.click(save);await screen.findByRole('alert');fireEvent.click(save);await waitFor(()=>expect(onSaved).toHaveBeenCalledWith(question));expect(post.mock.calls[0]).toEqual(post.mock.calls[1]);
  fireEvent.click(screen.getByRole('button',{name:'Load saved questions'}));await screen.findByText('Saved question');fireEvent.click(screen.getByRole('button',{name:'Load question without searching'}));expect(onLoad).toHaveBeenCalledWith(question);expect(post.mock.calls.every(([path])=>path.includes('/research-notebook/'))).toBe(true);
});
it('does not clear newer questions when an earlier save completes',async()=>{
  let resolve!:(v:unknown)=>void;post.mockImplementation(()=>new Promise(r=>{resolve=r;}));const onSaved=vi.fn(),view=render(<ResearchQuestions scope="test" question={question} onLoad={vi.fn()} onSaved={onSaved}/>);
  fireEvent.click(screen.getByText('Saved research questions',{selector:'summary'}));fireEvent.change(screen.getByLabelText('Question name'),{target:{value:'General question'}});fireEvent.click(screen.getByLabelText('This exact question contains no patient-identifying information.'));fireEvent.click(screen.getByRole('button',{name:'Save private question'}));
  view.rerender(<ResearchQuestions scope="test" question={{...question,intervention:'Changed'}} onLoad={vi.fn()} onSaved={onSaved}/>);await act(async()=>resolve({data:{id:'saved'},error:null}));expect(onSaved).not.toHaveBeenCalled();expect(screen.getByRole('status').textContent).toContain('Current edits remain unsaved');
});
it('learning stays private, requires exact confirmation, and never copies the appraisal',async()=>{
  post.mockResolvedValue({data:{id:'saved',items:[],nextCursor:null},error:null});render(<ResearchLearningJournal source={source} onChoose={vi.fn()}/>);
  for(const [label,value] of [['Entry name','My learning'],['Learning question','What remains unclear?'],['Reflection','Need full text.'],['Self-reported minutes','10'],['Learning date','2026-10-29']])fireEvent.change(screen.getByLabelText(label,{exact:true}),{target:{value}});
  const consent=screen.getByLabelText('I confirmed this reflection and actual time contain no patient information. No credits are claimed.');fireEvent.click(consent);fireEvent.change(screen.getByLabelText('Reflection'),{target:{value:'Revised reflection.'}});const save=screen.getByRole('button',{name:'Save private learning entry'});expect((save as HTMLButtonElement).disabled).toBe(true);fireEvent.click(consent);fireEvent.click(save);await screen.findByText('Learning entry saved. No accredited credits awarded.');
  const body=post.mock.calls[0][1];expect(body).toMatchObject({libraryId:source.id,libraryHash:source.hash,minutes:10,noPatientData:true,confirmed:true});expect(JSON.stringify(body)).not.toContain(source.content.body);expect(body).not.toHaveProperty('patientId');
});
it('clears old recheck results on failure without modifying the saved evidence',async()=>{
  post.mockResolvedValueOnce({data:{checkedAt:'2026-10-29T12:00:00Z',items:[{pmid:'123',title:'Current source',url:source.content.sourceUrl,date:'2025',notices:[],previousHash:source.hash,currentHash:'b'.repeat(64),changed:true}]},error:null}).mockResolvedValueOnce({data:null,error:{message:'PubMed unavailable'}});
  render(<ResearchReviewCard item={source} onLearn={vi.fn()}/>);fireEvent.click(screen.getByText(/Synthetic appraisal/,{selector:'summary'}));const button=screen.getByRole('button',{name:'Recheck saved PubMed sources'});fireEvent.click(button);await screen.findByText('Source changed — review the original publication.');fireEvent.click(button);await screen.findByRole('alert');expect(screen.queryByText('Source changed — review the original publication.')).toBeNull();expect(screen.getByText(source.content.body)).toBeTruthy();expect(source.approved).toBe(false);
});
it('exports only displayed entries with explicit self-reported time and no credit claim',()=>{
  const entry:LearningEntry={id:'x',name:'Learning',version:1,source_available:false,content:{question:'Question',reflection:'Reflection',minutes:12,learnedOn:'2026-10-29',libraryId:'source',libraryHash:'hash',sourceName:'Appraisal',sourceVersion:1,sourceUrl:'https://pubmed.ncbi.nlm.nih.gov/123/',archived:false,accredited:false}};
  const text=learningExport([entry]);expect(text).toContain('Entries: 1; self-reported minutes: 12');expect(text).toContain('not accredited credits');expect(text).toContain('no — review independently');expect(text).not.toContain(source.content.body);
});
