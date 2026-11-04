// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen} from '@testing-library/react';
const {post,guard}=vi.hoisted(()=>({post:vi.fn(),guard:vi.fn()}));
vi.mock('@/lib/api/client',()=>({apiPost:post}));
vi.mock('@/hooks/useUnsavedWork',()=>({useUnsavedWork:guard}));
vi.mock('@/lib/unsavedWork',()=>({unsavedWork:{request:(action:()=>void)=>action()}}));
import {ResearchCanadianReference} from './ResearchCanadianReference';
import {ResearchReviewCard} from './ResearchReviewInbox';
import {WorkbenchLibrary} from './WorkbenchLibrary';
import {canadianReferenceRevision,canadianReferenceText} from '../../../server/src/clinical/connected/research-canadian-reference';
const url='https://www.canada.ca/en/public-health/services/synthetic-test.html';
const review='I reviewed the original source and this exact citation. All fields contain general, patient-free information.';
const saveConsent='I reviewed this exact citation snapshot, have permission to retain its metadata and my notes, and confirmed it contains no patient-identifying information.';
const button=()=>screen.getByRole('button',{name:'Save unapproved private snapshot'}) as HTMLButtonElement;
function fill(){
  fireEvent.click(screen.getByText('Canadian guidance reference (manual)',{selector:'summary'}));
  for(const [label,value] of [
    ['Original Canada.ca source URL',url],['Source title','Synthetic reference, not a real publication'],
    ['Source revision or “not stated”','Not stated'],['Date you accessed the original source','2026-01-01'],
    ['Section or recommendation locator','Synthetic section'],['Canadian/local applicability and gaps','Requires current local review.'],
    ['Your review notes (no source quotations)','No treatment conclusion from this synthetic example.'],
  ])fireEvent.change(screen.getByLabelText(label,{exact:true}),{target:{value}});
  fireEvent.click(screen.getByText('Save private evidence snapshot',{selector:'summary'}));
  for(const [label,value] of [
    ['Appraisal name','Synthetic Canadian source'],['Content owner','Synthetic reviewer'],['Province','Ontario'],
    ['Appraisal date','2026-01-01'],['Review by','2026-11-29'],
  ])fireEvent.change(screen.getByLabelText(label,{exact:true}),{target:{value}});
}
afterEach(()=>{cleanup();vi.resetAllMocks();});
it('never retrieves a source and saves an exact private unapproved citation after both reviews',async()=>{
  post.mockResolvedValue({data:{id:'saved'},error:null});
  render(<ResearchCanadianReference scope="standalone:synthetic"/>);fill();
  expect(post).not.toHaveBeenCalled();expect(button().disabled).toBe(true);
  expect(screen.queryByRole('link',{name:'Open original Canadian source'})).toBeNull();
  const entries=screen.getAllByRole('link');expect(entries).toHaveLength(3);
  expect(entries.map(entry=>entry.getAttribute('href'))).toEqual([
    'https://www.canada.ca/en/public-health/services/canadian-immunization-guide.html',
    'https://www.canada.ca/en/public-health/services/immunization/national-advisory-committee-on-immunization-naci.html',
    'https://www.canada.ca/en/health-canada/services/drugs-health-products/medeffect-canada.html',
  ]);
  for(const entry of entries){expect(entry.getAttribute('referrerpolicy')).toBe('no-referrer');expect(entry.getAttribute('rel')).toBe('noopener noreferrer');}
  fireEvent.click(screen.getByLabelText(review));
  const link=screen.getByRole('link',{name:'Open original Canadian source'});
  expect(link.getAttribute('href')).toBe(url);expect(link.getAttribute('referrerpolicy')).toBe('no-referrer');
  expect(button().disabled).toBe(true);fireEvent.click(screen.getByLabelText(saveConsent));fireEvent.click(button());
  await screen.findByRole('status');expect(post).toHaveBeenCalledOnce();
  const [path,body]=post.mock.calls[0];
  expect(path).toBe('/clinical/connected/workbench-library/save');
  expect(body).toMatchObject({kind:'evidence',practiceId:null,approved:false,confirmed:true,content:{
    sourceUrl:url,revision:canadianReferenceRevision,noPatientData:true,permissionConfirmed:true,
    canadianReference:{kind:'canada-ca-manual',url,accessedOn:'2026-01-01',sourceDate:''},
  }});
  expect(body.content.body).toBe(canadianReferenceText(body.content.canadianReference));
  expect(body).not.toHaveProperty('patientId');expect(body.content).not.toHaveProperty('studyComparison');
  expect(button().disabled).toBe(true);
});
it('withholds invalid links and resets both exact reviews on changed metadata',()=>{
  render(<ResearchCanadianReference scope="test"/>);fill();fireEvent.click(screen.getByLabelText(review));fireEvent.click(screen.getByLabelText(saveConsent));
  expect(button().disabled).toBe(false);
  fireEvent.change(screen.getByLabelText('Source title'),{target:{value:'Changed citation'}});
  expect(button().disabled).toBe(true);expect(screen.queryByRole('link',{name:'Open original Canadian source'})).toBeNull();
  expect((screen.getByLabelText(review) as HTMLInputElement).checked).toBe(false);
  fireEvent.change(screen.getByLabelText('Original Canada.ca source URL'),{target:{value:url+'?patient=secret'}});
  expect(screen.getByRole('alert').textContent).toContain('No source was fetched');
  expect((screen.getByLabelText(review) as HTMLInputElement).disabled).toBe(true);
  expect(post).not.toHaveBeenCalled();
});
it('keeps unsaved newer metadata on late save and retries failures with the same identity',async()=>{
  let resolve!:(value:unknown)=>void;
  post.mockRejectedValueOnce(Error('Disconnected')).mockImplementationOnce(()=>new Promise(r=>{resolve=r;}));
  render(<ResearchCanadianReference scope="test"/>);fill();fireEvent.click(screen.getByLabelText(review));fireEvent.click(screen.getByLabelText(saveConsent));fireEvent.click(button());
  await screen.findByRole('alert');fireEvent.click(button());expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
  fireEvent.change(screen.getByLabelText('Source title'),{target:{value:'Newer unsaved citation'}});
  await act(async()=>resolve({data:{id:'saved'},error:null}));
  expect(screen.getByRole('status').textContent).toContain('Current edits remain unsaved');
  const registrations=guard.mock.calls.filter(([key])=>key==='canadian-reference:test');
  expect(registrations.at(-1)?.[1].dirty()).toBe(true);
});
it('review inbox labels manually entered citations and never offers a PubMed recheck for them',()=>{
  const canadianReference={kind:'canada-ca-manual' as const,url,title:'Synthetic source',sourceRevision:'Not stated',sourceDate:'',accessedOn:'2026-01-01',locator:'Synthetic section',applicability:'Needs review',assessment:'No conclusion'};
  render(<ResearchReviewCard item={{id:'synthetic',hash:'a'.repeat(64),family_id:'family',version:1,kind:'evidence',name:'Saved Canadian reference',approved:false,withdrawn:false,usable:false,is_owner:true,practice_id:null,
    content:{body:canadianReferenceText(canadianReference),sourceUrl:url,revision:canadianReferenceRevision,province:'Ontario',owner:'Synthetic reviewer',publishedOn:'2026-01-01',reviewBy:'2026-11-29',approvalReference:'',noPatientData:true,permissionConfirmed:true,steps:[],requiredSources:[],canadianReference}}} onLearn={vi.fn()}/>);
  fireEvent.click(screen.getByText(/Saved Canadian reference/,{selector:'summary'}));
  expect(screen.queryByRole('button',{name:'Recheck saved PubMed sources'})).toBeNull();
  expect(screen.getByText(/No automated source check is available/)).toBeTruthy();
  expect(screen.getByRole('link',{name:'Open original Canadian source'}).getAttribute('href')).toBe(url);
  expect(post).not.toHaveBeenCalled();
});
it('preserves exact source provenance when revising library review metadata',async()=>{
  const canadianReference={kind:'canada-ca-manual' as const,url,title:'Synthetic source',sourceRevision:'Not stated',sourceDate:'',accessedOn:'2026-01-01',locator:'Synthetic section',applicability:'Needs review',assessment:'No conclusion'};
  const content={body:canadianReferenceText(canadianReference),sourceUrl:url,revision:canadianReferenceRevision,province:'Ontario',owner:'Synthetic reviewer',publishedOn:'2026-01-01',reviewBy:'2026-11-29',approvalReference:'',noPatientData:true,permissionConfirmed:true,steps:[],requiredSources:[],canadianReference};
  post.mockResolvedValue({data:{items:[{id:'synthetic',hash:'a'.repeat(64),family_id:'family',version:1,kind:'evidence',name:'Saved Canadian reference',approved:false,withdrawn:false,usable:false,is_owner:true,practice_id:null,content}],practices:[],nextCursor:null},error:null});
  render(<WorkbenchLibrary initialKind="evidence"/>);
  fireEvent.click(screen.getByRole('button',{name:'Search'}));
  fireEvent.click(await screen.findByText(/Saved Canadian reference/,{selector:'summary'}));
  fireEvent.click(screen.getByRole('button',{name:'Revise as new version'}));
  for(const label of ['Revision','Source URL','Permitted source text or instructions'])expect((screen.getByLabelText(label) as HTMLInputElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Review by'),{target:{value:'2027-01-01'}});
  fireEvent.click(screen.getByLabelText('I checked content permissions, dates, visibility and absence of patient information.'));
  fireEvent.click(screen.getByRole('button',{name:'Save library version'}));
  await screen.findByRole('button',{name:'New library version'});
  const saved=post.mock.calls.find(([path])=>path.endsWith('/workbench-library/save'))?.[1];
  expect(saved).toMatchObject({familyId:'family',previousVersion:1,approved:false,practiceId:null,content:{...content,reviewBy:'2027-01-01'}});
});
