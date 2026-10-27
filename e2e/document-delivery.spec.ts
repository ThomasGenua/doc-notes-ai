import {createHash,randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {createServer,type Server} from 'node:http';
import type {Page} from '@playwright/test';
import {test,expect,API_URL,openApp,PATIENTS} from './fixtures';
const requireServer=createRequire(new URL('../server/package.json',import.meta.url));
const {Client}=requireServer('pg') as typeof import('../server/node_modules/pg');
const {PDFDocument,StandardFonts}=requireServer('pdf-lib') as typeof import('../server/node_modules/pdf-lib');
const objects=new Map<string,Buffer>();let storage:Server;
const etag=(bytes:Buffer)=>`"${createHash('sha256').update(bytes).digest('hex')}"`;
// Real browser/API/SQL/native rendering; only S3 transport is replaced. These
// fixtures must never use a live database or clinical storage endpoint.
test.beforeAll(async()=>{
  if(process.env.S3_ENDPOINT!=='http://127.0.0.1:19010'||!['localhost','127.0.0.1'].includes(new URL(process.env.DATABASE_ADMIN_URL!).hostname))throw new Error('Use localhost test DB and synthetic storage on 19010.');
  storage=createServer(async(req,res)=>{
    res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Access-Control-Allow-Methods','GET,HEAD,PUT,OPTIONS');res.setHeader('Access-Control-Allow-Headers','*');res.setHeader('Access-Control-Expose-Headers','ETag');
    if(req.method==='OPTIONS'){res.writeHead(204);res.end();return;}
    const key=decodeURIComponent(new URL(req.url!,'http://localhost').pathname).replace(/^\/[^/]+\//,'');
    if(req.method==='PUT'){if(objects.has(key)&&req.headers['if-none-match']==='*'){res.writeHead(412);res.end();return;}const parts:Buffer[]=[];for await(const part of req)parts.push(Buffer.from(part));objects.set(key,Buffer.concat(parts));res.writeHead(200,{ETag:etag(objects.get(key)!)});res.end();return;}
    const bytes=objects.get(key);if(!bytes){res.writeHead(404);res.end();return;}if(req.headers['if-match']&&req.headers['if-match']!==etag(bytes)){res.writeHead(412);res.end();return;}
    res.writeHead(200,{ETag:etag(bytes),'Content-Length':bytes.length,'Content-Type':'application/pdf'});res.end(req.method==='HEAD'?undefined:bytes);
  });await new Promise<void>(resolve=>storage.listen(19010,'127.0.0.1',resolve));
});
test.afterAll(async()=>{if(storage)await new Promise<void>(resolve=>storage.close(()=>resolve()));});
async function sessionFor(page:Page){
  const http=page.context().request,response=await http.post(`${API_URL}/auth/refresh`);expect(response.ok()).toBeTruthy();const session=await response.json() as {accessToken:string;user:{id:string}};
  const headers={Authorization:`Bearer ${session.accessToken}`};
  const found=await http.get(`${API_URL}/data/patients?select=id,first_name,last_name,date_of_birth&last_name=eq.${PATIENTS.alice[0].last}`,{headers});
  const patient=(await found.json() as Array<{id:string;first_name:string;last_name:string;date_of_birth:string}>)[0]!;
  const post=async(path:string,data:unknown)=>{const result=await http.post(`${API_URL}/clinical/connected/${path}`,{headers,data});expect(result.ok(),await result.text()).toBeTruthy();return result.json();};
  return {http,headers,session,patient,post};
}
async function syntheticPdf(lines:string[]){const pdf=await PDFDocument.create(),font=await pdf.embedFont(StandardFonts.Helvetica);for(const text of lines){const page=pdf.addPage([612,792]);page.drawText(text,{x:40,y:700,size:14,font});}return Buffer.from(await pdf.save());}
test('holds an uploaded mixed-patient PDF, saves its plan and files only the previewed page',{tag:'@own-storage'},async({alicePage:page})=>{
  test.setTimeout(180000);await page.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));
  const {patient,post,http,headers}=await sessionFor(page),name=`Synthetic-intake-${randomUUID()}.pdf`;
  const bytes=await syntheticPdf([`${patient.first_name} ${patient.last_name} ${patient.date_of_birth} - referral`,'Different synthetic patient - keep this page on hold']);
  await openApp(page);await page.getByRole('button',{name:'End of Day',exact:true}).first().click();await page.getByText('Incoming document sorting',{exact:true}).click();
  await page.getByLabel('Incoming PDFs',{exact:true}).setInputFiles({name,mimeType:'application/pdf',buffer:bytes});await page.getByRole('button',{name:/Upload or retry pending files/}).click();
  await expect(page.getByText('Uploaded to the identity holding queue. Nothing was filed into a chart.',{exact:true})).toBeVisible();
  await page.getByText(name,{exact:true}).locator('..').getByRole('button',{name:'Sort document',exact:true}).click();
  const panel=page.getByRole('region',{name:'Document sorting workspace',exact:true});
  await panel.getByRole('checkbox',{name:'Page 1',exact:true}).check();await panel.getByLabel('Chart document title',{exact:true}).fill('Synthetic selected referral');
  await panel.getByRole('button',{name:'Save sorting draft',exact:true}).click();await expect(panel.getByText('Sorting draft saved. Nothing was filed.',{exact:true})).toBeVisible();
  const held=await post('document-intake/list',{state:'held'}) as {items:Array<{id:string;file_name:string}>};const id=held.items.find(row=>row.file_name===name)!.id;
  expect((await post('document-intake/read',{id})).filings).toHaveLength(0);
  await panel.getByRole('button',{name:'Reload sorting workspace',exact:true}).click();await expect(panel.getByLabel('Chart document title',{exact:true})).toHaveValue('Synthetic selected referral');
  await panel.getByLabel('Search patient name or ISO birth date',{exact:true}).fill(patient.last_name);await panel.getByRole('button',{name:'Find patient candidates',exact:true}).click();
  await expect(panel.getByRole('radio')).not.toBeChecked();await panel.getByRole('radio').check();
  for(const name of [/I verified the original/,/I inspected every selected/,/Create a static image/])await panel.getByRole('checkbox',{name}).check();
  await expect(panel.getByRole('button',{name:'File reviewed pages',exact:true})).toBeDisabled();await panel.getByRole('button',{name:'Open original page preview',exact:true}).click();
  await expect(panel.getByRole('button',{name:'Page 2',exact:true})).toBeVisible();
  await expect(panel.getByRole('button',{name:'File reviewed pages',exact:true})).toBeEnabled();
  await expect(panel.getByRole('button',{name:'Page 2',exact:true}).locator('canvas')).toHaveAttribute('width','100');
  await page.screenshot({path:'test-results/daily-sorting-preview.png',fullPage:true});
  await panel.getByRole('button',{name:'File reviewed pages',exact:true}).click();
  await expect(panel.getByText('Selected pages filed. Remaining pages stay on hold; text review is separate.',{exact:true})).toBeVisible({timeout:60000});
  const filed=await post('document-intake/read',{id});expect(filed.item.state).toBe('held');expect(filed.filings).toHaveLength(1);expect(filed.filings[0].page_numbers).toEqual([1]);
  const docs=await http.get(`${API_URL}/data/patient_documents?select=id,file_path,patient_id&id=eq.${filed.filings[0].document_id}`,{headers});const chartCopy=(await docs.json())[0];expect(chartCopy.patient_id).toBe(patient.id);
  expect((await PDFDocument.load(objects.get(chartCopy.file_path)!)).getPageCount()).toBe(1);expect(objects.get(filed.item.source_path)).toEqual(bytes);
  const replacement=await http.patch(`${API_URL}/data/patient_documents?id=eq.${chartCopy.id}`,{headers,data:{file_path:`${chartCopy.file_path}.replacement`}});expect(replacement.status()).toBe(403);
  const retained=await http.get(`${API_URL}/data/patient_documents?select=file_path&id=eq.${chartCopy.id}`,{headers});expect((await retained.json())[0].file_path).toBe(chartCopy.file_path);
  const duplicateName=`Duplicate-${name}`;
  await page.getByLabel('Incoming PDFs',{exact:true}).setInputFiles({name:duplicateName,mimeType:'application/pdf',buffer:bytes});await page.getByRole('button',{name:/Upload or retry pending files/}).click();
  await page.getByText(duplicateName,{exact:true}).locator('..').getByRole('button',{name:'Sort document',exact:true}).click();
  await expect(panel.getByRole('checkbox',{name:'Page 1 · Filed',exact:true})).toBeDisabled();await expect(panel.getByRole('checkbox',{name:'Page 2',exact:true})).toBeEnabled();
  await panel.getByText('Page filing history',{exact:true}).click();await expect(panel.getByText(/Filed from an identical upload/)).toBeVisible();
  expect((await post('document-intake/read',{id})).filings).toHaveLength(1);
  await panel.getByRole('button',{name:'Correct filing',exact:true}).click();
  const correction=panel.getByRole('region',{name:'Correct a document filing',exact:true});
  await correction.getByLabel('Correction reason',{exact:true}).fill('Synthetic wrong-chart correction verification.');
  await correction.getByRole('checkbox',{name:/I verified this is an incorrect/}).check();await correction.getByRole('checkbox',{name:/I reviewed the affected work/}).check();
  await correction.getByRole('button',{name:'Withdraw incorrect filing',exact:true}).click();
  await expect(panel.getByRole('checkbox',{name:'Page 1',exact:true})).toBeEnabled();
  const withdrawn=await http.get(`${API_URL}/data/patient_documents?select=id&id=eq.${chartCopy.id}`,{headers});expect(await withdrawn.json()).toEqual([]);
  expect((await http.post(`${API_URL}/storage/download-url`,{headers,data:{key:chartCopy.file_path}})).status()).toBe(403);
  await page.getByRole('button',{name:'Close sorting workspace',exact:true}).click();await page.getByRole('button',{name:'Resume saved sorting position',exact:true}).click();await expect(panel).toBeVisible();
});
test('saves a reviewed message and explicitly releases it once without claiming it was read',{tag:'@own-storage'},async({alicePage:page})=>{
  test.setTimeout(180000);await page.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));const {patient,session,post,http,headers}=await sessionFor(page);
  const documentId=randomUUID(),key=`${session.user.id}/${documentId}.pdf`,name=`Synthetic-message-${documentId}.pdf`,quote='Please contact the clinic to arrange follow-up for this report.';
  const bytes=await syntheticPdf([quote]);objects.set(key,bytes);const database=new Client({connectionString:process.env.DATABASE_ADMIN_URL});await database.connect();
  try{await database.query('BEGIN');await database.query("INSERT INTO public.patient_documents(id,physician_id,patient_id,patient_name,file_name,file_path,file_type,file_size) VALUES($1,$2,$3,'Synthetic',$4,$5,'application/pdf',$6)",[documentId,session.user.id,patient.id,name,key,bytes.length]);
    await database.query("SET LOCAL app.document_text_write='on'");await database.query("INSERT INTO public.document_text_reviews(document_id,physician_id,patient_id,source_path,source_etag,language,state,pages,reviewed_at) VALUES($1,$2,$3,$4,$5,'en','approved',$6::jsonb,now())",[documentId,session.user.id,patient.id,key,etag(bytes),JSON.stringify([{page:1,method:'embedded',text:quote,reviewedText:quote,included:true,reviewed:true}])]);
    await database.query("INSERT INTO public.patient_portal_accounts(patient_id,email,is_active) VALUES($1,$2,true)",[patient.id,`e2e.patient-${randomUUID()}@example.test`]);await database.query('COMMIT');
  }finally{await database.end();}
  const prepared=await post('document-actions/prepare',{patientId:patient.id,documentId}),reviewId=randomUUID(),actionId=randomUUID();
  await post('document-actions/apply',{id:reviewId,patientId:patient.id,documentId,version:0,mutationId:randomUUID(),sourceHash:prepared.sourceHash,actions:[{id:actionId,kind:'message',title:'Synthetic follow-up',text:quote,quote,dueDate:null,decision:'approve'}],patientConfirmed:true,confirmed:true});
  await openApp(page);await page.getByRole('button',{name:'End of Day',exact:true}).first().click();await page.locator('summary').filter({hasText:/^Document review inbox$/}).click();await page.getByRole('button',{name:new RegExp(name.replaceAll('.','\\.'))}).click();
  await page.getByText('Approved message drafts and delivery',{exact:true}).click();await page.getByRole('button',{name:/Review message for portal/}).click();const panel=page.getByRole('region',{name:'Patient message release',exact:true});
  await panel.getByLabel('Message wording',{exact:true}).fill('Please call the clinic about the reviewed report.');await panel.getByRole('button',{name:'Save message draft',exact:true}).click();await expect(panel.getByText('Message draft saved; nothing was sent.',{exact:true})).toBeVisible();
  expect((await post('document-messages/prepare',{patientId:patient.id,reviewId,actionId})).release).toBeNull();
  await panel.getByRole('button',{name:'Refresh message status',exact:true}).click();await expect(panel.getByLabel('Message wording',{exact:true})).toHaveValue('Please call the clinic about the reviewed report.');
  await expect(panel.getByRole('button',{name:'Send reviewed message',exact:true})).toBeDisabled();await panel.getByRole('checkbox',{name:/I confirmed the patient/}).check();await panel.getByRole('checkbox',{name:/I reviewed the final wording/}).check();
  await panel.getByRole('button',{name:'Send reviewed message',exact:true}).click();await expect(panel.getByText('No read receipt recorded',{exact:true})).toBeVisible();await expect(panel.getByText('No linked reply recorded',{exact:true})).toBeVisible();
  await panel.getByRole('button',{name:'Refresh message status',exact:true}).click();await expect(panel.getByRole('button',{name:'Send reviewed message',exact:true})).toHaveCount(0);
  const release=(await post('document-messages/prepare',{patientId:patient.id,reviewId,actionId})).release;
  const message=await http.get(`${API_URL}/data/portal_messages?select=id,content&id=eq.${release.message_id}`,{headers});expect(await message.json()).toEqual([{id:release.message_id,content:'Please call the clinic about the reviewed report.'}]);
  await page.getByRole('dialog',{name:'Document text review',exact:true}).getByRole('button',{name:'Close',exact:true}).first().click();
  const replyDb=new Client({connectionString:process.env.DATABASE_ADMIN_URL});await replyDb.connect();
  try{await replyDb.query("INSERT INTO public.portal_messages(id,patient_id,physician_id,sender_type,subject,content,reply_to_message_id) VALUES($1,$2,$3,'patient','Synthetic patient reply','Please clarify the follow-up.',$4)",[randomUUID(),patient.id,session.user.id,release.message_id]);}finally{await replyDb.end();}
  await page.locator('summary').filter({hasText:/^Patient conversation inbox$/}).click();await page.getByRole('button',{name:'Refresh conversations',exact:true}).click();
  const threads=await post('conversations/list',{}),threadIndex=threads.items.findIndex((item:{id:string})=>item.id===release.message_id);expect(threadIndex).toBeGreaterThanOrEqual(0);
  await page.getByRole('button',{name:'Open conversation',exact:true}).nth(threadIndex).click();const inbox=page.getByRole('region',{name:'Conversation workspace',exact:true});
  await expect(inbox.getByText('Please clarify the follow-up.',{exact:true})).toBeVisible();await inbox.getByRole('button',{name:'Mark displayed patient messages read',exact:true}).click();await expect(inbox.getByRole('paragraph').filter({hasText:/^Needs action$/})).toBeVisible();
  await inbox.getByLabel('Reply draft',{exact:true}).fill('Please call reception for an appointment.');await inbox.getByRole('button',{name:'Save reply draft',exact:true}).click();await expect(inbox.getByText('Reply draft saved; nothing was sent.',{exact:true})).toBeVisible();
  await expect(inbox.getByRole('button',{name:'Send reviewed reply',exact:true})).toBeDisabled();await inbox.getByRole('checkbox',{name:/I verified the patient, recipients/}).check();await inbox.getByRole('button',{name:'Send reviewed reply',exact:true}).click();await expect(inbox.getByText('Reply sent to the patient portal.',{exact:true})).toBeVisible();
  await inbox.getByLabel('Conversation status',{exact:true}).selectOption('resolved');await inbox.getByLabel('Disposition or next action',{exact:true}).fill('Patient instructed to book a clinic review.');await inbox.getByRole('checkbox',{name:/I verified the patient, recipients/}).check();await inbox.getByRole('button',{name:'Record conversation status',exact:true}).click();await expect(inbox.getByText('Conversation status recorded.',{exact:true})).toBeVisible();
});

test('registers a requested test, records contact and explicitly matches its report',{tag:'@own-storage'},async({alicePage:page})=>{
  test.setTimeout(120000);await page.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));const {patient,session,post}=await sessionFor(page),lab=randomUUID();
  const labName=`Synthetic daily test ${lab}`;
  const database=new Client({connectionString:process.env.DATABASE_ADMIN_URL});await database.connect();try{await database.query("INSERT INTO public.lab_results(id,patient_id,physician_id,patient_name,test_name,value,test_date) VALUES($1,$2,$3,'Synthetic',$4,'10','2026-01-02')",[lab,patient.id,session.user.id,labName]);}finally{await database.end();}
  await openApp(page);await page.getByRole('button',{name:'End of Day',exact:true}).first().click();await page.locator('summary').filter({hasText:/^Expected results register$/}).click();
  const queue=page.getByRole('region',{name:'Expected results register',exact:true});await queue.getByText('Register a requested test',{exact:true}).click();await queue.getByLabel('Search patient name or ISO birth date',{exact:true}).fill(patient.last_name);await queue.getByRole('button',{name:'Find patient candidates',exact:true}).click();await queue.getByRole('button',{name:new RegExp(`${patient.first_name} ${patient.last_name}`)}).click();
  const panel=page.getByRole('region',{name:'Expected result workspace',exact:true});await panel.getByLabel('Requested test',{exact:true}).fill('Synthetic daily expected test');await panel.getByLabel('Request date',{exact:true}).fill('2026-01-01');await panel.getByLabel('Expected return date',{exact:true}).fill('2026-01-03');await panel.getByLabel('Follow-up plan or reason',{exact:true}).fill('Contact laboratory if delayed.');await panel.getByRole('checkbox',{name:/I verified the patient, dates/}).check();await panel.getByRole('button',{name:'Save expected result',exact:true}).click();await expect(panel.getByText('Expected result updated. No order, message or clinical completion was recorded.',{exact:true})).toBeVisible();
  await panel.getByLabel('Contact attempt and outcome',{exact:true}).fill('Called lab; report expected tomorrow.');await panel.getByRole('checkbox',{name:/I verified the patient, dates/}).check();await panel.getByRole('button',{name:'Record contact attempt',exact:true}).click();
  await expect(panel.getByLabel('Contact attempt and outcome',{exact:true})).toHaveValue('');await panel.getByLabel('Search reports',{exact:true}).fill(labName);await panel.getByRole('button',{name:'Search reports',exact:true}).click();await panel.getByLabel('Matching report',{exact:true}).selectOption(`lab:${lab}`);await panel.getByRole('button',{name:'Review matching report',exact:true}).click();await expect(panel.locator('pre')).toContainText('Synthetic daily test');await panel.getByRole('checkbox',{name:/I verified the patient, dates/}).check();await panel.getByRole('button',{name:'Match reviewed report',exact:true}).click();await expect(panel.getByRole('button',{name:'Reopen expectation',exact:true})).toBeVisible();
  await panel.getByRole('button',{name:'Continue matched report review',exact:true}).click();await expect(panel.getByText('Opening or matching a report does not mark it reviewed or communicated.',{exact:true})).toBeVisible();
  await panel.getByRole('checkbox',{name:'This source belongs to this patient and I want to track its follow-up.',exact:true}).check();await panel.getByRole('button',{name:'Add result to worklist',exact:true}).click();
  const actions=panel.getByRole('region',{name:'Result next actions',exact:true});await actions.getByLabel('Patient response draft',{exact:true}).fill('Synthetic response for clinician review; not sent.');await actions.getByRole('button',{name:'Save response draft',exact:true}).click();await expect(actions.getByText('Response draft saved. Nothing was sent or marked communicated.',{exact:true})).toBeVisible();
  await actions.getByLabel('Task title',{exact:true}).fill('Synthetic result follow-up');await actions.getByLabel('Task instructions',{exact:true}).fill('Verify the clinical plan before contacting the patient.');await actions.getByRole('checkbox',{name:/I reviewed the current source/}).check();await actions.getByRole('button',{name:'Save linked task',exact:true}).click();await expect(actions.getByLabel('Task title',{exact:true})).toHaveCount(0);
  const tracked=(await post('results/list',{patientId:patient.id})).items.find((r:{title:string})=>r.title===labName);expect(tracked.state).toBe('received');
  const detail=await post('results/read',{id:tracked.id,patientId:patient.id});expect(detail.responseDraft.body).toBe('Synthetic response for clinician review; not sent.');expect(detail.linkedTaskId).toBeTruthy();
  const daily=page.locator('details').filter({has:page.locator('summary').filter({hasText:/^Daily worklist$/})}).first();
  await daily.getByLabel('Work type',{exact:true}).selectOption('result');await daily.getByRole('button',{name:'Refresh clinic inbox',exact:true}).click();await expect(daily.getByText('Linked task included in this action',{exact:true}).first()).toBeVisible();
  await page.screenshot({path:'test-results/clinic-workflow-continuity.png',fullPage:true});
});
