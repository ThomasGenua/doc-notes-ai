import { readFile } from 'node:fs/promises';
import { test, expect, API_URL, openApp } from './fixtures';

test('sign-in location features local evidence, and a saved choice follows only its clinician', async ({alicePage: page,bobPage}) => {
  test.setTimeout(100_000);
  const url=new URL(API_URL);
  if (!['localhost','127.0.0.1'].includes(url.hostname)) throw Error('This test requires the local synthetic accounts.');
  await page.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));
  await bobPage.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));
  const cdp=await page.context().newCDPSession(page);
  async function visit(zone:string) {
    await cdp.send('Emulation.setTimezoneOverride',{timezoneId:zone});
    await openApp(page);
  }
  const http=page.context().request;
  const session=await http.post(API_URL+'/auth/refresh');
  expect(session.ok()).toBeTruthy();
  const headers={Authorization:'Bearer '+(await session.json()).accessToken};
  const endpoint=API_URL+'/account/workspace-region';
  const previous=(await (await http.get(endpoint,{headers})).json()).preference;
  const select=page.getByLabel('Featured resources',{exact:true});
  async function choose(value:string) {
    await page.getByRole('button',{name:'Change featured region'}).click();
    await select.selectOption(value);
    await expect(page.getByText('Featured region saved.')).toBeVisible();
  }
  try {
    const reset=await http.put(endpoint,{headers,data:{previous,preference:'auto'}});
    expect(reset.ok()).toBeTruthy();
    await visit('America/New_York');
    await expect(page.getByRole('link',{name:'USPSTF recommendations'})).toBeVisible();
    await page.getByRole('button',{name:'Open research workspace'}).click();
    await expect(page.getByRole('link',{name:'DailyMed drug labels'})).toBeVisible();
    await page.getByText('Review a regional benchmark',{exact:true}).click();
    await expect(page.getByLabel('Patient-free question')).toHaveValue(/USPSTF/);
    const downloaded=page.waitForEvent('download');
    await page.getByRole('button',{name:'Download benchmark worksheet'}).click();
    const file=await (await downloaded).path();
    expect(file).toBeTruthy();
    const packet=JSON.parse(await readFile(file!,'utf8'));
    expect(packet.region).toBe('US');
    expect(packet.cases).toHaveLength(25);
    await page.getByLabel('Resume benchmark file').setInputFiles(file!);
    await expect(page.getByLabel('Patient-free question')).toHaveValue(packet.cases[0].question);
    await page.getByRole('button',{name:'Personal learning journal',exact:true}).click();
    await expect(page.getByRole('button',{name:'Export personal learning log (.csv)'})).toBeVisible();
    await expect(page.getByRole('link',{name:'Download Canadian CPD partner review worksheet'})).toHaveCount(0);

    await visit('Europe/London');
    await expect(page.getByRole('link',{name:'NICE guidance'})).toBeVisible();
    await choose('practice');
    await visit('Europe/London');
    await expect(page.getByRole('link',{name:'Canadian Immunization Guide'})).toBeVisible();
    await choose('GB');
    await visit('America/Toronto');
    await expect(page.getByRole('link',{name:'NICE guidance'})).toBeVisible();
    expect((await (await http.get(endpoint,{headers})).json()).profileCountry).toBe('CA');
    const bobClock=await bobPage.context().newCDPSession(bobPage);
    await bobClock.send('Emulation.setTimezoneOverride',{timezoneId:'America/New_York'});
    await openApp(bobPage);
    await expect(bobPage.getByRole('link',{name:'USPSTF recommendations'})).toBeVisible();
    await bobClock.detach();
    await choose('auto');
    await visit('Australia/Sydney');
    await expect(page.getByRole('link',{name:'WHO guidance'})).toBeVisible();
  } finally {
    const latest=await (await http.get(endpoint,{headers})).json();
    const restored=await http.put(endpoint,{headers,data:{previous:latest.preference,preference:previous}});
    expect(restored.ok()).toBeTruthy();
    await cdp.detach();
  }
});
