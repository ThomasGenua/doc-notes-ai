import {randomUUID} from 'node:crypto';
import {test,expect,API_URL,openApp,PHYSICIANS,PATIENTS} from './fixtures';

// Real API, RLS-constrained database and two separate authenticated browsers.
// Synthetic records remain in the disposable qualification database.
test('verified colleague accepts an invitation and coverage before an explicit handoff',async({alicePage:page,bobPage})=>{
  test.setTimeout(180000);
  page.setDefaultTimeout(15000);bobPage.setDefaultTimeout(15000);
  for(const browser of [page,bobPage])await browser.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));
  const http=page.context().request,auth=await http.post(`${API_URL}/auth/refresh`);
  expect(auth.ok()).toBeTruthy();const session=await auth.json() as {accessToken:string;user:{id:string}};
  const headers={Authorization:`Bearer ${session.accessToken}`},name=`Synthetic continuity ${randomUUID()}`,title=`Synthetic coverage task ${randomUUID()}`;
  const created=await http.post(`${API_URL}/rpc/create_practice`,{headers,data:{p_name:name}});
  expect(created.ok()).toBeTruthy();const practice=(await created.json() as {id:string}).id;
  const patients=await http.get(`${API_URL}/data/patients?select=id&last_name=eq.${PATIENTS.alice[0].last}`,{headers});
  const patient=(await patients.json() as Array<{id:string}>)[0]!.id;
  const taskResponse=await http.post(`${API_URL}/data/tasks`,{headers:{...headers,Prefer:'return=representation'},data:{physician_id:session.user.id,patient_id:patient,title}});
  expect(taskResponse.ok()).toBeTruthy();
  await openApp(page);await page.getByText('Clinic invitations',{exact:true}).click();
  const invitations=page.getByText('Clinic invitations',{exact:true}).locator('..');
  await invitations.getByRole('button',{name:'Load invitations',exact:true}).click();
  await invitations.getByRole('combobox',{name:'Practice',exact:true}).selectOption(practice);
  await invitations.getByRole('textbox',{name:'Email Address',exact:true}).fill(PHYSICIANS.bob.email);
  // A clinician colleague is a provider. Staff is office staff: its link opens the front desk (front-desk-arrival.spec.ts).
  await invitations.getByRole('combobox',{name:'Role',exact:true}).selectOption('provider');
  await invitations.getByRole('checkbox').check();
  await invitations.getByRole('button',{name:'Create invitation',exact:true}).click();
  const link=await invitations.getByRole('textbox',{name:'Invitation link',exact:true}).inputValue();
  await bobPage.goto(link);
  const received=bobPage.getByText('Clinic invitations',{exact:true}).locator('..');
  await expect(received.getByText(`${PHYSICIANS.alice.email} → ${PHYSICIANS.bob.email}`,{exact:true})).toBeVisible();
  await received.getByRole('button',{name:'Accept invitation',exact:true}).click();
  await expect(received.getByRole('button',{name:'Accept invitation',exact:true})).toHaveCount(0);
  // Acceptance creates membership, not chart access.
  const bobAuth=await bobPage.context().request.post(`${API_URL}/auth/refresh`);
  const bobSession=await bobAuth.json() as {accessToken:string;user:{id:string}};
  const privateChart=await bobPage.context().request.get(`${API_URL}/data/patients?id=eq.${patient}`,{headers:{Authorization:`Bearer ${bobSession.accessToken}`}});
  expect(await privateChart.json()).toEqual([]);
  await page.getByText('Clinic action inbox',{exact:true}).click();
  await page.getByText('Away dates and backup colleague',{exact:true}).click();
  await page.getByRole('button',{name:'Load coverage settings',exact:true}).click();
  await page.getByRole('combobox',{name:'Backup colleague',exact:true}).selectOption(`${practice}:${bobSession.user.id}`);
  await page.getByLabel('Away from',{exact:true}).fill('2099-01-01');
  await page.getByLabel('Away through',{exact:true}).fill('2099-01-07');
  await page.getByRole('checkbox',{name:'Request these dates from this colleague. New or changed dates require their acceptance.',exact:true}).check();
  await page.getByRole('button',{name:'Save away dates',exact:true}).click();
  await expect(page.getByText('Awaiting colleague response',{exact:true})).toBeVisible();
  await bobPage.getByText('Clinic action inbox',{exact:true}).click();
  await bobPage.getByText('Coverage requests and checklist',{exact:true}).click();
  await bobPage.getByRole('button',{name:'Requests assigned to me',exact:true}).click();
  await expect(bobPage.getByText(`${PHYSICIANS.alice.fullName} · ${name}`,{exact:true})).toBeVisible();
  bobPage.once('dialog',dialog=>dialog.accept());
  await bobPage.getByRole('button',{name:'Accept coverage',exact:true}).click();
  await expect(bobPage.getByText('Coverage requests and checklist',{exact:true}).locator('..').getByText('Accepted',{exact:true})).toBeVisible();
  await page.getByText('Coverage requests and checklist',{exact:true}).click();
  await page.getByRole('button',{name:'My outstanding-work checklist',exact:true}).click();
  const task=page.getByRole('heading',{name:title,exact:true}).locator('..');
  await expect(task.getByText('Not covered by the accepted backup',{exact:true})).toBeVisible();
  await task.getByRole('button',{name:'Review and assign this handoff',exact:true}).click();
  const panel=page.getByText('Coverage requests and checklist',{exact:true}).locator('..');
  await expect(panel.getByRole('combobox',{name:'Assigned colleague',exact:true})).toBeDisabled();
  await panel.getByRole('textbox',{name:'Shared handoff title',exact:true}).fill(title);
  await panel.getByRole('textbox',{name:'Instructions shared with this colleague',exact:true}).fill('Synthetic instructions explicitly reviewed for sharing.');
  await panel.getByRole('checkbox',{name:'I checked what will be shared with this colleague.',exact:true}).check();
  await panel.getByRole('button',{name:'Assign handoff',exact:true}).click();
  await expect(panel.getByText('Handoff assigned',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'My outstanding-work checklist',exact:true}).click();
  await expect(task.getByText('Assigned to backup — completion still pending',{exact:true})).toBeVisible();
});
