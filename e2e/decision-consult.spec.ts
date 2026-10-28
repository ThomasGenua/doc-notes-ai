import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {createServer,type Server} from 'node:http';
import type {Page} from '@playwright/test';
import {test,expect,API_URL,openApp,PATIENTS,listName} from './fixtures';
const {Client}=createRequire(new URL('../server/package.json',import.meta.url))('pg') as typeof import('../server/node_modules/pg');
let storage:Server;const keys=new Set<string>(),etag='"synthetic-approved-consult-text"';
test.beforeAll(async()=>{
  if(process.env.S3_ENDPOINT!=='http://127.0.0.1:19011'||!['localhost','127.0.0.1'].includes(new URL(process.env.DATABASE_ADMIN_URL!).hostname))throw new Error('Use an isolated localhost database and synthetic HEAD-only source storage on 19011.');
  // Approved-text review is seeded below. This test does not qualify PDF extraction.
  storage=createServer((req,res)=>{const key=decodeURIComponent(new URL(req.url!,'http://localhost').pathname).replace(/^\/[^/]+\//,'');if(req.method!=='HEAD'||!keys.has(key)){res.writeHead(404);res.end();return;}res.writeHead(200,{ETag:etag,'Content-Length':1,'Content-Type':'application/pdf'});res.end();});
  await new Promise<void>(resolve=>storage.listen(19011,'127.0.0.1',resolve));
});
test.afterAll(async()=>{if(storage)await new Promise<void>(resolve=>storage.close(()=>resolve()));});
async function chart(page:Page){await page.setViewportSize({width:1440,height:1600});await page.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));await openApp(page);await page.getByRole('button',{name:'Patients',exact:true}).first().click();await page.getByText(listName(PATIENTS.alice[0]),{exact:true}).first().click();}
test('decision memory retains reasoning and is available on the next chart visit',{tag:'@own-storage'},async({alicePage:page})=>{
  await chart(page);await page.getByRole('tab',{name:'Clinical workflows',exact:true}).click();await page.getByRole('button',{name:'Clinical decision memory',exact:true}).click();await page.getByRole('button',{name:'New workspace',exact:true}).click();
  const editor=page.getByRole('article',{name:'Clinical decision memory',exact:true}),title=`Synthetic decision ${randomUUID()}`;
  await editor.getByLabel('Workspace title',{exact:true}).fill(title);await editor.getByLabel('Workspace follow-up date',{exact:true}).fill('2099-01-01');
  for(const [label,value] of [['Decision made','Defer the synthetic option.'],['Why this decision was made','Synthetic patient preference discussed during this visit.'],['Alternatives discussed','Alternatives not discussed in this rehearsal.'],['Patient preference as recorded','Synthetic patient requested another discussion.'],['When to revisit this decision','At the next planned visit.']])await editor.getByLabel(label,{exact:true}).fill(value);
  const save=editor.getByRole('button',{name:'Save reviewed workspace',exact:true});await expect(save).toBeDisabled();await editor.getByRole('checkbox',{name:/I verified the patient, source links/}).check();await save.click();await expect(editor.getByText('Workspace saved. No prescription, order, referral or message was sent.',{exact:true})).toBeVisible();
  await page.getByRole('tab',{name:'Details',exact:true}).click();await page.getByText('Decisions to revisit',{exact:true}).click();await page.getByRole('button',{name:'Refresh workspaces',exact:true}).click();
  await page.getByRole('listitem').filter({hasText:title}).getByRole('button',{name:'Open workspace',exact:true}).click();
  const recalled=page.getByRole('article',{name:'Clinical decision memory',exact:true});await expect(recalled.getByRole('textbox',{name:'Why this decision was made',exact:true})).toHaveValue('Synthetic patient preference discussed during this visit.');
  await recalled.locator('section').filter({has:page.getByRole('heading',{name:'Clinical decision memory',exact:true,level:4})}).screenshot({path:'test-results/decision-memory-rationale.png'});
});
test('specialist review binds questions to report passages without closing the referral',{tag:'@own-storage'},async({alicePage:page})=>{
  const http=page.context().request,auth=await http.post(`${API_URL}/auth/refresh`),session=await auth.json() as {accessToken:string;user:{id:string}},headers={Authorization:`Bearer ${session.accessToken}`};
  const patient=(await (await http.get(`${API_URL}/data/patients?select=id&last_name=eq.${PATIENTS.alice[0].last}`,{headers})).json() as {id:string}[])[0]!.id;
  const referral=randomUUID(),document=randomUUID(),key=`${session.user.id}/${document}.pdf`,refName=`Synthetic referral ${referral}`,reportName=`Synthetic report ${document}`;
  const question='Please address the synthetic question.',answer='The specialist report addresses the synthetic question.';keys.add(key);
  const database=new Client({connectionString:process.env.DATABASE_ADMIN_URL});await database.connect();
  try{await database.query('BEGIN');await database.query("INSERT INTO public.referrals(id,physician_id,patient_id,patient_name,specialist_name,specialty,reason,status) VALUES($1,$2,$3,'Synthetic',$4,'Synthetic',$5,'pending')",[referral,session.user.id,patient,refName,question]);
    await database.query("INSERT INTO public.patient_documents(id,physician_id,patient_id,patient_name,file_name,file_path,file_type,file_size) VALUES($1,$2,$3,'Synthetic',$4,$5,'application/pdf',1)",[document,session.user.id,patient,reportName,key]);await database.query("SET LOCAL app.document_text_write='on'");
    await database.query("INSERT INTO public.document_text_reviews(document_id,physician_id,patient_id,source_path,source_etag,language,state,pages,reviewed_at) VALUES($1,$2,$3,$4,$5,'en','approved',$6::jsonb,now())",[document,session.user.id,patient,key,etag,JSON.stringify([{page:1,method:'embedded',text:answer,reviewedText:answer,included:true,reviewed:true}])]);await database.query('COMMIT');
  }finally{await database.end();}
  await chart(page);await page.getByRole('tab',{name:'Clinical workflows',exact:true}).click();await page.getByRole('button',{name:'Specialist-answer review',exact:true}).click();await page.getByRole('button',{name:'New workspace',exact:true}).click();const editor=page.getByRole('article',{name:'Specialist-answer review',exact:true});
  await editor.getByLabel('Workspace title',{exact:true}).fill('Synthetic consultation answer review');await editor.getByLabel('Workspace follow-up date',{exact:true}).fill('2099-01-01');
  for(const name of [refName,reportName]){await editor.getByLabel('Search record names',{exact:true}).fill(name);await editor.getByRole('button',{name:'Search',exact:true}).click();await editor.getByRole('listitem').filter({hasText:name}).getByRole('button',{name:'Open source',exact:true}).click();await editor.getByRole('checkbox',{name:/I opened this record/}).check();await editor.getByRole('button',{name:'Link or refresh reviewed source',exact:true}).click();}
  await editor.getByRole('combobox',{name:'Original referral',exact:true}).selectOption(referral);await editor.getByRole('combobox',{name:'Consultation report',exact:true}).selectOption(document);await editor.getByRole('button',{name:'Add referral question',exact:true}).click();
  await editor.getByRole('textbox',{name:'Referral question',exact:true}).fill(question);await editor.getByRole('textbox',{name:'Exact referral passage',exact:true}).fill(question);await editor.getByRole('textbox',{name:'Exact report passage',exact:true}).fill(answer);await editor.getByRole('combobox',{name:'Answer coverage',exact:true}).selectOption('answered');await editor.getByRole('textbox',{name:'Clinician assessment of the answer',exact:true}).fill('Clinician assessed this passage as answering the question.');
  await editor.getByRole('checkbox',{name:/I verified the patient, source links/}).check();await editor.getByRole('button',{name:'Save reviewed workspace',exact:true}).click();await expect(editor.getByText('Workspace saved. No prescription, order, referral or message was sent.',{exact:true})).toBeVisible();await expect(editor.getByRole('combobox',{name:'Answer coverage',exact:true})).toHaveValue('answered');await expect(editor.getByRole('combobox',{name:'Original referral',exact:true})).toBeDisabled();
  const row=(await (await http.get(`${API_URL}/data/referrals?select=status&id=eq.${referral}`,{headers})).json() as {status:string}[])[0]!;expect(row.status).toBe('pending');
  await editor.locator('section').filter({has:page.getByRole('heading',{name:'Specialist-answer review',exact:true,level:4})}).screenshot({path:'test-results/specialist-answer-evidence.png'});
});
