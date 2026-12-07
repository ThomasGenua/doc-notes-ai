import {test,expect,API_URL,openApp} from './fixtures';

test.use({ locale: 'en-CA', timezoneId: 'America/Toronto' });

test('prepares Ontario paperwork and discovers scoped guidance without sharing chart or question text',async({alicePage:page})=>{
  test.setTimeout(75_000);
  if(!['localhost','127.0.0.1'].includes(new URL(API_URL).hostname))throw Error('Synthetic local API only.');
  await page.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));await openApp(page);
  const writes:{url:string;body:string}[]=[];
  page.on('request',r=>{if(r.method()==='POST')writes.push({url:r.url(),body:r.postData()??''});});
  await page.getByRole('button',{name:'Consultations',exact:true}).first().click();
  await page.getByText('Consultation tools: coverage, evidence and calculators',{exact:true}).click();
  await page.getByText('Ontario drug coverage (ODB)',{exact:true}).click();
  await page.getByLabel('Product identifier (DIN, PIN or NPN)').fill('99999999');await page.getByRole('button',{name:'Check Ontario listing'}).click();
  await page.getByRole('button',{name:'Prepare coverage paperwork'}).click();
  await page.getByLabel('Paperwork pathway').selectOption('eap');
  await page.getByLabel('Verified product, strength and form').fill('Synthetic product');
  await page.getByLabel('Documented indication').fill('Synthetic scenario');
  await page.getByLabel('Ministry criteria or reference reviewed').fill('Synthetic criteria fixture');
  await page.getByLabel('Documented therapy history, dates and outcomes (mark unknowns)').fill('SyntheticOutcomeNotRecorded');
  await page.getByLabel('Rationale and outstanding evidence').fill('Synthetic rationale, no clinical decision');
  await page.getByLabel('I checked the current Ministry criteria for this pathway and product.').check();
  await page.getByRole('button',{name:'Prepare editable draft'}).click();
  await expect(page.getByLabel('Editable worksheet — not submitted')).toHaveValue(/SyntheticOutcomeNotRecorded/);
  expect(writes.filter(r=>r.url.endsWith('/ontario-coverage')).map(r=>JSON.parse(r.body))).toEqual([{din:'99999999'}]);

  const research=page.getByRole('button',{name:'Research',exact:true}).first();
  if(!await research.isVisible()){const more=page.getByRole('button',{name:'More',exact:true});if(await more.isVisible())await more.click();else await page.getByRole('button',{name:'Tools',exact:true}).click();}
  await research.click();await page.getByText('Ask Canadian Guidance',{exact:true}).click();
  await page.getByLabel('Your general question').fill('SyntheticPrivateQuestion about toddler naps');
  await page.getByRole('button',{name:'Look up question'}).click();
  await expect(page.getByText(/Apparently healthy toddlers, ages 1–2/)).toBeVisible();
  await page.getByRole('button',{name:'Choose this exact question'}).first().click();
  await expect(page.getByLabel('Your general question')).toHaveValue(/toddlers aged 1–2/);
  await page.getByRole('button',{name:'Evidence review inbox',exact:true}).click();
  await page.getByRole('button',{name:'Clinic protocol source reviews'}).click();
  await expect(page.getByText('No protocol reviews in this view.')).toBeVisible();
  await page.getByRole('button',{name:'Requested topics in this clinic'}).click();
  await expect(page.getByText(/Share a topic category with your clinic/)).toBeVisible();
  expect(writes.some(r=>r.body.includes('SyntheticPrivateQuestion')||r.body.includes('SyntheticOutcomeNotRecorded'))).toBe(false);
});
