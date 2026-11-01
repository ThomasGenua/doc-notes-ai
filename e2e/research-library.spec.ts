import {randomUUID} from 'node:crypto';
import {test,expect,API_URL,openApp,PATIENTS} from './fixtures';
import type {Page} from '@playwright/test';

test.beforeAll(()=>{if(!['localhost','127.0.0.1'].includes(new URL(API_URL).hostname))throw Error('Synthetic localhost API only.');});
async function openResearch(page:Page,title:string){
  await openApp(page);await page.getByRole('button',{name:'Clinical Notes',exact:true}).first().click();await page.getByText(title,{exact:true}).click();
  await page.getByText('Research question and appraisal',{exact:true}).click();
}
test('reviewed research survives reload privately without chart writes, full abstracts or automatic approval',async({alicePage:page,bobPage})=>{
  await page.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));
  const http=page.context().request,auth=await (await http.post(`${API_URL}/auth/refresh`)).json() as {accessToken:string;user:{id:string}},headers={Authorization:`Bearer ${auth.accessToken}`};
  const patient=(await (await http.get(`${API_URL}/data/patients?select=id&last_name=eq.${PATIENTS.alice[0].last}`,{headers})).json() as {id:string}[])[0]!.id;
  const title=`Synthetic research ${randomUUID()}`,name=`Appraisal ${randomUUID()}`,chartText='Fictional chart context must not enter research.';
  const note=await http.post(`${API_URL}/data/patient_notes`,{headers,data:{physician_id:auth.user.id,patient_id:patient,patient_name:'Synthetic fixture',chief_complaint:title,notes:chartText,status:'draft'}});expect(note.ok(),await note.text()).toBeTruthy();
  const source={pmid:'123',title:'Synthetic public reference',journal:'Test journal',date:'2025',authors:[],publicationTypes:[],abstract:'Synthetic full abstract must not be persisted.',notices:[],url:'https://pubmed.ncbi.nlm.nih.gov/123/',hash:'a'.repeat(64)};
  const queries:unknown[]=[];let synthesisCalls=0;
  // Only public retrieval is deterministic. Saving/listing use the actual API and restricted database.
  await page.route('**/clinical/connected/research/search',async route=>{queries.push(route.request().postDataJSON());await route.fulfill({json:{sources:[source],total:'1',queryTranslation:'(Adults) AND (Exercise)',retrievedAt:'2026-10-29T12:00:00Z'}});});
  await page.route('**/clinical/connected/research/capabilities',route=>route.fulfill({json:{synthesisEnabled:false,gatewayHost:'disabled'}}));
  await page.route('**/clinical/connected/research/synthesize',async route=>{synthesisCalls++;await route.abort();});
  await openResearch(page,title);
  await page.getByLabel('Population or condition').fill('Adults');await page.getByLabel('Intervention or exposure').fill('Exercise');await page.getByRole('checkbox',{name:/I reviewed this exact query/}).check();
  await page.getByRole('button',{name:'Retrieve PubMed sources'}).click();await expect(page.getByRole('link',{name:source.title})).toBeVisible();
  await page.getByRole('checkbox',{name:'Include this source',exact:true}).check();await page.getByLabel('Canadian and local applicability, conflicts and missing evidence').fill('Synthetic limitation: full text still needs review.');await page.getByLabel('Clinician assessment',{exact:true}).fill('Insufficient to draw a treatment conclusion.');
  await page.getByText('Save private evidence snapshot',{exact:true}).click();
  const save=page.getByRole('button',{name:'Save unapproved private snapshot'});await expect(save).toBeDisabled();
  for(const [label,value] of [['Appraisal name',name],['Content owner','Synthetic reviewer'],['Province','Ontario'],['Appraisal date','2026-10-29'],['Review by','2026-11-29']])await page.getByLabel(label,{exact:true}).fill(value);
  await page.getByRole('checkbox',{name:/I reviewed this exact snapshot, have permission/}).check();await save.click();
  await expect(page.getByText('Saved privately under External evidence. Search the evidence library to reopen it; clinical use is not approved.',{exact:true})).toBeVisible();await expect(save).toBeDisabled();
  expect(queries).toEqual([{query:'(Adults) AND (Exercise)',confirmed:true}]);expect(synthesisCalls).toBe(0);
  const listed=await http.post(`${API_URL}/clinical/connected/workbench-library/list`,{headers,data:{query:name,kind:'evidence'}});expect(listed.ok(),await listed.text()).toBeTruthy();
  const {items}=await listed.json();expect(items).toHaveLength(1);expect(items[0]).toMatchObject({approved:false,practice_id:null,usable:false});expect(items[0].content.body).toContain(source.hash);expect(items[0].content.body).not.toContain(source.abstract);expect(items[0].content.body).not.toContain(chartText);
  const bob=await (await bobPage.context().request.post(`${API_URL}/auth/refresh`)).json() as {accessToken:string};
  const hidden=await bobPage.context().request.post(`${API_URL}/clinical/connected/workbench-library/list`,{headers:{Authorization:`Bearer ${bob.accessToken}`},data:{familyId:items[0].family_id,kind:'evidence'}});expect(hidden.ok(),await hidden.text()).toBeTruthy();expect((await hidden.json()).items).toEqual([]);
  await page.reload();await openResearch(page,title);await page.getByText('Saved evidence library',{exact:true}).click();
  const library=page.getByRole('region',{name:'Clinic knowledge library'});await expect(library.getByLabel('Library category')).toHaveValue('evidence');await library.getByLabel('Search library').fill(name);await library.getByRole('button',{name:'Search',exact:true}).click();
  await library.locator('summary').filter({hasText:name}).click();await expect(library.getByText('Not available for clinical preparation',{exact:true})).toBeVisible();await expect(library.locator('pre')).toContainText('Insufficient to draw a treatment conclusion.');
  await library.screenshot({path:'test-results/saved-research-library.png'});
  await page.setViewportSize({width:390,height:844});expect(await library.evaluate(element=>element.scrollWidth<=element.clientWidth+1)).toBe(true);
  await library.screenshot({path:'test-results/saved-research-library-mobile.png'});
  const unchanged=await http.get(`${API_URL}/data/patient_notes?select=notes&chief_complaint=eq.${encodeURIComponent(title)}`,{headers});expect((await unchanged.json())[0].notes).toBe(chartText);
});
