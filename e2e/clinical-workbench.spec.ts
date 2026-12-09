import {randomUUID} from 'node:crypto';
import {test,expect,API_URL,openApp,PATIENTS,listName} from './fixtures';
import type {Page} from '@playwright/test';
test.beforeAll(()=>{if(!['localhost','127.0.0.1'].includes(new URL(API_URL).hostname))throw new Error('Synthetic localhost API only.');});
async function seed(page:Page,noteBody?:string){
  const http=page.context().request,session=await (await http.post(`${API_URL}/auth/refresh`)).json() as {accessToken:string;user:{id:string}},headers={Authorization:`Bearer ${session.accessToken}`};
  const patient=(await (await http.get(`${API_URL}/data/patients?select=id&last_name=eq.${PATIENTS.alice[0].last}`,{headers})).json() as {id:string}[])[0]!.id;
  const marker=`WORKBENCH-${randomUUID()}`,quote=`No procedure was performed for synthetic case ${marker}.`,title=`Synthetic ${marker}`;
  const result=await http.post(`${API_URL}/data/patient_notes`,{headers,data:{physician_id:session.user.id,patient_id:patient,patient_name:'Synthetic fixture',chief_complaint:title,notes:noteBody??quote,status:'approved'}});expect(result.ok(),await result.text()).toBeTruthy();
  return {http,headers,patient,quote,title,marker};
}
async function openWorkbench(page:Page){await page.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));await openApp(page);await page.getByRole('button',{name:'Patients',exact:true}).first().click();await page.getByText(listName(PATIENTS.alice[0]),{exact:true}).first().click();await page.getByRole('tab',{name:'Clinical workflows',exact:true}).click();await page.getByRole('button',{name:'Clinical workbench',exact:true}).click();return page.getByRole('region',{name:'Clinical workbench',exact:true});}
test('doctor builds a sourced table, applies a linked draft, reviews and downloads only an unsigned copy',async({alicePage:page})=>{
  const s=await seed(page),work=await openWorkbench(page);await work.getByRole('button',{name:'New workbench',exact:true}).click();await work.getByLabel('Workspace title',{exact:true}).fill(s.title);
  await work.getByLabel('Search record names',{exact:true}).fill(s.title);await work.getByRole('button',{name:'Search',exact:true}).first().click();await work.locator('div.flex.gap-2.p-1').filter({hasText:s.title}).getByRole('button',{name:'Open source',exact:true}).click();await work.getByRole('checkbox',{name:'I opened this record and checked its relevance to this patient.'}).check();await work.getByRole('button',{name:'Link or refresh reviewed source'}).click();await work.getByRole('button',{name:'Add review row'}).click();
  await work.getByLabel('Documented problem 1',{exact:true}).fill('Synthetic concern');await work.getByLabel('Exact passage 1',{exact:true}).fill(s.quote);
  await work.locator('summary').filter({hasText:'Linked drafts'}).click();await work.getByRole('button',{name:'Add linked draft'}).click();await work.getByLabel('Draft title',{exact:true}).fill('Synthetic linked draft');await work.getByLabel('Clinician-authored draft text',{exact:true}).fill('Clinician-entered preparation only.');await work.getByRole('checkbox',{name:'Link review row 1'}).check();
  await work.getByRole('checkbox',{name:'I verified patient identity, exact source passages and the proposed preparation content.'}).check();await work.getByRole('button',{name:'Save workbench',exact:true}).click();await expect(work.getByText('Workbench saved. No clinical action was sent or filed.',{exact:true})).toBeVisible();
  await expect(work.getByRole('button',{name:'Mark draft reviewed'})).toBeDisabled();page.once('dialog',dialog=>dialog.accept());await work.getByRole('button',{name:'Apply proposed draft'}).click();await expect(work.getByRole('button',{name:'Mark draft reviewed'})).toBeEnabled();page.once('dialog',dialog=>dialog.accept());await work.getByRole('button',{name:'Mark draft reviewed'}).click();await expect(work.getByText('Draft reviewed, still unsigned')).toBeVisible();
  const download=page.waitForEvent('download');await work.getByRole('button',{name:'Download unsigned draft'}).click();expect((await download).suggestedFilename()).toBe('unsigned-workbench-draft.txt');
  expect(await work.evaluate(element=>element.scrollWidth<=element.clientWidth+1)).toBe(true);
  await page.screenshot({path:'test-results/clinical-workbench.png'});
  await work.getByLabel('Documented response 1',{exact:true}).fill('New clinician-entered response');await expect(work.getByRole('button',{name:'Download unsigned draft'})).toBeDisabled();await work.getByRole('checkbox',{name:'I verified patient identity, exact source passages and the proposed preparation content.'}).check();await work.getByRole('button',{name:'Save workbench',exact:true}).click();await expect(work.getByRole('button',{name:'Download unsigned draft'})).toBeDisabled();
  const records=await (await s.http.get(`${API_URL}/data/patient_notes?select=notes&chief_complaint=eq.${encodeURIComponent(s.title)}`,{headers:s.headers})).json() as {notes:string}[];expect(records[0]!.notes).toBe(s.quote);
  page.once('dialog',dialog=>dialog.accept());await work.getByRole('button',{name:'Apply proposed draft'}).click();await expect(work.getByRole('button',{name:'Mark draft reviewed'})).toBeEnabled();page.once('dialog',dialog=>dialog.accept());await work.getByRole('button',{name:'Mark draft reviewed'}).click();
  await work.getByRole('button',{name:'Open in unsigned editor'}).click();await expect(page.getByRole('heading',{name:'New Patient Note',exact:true})).toBeVisible();
  const importer=page.getByRole('region',{name:'Import reviewed workbench draft'});await importer.getByRole('button',{name:'Preview current draft'}).click();await expect(importer.locator('pre')).toContainText(s.quote);await importer.getByRole('checkbox').check();await importer.getByRole('button',{name:'Insert into blank editor'}).click();await expect(importer.getByRole('status')).toHaveText('Added to unsaved draft — review before saving');
  expect(await page.locator('textarea').evaluateAll((elements,quote)=>elements.some(e=>(e as HTMLTextAreaElement).value.includes(quote)),s.quote)).toBe(true);
  await page.getByRole('button',{name:'New Note',exact:true}).first().click();await expect(page.getByRole('alertdialog',{name:'Unsaved work'})).toBeVisible();await page.getByRole('button',{name:'Stay',exact:true}).click();
  await expect(importer.getByRole('status')).toHaveText('Added to unsaved draft — review before saving');expect(await page.locator('textarea').evaluateAll((elements,quote)=>elements.some(e=>(e as HTMLTextAreaElement).value.includes(quote)),s.quote)).toBe(true);
});
test('clinic library approval and selected sharing remain explicit',async({alicePage:page})=>{
  const s=await seed(page),work=await openWorkbench(page);await work.getByRole('button',{name:'New workbench',exact:true}).click();await expect(work.getByLabel('Workspace title',{exact:true})).toBeVisible();
  const library=work.getByRole('region',{name:'Clinic knowledge library',exact:true});
  await library.getByRole('button',{name:'New library version'}).click();
  await library.getByLabel('Geographic scope', {exact:true}).fill('Ontario');
  await library.getByLabel('Name',{exact:true}).fill(`Synthetic guide ${s.marker}`);await library.getByLabel('Content owner',{exact:true}).fill('Synthetic clinic');await library.getByLabel('Revision',{exact:true}).fill('v1');await library.getByLabel('Source URL',{exact:true}).fill('https://example.test/synthetic-guide');await library.getByLabel('Publication date',{exact:true}).fill('2026-01-01');await library.getByLabel('Review by',{exact:true}).fill('2099-01-01');await library.getByLabel('Clinic approval reference',{exact:true}).fill('Synthetic rehearsal only');await library.getByLabel('Permitted source text or instructions',{exact:true}).fill('Synthetic administrative preparation instructions.');await library.getByRole('checkbox',{name:'Clinic approval recorded for this exact version'}).check();await library.getByRole('checkbox',{name:'I checked content permissions, dates, visibility and absence of patient information.'}).check();await library.getByRole('button',{name:'Save library version'}).click();
  const item=library.locator('details').filter({hasText:`Synthetic guide ${s.marker}`});await item.locator('summary').click();await item.getByRole('button',{name:'Link this library version'}).click();
  await work.locator('summary').filter({hasText:/^Evidence brief$/}).click();await expect(work.getByText('External evidence is not patient-chart fact. Use permitted, clinic-approved sources and record uncertainty; this is not a treatment recommendation.')).toBeVisible();
  await work.locator('summary').filter({hasText:/^Consultation packet$/}).click();await expect(work.getByRole('button',{name:'Share selected packet'})).toBeDisabled();
  expect((await s.http.post(`${API_URL}/clinical/connected/workbench-consults/list`,{headers:s.headers,data:{}})).ok()).toBeTruthy();
});

for(const kind of ['referral','instructions'] as const)test(`reviewed workbench ${kind} opens the existing unsigned editor`,async({alicePage:page})=>{
  const s=await seed(page);
  async function action(path:string,data:unknown){const response=await s.http.post(`${API_URL}/clinical/connected/${path}`,{headers:s.headers,data});expect(response.ok(),await response.text()).toBeTruthy();return response.json();}
  const context=await action('care-cases/context',{patientId:s.patient,query:s.title});const source=(await action('care-cases/source',{patientId:s.patient,id:context.items[0].id,kind:'note'})).source;
  const id=randomUUID(),documentId=randomUUID(),rowId=randomUUID(),scope={id,patientId:s.patient,patientIdentityHash:context.patientIdentityHash,confirmed:true};
  const payload={sources:[{id:source.id,kind:source.kind,hash:source.hash}],library:[],rows:[{id:rowId,sourceId:source.id,quote:s.quote,date:null,problem:'Synthetic concern',treatment:'',response:'',recommendation:'',question:'',conflict:false}],documents:[{id:documentId,kind,title:'Synthetic unsigned draft',body:'Synthetic clinician text.',rowIds:[rowId]}],brief:{question:'',entries:[],disagreements:'',limitations:''},recipeId:null,questions:[]};
  let version=(await action('workbench/save',{...scope,title:s.title,version:0,mutationId:randomUUID(),payload})).version;
  const candidate=(await action('workbench/read',{id,patientId:s.patient})).candidates[documentId];
  for(const operation of ['apply','approve'])version=(await action('workbench/'+operation,{...scope,version,mutationId:randomUUID(),documentId,candidateHash:candidate.hash})).version;
  const work=await openWorkbench(page);await work.getByRole('button',{name:'Load workbenches'}).click();await work.getByRole('button',{name:`${s.title} · v${version}`,exact:true}).click();await work.locator('summary').filter({hasText:/^Linked drafts$/}).click();await work.getByRole('button',{name:'Open in unsigned editor'}).click();
  const importer=page.getByRole('region',{name:'Import reviewed workbench draft'});await importer.getByRole('button',{name:'Preview current draft'}).click();await expect(importer.locator('pre')).toContainText(s.quote);await importer.getByRole('checkbox').check();await importer.getByRole('button',{name:'Insert into blank editor'}).click();await expect(importer.getByRole('status')).toHaveText('Added to unsaved draft — review before saving');
  if(kind==='instructions')await expect(page.locator('#instr-source')).toHaveValue(new RegExp(s.marker));else await expect(page.getByRole('heading',{name:'Referral Letters',exact:true})).toBeVisible();
});

/**
 * Draft values are a convenience, never an input. The scanner copies numbers it
 * found in the clinician's own text into calculator fields, so the Calculate
 * action must stay refused until the clinician ticks that they checked every
 * value and unit — and a result must not appear before then.
 */
test('values suggested from a draft stay unverified and calculation is refused until the clinician confirms them',async({alicePage:page})=>{
  await page.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));
  const s=await seed(page,'Synthetic vitals recorded today. Weight: 80 kg. Height: 170 cm.');
  await openApp(page);
  await page.getByRole('button',{name:'Clinical Notes',exact:true}).first().click();
  await page.getByText(s.title,{exact:true}).first().click();

  const calculators=page.locator('details').filter({has:page.locator('summary').filter({hasText:'Consultation calculators'})});
  await calculators.locator('summary').first().click();
  await calculators.getByRole('button',{name:'Suggest values from draft'}).click();

  // What the scanner found is shown as the exact matched text — no invented
  // value, no silently filled field the clinician cannot see.
  await expect(calculators.getByText('Weight: 80 kg',{exact:true})).toBeVisible();
  await expect(calculators.getByText('Height: 170 cm',{exact:true})).toBeVisible();
  const verified=calculators.getByRole('checkbox',{name:'I verified every suggested value and unit against the patient record.'});
  await expect(verified).toBeVisible();
  await expect(verified).not.toBeChecked();

  const calculate=calculators.getByRole('button',{name:'Calculate',exact:true});
  await expect(calculate).toBeDisabled();
  await expect(calculators.getByRole('status')).toHaveCount(0);

  await verified.check();
  await expect(calculate).toBeEnabled();
  await verified.uncheck();
  await expect(calculate).toBeDisabled();
  await expect(calculators.getByRole('status')).toHaveCount(0);
});
