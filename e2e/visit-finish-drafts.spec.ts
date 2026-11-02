import {randomUUID} from 'node:crypto';
import {test,expect,API_URL,openApp,PATIENTS,listName,apiSession} from './fixtures';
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
  await page.getByRole('button',{name:'Clinical Notes',exact:true}).first().click();await page.getByText(s.title,{exact:true}).first().click();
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
test('documents started from this note are listed without their text and are not sent',async({alicePage:page})=>{
  await page.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));
  const s=await seed(page,true);
  const marker=randomUUID();
  const privateBody=`PRIVATE-LETTER-${marker}`;
  const linkedTitle=`Linked referral ${marker}`;
  const savedTitle=`Saved referral ${marker}`;
  const otherTitle=`Other visit ${marker}`;
  const draftId=randomUUID();
  const otherId=randomUUID();
  const letterId=randomUUID();
  const linked=await s.http.post(`${API_URL}/clinical/letters/draft-save`,{headers:s.headers,data:{
    id:draftId,patientId:s.patient,expectedVersion:0,mutationId:randomUUID(),kind:'referral_letter',
    title:linkedTitle,text:privateBody,fileName:'letter.txt',documentLanguage:'en',recipient:'Dr. Synthetic',
    sourceNoteId:s.note,fields:{reason:privateBody,specialty:'Cardiology',urgency:'routine'},
  }});
  expect(linked.ok(),await linked.text()).toBeTruthy();
  const other=await s.http.post(`${API_URL}/clinical/letters/draft-save`,{headers:s.headers,data:{
    id:otherId,patientId:s.patient,expectedVersion:0,mutationId:randomUUID(),kind:'referral_letter',
    title:otherTitle,text:`UNLINKED-${marker}`,fileName:'letter.txt',documentLanguage:'en',recipient:'',
    fields:{reason:'Other visit',specialty:'Cardiology',urgency:'routine'},
  }});
  expect(other.ok(),await other.text()).toBeTruthy();
  const saved=await s.http.post(`${API_URL}/clinical/letters/save`,{headers:s.headers,data:{
    id:letterId,patientId:s.patient,kind:'referral_letter',title:savedTitle,text:`SAVED-${privateBody}`,
    fileName:'saved.txt',recipient:'Dr. Synthetic',sourceNoteId:s.note,
    fields:{reason:privateBody,specialty:'Cardiology',urgency:'routine'},
  }});
  expect(saved.ok(),await saved.text()).toBeTruthy();
  const started=await s.http.post(`${API_URL}/clinical/letters/start-referral`,{headers:s.headers,data:{
    patientId:s.patient,letterId,idempotencyKey:randomUUID(),
  }});
  expect(started.ok(),await started.text()).toBeTruthy();
  await openApp(page);
  await page.getByRole('button',{name:'Clinical Notes',exact:true}).first().click();
  await page.getByText(s.title,{exact:true}).first().click();
  const fromNote=page.getByRole('region',{name:'Documents from this note'});
  await expect(fromNote.getByText(linkedTitle,{exact:false})).toBeVisible();
  const guide=page.getByRole('region',{name:'Finish this visit',exact:true});
  await expect(guide.getByRole('region',{name:'Documents from this note'})).toHaveCount(0);
  await expect(fromNote.getByText(savedTitle,{exact:false})).toBeVisible();
  await expect(fromNote.getByText('Not sent',{exact:false})).toBeVisible();
  await expect(fromNote.getByText(otherTitle,{exact:false})).toHaveCount(0);
  await expect(fromNote.getByText(privateBody,{exact:false})).toHaveCount(0);
  await expect(fromNote.getByText(s.choice,{exact:false})).toHaveCount(0);
  await fromNote.getByRole('button',{name:'Open draft',exact:true}).click();
  await expect(page.getByLabel('Letter text')).toHaveValue(new RegExp(privateBody),{timeout:15_000});
  const api=await apiSession(page);
  expect(await api.rows<{sent_at:string|null}>(`referrals?select=sent_at&chart_letter_id=eq.${letterId}`)).toEqual([{sent_at:null}]);
});
async function decisionEditor(page:Page,s:Awaited<ReturnType<typeof seed>>){
  await openApp(page);await page.getByRole('button',{name:'Patients',exact:true}).first().click();await page.getByText(listName(PATIENTS.alice[0]),{exact:true}).first().click();await page.getByRole('tab',{name:'Clinical workflows',exact:true}).click();await page.getByRole('button',{name:'Clinical decision memory',exact:true}).click();await page.getByRole('button',{name:'New workspace',exact:true}).click();
  const editor=page.getByRole('article',{name:'Clinical decision memory',exact:true});await editor.getByLabel('Workspace title',{exact:true}).fill(s.title);await editor.getByLabel('Workspace follow-up date',{exact:true}).fill('2099-01-01');
  await editor.getByLabel('Search record names',{exact:true}).fill(s.title);await editor.getByRole('button',{name:'Search',exact:true}).click();await editor.getByRole('listitem').filter({hasText:s.title}).getByRole('button',{name:'Open source',exact:true}).click();await editor.getByRole('checkbox',{name:/I opened this record/}).check();await editor.getByRole('button',{name:'Link or refresh reviewed source',exact:true}).click();
  await editor.getByText('Source-linked draft suggestions',{exact:true}).click();
  return {editor,drafts:editor.locator('details').filter({hasText:'Source-linked draft suggestions'})};
}

test('shipped care drafts stay disabled while manual decision documentation remains usable',async({alicePage:page})=>{
  await page.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));const s=await seed(page,true);
  const boundary=await (await s.http.get(`${API_URL}/ai/boundary`,{headers:s.headers})).json();expect(boundary.careDraftsEnabled).toBe(false);
  const refused=await s.http.post(`${API_URL}/clinical/connected/care-drafts/generate`,{headers:s.headers,data:{}});
  expect(refused.status()).toBe(503);
  expect((await refused.json()).error).toBe('Draft suggestions are disabled pending clinic validation. Manual review remains available.');
  const requests:string[]=[];page.on('request',r=>{if(r.url().includes('/care-drafts/'))requests.push(r.url());});
  const {editor,drafts}=await decisionEditor(page,s);
  await drafts.getByRole('combobox',{name:'Choose a linked source'}).selectOption(s.note);
  await drafts.getByRole('checkbox').check();
  await expect(drafts.getByText('Draft suggestions are disabled pending clinic validation. Manual review remains available.',{exact:true})).toBeVisible();
  await expect(drafts.getByRole('button',{name:'Suggest draft passages'})).toBeDisabled();
  for(const [label,value] of [['Decision made',s.choice],['Why this decision was made','Manually entered synthetic reason.'],['Alternatives discussed','Not discussed.'],['Patient preference as recorded','Not recorded.'],['When to revisit this decision','At the next synthetic appointment.']])await editor.getByRole('textbox',{name:label,exact:true}).fill(value);
  await editor.getByRole('checkbox',{name:/I verified the patient, source links/}).check();await editor.getByRole('button',{name:'Save reviewed workspace',exact:true}).click();
  await expect(editor.getByText('Workspace saved. No prescription, order, referral or message was sent.',{exact:true})).toBeVisible();
  expect(requests).toEqual([]);
});

test('selected signed source becomes an unsaved decision suggestion with no invented reason',{tag:'@care-drafts-enabled'},async({alicePage:page})=>{
  await page.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));const s=await seed(page,true);
  const boundary=await (await s.http.get(`${API_URL}/ai/boundary`,{headers:s.headers})).json() as {consentKind:string;consentNoticeVersion:string;careDraftsEnabled:boolean;acknowledged:boolean};expect(boundary.careDraftsEnabled).toBe(true);expect(boundary.acknowledged).toBe(true);
  const consent=await s.http.post(`${API_URL}/patients/${s.patient}/ai-consent`,{headers:s.headers,data:{action:'granted',expectedKind:boundary.consentKind,expectedNoticeVersion:boundary.consentNoticeVersion}});expect(consent.ok(),await consent.text()).toBeTruthy();
  const {editor,drafts}=await decisionEditor(page,s);
  await drafts.getByRole('combobox',{name:'Choose a linked source'}).selectOption(s.note);const generate=drafts.getByRole('button',{name:'Suggest draft passages'});await expect(generate).toBeDisabled();await drafts.getByRole('checkbox').check();await generate.click();
  await expect(drafts.getByText(s.choice,{exact:true})).toBeVisible();await expect(editor.getByRole('textbox',{name:'Decision made',exact:true})).toHaveValue('');await drafts.screenshot({path:'test-results/care-draft-review.png'});
  await drafts.getByRole('button',{name:'Use as unsaved draft'}).click();await expect(editor.getByRole('textbox',{name:'Decision made',exact:true})).toHaveValue(s.choice);await expect(editor.getByRole('textbox',{name:'Why this decision was made',exact:true})).toHaveValue('');
  await expect(editor.getByRole('button',{name:'Save reviewed workspace',exact:true})).toBeDisabled();
  for(const [label,value] of [['Why this decision was made','Clinician entered the actual reason in this rehearsal.'],['Alternatives discussed','Not discussed in this synthetic visit.'],['Patient preference as recorded','Not recorded in this synthetic visit.'],['When to revisit this decision','At the next synthetic appointment.']])await editor.getByRole('textbox',{name:label,exact:true}).fill(value);
  await editor.getByRole('checkbox',{name:/I verified the patient, source links/}).check();await editor.getByRole('button',{name:'Save reviewed workspace',exact:true}).click();await expect(editor.getByText('Workspace saved. No prescription, order, referral or message was sent.',{exact:true})).toBeVisible();
});
