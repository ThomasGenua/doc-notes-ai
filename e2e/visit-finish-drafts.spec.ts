import {randomUUID} from 'node:crypto';
import {test,expect,API_URL,openApp,PATIENTS,listName} from './fixtures';
import type {Page} from '@playwright/test';
test.beforeAll(()=>{
  if(process.env.AI_GATEWAY_URL!=='http://127.0.0.1:8788/v1/chat/completions'||!['localhost','127.0.0.1'].includes(new URL(API_URL).hostname)||!['localhost','127.0.0.1'].includes(new URL(process.env.DATABASE_URL??'https://invalid').hostname))throw new Error('Use the localhost synthetic database/API and the existing local gateway stub on 8788. No real provider calls are allowed.');
});
async function seed(page:Page,signed:boolean){
  const http=page.context().request,auth=await http.post(`${API_URL}/auth/refresh`),session=await auth.json() as {accessToken:string;user:{id:string}},headers={Authorization:`Bearer ${session.accessToken}`};
  const patient=(await (await http.get(`${API_URL}/data/patients?select=id&last_name=eq.${PATIENTS.alice[0].last}`,{headers})).json() as {id:string}[])[0]!.id;
  const marker=`CASE-DRAFT-${randomUUID().toUpperCase()}`,choice=`We deferred the synthetic option for ${marker}.`,title=`Synthetic finish ${marker}`;
  const saved=await http.post(`${API_URL}/data/patient_notes`,{headers,data:{physician_id:session.user.id,patient_id:patient,patient_name:'Synthetic fixture',chief_complaint:title,notes:`Plan:\n${choice}`,status:signed?'approved':'draft'}});expect(saved.ok(),await saved.text()).toBeTruthy();
  const rows=await (await http.get(`${API_URL}/data/patient_notes?select=id&chief_complaint=eq.${encodeURIComponent(title)}`,{headers})).json() as {id:string}[];
  return {http,headers,patient,note:rows[0]!.id,title,choice};
}
test('visit guide opens existing controls without signing, delivering or completing a draft',async({alicePage:page})=>{
  await page.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));const s=await seed(page,false);await openApp(page);
  await page.getByRole('button',{name:'Patient Notes',exact:true}).first().click();await page.getByText(s.title,{exact:true}).first().click();
  const guide=page.getByRole('region',{name:'Finish this visit',exact:true});await guide.getByRole('button',{name:'Finish this visit',exact:true}).click();
  await expect(guide.getByText('Note still needs signing',{exact:true})).toBeVisible();
  await guide.getByRole('button',{name:'2. Patient instructions',exact:true}).click();await guide.getByRole('button',{name:'Review patient instructions',exact:true}).click();
  await expect(page.getByRole('dialog')).toBeVisible();await page.getByRole('dialog').getByRole('button',{name:'Close',exact:true}).click();
  await guide.getByRole('button',{name:'3. Referral review',exact:true}).click();await expect(guide.getByText('Letters below are chart-wide. Verify the visit, destination and sources; a saved letter is not a sent referral.')).toBeVisible();
  await guide.getByRole('button',{name:'5. Export and filing',exact:true}).click();await expect(guide.getByRole('button',{name:'Open EMR handoff'})).toBeDisabled();
  const state=await (await s.http.get(`${API_URL}/data/patient_notes?select=status,signed_at&id=eq.${s.note}`,{headers:s.headers})).json() as {status:string;signed_at:null}[];expect(state[0]).toMatchObject({status:'draft',signed_at:null});
  await page.locator('#notes').fill(`Plan:\n${s.choice}\nUnsaved synthetic edit.`);await guide.getByRole('button',{name:'2. Patient instructions'}).click();await expect(guide.getByRole('button',{name:'Review patient instructions'})).toBeDisabled();
  await page.locator('#notes').fill(`Plan:\n${s.choice}`);await guide.screenshot({path:'test-results/finish-visit-guide.png'});
});
test('selected signed source becomes an unsaved decision suggestion with no invented reason',async({alicePage:page})=>{
  await page.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));const s=await seed(page,true);
  const boundary=await (await s.http.get(`${API_URL}/ai/boundary`,{headers:s.headers})).json() as {consentKind:string;consentNoticeVersion:string;careDraftsEnabled:boolean};expect(boundary.careDraftsEnabled).toBe(true);
  const consent=await s.http.post(`${API_URL}/patients/${s.patient}/ai-consent`,{headers:s.headers,data:{action:'granted',expectedKind:boundary.consentKind,expectedNoticeVersion:boundary.consentNoticeVersion}});expect(consent.ok(),await consent.text()).toBeTruthy();
  await openApp(page);await page.getByRole('button',{name:'Patients',exact:true}).first().click();await page.getByText(listName(PATIENTS.alice[0]),{exact:true}).first().click();await page.getByRole('tab',{name:'Clinical workflows',exact:true}).click();await page.getByRole('button',{name:'Clinical decision memory',exact:true}).click();await page.getByRole('button',{name:'New workspace',exact:true}).click();
  const editor=page.getByRole('article',{name:'Clinical decision memory',exact:true});await editor.getByLabel('Workspace title',{exact:true}).fill(s.title);await editor.getByLabel('Workspace follow-up date',{exact:true}).fill('2099-01-01');
  await editor.getByLabel('Search record names',{exact:true}).fill(s.title);await editor.getByRole('button',{name:'Search',exact:true}).click();await editor.getByRole('button',{name:'Open source',exact:true}).click();await editor.getByRole('checkbox',{name:/I opened this record/}).check();await editor.getByRole('button',{name:'Link or refresh reviewed source',exact:true}).click();
  await editor.getByText('Source-linked draft suggestions',{exact:true}).click();const drafts=editor.locator('details').filter({hasText:'Source-linked draft suggestions'});
  await drafts.getByRole('combobox',{name:'Choose a linked source'}).selectOption(s.note);const generate=drafts.getByRole('button',{name:'Suggest draft passages'});await expect(generate).toBeDisabled();await drafts.getByRole('checkbox').check();await generate.click();
  await expect(drafts.getByText(s.choice,{exact:true})).toBeVisible();await expect(editor.getByRole('textbox',{name:'Decision made',exact:true})).toHaveValue('');await drafts.screenshot({path:'test-results/care-draft-review.png'});
  await drafts.getByRole('button',{name:'Use as unsaved draft'}).click();await expect(editor.getByRole('textbox',{name:'Decision made',exact:true})).toHaveValue(s.choice);await expect(editor.getByRole('textbox',{name:'Why this decision was made',exact:true})).toHaveValue('');
  await expect(editor.getByRole('button',{name:'Save reviewed workspace',exact:true})).toBeDisabled();
  for(const [label,value] of [['Why this decision was made','Clinician entered the actual reason in this rehearsal.'],['Alternatives discussed','Not discussed in this synthetic visit.'],['Patient preference as recorded','Not recorded in this synthetic visit.'],['When to revisit this decision','At the next synthetic appointment.']])await editor.getByRole('textbox',{name:label,exact:true}).fill(value);
  await editor.getByRole('checkbox',{name:/I verified the patient, source links/}).check();await editor.getByRole('button',{name:'Save reviewed workspace',exact:true}).click();await expect(editor.getByText('Workspace saved. No prescription, order, referral or message was sent.',{exact:true})).toBeVisible();
});
