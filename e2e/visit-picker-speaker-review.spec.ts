import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {test,expect,openApp,API_URL} from './fixtures';

test('finds an exact presentation and corrects a restored synthetic note without retyping unrelated edits',async({alicePage:page})=>{
  test.setTimeout(90000);
  const url=process.env.DATABASE_ADMIN_URL;
  if(!url||![API_URL,url].every(u=>['127.0.0.1','localhost'].includes(new URL(u).hostname)))throw Error('Use an isolated local synthetic database and API.');
  await page.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));
  const http=page.context().request,session=await (await http.post(API_URL+'/auth/refresh')).json(),headers={Authorization:'Bearer '+session.accessToken};
  const patientId=randomUUID(),last='Correction'+patientId.slice(0,8),note='Subjective: Patient described the fall.\nPlan: Independently edited follow-up.';
  const db=new (createRequire(new URL('../server/package.json',import.meta.url))('pg').Client)({connectionString:url});await db.connect();
  try{
    await db.query("INSERT INTO public.patients(id,physician_id,first_name,last_name) VALUES($1,$2,'Synthetic',$3)",[patientId,session.user.id,last]);
    const save=await http.post(API_URL+'/scribe/workspace/save',{headers,data:{patientId,sessionId:randomUUID(),mutationId:randomUUID(),expectedVersion:0,payload:{
      transcript:'I saw the fall.',note,aiDraft:'Original AI wording.',turns:[{speaker:'patient',text:'I saw the fall.'}],preferences:{templateId:null,encounterLanguage:null,noteLanguage:null},
      sections:[{heading:'Subjective'},{heading:'Plan'}],templateName:null,isDraft:false,lockedSections:['Plan'],includedRecordingIds:[],review:null}}});
    expect(save.ok(),await save.text()).toBeTruthy();
    await openApp(page);await page.getByRole('button',{name:'Consultations',exact:true}).first().click();
    await page.getByText('Consultation tools: coverage, evidence and calculators',{exact:true}).click();await page.getByText('Ontario drug coverage (ODB)',{exact:true}).click();
    await page.getByLabel('Drug name only (no patient details)').fill('metformin');await page.getByRole('button',{name:'Search Ontario names'}).click();
    const candidates=page.getByRole('group',{name:'Find an Ontario drug by name'}).getByRole('radio');
    await expect(candidates.first().or(page.getByText('Ontario snapshot is out of date. Check the live formulary.'))).toBeVisible();
    if(await candidates.count()){await candidates.first().check();await page.getByRole('button',{name:'Confirm exact product and check listing'}).click();
      await expect(page.getByRole('button',{name:'Prepare coverage paperwork'})).toBeVisible();}
    await page.locator('#scribe-patient').click();await page.getByRole('option',{name:last+', Synthetic'}).click();
    page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'Confirm patient and resume here'}).click();
    await page.getByRole('tab',{name:/Speakers/}).click();await page.getByRole('button',{name:'Correct participant attribution'}).click();
    const fork=page.getByRole('group',{name:'Review speaker correction'});
    await fork.getByLabel('Speaker for turn 1').selectOption('other');
    const wording=note.replace('Patient','Daughter');await fork.getByLabel('Revised note for review').fill(wording);
    await expect(fork.getByLabel('Original edited note (read only)')).toHaveValue(note);
    await expect(page.getByRole('button',{name:'Attach to encounter'})).toBeDisabled();
    await fork.getByRole('button',{name:'Compare corrected version'}).click();
    await fork.getByLabel('I checked the speaker changes and this exact revised note.').check();
    await expect(fork.getByRole('button',{name:'Apply reviewed correction'})).toBeEnabled();
    // A browser restart must restore the clinician's work, but not their prior confirmation.
    await openApp(page);await page.getByRole('button',{name:'Consultations',exact:true}).first().click();
    await page.locator('#scribe-patient').click();await page.getByRole('option',{name:last+', Synthetic'}).click();
    page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'Confirm patient and resume here'}).click();
    await expect(fork.getByLabel('Original edited note (read only)')).toHaveValue(note);
    await expect(fork.getByLabel('Revised note for review')).toHaveValue(wording);
    await expect(fork.getByLabel('Speaker for turn 1')).toHaveValue('other');
    await expect(fork.getByRole('button',{name:'Apply reviewed correction'})).toBeDisabled();
    await fork.getByRole('button',{name:'Compare corrected version'}).click();
    await fork.getByLabel('I checked the speaker changes and this exact revised note.').check();
    await fork.getByRole('button',{name:'Apply reviewed correction'}).click();
    await expect.poll(async()=>{const r=await http.post(API_URL+'/scribe/workspace/load',{headers,data:{patientId}});const data=await r.json();return data?.payload?.note;}).toBe(wording);
    const reloaded=await (await http.post(API_URL+'/scribe/workspace/load',{headers,data:{patientId}})).json();
    expect(reloaded.payload.previousSpeakerDrafts[0].note).toBe(note);expect(reloaded.payload.turns[0].speaker).toBe('other');expect(reloaded.payload.lockedSections).toEqual([]);
    expect((await db.query('SELECT id FROM public.patient_notes WHERE patient_id=$1',[patientId])).rowCount).toBe(0);
    const drawer=page.getByText('Consultation tools: coverage, evidence and calculators',{exact:true});
    if(!await page.getByText('Ontario drug coverage (ODB)',{exact:true}).isVisible())await drawer.click();
    if(!await page.getByLabel('Product identifier (DIN, PIN or NPN)').isVisible())await page.getByText('Ontario drug coverage (ODB)',{exact:true}).click();
    await page.getByLabel('Product identifier (DIN, PIN or NPN)').fill('99999999');await page.getByRole('button',{name:'Check Ontario listing'}).click();
    await page.getByRole('button',{name:'Prepare coverage paperwork'}).click();await page.getByLabel('Paperwork pathway').selectOption('eap');
    await page.getByLabel('Verified product, strength and form').fill('Synthetic 5 mg tablet');await page.getByRole('button',{name:'Start a separate chart follow-up'}).click();
    const dialog=page.getByRole('dialog');await dialog.getByLabel('Workspace follow-up date').fill('2099-01-01');
    await dialog.getByLabel('Next action').fill('Check for a synthetic response');await dialog.getByLabel(/I verified the patient, source links/).check();
    await dialog.getByRole('button',{name:'Save reviewed workspace'}).click();await expect(page.getByText('Follow-up saved. Reopen it from the chart or clinic worklist.')).toBeVisible();
    const recorded=await db.query("SELECT payload->'eap' AS coverage FROM public.care_cases WHERE patient_id=$1 AND physician_id=$2",[patientId,session.user.id]);
    expect(recorded.rows[0].coverage.status).toBe('preparing');expect(recorded.rows[0].coverage.din).toBe('99999999');
  }finally{await db.query('BEGIN');try{await db.query("SET LOCAL app.allow_destructive_purge='on'");await db.query('DELETE FROM public.scribe_workspaces WHERE patient_id=$1 AND physician_id=$2',[patientId,session.user.id]);await db.query('DELETE FROM public.patients WHERE id=$1 AND physician_id=$2',[patientId,session.user.id]);await db.query('COMMIT');}finally{await db.end();}}
});

test('ranks an actual clinic vote and tracks editorial review without unlocking a clinical answer',async({alicePage:page})=>{
  test.setTimeout(65000);const url=process.env.DATABASE_ADMIN_URL;
  if(!url||![API_URL,url].every(u=>['127.0.0.1','localhost'].includes(new URL(u).hostname)))throw Error('Synthetic local fixtures only.');
  await page.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));
  const http=page.context().request,auth=await (await http.post(API_URL+'/auth/refresh')).json(),headers={Authorization:'Bearer '+auth.accessToken};
  const name='Synthetic editorial '+randomUUID();const p=await http.post(API_URL+'/rpc/create_practice',{headers,data:{p_name:name}});expect(p.ok(),await p.text()).toBeTruthy();const practice=(await p.json()).id;
  const db=new (createRequire(new URL('../server/package.json',import.meta.url))('pg').Client)({connectionString:url});await db.connect();
  try{
    await openApp(page);const research=page.getByRole('button',{name:'Research',exact:true}).first();
    if(!await research.isVisible()){const more=page.getByRole('button',{name:'More',exact:true});if(await more.isVisible())await more.click();else await page.getByRole('button',{name:'Tools',exact:true}).click();}await research.click();
    await page.getByRole('button',{name:'Evidence review inbox'}).click();await page.getByRole('button',{name:'Requested topics in this clinic'}).click();
    await page.getByRole('combobox',{name:'Clinic',exact:true}).selectOption(practice);await page.getByRole('combobox',{name:'Topic to request',exact:true}).selectOption('blood-pressure');
    await page.getByRole('button',{name:'Request selected topic'}).click();await expect(page.getByText('Requested by you',{exact:false})).toBeVisible();
    await page.getByRole('button',{name:'View top three topic requests'}).click();const queue=page.getByRole('group',{name:'Clinic editorial queue'});
    await queue.getByText('Question and source packet').click();await expect(queue.getByText(/Which office measurement technique/)).toBeVisible();
    await queue.getByLabel('Editorial review due').fill('2099-01-02');await queue.getByRole('button',{name:'Start editorial review (not approval)'}).click();
    await expect(queue.getByText('In editorial review',{exact:true})).toBeVisible();await expect(queue.getByText(/No verified answer is available/)).toBeVisible();
  }finally{await db.query('DELETE FROM public.practices WHERE id=$1 AND created_by=$2',[practice,auth.user.id]);await db.end();}
});
