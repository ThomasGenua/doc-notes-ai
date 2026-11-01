import {randomUUID} from 'node:crypto';
import {test,expect,openApp,PATIENTS,listName} from './fixtures';

test('note navigation keeps failed saves on screen and leaves only after a confirmed draft save',async({alicePage:page})=>{
  const complaint=`Synthetic navigation ${randomUUID()}`,text='Synthetic clinician-entered draft. Not signed.';
  await openApp(page);
  await page.getByRole('button',{name:'New Note',exact:true}).first().click();
  await page.locator('#note-patient').click();
  await page.getByRole('option',{name:listName(PATIENTS.alice[0])}).click();
  await page.locator('#chiefComplaint').fill(complaint);await page.locator('#notes').fill(text);
  await page.getByRole('button',{name:'Dashboard',exact:true}).first().click();
  const guard=page.getByRole('alertdialog');await expect(guard.getByText('Unsaved work',{exact:true})).toBeVisible();
  await guard.getByRole('button',{name:'Stay',exact:true}).click();await expect(page.locator('#notes')).toHaveValue(text);
  await page.route('**/data/patient_notes*',async route=>{
    if(route.request().method()==='POST')await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Synthetic save failure'})});
    else await route.continue();
  });
  await page.getByRole('button',{name:'Dashboard',exact:true}).first().click();await guard.getByRole('button',{name:'Save and leave',exact:true}).click();
  await expect(guard.getByRole('alert')).toBeVisible();await expect(page.locator('#notes')).toHaveValue(text);
  await page.unroute('**/data/patient_notes*');await guard.getByRole('button',{name:'Save and leave',exact:true}).click();
  await expect(guard).toHaveCount(0);await expect(page.getByText('Welcome back',{exact:false})).toBeVisible();
  await page.reload();await page.getByRole('button',{name:'Clinical Notes',exact:true}).first().click();
  await page.getByText(complaint,{exact:true}).first().click();
  await expect(page.locator('#notes')).toHaveValue(text);
  await expect(page.getByText('Edit Note',{exact:true})).toBeVisible();
});
