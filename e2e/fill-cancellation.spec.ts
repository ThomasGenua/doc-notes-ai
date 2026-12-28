import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {test,expect,E2E_PASSWORD,FRONT_DESK_ACCOUNTS,API_URL} from './fixtures';

test('reception records phone consent, fills a cancellation and sees the confirmed replacement after reload',async({page})=>{
  const url=process.env.DATABASE_ADMIN_URL;
  if(!url||![url,API_URL].every(u=>['localhost','127.0.0.1'].includes(new URL(u).hostname)))throw Error('Synthetic localhost fixtures only.');
  const db=new (createRequire(new URL('../server/package.json',import.meta.url))('pg').Client)({connectionString:url});await db.connect();
  const candidate=randomUUID(),original=randomUUID(),slot=randomUUID(),suffix=candidate.slice(0,8);
  const when=new Date(Date.now()+3*86400000);when.setUTCHours(17,15,0,0);const day=when.toISOString().slice(0,10);
  const clinician=(await db.query('SELECT id FROM public.users WHERE email=$1',[FRONT_DESK_ACCOUNTS.clinician.email])).rows[0]?.id;
  try{
    await db.query("INSERT INTO public.patients(id,physician_id,first_name,last_name,phone) VALUES($1,$2,'Synthetic',$3,'4165550101'),($4,$2,'Original',$5,'4165550102')",[candidate,clinician,'Waiting'+suffix,original,'Cancelled'+suffix]);
    await db.query("INSERT INTO public.appointments(id,physician_id,patient_id,patient_name,appointment_type,scheduled_at,duration_minutes,status) VALUES($1,$2,$3,$4,'follow-up',$5,15,'scheduled')",[slot,clinician,original,'Original Cancelled'+suffix,when]);
    await page.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));
    await page.goto('/front-desk');await page.locator('#email').fill(FRONT_DESK_ACCOUNTS.staff.email);
    await page.locator('#password').fill(E2E_PASSWORD);await page.getByRole('button',{name:'Sign In',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Front desk',level:1})).toBeVisible();
    await page.getByLabel('Date',{exact:true}).fill(day);
    await page.getByRole('button',{name:'Book visit',exact:true}).first().click();
    const dialog=page.getByRole('dialog');await dialog.getByLabel('Name, date of birth or health card number').fill('Waiting'+suffix);
    await dialog.getByRole('button',{name:'Search',exact:true}).click();await dialog.getByRole('button',{name:'Select',exact:true}).click();
    await dialog.getByRole('button',{name:'Short-notice list'}).click();await dialog.getByLabel('Available from').fill(day);
    await dialog.getByLabel('Available through').fill(day);await dialog.getByLabel('Patient agreed to phone calls for matching openings.').check();
    await dialog.getByRole('button',{name:'Save short-notice opt-in'}).click();await expect(dialog.getByText(/Opted in until/)).toBeVisible();
    await page.keyboard.press('Escape');await expect(dialog).toBeHidden();
    const cancelled=page.getByRole('group',{name:new RegExp('Original Cancelled'+suffix+'$')});
    await cancelled.getByRole('button',{name:'Cancel visit',exact:true}).click();await cancelled.getByRole('button',{name:'Yes, cancel it'}).click();
    await cancelled.getByRole('button',{name:'Fill this cancellation'}).click();await expect(cancelled.getByRole('button',{name:'Hold for my call'})).toBeVisible();
    await cancelled.getByRole('button',{name:'Hold for the longest waiting match'}).click();
    await expect(cancelled.getByText('4165550101')).toBeVisible();await cancelled.getByRole('button',{name:'Patient accepts — book this slot'}).click();
    await expect(page.getByRole('group',{name:new RegExp('Synthetic Waiting'+suffix+'$')})).toBeVisible();
    await page.reload();await page.getByLabel('Date',{exact:true}).fill(day);
    await expect(page.getByRole('group',{name:new RegExp('Synthetic Waiting'+suffix+'$')})).toBeVisible();
    expect((await db.query("SELECT count(*)::int n FROM public.appointments WHERE patient_id=$1 AND scheduled_at=$2 AND status='scheduled'",[candidate,when])).rows[0].n).toBe(1);
  }finally{
    try{await db.query('BEGIN');await db.query("SET LOCAL app.allow_destructive_purge='on'");
      await db.query('DELETE FROM private.short_notice_entries WHERE patient_id=$1 AND clinician_id=$2',[candidate,clinician]);
      await db.query('DELETE FROM public.appointment_waitlist WHERE patient_id=$1 AND physician_id=$2',[candidate,clinician]);
      await db.query('DELETE FROM public.appointments WHERE patient_id=ANY($1::uuid[]) AND physician_id=$2',[[candidate,original],clinician]);
      await db.query('DELETE FROM public.patients WHERE id=ANY($1::uuid[]) AND physician_id=$2',[[candidate,original],clinician]);await db.query('COMMIT');
    }finally{await db.end();}
  }
});
