import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import type {Browser,BrowserContext,Page} from '@playwright/test';
import {test,expect,CALLBACK_ACCOUNTS as accounts,E2E_PASSWORD,signInAs,API_URL} from './fixtures';

type VisitCase={doc:Page;docCtx:BrowserContext;staffPage:()=>Promise<Page>;patientId:string;last:string;doctor:string;routineName:string;windowDay:string;
  db:{query:(sql:string,args?:unknown[])=>Promise<{rows:Record<string,string>[];rowCount:number|null}>}};
test('end of day reconciles a signed promise with one real chart task, and leaves patient-owned work alone',async({browser})=>{
  test.setTimeout(120000); // Includes real login, a cold dashboard, database verification and cleanup; assertion deadlines are unchanged.
  await withSignedVisit(browser,async({doc,db,last,patientId})=>{
    await doc.getByRole('button',{name:'End of Day',exact:true}).first().click();
    await doc.getByText('Untracked promises in signed notes',{exact:true}).click();
    const scan=async()=>{const [response]=await Promise.all([
      doc.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/clinical/connected/promise-sweep/list'),
      doc.getByRole('button',{name:'Check signed notes'}).click()]);expect(response.ok()).toBeTruthy();};
    await scan();
    const quote='We will call about the '+last+' report.';
    const row=doc.getByRole('group',{name:'Synthetic '+last,exact:true}).filter({hasText:quote});
    await expect(row).toBeVisible();await expect(row).not.toContainText('Patient will arrange');
    await row.getByLabel('Review decision').selectOption('create');
    await row.getByRole('button',{name:'Confirm review decision'}).click();await expect(row).toHaveCount(0);
    await scan();await expect(doc.getByText(quote,{exact:true})).toHaveCount(0);
    expect((await db.query('SELECT source_quote FROM public.tasks WHERE patient_id=$1',[patientId])).rows).toEqual([{source_quote:quote}]);
  },'day');
});
async function withSignedVisit(browser:Browser,exercise:(visit:VisitCase)=>Promise<void>,entry:'day'|'note'='note'){
  const dbUrl=process.env.DATABASE_ADMIN_URL;
  if(!dbUrl||![dbUrl,API_URL].every(u=>['localhost','127.0.0.1'].includes(new URL(u).hostname)))throw Error('Isolated local synthetic database and API required.');
  const docCtx=await browser.newContext(),doc=await docCtx.newPage();let staffCtx:BrowserContext|undefined;
  const staffPage=async()=>{staffCtx=await browser.newContext();const desk=await staffCtx.newPage();await desk.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));return desk;};
  const db=new (createRequire(new URL('../server/package.json',import.meta.url))('pg').Client)({connectionString:dbUrl});
  const patientId=randomUUID(),noteId=randomUUID(),last='Desk'+patientId.slice(0,8),complaint='Synthetic checkout '+last;
  const routineName='Synthetic sweep '+last;
  await db.connect();
  try{
    await doc.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));
    const doctor=(await db.query('SELECT id FROM public.users WHERE email=$1',[accounts.clinician.email])).rows[0].id;
    await db.query("INSERT INTO public.patients(id,physician_id,first_name,last_name) VALUES($1,$2,'Synthetic',$3)",[patientId,doctor,last]);
    await db.query("INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,chief_complaint,notes,status,signed_at,signed_by) VALUES($1,$2,$3,$4,$5,$6,'approved',now(),$2)",[noteId,doctor,patientId,'Synthetic '+last,complaint,entry==='day'?'We will call about the '+last+' report.\nPatient will arrange transportation.':'Private synthetic wording']);
    // Bootstrap the chart before the app takes its initial provider-scoped snapshot.
    await signInAs(doc,accounts.clinician);
    if(entry==='note'){await doc.getByRole('button',{name:'Clinical Notes',exact:true}).first().click();await doc.getByText(complaint,{exact:true}).first().click();}
    const windowDay=(await db.query('SELECT (public.clinic_today()+3)::text AS day')).rows[0].day;
    await exercise({doc,docCtx,db,staffPage,patientId,last,doctor,routineName,windowDay});
  }finally{
    try{await db.query('BEGIN');await db.query("SET LOCAL app.allow_destructive_purge='on'");
      await db.query('DELETE FROM private.booking_routines WHERE name=$1 AND created_by=(SELECT id FROM public.users WHERE email=$2)',[routineName,accounts.clinician.email]);
      await db.query('DELETE FROM public.tasks WHERE source_note_id=$1 AND patient_id=$2 AND physician_id=(SELECT id FROM public.users WHERE email=$3)',[noteId,patientId,accounts.clinician.email]);
      await db.query('DELETE FROM public.patient_notes WHERE id=$1',[noteId]);
      // A normal chart purge deliberately preserves appointments. These visits
      // belong only to this explicit synthetic chart, not a production chart.
      await db.query('DELETE FROM public.appointments WHERE patient_id=$1 AND physician_id=(SELECT id FROM public.users WHERE email=$2)',[patientId,accounts.clinician.email]);
      await db.query('DELETE FROM public.patients WHERE id=$1',[patientId]);await db.query('COMMIT');}finally{await db.end();await docCtx.close();await staffCtx?.close();}
  }
}

test('a recorded callback changes the doctor’s saved routine; only a real booking closes the request',async({browser})=>{
  test.setTimeout(150000);
  await withSignedVisit(browser,async({doc,docCtx,staffPage,db,patientId,last,doctor,routineName,windowDay})=>{
    // Respect the real no-overlap constraint, including existing anonymous or
    // synthetic visits. Never clear the clinician's schedule to make room.
    const slots=await db.query(`WITH slots AS (SELECT d,d AT TIME ZONE $3 AS instant FROM generate_series(
      $1::date+time '09:00',$1::date+time '16:30',interval '30 minutes') AS d)
      SELECT to_char(d,'HH24:MI') AS time FROM slots WHERE NOT EXISTS(SELECT 1 FROM public.appointments a
        WHERE a.physician_id=$2 AND a.status IS DISTINCT FROM 'cancelled' AND a.scheduled_at<instant+interval '15 minutes'
        AND a.scheduled_at+coalesce(a.duration_minutes,30)*interval '1 minute'>instant) ORDER BY d LIMIT 2`,[windowDay,doctor,process.env.CLINIC_TIME_ZONE??'America/Toronto']);
    expect(slots.rows).toHaveLength(2);const [firstTime,secondTime]=slots.rows.map(s=>s.time);
    await doc.getByRole('button',{name:'Front desk follow-up',exact:true}).click();
    await expect(doc.getByRole('option',{name:accounts.practice,exact:true}),'the callback fixture must have its own active staff seat and schedule-sharing grant').toBeAttached();
    await doc.getByRole('button',{name:'Two weeks from encounter'}).click();
    await doc.getByLabel('Earliest date',{exact:true}).fill(windowDay);await doc.getByLabel('Latest date',{exact:true}).fill(windowDay);
    await doc.getByRole('button',{name:'Confirm and send to front desk'}).click();await expect(doc.getByText('Awaiting booking',{exact:true})).toBeVisible();
    const sweep=await docCtx.newPage();await sweep.goto('/app');await sweep.getByRole('button',{name:'Daily Schedule',exact:true}).first().click();
    const opener=sweep.getByRole('button',{name:'Saved follow-up routines'});await opener.click();const routines=opener.locator('..');
    await routines.getByLabel(/^Clinic/).selectOption({label:accounts.practice});await routines.getByRole('button',{name:'New routine'}).click();
    await routines.getByRole('textbox',{name:'Routine name',exact:true}).fill(routineName);await routines.getByLabel('Booking due window').selectOption('next_seven');
    await routines.getByLabel('Callback filter').selectOption('outstanding');await routines.getByRole('checkbox').check();await routines.getByRole('button',{name:'Save',exact:true}).click();
    const run=routines.getByRole('button',{name:'Run routine'});await run.click();await expect(routines.getByText('Synthetic '+last,{exact:true})).toBeVisible();
    await run.click();await expect(routines.getByText('Compared with your last run.')).toBeVisible();await expect(routines.getByText('Synthetic '+last,{exact:true})).toHaveCount(0);
    const desk=await staffPage();await desk.goto('/front-desk');await desk.locator('#email').fill(accounts.staff.email);await desk.locator('#password').fill(E2E_PASSWORD);
    await desk.getByRole('button',{name:'Sign In',exact:true}).click();await desk.getByRole('button',{name:'Follow-up booking requests'}).click();
    const row=desk.locator('div').filter({has:desk.getByText('Synthetic '+last,{exact:true})}).filter({has:desk.getByRole('button',{name:'Book this request'})}).last();
    await row.getByRole('button',{name:'Callback history'}).click();
    await row.getByRole('button',{name:'Call from clinic number'}).click();
    await expect(row.getByText('Integrated calling is disabled for this clinic. Use the usual clinic phone.')).toBeVisible();
    await row.getByLabel('Call outcome').selectOption('voicemail');await row.getByLabel('Next attempt',{exact:true}).fill(windowDay);
    await row.getByRole('button',{name:'Record my call'}).click();
    await expect(row.getByText(/Left voicemail/).first()).toBeVisible();
    await doc.getByRole('button',{name:'Refresh booking status'}).click();
    const callSummary=doc.locator('p').filter({hasText:'Left voicemail'}).first();
    await expect(callSummary).toContainText(accounts.staff.fullName);await expect(callSummary).toContainText(windowDay);
    await expect(doc.getByText('Awaiting booking',{exact:true})).toBeVisible();
    await run.click();await expect(routines.getByText('Synthetic '+last,{exact:true})).toBeVisible();await expect(routines.getByRole('heading',{name:accounts.staff.fullName})).toBeVisible();
    async function book(time:string){await row.getByRole('button',{name:'Book this request'}).click();
      const form=desk.getByRole('button',{name:'Confirm appointment',exact:true}).locator('..');await form.getByLabel('Date',{exact:true}).fill(windowDay);await form.getByLabel('Time',{exact:true}).fill(time);
      await form.getByRole('button',{name:'Confirm appointment'}).click();await expect(desk.getByText('Appointment booked',{exact:true})).toBeVisible();
      await doc.getByRole('button',{name:'Refresh booking status'}).click();await expect(doc.getByText(windowDay+' '+time,{exact:true})).toBeVisible();}
    await book(firstTime);await expect(desk.getByText('Private synthetic wording')).toHaveCount(0);
    await run.click();await expect(routines.getByText('No longer matches (not proof of booking): 1')).toBeVisible();await sweep.close();
    const appointment=(await db.query('SELECT id FROM public.appointments WHERE patient_id=$1',[patientId])).rows[0].id;
    const practice=(await db.query('SELECT id FROM public.practices WHERE name=$1 AND created_by=$2',[accounts.practice,doctor])).rows[0].id;
    const auth=await (await desk.request.post(API_URL+'/auth/refresh')).json();
    expect((await desk.request.patch(API_URL+'/front-desk/visits/'+appointment,{headers:{Authorization:'Bearer '+auth.accessToken},data:{practiceId:practice,status:'cancelled'}})).ok()).toBeTruthy();
    await doc.getByRole('button',{name:'Refresh booking status'}).click();await expect(doc.getByText('Needs rebooking',{exact:true})).toBeVisible();
    await expect(doc.getByText('Cancelled',{exact:true}).last()).toBeVisible();
    await desk.getByRole('button',{name:'Refresh booking status'}).click();await book(secondTime);
    await doc.getByRole('button',{name:'Daily Schedule',exact:true}).first().click();
    await doc.getByRole('button',{name:'My follow-up bookings'}).click();await doc.getByLabel('Show booked appointments').check();
    const booked=doc.getByText('Synthetic '+last,{exact:true}).locator('..').filter({has:doc.getByRole('button',{name:'Open the note'})});
    await expect(booked).toContainText(windowDay+' '+secondTime);
    const linked=(await db.query("SELECT id FROM public.appointments WHERE patient_id=$1 AND status='scheduled'",[patientId])).rows[0].id;
    expect((await desk.request.patch(API_URL+'/front-desk/visits/'+linked,{headers:{Authorization:'Bearer '+auth.accessToken},data:{practiceId:practice,status:'checked-in'}})).ok()).toBeTruthy();
    await doc.getByRole('button',{name:'Refresh booking status'}).click();await expect(booked.getByText('Checked in',{exact:true})).toBeVisible();
    const clinicianSession=await (await doc.request.post(API_URL+'/auth/refresh')).json();
    expect((await doc.request.patch(API_URL+'/data/appointments?id=eq.'+linked,{headers:{Authorization:'Bearer '+clinicianSession.accessToken},data:{status:'completed'}})).ok()).toBeTruthy();
    await doc.getByRole('button',{name:'Refresh booking status'}).click();await expect(booked.getByText('Visit marked completed')).toBeVisible();
    await expect(booked).toContainText('No clinician confirmation recorded');await booked.getByRole('button',{name:'Open the note'}).click();
    await expect(doc.getByRole('button',{name:'Track a test I ordered'})).toBeVisible();
    await doc.getByRole('button',{name:'Front desk follow-up',exact:true}).click();
    const confirm=doc.getByRole('button',{name:'Record clinical confirmation'});await expect(confirm).toBeDisabled();
    await doc.getByRole('checkbox',{name:'I reviewed this visit and confirm the follow-up issue was addressed.'}).check();await confirm.click();
    await expect(doc.getByText(/Clinician confirmed the issue was addressed/)).toBeVisible();
    await doc.getByRole('button',{name:'Refresh booking status'}).click();await expect(doc.getByRole('button',{name:'Withdraw clinical confirmation'})).toBeDisabled();
  });
});

test('a signed-note task and coverage draft survive navigation; an unsupported guidance question stays unanswered',async({browser})=>{
  test.setTimeout(150000);
  await withSignedVisit(browser,async({doc,db,patientId,last,windowDay})=>{
    await doc.getByRole('button',{name:'Track a test I ordered'}).click();const reg=doc.getByRole('region',{name:'Expected result workspace'});
    await reg.getByLabel('Requested test',{exact:true}).fill('Synthetic lab');await reg.getByLabel('Request date',{exact:true}).fill('2025-01-10');
    await reg.getByLabel('Expected return date').fill(windowDay);await reg.getByLabel('I verified the patient, dates and intended action.').check();
    await expect(reg.getByRole('button',{name:'Save expected result'})).toBeDisabled();
    await reg.getByLabel('I already ordered this test. It was not merely considered.').check();await reg.getByRole('button',{name:'Save expected result'}).click();
    await expect(doc.getByText('Expected result updated. No order, message or clinical completion was recorded.')).toBeVisible();
    async function worksheet(){
      await doc.getByRole('button',{name:'Consultations',exact:true}).first().click();
      await doc.locator('#scribe-patient').click();await doc.getByRole('option',{name:last+', Synthetic'}).click();
      await doc.getByText('Consultation tools: coverage, evidence and calculators',{exact:true}).click();await doc.getByText('Ontario drug coverage (ODB)',{exact:true}).click();
      await doc.getByLabel('Product identifier (DIN, PIN or NPN)').fill('99999999');await doc.getByRole('button',{name:'Check Ontario listing'}).click();
      await doc.getByRole('button',{name:'Prepare coverage paperwork'}).click();await doc.getByLabel('Paperwork pathway').selectOption('eap');
      await doc.getByRole('button',{name:'Check for a saved worksheet'}).click();}
    await worksheet();await doc.getByLabel('Documented therapy history, dates and outcomes (mark unknowns)').fill('Unfinished manual wording.');
    await doc.getByRole('button',{name:'Save draft to this chart'}).click();await expect(doc.getByText('Draft saved to this chart. Not submitted.')).toBeVisible();
    await doc.goto('/app');await worksheet();doc.once('dialog',d=>d.accept());await doc.getByRole('button',{name:'Resume saved worksheet'}).click();
    await expect(doc.getByLabel('Documented therapy history, dates and outcomes (mark unknowns)')).toHaveValue('Unfinished manual wording.');
    await doc.getByText('Ask this visit: Ontario guidance',{exact:true}).click();await doc.getByLabel('Your general question').fill('Synthetic unsupported general question');
    await doc.getByRole('button',{name:'Look up question'}).click();await expect(doc.getByText('No approved source answers this exact question. Try a listed question or review other sources.')).toBeVisible();
    const outbound:unknown[]=[];
    await doc.route('**/clinical/connected/research/search',async route=>{
      outbound.push(route.request().postDataJSON());await route.fulfill({json:{sources:[],total:'0',queryTranslation:'',retrievedAt:new Date().toISOString()}});
    });
    await doc.getByRole('button',{name:'Continue in PubMed research'}).click();
    const research=doc.getByRole('region',{name:'PubMed research draft'});
    await expect(research.getByLabel('Question to send to PubMed')).toHaveValue('Synthetic unsupported general question');
    const retrieve=research.getByRole('button',{name:'Retrieve PubMed sources'});await expect(retrieve).toBeDisabled();
    const check=research.getByRole('checkbox',{name:/I reviewed this exact query/});await check.check();
    await research.getByLabel('Question to send to PubMed').fill('Synthetic general research question');
    await expect(check).not.toBeChecked();await expect(retrieve).toBeDisabled();expect(outbound).toEqual([]);
    await check.check();await retrieve.click();await expect(research.getByText(/Retrieved 0 of 0/)).toBeVisible();
    expect(outbound).toEqual([{query:'Synthetic general research question',confirmed:true}]);
    expect((await db.query('SELECT id FROM public.care_cases WHERE patient_id=$1',[patientId])).rowCount).toBe(0);
  });
});
