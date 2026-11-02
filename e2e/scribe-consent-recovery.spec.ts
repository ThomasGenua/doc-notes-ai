import { test,expect,openApp,PATIENTS,listName } from './fixtures';

test('notice and consent outages recover explicitly without losing the transcript or silently enabling AI',async({alicePage:page})=>{
  await page.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));
  let noticeAvailable=false,consentAttempts=0;
  await page.route('**/ai/boundary',route=>noticeAvailable?route.continue():route.fulfill({status:503,json:{error:'Synthetic notice outage'}}));
  await page.route('**/patients/*/ai-consent',route=>{
    if(route.request().method()!=='POST')return route.continue();
    consentAttempts++;
    return consentAttempts===1?route.abort('connectionreset'):route.continue();
  });
  await openApp(page);await page.getByRole('button',{name:'Consultations',exact:true}).first().click();
  await page.locator('#scribe-patient').click();await page.getByRole('option',{name:listName(PATIENTS.alice[0]),exact:true}).click();
  const transcript='Synthetic retained transcript during a consent outage.';
  await page.locator('#transcript').fill(transcript);
  const checkbox=page.locator('#scribe-ai-consent'),generate=page.getByRole('button',{name:/Generate .* Note/});
  await expect(checkbox).toBeDisabled();await expect(generate).toBeDisabled();
  noticeAvailable=true;await page.getByRole('button',{name:'Retry processing notice',exact:true}).click();
  await expect(checkbox).toBeEnabled();await expect(checkbox).not.toBeChecked();
  expect(consentAttempts).toBe(0);await expect(generate).toBeDisabled();
  // This save is deliberately refused and the checkbox resets. check() would
  // incorrectly require a lasting checked state after the failed request.
  await checkbox.click();await expect(page.getByText('Consent save not confirmed. Recording and drafting remain blocked.',{exact:true})).toBeVisible();
  await expect(generate).toBeDisabled();await expect(checkbox).not.toBeChecked();expect(consentAttempts).toBe(1);
  const response=page.waitForResponse(r=>/\/patients\/[^/]+\/ai-consent$/.test(new URL(r.url()).pathname)&&r.request().method()==='POST');
  await page.getByRole('button',{name:'Confirm consent and retry',exact:true}).click();expect((await response).ok()).toBe(true);
  await expect(page.getByText('Consent saved for this patient.',{exact:true})).toBeVisible();
  await expect(generate).toBeEnabled();await expect(page.locator('#transcript')).toHaveValue(transcript);
  expect(consentAttempts).toBe(2); // No AI generation or automatic consent replay.
});
