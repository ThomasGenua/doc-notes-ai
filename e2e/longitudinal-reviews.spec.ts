import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import type {Page} from '@playwright/test';
import {test,expect,API_URL,openApp,PATIENTS,listName} from './fixtures';
const {Client}=createRequire(new URL('../server/package.json',import.meta.url))('pg') as typeof import('../server/node_modules/pg');
async function chart(page:Page){await page.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));await page.setViewportSize({width:1440,height:1200});await openApp(page);await page.getByRole('button',{name:'Patients',exact:true}).first().click();await page.getByText(listName(PATIENTS.alice[0]),{exact:true}).first().click();await page.getByRole('tab',{name:'Clinical workflows',exact:true}).click();}
async function fixture(page:Page){
  if(!['localhost','127.0.0.1'].includes(new URL(process.env.DATABASE_ADMIN_URL!).hostname))throw Error('Use a local synthetic database only.');
  const http=page.context().request,session=await (await http.post(`${API_URL}/auth/refresh`)).json() as {accessToken:string;user:{id:string}},headers={Authorization:`Bearer ${session.accessToken}`};
  const patient=(await (await http.get(`${API_URL}/data/patients?select=id&last_name=eq.${PATIENTS.alice[0].last}`,{headers})).json() as {id:string}[])[0]!.id;
  return {patient,owner:session.user.id,http,headers};
}
test('public forms are clearly technical examples with publisher originals, not automatic approval',async({alicePage:page})=>{
  await chart(page);await page.getByRole('button',{name:'Original PDF forms',exact:true}).click();await page.getByText('Public Canadian form examples',{exact:true}).click();
  await page.getByRole('button',{name:'Load public examples',exact:true}).click();
  const catalog=page.locator('details').filter({has:page.getByText('Public Canadian form examples',{exact:true})});
  await expect(catalog.getByRole('link',{name:'UHN cardiology consultation referral',exact:true})).toHaveAttribute('href','https://www.uhn.ca/UHNReferrals/Cardiology_Clinic_Referral_Form.pdf');
  await expect(catalog.getByRole('link',{name:'UHN infectious diseases referral',exact:true})).toBeVisible();
  await expect(catalog.getByRole('link',{name:'Women’s College Hospital general internal medicine referral',exact:true})).toBeVisible();
  await expect(catalog.getByText(/Technical examples only, not clinic-approved forms/)).toBeVisible();
  await expect(catalog.getByText(/This app does not submit the form/)).toBeVisible();
});
test('source-linked discrepancy and response reviews persist without treating temporal change as causation',async({alicePage:page})=>{
  test.setTimeout(120000);const f=await fixture(page),notes=[{id:randomUUID(),text:'Synthetic option was deferred at the first visit.'},{id:randomUUID(),text:'Synthetic patient reported using the option at a later visit.'}];
  const db=new Client({connectionString:process.env.DATABASE_ADMIN_URL});await db.connect();try{for(const n of notes)await db.query("INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,chief_complaint,notes,status,signed_at,signed_by) VALUES($1,$2,$3,'Synthetic fixture',$4,$5,'approved',now(),$2)",[n.id,f.owner,f.patient,`Longitudinal ${n.id}`,n.text]);}finally{await db.end();}
  await chart(page);
  for(const kind of ['Cross-record discrepancies','Treatment response review']){
    await page.getByRole('button',{name:kind,exact:true}).click();await page.getByRole('button',{name:'New workspace',exact:true}).click();
    const editor=page.getByRole('article',{name:kind,exact:true});await editor.getByLabel('Workspace title',{exact:true}).fill(`Synthetic ${kind}`);await editor.getByLabel('Workspace follow-up date',{exact:true}).fill('2099-01-01');
    for(const n of notes){await editor.getByLabel('Search record names',{exact:true}).fill(`Longitudinal ${n.id}`);await editor.getByRole('button',{name:'Search',exact:true}).click();await editor.getByRole('listitem').filter({hasText:n.id}).getByRole('button',{name:'Open source',exact:true}).click();await editor.getByRole('checkbox',{name:/I opened this record/}).check();await editor.getByRole('button',{name:'Link or refresh reviewed source',exact:true}).click();}
    if(kind==='Cross-record discrepancies'){
      await editor.getByRole('button',{name:'Add discrepancy',exact:true}).click();await editor.getByLabel('Topic',{exact:true}).fill('Timing of reported use');
      for(const [i,name] of ['First record','Second record'].entries()){const group=editor.getByRole('group',{name,exact:true});await group.getByLabel('Supporting source',{exact:true}).selectOption(notes[i].id);await group.getByLabel('Exact supporting passage',{exact:true}).fill(notes[i].text);await group.getByLabel('Recorded context',{exact:true}).selectOption(i?'reported':'historical');}
      await expect(editor.getByLabel('Review decision',{exact:true})).toHaveValue('pending');
    }else{
      await editor.getByLabel('Recorded treatment change',{exact:true}).fill('Documented change in reported use');await editor.getByLabel('Start date',{exact:true}).fill('2026-10-01');
      await editor.getByLabel('Supporting source',{exact:true}).selectOption(notes[0].id);await editor.getByLabel('Exact supporting passage',{exact:true}).fill(notes[0].text);await editor.getByLabel('Clinical question',{exact:true}).fill('What changed in the later report?');
      await editor.getByRole('button',{name:'Add observation',exact:true}).click();const observation=editor.getByRole('group',{name:/Observation/});
      await observation.getByLabel('Date',{exact:true}).fill('2026-10-02');await observation.getByLabel('Reported by',{exact:true}).selectOption('patient');await observation.getByLabel('Supporting source',{exact:true}).selectOption(notes[1].id);await observation.getByLabel('Exact supporting passage',{exact:true}).fill(notes[1].text);await observation.getByLabel('Observation label',{exact:true}).fill('Reported use');
      await expect(editor.getByText(/Before and after observations do not establish causation/)).toBeVisible();
    }
    await editor.getByRole('checkbox',{name:/I verified the patient, source links/}).check();await editor.getByRole('button',{name:'Save reviewed workspace',exact:true}).click();await expect(editor.getByText('Workspace saved. No prescription, order, referral or message was sent.',{exact:true})).toBeVisible();
    await editor.getByRole('button',{name:'Reload',exact:true}).click();await expect(editor.getByLabel('Workspace title',{exact:true})).toHaveValue(`Synthetic ${kind}`);
    await editor.screenshot({path:`test-results/${kind==='Cross-record discrepancies'?'discrepancy':'treatment-response'}-review.png`});
  }
});
test('medication-use assignment requires current-list comparison and never reconciles the chart implicitly',async({alicePage:page})=>{
  test.setTimeout(120000);const f=await fixture(page),label=`Synthetic recorded product ${randomUUID().slice(0,8)}`;
  const db=new Client({connectionString:process.env.DATABASE_ADMIN_URL});await db.connect();try{await db.query('UPDATE public.patients SET current_medications=ARRAY[$2] WHERE id=$1',[f.patient,label]);}finally{await db.end();}
  await chart(page);await page.getByRole('button',{name:'Practice follow-through',exact:true}).click();await page.getByText('Medication-use check-in',{exact:true}).click();
  await page.getByRole('button',{name:'Load recorded medication list',exact:true}).click();await page.getByRole('checkbox',{name:new RegExp(label)}).check();
  const builder=page.locator('details').filter({has:page.getByText('Medication-use check-in',{exact:true})});
  await builder.getByLabel('Instructions',{exact:true}).fill('Synthetic reporting rehearsal. Do not change treatment.');await builder.getByLabel('Due date',{exact:true}).fill('2099-01-01');await builder.getByRole('checkbox',{name:/I confirmed the patient, selected entries/}).check();await builder.getByRole('button',{name:'Assign medication-use check-in',exact:true}).click();
  const work=page.getByRole('article').filter({hasText:label}).filter({has:page.getByRole('button',{name:'Submit for clinician review',exact:true})}).first();
  await work.getByLabel(`Reported use: ${label}`,{exact:true}).selectOption('not-taking');await work.getByLabel(`Actual dose, frequency, barriers or uncertainty: ${label}`,{exact:true}).fill('Synthetic patient reported not using this product.');await work.getByLabel('Other medicines, non-prescription products, supplements or questions (or none / not known)',{exact:true}).fill('None reported in this synthetic rehearsal.');
  await work.getByRole('checkbox',{name:'I reviewed these exact answers and this action.',exact:true}).check();await work.getByRole('button',{name:'Submit for clinician review',exact:true}).click();
  const submitted=page.getByRole('article').filter({hasText:label}).filter({has:page.getByRole('button',{name:'Confirm clinician review',exact:true})}).first();await submitted.getByLabel('Review outcome or contact note',{exact:true}).fill('Reported use reviewed; chart reconciliation remains separate.');await submitted.getByRole('checkbox',{name:'I reviewed these exact answers and this action.',exact:true}).check();await expect(submitted.getByRole('button',{name:'Confirm clinician review',exact:true})).toBeDisabled();
  await submitted.getByRole('button',{name:'Compare current medication list',exact:true}).click();await submitted.getByRole('checkbox',{name:'I reviewed these exact answers and this action.',exact:true}).check();await submitted.getByRole('button',{name:'Confirm clinician review',exact:true}).click();
  await expect(page.getByRole('article').filter({hasText:label}).getByRole('button',{name:'Close reviewed work',exact:true}).first()).toBeVisible();
  const row=(await (await f.http.get(`${API_URL}/data/patients?select=current_medications&id=eq.${f.patient}`,{headers:f.headers})).json() as {current_medications:string[]}[])[0];expect(row.current_medications).toEqual([label]);
});
