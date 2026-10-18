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
test('holds an uploaded mixed-patient PDF, saves its plan and files only the previewed page',async({alicePage:page})=>{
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
  await expect(panel.getByRole('button',{name:'File reviewed pages',exact:true})).toBeEnabled();await panel.getByRole('button',{name:'File reviewed pages',exact:true}).click();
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
});
test('saves a reviewed message and explicitly releases it once without claiming it was read',async({alicePage:page})=>{
  test.setTimeout(180000);await page.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));const {patient,session,post,http,headers}=await sessionFor(page);
  const documentId=randomUUID(),key=`${session.user.id}/${documentId}.pdf`,name=`Synthetic-message-${documentId}.pdf`,quote='Please contact the clinic to arrange follow-up for this report.';
  const bytes=await syntheticPdf([quote]);objects.set(key,bytes);const database=new Client({connectionString:process.env.DATABASE_ADMIN_URL});await database.connect();
  try{await database.query('BEGIN');await database.query("INSERT INTO public.patient_documents(id,physician_id,patient_id,patient_name,file_name,file_path,file_type,file_size) VALUES($1,$2,$3,'Synthetic',$4,$5,'application/pdf',$6)",[documentId,session.user.id,patient.id,name,key,bytes.length]);
    await database.query("SET LOCAL app.document_text_write='on'");await database.query("INSERT INTO public.document_text_reviews(document_id,physician_id,patient_id,source_path,source_etag,language,state,pages,reviewed_at) VALUES($1,$2,$3,$4,$5,'en','approved',$6::jsonb,now())",[documentId,session.user.id,patient.id,key,etag(bytes),JSON.stringify([{page:1,method:'embedded',text:quote,reviewedText:quote,included:true,reviewed:true}])]);
    await database.query("INSERT INTO public.patient_portal_accounts(patient_id,email,is_active) VALUES($1,$2,true)",[patient.id,`e2e.patient-${randomUUID()}@example.test`]);await database.query('COMMIT');
  }finally{await database.end();}
  const prepared=await post('document-actions/prepare',{patientId:patient.id,documentId}),reviewId=randomUUID(),actionId=randomUUID();
  await post('document-actions/apply',{id:reviewId,patientId:patient.id,documentId,version:0,mutationId:randomUUID(),sourceHash:prepared.sourceHash,actions:[{id:actionId,kind:'message',title:'Synthetic follow-up',text:quote,quote,dueDate:null,decision:'approve'}],patientConfirmed:true,confirmed:true});
  await openApp(page);await page.getByRole('button',{name:'End of Day',exact:true}).first().click();await page.getByText('Document review inbox',{exact:true}).click();await page.getByRole('button',{name:new RegExp(name.replaceAll('.','\\.'))}).click();
  await page.getByText('Approved message drafts and delivery',{exact:true}).click();await page.getByRole('button',{name:/Review message for portal/}).click();const panel=page.getByRole('region',{name:'Patient message release',exact:true});
  await panel.getByLabel('Message wording',{exact:true}).fill('Please call the clinic about the reviewed report.');await panel.getByRole('button',{name:'Save message draft',exact:true}).click();await expect(panel.getByText('Message draft saved; nothing was sent.',{exact:true})).toBeVisible();
  expect((await post('document-messages/prepare',{patientId:patient.id,reviewId,actionId})).release).toBeNull();
  await panel.getByRole('button',{name:'Refresh message status',exact:true}).click();await expect(panel.getByLabel('Message wording',{exact:true})).toHaveValue('Please call the clinic about the reviewed report.');
  await expect(panel.getByRole('button',{name:'Send reviewed message',exact:true})).toBeDisabled();await panel.getByRole('checkbox',{name:/I confirmed the patient/}).check();await panel.getByRole('checkbox',{name:/I reviewed the final wording/}).check();
  await panel.getByRole('button',{name:'Send reviewed message',exact:true}).click();await expect(panel.getByText('No read receipt recorded',{exact:true})).toBeVisible();await expect(panel.getByText('No linked reply recorded',{exact:true})).toBeVisible();
  await panel.getByRole('button',{name:'Refresh message status',exact:true}).click();await expect(panel.getByRole('button',{name:'Send reviewed message',exact:true})).toHaveCount(0);
  const release=(await post('document-messages/prepare',{patientId:patient.id,reviewId,actionId})).release;
  const message=await http.get(`${API_URL}/data/portal_messages?select=id,content&id=eq.${release.message_id}`,{headers});expect(await message.json()).toEqual([{id:release.message_id,content:'Please call the clinic about the reviewed report.'}]);
});
