import {randomUUID} from 'node:crypto';
import {test,expect,API_URL,openApp,PATIENTS} from './fixtures';
import type {Page} from '@playwright/test';

test.beforeAll(()=>{if(!['localhost','127.0.0.1'].includes(new URL(API_URL).hostname))throw new Error('Synthetic localhost API only.');});
async function seed(page:Page){
  const http=page.context().request,session=await (await http.post(`${API_URL}/auth/refresh`)).json() as {accessToken:string;user:{id:string}},headers={Authorization:`Bearer ${session.accessToken}`};
  const patients=await (await http.get(`${API_URL}/data/patients?select=id&last_name=eq.${PATIENTS.bob[0].last}`,{headers})).json() as {id:string}[];const patientId=patients[0]!.id;
  const marker=randomUUID(),priorTitle=`Prior encounter ${marker}`,title=`Current encounter ${marker}`;
  for(const [chief_complaint,notes,status] of [[priorTitle,'Historical exam only.','approved'],[title,'Corrected wording in the current saved source.','soap_pending']]){
    const result=await http.post(`${API_URL}/data/patient_notes`,{headers,data:{physician_id:session.user.id,patient_id:patientId,patient_name:'Synthetic encounter',chief_complaint,notes,status}});expect(result.ok(),await result.text()).toBeTruthy();
  }
  const rows=await (await http.get(`${API_URL}/data/patient_notes?select=id&chief_complaint=eq.${encodeURIComponent(title)}`,{headers})).json() as {id:string}[];const noteId=rows[0]!.id;
  const draft=await http.post(`${API_URL}/clinical/letters/draft-save`,{headers,data:{id:randomUUID(),patientId,sourceNoteId:noteId,kind:'referral_letter',expectedVersion:0,mutationId:randomUUID(),text:'Letter with original wording.',title:'Synthetic draft',fields:{},applySignature:false}});expect(draft.ok(),await draft.text()).toBeTruthy();
  return {title,priorTitle,noteId,patientId,http,headers};
}
// The workbench and PDF scenarios share Alice's 30 connected actions per
// minute. Exercise this sequence with Bob and his own chart instead.
test('saved encounter agenda, linked task, individual correction and follow-up insertion work together',async({bobPage:page})=>{
  const s=await seed(page);await page.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));await openApp(page);
  await page.getByRole('button',{name:'Clinical Notes',exact:true}).first().click();await page.getByText(s.title,{exact:true}).first().click();
  const desk=page.getByRole('region',{name:'Encounter follow-through'});await desk.getByRole('button',{name:'Open encounter preparation'}).click();
  await desk.getByLabel('New agenda concern').fill('Synthetic pending concern');await desk.getByRole('button',{name:'Add concern'}).click();
  await desk.getByLabel('Concern status').selectOption('follow-up');await desk.getByLabel('Outcome, deferral reason or next step').fill('Clinician-authored next step.');
  await desk.getByRole('checkbox',{name:/I confirmed this patient/}).check();await desk.getByRole('button',{name:'Save encounter preparation'}).click();await expect(desk.getByRole('status')).toContainText('saved on the server');
  await desk.getByRole('button',{name:'Prepare follow-up task'}).click();await desk.getByLabel('Clinician-selected due date').fill('2099-01-01');
  await desk.getByRole('checkbox',{name:/I reviewed the patient, instructions and date/}).check();await desk.getByRole('button',{name:'Create pending task'}).click();await expect(desk.getByRole('status')).toContainText('One pending task created');
  await desk.locator('summary').filter({hasText:'Correct related drafts'}).click();await desk.getByLabel('Original wording',{exact:true}).fill('original wording');await desk.getByLabel('Corrected wording already saved in the source').fill('Corrected wording');await desk.getByLabel('Correction reason').fill('Synthetic clinician correction');
  await desk.getByRole('button',{name:'Preview related draft changes'}).click();await desk.getByRole('checkbox',{name:/I checked this exact replacement/}).check();await desk.getByRole('button',{name:'Apply to this unsigned draft'}).click();await expect(desk.getByText(/One unsigned draft updated/)).toBeVisible();
  await desk.locator('summary').filter({hasText:'Encounter completion board'}).click();await desk.getByRole('button',{name:'Refresh linked visit work'}).click();await expect(desk.getByText(/Linked task: Synthetic pending concern · pending/)).toBeVisible();
  await expect(desk.getByText(/Correction reviewed against current source/)).toBeVisible();
  await desk.locator('summary').filter({hasText:'Follow-up visit mode'}).click();await desk.getByRole('button',{name:'Choose an earlier signed note'}).click();await desk.getByRole('button',{name:new RegExp(s.priorTitle)}).click();
  await desk.getByLabel('What happened since',{exact:true}).fill('Current patient report');await desk.getByLabel('Today’s findings',{exact:true}).fill('Current clinician findings');await desk.getByLabel('Next steps',{exact:true}).fill('Current next step');
  await desk.getByRole('checkbox',{name:/I confirmed this patient/}).check();await desk.getByRole('button',{name:'Save encounter preparation'}).click();
  await expect(desk.getByRole('status').filter({hasText:'Encounter preparation saved on the server.'})).toBeVisible();
  const [preview]=await Promise.all([
    page.waitForResponse(r=>r.url()===`${API_URL}/clinical/connected/encounter-work/insert-followup`&&r.request().method()==='POST'),
    desk.getByRole('button',{name:'Preview insertion into unsigned note'}).click(),
  ]);
  expect(preview.status()).toBe(200);
  await desk.getByRole('button',{name:'Append reviewed follow-up text'}).click();
  await expect(page.locator('#notes')).toHaveValue(/Current clinician findings/);await expect(page.locator('#notes')).not.toHaveValue(/Historical exam only/);
  await page.locator('#notes').scrollIntoViewIfNeeded();await expect(page.locator('#notes')).toBeInViewport();
  await page.getByRole('button',{name:'New Note',exact:true}).first().click();await expect(page.getByRole('alertdialog',{name:'Unsaved work'})).toBeVisible();await page.getByRole('button',{name:'Stay',exact:true}).click();
  await expect(page.locator('#notes')).toHaveValue(/Current clinician findings/);
  const board=await (await s.http.post(`${API_URL}/clinical/connected/encounter-work/board`,{headers:s.headers,data:{patientId:s.patientId,noteId:s.noteId}})).json() as {signed:boolean};expect(board.signed).toBe(false);
  expect(await desk.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);await page.screenshot({path:'test-results/encounter-followthrough.png'});
});
