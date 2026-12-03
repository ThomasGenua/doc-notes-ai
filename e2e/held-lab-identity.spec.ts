import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {test,expect,API_URL,openApp} from './fixtures';

for(const delivery of ['feed','manual paste'] as const) test(delivery+': two charts share a name and birth date; only the independently confirmed chart receives the held lab',async({alicePage:page})=>{
  const url=process.env.DATABASE_ADMIN_URL;
  if(!url||![url,API_URL].every(u=>['localhost','127.0.0.1'].includes(new URL(u).hostname)))throw Error('Synthetic localhost fixtures only.');
  const db=new (createRequire(new URL('../server/package.json',import.meta.url))('pg').Client)({connectionString:url});
  const http=page.context().request,session=await http.post(API_URL+'/auth/refresh');expect(session.ok()).toBeTruthy();
  const {user,accessToken}=await session.json(),twins=[randomUUID(),randomUUID()],control='SYNTH-'+randomUUID(),last='Collision'+control.slice(-8);
  const rows=async()=>(await db.query('SELECT patient_id,released_to_patient FROM public.lab_results WHERE physician_id=$1 AND (patient_id=ANY($2::uuid[]) OR patient_name=$3)',[user.id,twins,'Synthetic '+last])).rows;
  const intakes=async()=>(await db.query('SELECT h.intake_id,i.state,h.raw_message FROM public.inbound_hl7_messages h JOIN public.document_intakes i ON i.id=h.intake_id WHERE h.physician_id=$1 AND h.control_id=$2',[user.id,control])).rows;
  await db.connect();let intakeId:string|undefined;
  try{
    await db.query("INSERT INTO public.patients(id,physician_id,first_name,last_name,date_of_birth) SELECT unnest($1::uuid[]),$2,'Synthetic',$3,'1990-01-01'",[twins,user.id,last]);
    const sourceId=delivery==='feed'?'external^^^LAB':twins[1]+'^^^GPTDOC';
    const payload=['MSH|^~\\&|LAB|TEST|GPTDOC|TEST|20261202||ORU^R01|'+control+'|P|2.5','PID|||'+sourceId+'||'+last+'^Synthetic||19900101',
      'OBR|1|||S^Synthetic panel|||20261201','OBX|1|NM|K^Synthetic observation||7.4|unit|4-9|N|||F'].join('\r');
    await page.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));
    await openApp(page);await page.getByRole('button',{name:'End of Day',exact:true}).first().click();
    await page.getByText('Incoming document sorting',{exact:true}).click();
    if(delivery==='feed'){
      const received=await http.post(API_URL+'/interop/hl7/oru',{headers:{Authorization:'Bearer '+accessToken},data:{payload}});
      expect(received.status()).toBe(202);const receipt=await received.json();intakeId=receipt.intakeId;expect(receipt.held).toBe(true);
    }else{
      await page.getByRole('button',{name:'Paste a lab message'}).click();const paste=page.getByRole('group',{name:'Manual lab intake'});
      const field=paste.getByLabel('HL7 message text');await field.fill(payload.replace(/\r/g,'\n'));const original=await field.inputValue();
      await paste.getByRole('button',{name:'Preview lab message'}).click();expect(await intakes()).toEqual([]);expect(await rows()).toEqual([]);
      await page.route('**/interop/hl7/inbound',async route=>{
        const persisted=await route.fetch();expect(persisted.status()).toBe(202);await route.abort('failed');
      },{times:1});
      const send=paste.getByRole('button',{name:'Send to identity holding queue'});await send.click();
      await expect(paste.getByRole('alert')).toContainText('Receipt not confirmed');await expect(field).toHaveValue(original);
      const records=await intakes();expect(records).toHaveLength(1);intakeId=records[0].intake_id;
      expect(records[0]).toMatchObject({state:'held',raw_message:original});expect(await rows()).toEqual([]);
      await send.click();await expect(paste.getByRole('status')).toContainText('Previously received');
      expect((await intakes()).map((r:{intake_id:string})=>r.intake_id)).toEqual([intakeId]);
    }
    expect(await rows()).toEqual([]);
    await page.getByRole('button',{name:'Refresh sorting queue'}).click();
    await page.getByText('inbound-hl7-'+control+'.hl7',{exact:true}).locator('..').getByRole('button',{name:'Review incoming lab'}).click();
    const review=page.getByRole('group',{name:'Review incoming lab'});await review.getByRole('button',{name:'Show source report'}).click();
    await expect(review.getByText(/Synthetic observation: 7.4/)).toBeVisible();await review.getByLabel('Independently verified full health card or chart ID').fill(twins[1]!);
    await review.getByRole('button',{name:'Verify destination chart'}).click();const file=review.getByRole('button',{name:'File these lab results'});
    await expect(file).toBeVisible();await expect(file).toBeDisabled();expect(await rows()).toEqual([]);
    await review.getByRole('checkbox',{name:'I independently verified this patient and these final results.'}).check();await file.click();
    await expect(review.getByText('Filed to chart. Patient contact is not recorded.')).toBeVisible();
    expect(await rows()).toEqual([{patient_id:twins[1],released_to_patient:false}]);
  }finally{
    try{await db.query('BEGIN');await db.query("SET LOCAL app.allow_destructive_purge='on'");
      await db.query('DELETE FROM public.lab_results WHERE physician_id=$1 AND (patient_id=ANY($2::uuid[]) OR patient_name=$3)',[user.id,twins,'Synthetic '+last]);
      await db.query('DELETE FROM public.interop_messages WHERE physician_id=$1 AND control_id=$2',[user.id,control]);
      await db.query('DELETE FROM public.inbound_hl7_messages WHERE physician_id=$1 AND control_id=$2',[user.id,control]);
      if(intakeId)await db.query('DELETE FROM public.document_intakes WHERE physician_id=$1 AND id=$2',[user.id,intakeId]);
      await db.query('DELETE FROM public.patients WHERE physician_id=$1 AND id=ANY($2::uuid[])',[user.id,twins]);await db.query('COMMIT');
    }finally{await db.end();}
  }
});
