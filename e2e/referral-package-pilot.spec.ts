import {randomUUID} from 'node:crypto';
import {test,expect,API_URL,openApp,PATIENTS,listName} from './fixtures';
test('reviewed referral preparation becomes an approved downloadable package',async({alicePage:page})=>{
  test.setTimeout(120000);await page.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));
  const http=page.context().request,auth=await http.post(`${API_URL}/auth/refresh`),session=await auth.json() as {accessToken:string};const headers={Authorization:`Bearer ${session.accessToken}`};
  const patients=await http.get(`${API_URL}/data/patients?select=id&last_name=eq.${PATIENTS.alice[0].last}`,{headers}),patient=(await patients.json() as Array<{id:string}>)[0]!.id;
  async function action(path:string,data:unknown){const res=await http.post(`${API_URL}/clinical/connected/${path}`,{headers,data});expect(res.ok(),await res.text()).toBeTruthy();return res.json();}
  const context=await action('practice-work/context',{patientId:patient}),workId=randomUUID(),title=`Synthetic referral ${randomUUID()}`;
  await action('practice-work/create',{id:workId,patientId:patient,patientIdentityHash:context.patientIdentityHash,kind:'referral',title,dueOn:'2099-01-01',audience:'owner',assigneeId:null,practiceId:null,content:{instructions:'Synthetic minimum-necessary referral preparation.',questions:[{key:'q1',label:'Synthetic referral purpose?'}]},confirmed:true});
  await action('practice-work/respond',{id:workId,version:1,mutationId:randomUUID(),confirmed:true,answers:{q1:'Synthetic referral purpose.'}});
  await action('practice-work/review',{id:workId,version:2,mutationId:randomUUID(),confirmed:true,outcome:'Synthetic preparation reviewed.'});
  await openApp(page);await page.getByRole('button',{name:'Patients',exact:true}).first().click();await page.getByText(listName(PATIENTS.alice[0]),{exact:true}).first().click();await page.getByRole('tab',{name:'Clinical workflows',exact:true}).click();await page.getByRole('button',{name:'Practice follow-through',exact:true}).click();
  const panel=page.getByRole('region',{name:'Practice follow-through',exact:true});await panel.getByRole('button',{name:'Load shared work',exact:true}).click();
  const card=panel.getByRole('article').filter({has:page.getByRole('heading',{name:`Margaret Adeyemi — ${title}`,exact:true})});
  await card.getByText('Referral package builder · English controls',{exact:true}).click();await card.getByRole('button',{name:'Load referral preparation and packages'}).click();
  await card.getByLabel('Package title',{exact:true}).fill('Synthetic reviewed referral');await card.getByLabel('Recipient name',{exact:true}).fill('Synthetic specialist');await card.getByLabel('Verified destination',{exact:true}).fill('Synthetic destination');
  await card.getByLabel('Exact referral letter',{exact:true}).fill('Synthetic referral question. No attachments are required for this synthetic scenario.');
  await card.getByLabel('Destination requirements: one requirement | resolution per line',{exact:true}).fill('Supporting records | None required for synthetic scenario.');
  await card.getByRole('checkbox',{name:/I verified this patient, recipient, exact letter/}).check();await card.getByRole('button',{name:'Prepare package preview'}).click();
  await expect(card.getByText('Package draft · v1',{exact:true})).toBeVisible();await expect(card.getByText('Loading PDF preview…')).toHaveCount(0);
  const approve=card.getByRole('button',{name:'Approve exact package'});await expect(approve).toBeDisabled();await card.getByRole('checkbox',{name:/I inspected every letter page/}).check();await expect(approve).toBeEnabled();await approve.click();
  await expect(card.getByText('Package approved · v2',{exact:true})).toBeVisible();await card.getByRole('checkbox',{name:/I inspected every letter page/}).check();
  const download=page.waitForEvent('download');await card.getByRole('button',{name:'Download approved ZIP package'}).click();expect((await download).suggestedFilename()).toBe('reviewed-referral-package.zip');
  await page.setViewportSize({width:1440,height:1100});
  await card.locator('canvas').screenshot({path:'test-results/referral-package-approved.png'});
});
test('pilot records a synthetic observation without patient content',async({alicePage:page})=>{
  await page.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));await openApp(page);
  await page.getByText('Clinic pilot setup and measurements · English controls',{exact:true}).click();
  const panel=page.locator('details').filter({has:page.locator('summary').getByText('Clinic pilot setup and measurements · English controls',{exact:true})});
  await panel.getByLabel('Protocol name',{exact:true}).fill(`Synthetic pilot ${randomUUID()}`);
  for(const label of ['Clinic approval reference','Privacy and hosting approval reference','Participant consent reference','Forms, content and safety-check validation reference'])await panel.getByLabel(label,{exact:true}).fill('Synthetic rehearsal only');
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Toronto'}).format(new Date());
  await panel.getByLabel('Start date',{exact:true}).fill(today);await panel.getByLabel('End date',{exact:true}).fill(today);
  await panel.getByRole('checkbox',{name:/I confirmed the stated evidence/}).check();await panel.getByRole('button',{name:'Save pilot protocol'}).click();
  await panel.getByLabel('Observation date',{exact:true}).fill(today);await panel.getByLabel('Active minutes',{exact:true}).fill('12');await panel.getByRole('checkbox',{name:/These are actual measurements/}).check();await panel.getByRole('button',{name:'Record observation'}).click();
  await expect(panel.locator('tbody tr')).toHaveCount(1);await expect(panel.locator('tbody tr').first()).toContainText('referral');await expect(panel.locator('tbody tr').first()).toContainText('12');
  await panel.getByRole('table').screenshot({path:'test-results/clinic-pilot-observation.png'});
});
