import {randomUUID} from 'node:crypto';
import {test,expect,API_URL,openApp,PHYSICIANS,E2E_PASSWORD,PATIENTS} from './fixtures';
// Optional development qualification, not a requirement to enable pairing in CI.
test.skip(process.env.COMPANION_PAIRING_ENABLED!=='true','Explicit development pairing opt-in is required.');
test.beforeAll(()=>{
  if(process.env.COMPANION_PAIRING_ENABLED!=='true'||!['localhost','127.0.0.1'].includes(new URL(API_URL).hostname)||!['localhost','127.0.0.1'].includes(new URL(process.env.DATABASE_URL??'https://invalid').hostname))throw Error('Use the local synthetic database and development pairing server only.');
});
test('visit completion and research remain explicit and do not send patient context',async({alicePage:page})=>{
  await page.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));
  const http=page.context().request,auth=await (await http.post(`${API_URL}/auth/refresh`)).json() as {accessToken:string;user:{id:string}},headers={Authorization:`Bearer ${auth.accessToken}`};
  const patient=(await (await http.get(`${API_URL}/data/patients?select=id&last_name=eq.${PATIENTS.alice[0].last}`,{headers})).json() as {id:string}[])[0]!.id;
  const title=`Synthetic workbench ${randomUUID()}`;
  const saved=await http.post(`${API_URL}/data/patient_notes`,{headers,data:{physician_id:auth.user.id,patient_id:patient,patient_name:'Synthetic fixture',chief_complaint:title,notes:'Plan:\nA fictional discussion only.',status:'draft'}});expect(saved.ok(),await saved.text()).toBeTruthy();
  await openApp(page);await page.getByRole('button',{name:'Clinical Notes',exact:true}).first().click();await page.getByText(title,{exact:true}).click();
  const guide=page.getByRole('region',{name:'Finish this visit',exact:true});await guide.getByRole('button',{name:'Finish this visit',exact:true}).click();
  await expect(guide.getByText('No filing confirmation',{exact:true})).toBeVisible();await expect(guide.getByText('Note still needs signing')).toBeVisible();
  await guide.getByRole('button',{name:'Open next review step'}).click();await expect(guide.getByRole('button',{name:'Open signing review'})).toBeVisible();
  await page.getByText('Research question and appraisal',{exact:true}).click();
  await expect(page.getByLabel('Population or condition')).toHaveValue('');await expect(page.getByRole('link',{name:'Open PubMed search'})).toHaveCount(0);
  await page.getByLabel('Population or condition').fill('Adults');await page.getByLabel('Intervention or exposure').fill('Exercise');await page.getByRole('checkbox',{name:/I reviewed this exact query/}).check();
  const link=page.getByRole('link',{name:'Open PubMed search'});await expect(link).toHaveAttribute('href',/pubmed\.ncbi\.nlm\.nih\.gov/);
  await page.getByLabel('Intervention or exposure').fill('Sleep');await expect(link).toHaveCount(0);
  await guide.screenshot({path:'test-results/connected-visit-status.png'});
  await page.getByText('Research question and appraisal',{exact:true}).locator('..').screenshot({path:'test-results/connected-research-workbench.png'});
});
test('two browser devices pair real synthetic audio and stop on disconnect without starting the scribe',async({alicePage:desktop,browser})=>{
  test.setTimeout(120000);await desktop.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));await openApp(desktop);
  const patient={first:'Synthetic',last:`Companion-${randomUUID().slice(0,8)}`};
  await desktop.getByRole('button',{name:'Patients',exact:true}).first().click();await desktop.getByRole('button',{name:'Add Patient',exact:true}).first().click();
  await desktop.locator('#firstName').fill(patient.first);await desktop.locator('#lastName').fill(patient.last);await desktop.getByRole('button',{name:'Save',exact:true}).click();
  await desktop.getByRole('button',{name:'Consultations',exact:true}).first().click();await desktop.locator('#scribe-patient').click();await desktop.getByRole('option',{name:`${patient.last}, ${patient.first}`}).click();
  await desktop.getByText('Use a phone microphone (development)',{exact:true}).click();
  const created=desktop.waitForResponse(r=>r.url().endsWith('/companion/create')&&r.request().method()==='POST');await desktop.getByRole('button',{name:'Pair phone microphone',exact:true}).click();
  const response=await created;expect(response.ok(),await response.text()).toBeTruthy();const pair=await response.json() as {invite:string};
  const phoneContext=await browser.newContext({baseURL:new URL(desktop.url()).origin,viewport:{width:390,height:844}});
  try{
    const login=await phoneContext.request.post(`${API_URL}/auth/login`,{data:{email:PHYSICIANS.alice.email,password:E2E_PASSWORD}});expect(login.ok(),await login.text()).toBeTruthy();
    const phone=await phoneContext.newPage();await phone.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));
    const aiRequests:string[]=[];desktop.on('request',r=>{if(/\/transcribe|\/ai\//.test(r.url()))aiRequests.push(r.url());});
    await phone.goto(`/companion#${pair.invite}`);await phone.getByRole('button',{name:'Join desktop pairing'}).click();
    await expect(phone.getByText(new RegExp(patient.last))).toBeVisible();await desktop.getByRole('button',{name:'Patient and code match — allow phone'}).click();
    await phone.getByRole('checkbox',{name:/I confirmed the patient, devices/}).check();await phone.getByRole('button',{name:'Start sharing microphone',exact:true}).click();
    await expect(desktop.getByText('Phone microphone connected',{exact:true})).toBeVisible({timeout:30000});
    expect(aiRequests).toHaveLength(0);await phone.screenshot({path:'test-results/phone-companion-connected.png'});
    await phone.getByRole('button',{name:'Stop sharing microphone',exact:true}).click();
    await expect(desktop.getByText('Phone disconnected — computer microphone will not start automatically.',{exact:true})).toBeVisible({timeout:15000});
    expect(aiRequests).toHaveLength(0);
  }finally{await phoneContext.close();}
});
