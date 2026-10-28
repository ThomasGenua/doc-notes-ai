import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {createServer,type Server} from 'node:http';
import {test,expect,API_URL,openApp,PATIENTS,listName} from './fixtures';
const {Client}=createRequire(new URL('../server/package.json',import.meta.url))('pg') as typeof import('../server/node_modules/pg');
let storage:Server;
// Only original-object identity is simulated. The UI, API, authorization,
// review records, tasks and PDF renderer use their real implementations.
test.beforeAll(async()=>{
  if(process.env.S3_ENDPOINT!=='http://127.0.0.1:19009')throw new Error('Use the dedicated synthetic identity endpoint on port 19009.');
  storage=createServer((_req,res)=>{res.writeHead(200,{ETag:'"clinic-actions-e2e"','Content-Length':100});res.end();});
  await new Promise<void>(resolve=>storage.listen(19009,'127.0.0.1',resolve));
});
test.afterAll(async()=>{if(storage)await new Promise<void>(resolve=>storage.close(()=>resolve()));});

test('clinician reviews a referral exception and imports a versioned clinic worksheet',{tag:'@own-storage'},async({alicePage:page})=>{
  test.setTimeout(180000);page.setDefaultTimeout(15000);
  await page.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));
  const http=page.context().request,auth=await http.post(`${API_URL}/auth/refresh`),session=await auth.json() as {accessToken:string;user:{id:string}};
  const headers={Authorization:`Bearer ${session.accessToken}`};
  const patients=await http.get(`${API_URL}/data/patients?select=id&last_name=eq.${PATIENTS.alice[0].last}`,{headers}),patient=(await patients.json() as Array<{id:string}>)[0]!.id;
  const title=`Synthetic referral exception ${randomUUID()}`;
  const created=await http.post(`${API_URL}/data/referrals`,{headers:{...headers,Prefer:'return=representation'},data:{physician_id:session.user.id,patient_id:patient,patient_name:'Synthetic',referring_provider:'Synthetic clinician',specialist_name:title,specialty:'Synthetic',reason:'Missing supporting report',urgency:'routine',status:'pending'}});
  expect(created.ok()).toBeTruthy();const referral=(await created.json() as Array<{id:string}>)[0]!.id;
  const read=await http.post(`${API_URL}/clinical/connected/referral-exceptions/read`,{headers,data:{patientId:patient,referralId:referral}});
  const detail=await read.json() as {referral:{stamp:string}};
  const seeded=await http.post(`${API_URL}/clinical/connected/referral-exceptions/save`,{headers,data:{patientId:patient,referralId:referral,version:0,sourceStamp:detail.referral.stamp,mutationId:randomUUID(),reason:'missing_information',nextAction:'Obtain original supporting report.',dueDate:'1900-01-01',confirmed:true}});expect(seeded.ok()).toBeTruthy();
  await openApp(page);const inbox=page.getByText('Clinic action inbox',{exact:true});await inbox.click();await inbox.locator('xpath=ancestor::details[1]').getByRole('combobox',{name:'Work type',exact:true}).selectOption('referral');await page.getByRole('button',{name:'Refresh clinic inbox',exact:true}).click();
  await page.getByRole('heading',{name:title,exact:true}).locator('..').getByRole('button',{name:'Open action',exact:true}).click();
  const panel=page.getByRole('region',{name:'Referral exceptions',exact:true});
  await panel.getByLabel('Next action or resolution',{exact:true}).fill('Reviewed with recipient. Obtain the missing report by the agreed date.');
  await panel.getByLabel('Action due date',{exact:true}).fill('2026-10-20');
  await expect(panel.getByRole('button',{name:'Save referral exception',exact:true})).toBeDisabled();
  await panel.getByRole('checkbox').check();await panel.getByRole('button',{name:'Save referral exception',exact:true}).click();
  await expect(panel.getByRole('checkbox')).not.toBeChecked();
  const persisted=await http.post(`${API_URL}/clinical/connected/referral-exceptions/read`,{headers,data:{patientId:patient,referralId:referral}});
  expect((await persisted.json() as {item:{version:number}}).item.version).toBe(2);
  await page.getByRole('button',{name:'Patients',exact:true}).first().click();await page.getByText(listName(PATIENTS.alice[0]),{exact:true}).first().click();
  await page.getByRole('tab',{name:'Clinical workflows',exact:true}).click();await page.getByRole('button',{name:'Original PDF forms',exact:true}).click();
  await page.getByText('Ready-to-use clinic form packs',{exact:true}).click();await page.getByRole('button',{name:'Browse clinic form packs',exact:true}).click();
  const pack=page.getByRole('heading',{name:/Work and functional abilities/}).locator('..');
  await expect(pack.getByRole('button',{name:'Import clinic form pack',exact:true})).toBeDisabled();await pack.getByRole('checkbox').check();await pack.getByRole('button',{name:'Import clinic form pack',exact:true}).click();
  await expect(page.getByText('Clinic worksheet imported. Choose it from saved templates to start.',{exact:true})).toBeVisible();
  await page.getByRole('combobox',{name:/^Saved template/}).selectOption({label:'Clinic worksheet: Work and functional abilities · v1'});
  await expect(page.getByRole('region',{name:'Clinic worksheet: Work and functional abilities · v1',exact:true})).toBeVisible();
});

test('document action draft survives reload and creates only explicitly approved follow-up work',{tag:'@own-storage'},async({alicePage:page,bobPage})=>{
  test.setTimeout(180000);page.setDefaultTimeout(15000);await page.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));
  const http=page.context().request,auth=await http.post(`${API_URL}/auth/refresh`),session=await auth.json() as {accessToken:string;user:{id:string}};
  const headers={Authorization:`Bearer ${session.accessToken}`};
  const patients=await http.get(`${API_URL}/data/patients?select=id&last_name=eq.${PATIENTS.alice[0].last}`,{headers}),patient=(await patients.json() as Array<{id:string}>)[0]!.id;
  const documentId=randomUUID(),name=`Synthetic-action-document-${documentId}.pdf`,quote='Arrange follow-up to discuss this specialist report with the patient.';
  const url=new URL(process.env.DATABASE_ADMIN_URL!);if(!['127.0.0.1','localhost'].includes(url.hostname))throw new Error('Synthetic fixture requires localhost database.');
  const database=new Client({connectionString:url.href});await database.connect();
  try{
    await database.query('BEGIN');
    await database.query("INSERT INTO public.patient_documents(id,physician_id,patient_id,patient_name,file_name,file_path,file_type,file_size) VALUES($1,$2,$3,'Synthetic',$4,$5,'application/pdf',100)",[documentId,session.user.id,patient,name,`${session.user.id}/${documentId}.pdf`]);
    await database.query("SET LOCAL app.document_text_write='on'");
    await database.query(`INSERT INTO public.document_text_reviews(document_id,physician_id,patient_id,source_path,source_etag,language,state,pages,reviewed_at) VALUES($1,$2,$3,$4,'"clinic-actions-e2e"','en','approved',$5::jsonb,now())`,[documentId,session.user.id,patient,`${session.user.id}/${documentId}.pdf`,JSON.stringify([{page:1,method:'embedded',text:quote,reviewedText:quote,included:true,reviewed:true}])]);
    await database.query('COMMIT');
  }finally{await database.end();}
  const open=async()=>{await openApp(page);await page.getByRole('button',{name:'End of Day',exact:true}).first().click();await page.locator('summary').filter({hasText:/^Document review inbox$/}).click();await page.getByRole('button',{name:new RegExp(name.replaceAll('.','\\.'))}).click();};
  await open();const panel=page.getByRole('region',{name:'Document action review',exact:true});
  await panel.getByRole('button',{name:'Add clinician-entered action',exact:true}).click();
  await panel.getByLabel('Title',{exact:true}).fill('Synthetic source-backed follow-up');await panel.getByLabel('Clinician-reviewed wording',{exact:true}).fill('Arrange the documented follow-up with the patient.');await panel.getByLabel('Exact supporting passage from the reviewed document',{exact:true}).fill(quote);
  await panel.getByRole('button',{name:'Save action draft',exact:true}).click();await expect(panel.getByText('Document action draft saved.',{exact:true})).toBeVisible();
  await page.reload();await open();await expect(panel.getByLabel('Title',{exact:true})).toHaveValue('Synthetic source-backed follow-up');
  await expect(panel.getByRole('button',{name:'Record reviewed actions',exact:true})).toBeDisabled();await panel.getByRole('combobox',{name:/^Review decision/}).selectOption('approve');
  await panel.getByRole('checkbox',{name:/I checked the original document identifiers/}).check();await panel.getByRole('checkbox',{name:/I reviewed every decision/}).check();
  await panel.getByRole('button',{name:'Record reviewed actions',exact:true}).click();await expect(panel.getByText('Review recorded. Approved tasks were created; message drafts remain unsent.',{exact:true})).toBeVisible();
  const taskResponse=await http.get(`${API_URL}/data/tasks?select=id,title,status&patient_id=eq.${patient}&title=eq.Synthetic%20source-backed%20follow-up`,{headers});
  const tasks=await taskResponse.json() as Array<{status:string}>;expect(tasks.length).toBeGreaterThan(0);expect(tasks.every(task=>task.status==='pending')).toBe(true);
  const bobAuth=await bobPage.context().request.post(`${API_URL}/auth/refresh`),bob=await bobAuth.json() as {accessToken:string};
  const denied=await bobPage.context().request.post(`${API_URL}/clinical/connected/document-actions/prepare`,{headers:{Authorization:`Bearer ${bob.accessToken}`},data:{patientId:patient,documentId}});expect(denied.status()).toBe(404);
});
