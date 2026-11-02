import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { test, expect, openApp, PATIENTS, listName } from './fixtures';

const { PDFDocument } = createRequire(new URL('../server/package.json', import.meta.url))('pdf-lib') as typeof import('../server/node_modules/pdf-lib');

// Real browser, API and restricted database. No clinical data, model call or
// external delivery. The synthetic records remain in the disposable test DB.
test('original PDF drafts survive reload and require a rendered, reviewed export', async ({ alicePage: page }, testInfo) => {
  test.setTimeout(180000);
  page.setDefaultTimeout(15000);
  // Structure/timing only: never archive request/response bodies or call tokens.
  const phases: Array<{ phase: string; status?: number; elapsedMs: number }> = [];
  const started = Date.now();
  page.on('response', response => {
    const path = new URL(response.url()).pathname;
    if (/^\/clinical\/connected\/pdf\/[a-z-]+$/.test(path)) phases.push({ phase: path, status: response.status(), elapsedMs: Date.now() - started });
  });
  page.on('download', () => phases.push({ phase: 'browser-download', elapsedMs: Date.now() - started }));
  try {
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  const name = `Synthetic original form ${randomUUID()}`;
  const doc = await PDFDocument.create(), paper = doc.addPage([612,792]);
  paper.drawText('Synthetic clinic form — no patient information', {x:40,y:740,size:14});
  doc.getForm().createTextField('reason').addToPage(paper,{x:40,y:620,width:500,height:70});
  const bytes = await doc.save();
  const openForms = async (target=page) => {
    await openApp(target);
    await target.getByRole('button',{name:'Patients',exact:true}).first().click();
    await target.getByText(listName(PATIENTS.alice[0]),{exact:true}).first().click();
    await target.getByRole('tab',{name:'Clinical workflows',exact:true}).click();
    await target.getByRole('button',{name:'Original PDF forms',exact:true}).click();
  };
  await openForms();
  await page.getByText('Add a reusable blank PDF',{exact:true}).click();
  await page.getByLabel('Blank PDF (maximum 3 MB, 20 pages)',{exact:true}).setInputFiles({name:`${name}.pdf`,mimeType:'application/pdf',buffer:Buffer.from(bytes)});
  await expect(page.getByLabel('Template name',{exact:true})).toHaveValue(name);
  await expect(page.getByText('Loading PDF preview…',{exact:true})).toHaveCount(0);
  await expect(page.getByText('The PDF preview could not be rendered.',{exact:true})).toHaveCount(0);
  await page.getByLabel('This is a blank, unsigned template with no patient information. I checked every field mapping and answer type.').check();
  await page.getByRole('button',{name:'Save reusable PDF template',exact:true}).click();
  const editor = page.getByRole('region',{name,exact:true});
  await expect(editor).toBeVisible();
  await editor.getByRole('textbox',{name:'Answer',exact:true}).fill('Synthetic answer retained after reload.');
  await expect(editor.getByText('Draft saved',{exact:true})).toBeVisible();
  await openForms();
  await page.getByRole('button',{name:'Resume saved forms',exact:true}).click();
  const saved = page.getByText(name,{exact:false}).locator('..');
  await expect(saved).toBeVisible();
  const opening = page.waitForResponse(response=>response.url().endsWith('/pdf/open-draft')&&response.request().method()==='POST');
  await saved.getByRole('button',{name:'Resume draft',exact:true}).click();
  expect((await opening).ok()).toBeTruthy();
  await expect(editor.getByRole('textbox',{name:'Answer',exact:true})).toHaveValue('Synthetic answer retained after reload.',{timeout:30000});
  const approve = editor.getByLabel('I reviewed every field and checked the PDF layout. Approve these exact answers for export.');
  const exportButton = editor.getByRole('button',{name:'Export reviewed original-layout PDF',exact:true});
  await expect(approve).toBeDisabled();
  await editor.getByLabel('I reviewed this answer, or intentionally left this optional field blank.').check();
  await expect(approve).toBeDisabled();
  await editor.getByRole('button',{name:'Preview layout in this app',exact:true}).click();
  await expect(approve).toBeEnabled({timeout:30000});
  await expect(exportButton).toBeDisabled();
  await editor.locator('canvas').screenshot({path:'test-results/connected-pdf-preview.png'});
  await approve.check();
  // Inject one transport rate-limit response, not a rendered PDF. All actual
  // preview/archive/download bytes still come from the real API and database.
  const exportIds:string[]=[];
  let refused=false;
  await page.route('**/clinical/connected/pdf/export',async route=>{
    exportIds.push(route.request().postDataJSON().id);
    if(!refused){refused=true;return route.fulfill({status:429,headers:{'Retry-After':'2'},json:{error:'Synthetic rate limit',code:'rate_limited',retryAfterSeconds:2}});}
    await route.continue();
  });
  const downloadReady = page.waitForEvent('download',{timeout:90000});
  void downloadReady.catch(()=>{}); // assertion/teardown failures must not leave an unhandled waiter
  let exported=false;
  for(let attempt=0;attempt<3;attempt++){
    const responseReady=page.waitForResponse(r=>r.url().endsWith('/pdf/export')&&r.request().method()==='POST');
    await editor.getByRole('button',{name:attempt?'Retry PDF export':'Export reviewed original-layout PDF',exact:true}).click();
    const response=await responseReady;
    if(response.status()!==429){expect(response.ok(),await response.text()).toBe(true);exported=true;break;}
    expect((await response.json()).code).toBe('rate_limited');
    const retry=editor.getByRole('button',{name:'Retry PDF export',exact:true});
    if(attempt===0)await expect(retry).toBeDisabled();
    await expect(editor.getByText('Export was not confirmed. Your answers and review are kept. Retry uses the same copy.',{exact:true})).toBeVisible();
    await expect(editor.getByRole('textbox',{name:'Answer',exact:true})).toHaveValue('Synthetic answer retained after reload.');
    await expect(approve).toBeChecked();
    // Explicit user retry only, after the real server's Retry-After interval.
    await expect(retry).toBeEnabled({timeout:65000});
    expect(exportIds).toHaveLength(attempt+1);
  }
  expect(exported,'The bounded, explicit rate-limit recovery must produce an export').toBe(true);
  expect(new Set(exportIds).size).toBe(1);
  const download = await downloadReady;
  expect(await download.failure()).toBeNull();
  const approvedBytes=await readFile((await download.path())!);
  const output = await PDFDocument.load(approvedBytes);
  expect(output.getForm().getTextField('reason').getText()).toBe('Synthetic answer retained after reload.');
  const sameCopyReady = page.waitForEvent('download');
  await editor.getByRole('button', { name: 'Download the same archived PDF again', exact: true }).click();
  expect(await readFile((await (await sameCopyReady).path())!)).toEqual(approvedBytes);
  await editor.getByRole('textbox',{name:'Answer',exact:true}).fill('Changed answer must be reviewed again.');
  await expect(exportButton).toBeDisabled();await expect(approve).not.toBeChecked();
  await expect(editor.getByText('Draft saved',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Completed form history',exact:true}).click();
  const completed = page.getByRole('button',{name:'Download reviewed copy',exact:true}).locator('..').filter({hasText:name});
  await expect(completed.getByRole('button',{name:'Download reviewed copy',exact:true})).toBeVisible();
  await expect(completed.getByText('Exact archived PDF',{exact:true})).toBeVisible();
  const archivedReady=page.waitForEvent('download');
  await completed.getByRole('button',{name:'Download reviewed copy',exact:true}).click();
  const archived=await archivedReady;
  expect(await readFile((await archived.path())!)).toEqual(approvedBytes);

  const second=await page.context().newPage();
  try {
    await openForms(second);
    await second.getByRole('button',{name:'Resume saved forms',exact:true}).click();
    await second.getByText(name,{exact:false}).locator('..').getByRole('button',{name:'Resume draft',exact:true}).click();
    const secondEditor=second.getByRole('region',{name,exact:true});
    await secondEditor.getByRole('textbox',{name:'Answer',exact:true}).fill('Saved by a second session.');
    await expect(secondEditor.getByText('Draft saved',{exact:true})).toBeVisible();
    await editor.getByRole('textbox',{name:'Answer',exact:true}).fill('Local conflicting answer.');
    await expect(editor.getByText('Form changed elsewhere',{exact:true})).toBeVisible();
    await editor.getByRole('button',{name:'Load current saved answers',exact:true}).click();
    const resolve=editor.getByRole('button',{name:'Use chosen answers and review again',exact:true});
    await expect(resolve).toBeDisabled();
    await editor.getByRole('radio',{name:/Saved version/}).check();
    await resolve.click();
    await expect(editor.getByRole('textbox',{name:'Answer',exact:true})).toHaveValue('Saved by a second session.');
    await expect(editor.getByText('Draft saved',{exact:true})).toBeVisible();
    await expect(editor.getByLabel('I reviewed this answer, or intentionally left this optional field blank.')).not.toBeChecked();
  } finally { await second.close(); }

  // A failed save must protect work across tabs and sidebar navigation.
  await page.route('**/clinical/connected/pdf/save-draft',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Synthetic save failure'})}));
  await editor.getByRole('textbox',{name:'Answer',exact:true}).fill('Unsaved synthetic edit');
  await expect(editor.getByText('Form save failed',{exact:true})).toBeVisible();
  await page.getByRole('tab',{name:'Details',exact:true}).click();
  const guard=page.getByRole('alertdialog');await expect(guard).toBeVisible();
  await guard.getByRole('button',{name:'Save and leave',exact:true}).click();
  await expect(guard.getByRole('alert')).toBeVisible();
  await guard.getByRole('button',{name:'Stay',exact:true}).click();
  await expect(editor.getByRole('textbox',{name:'Answer',exact:true})).toHaveValue('Unsaved synthetic edit');
  await page.getByRole('button',{name:'Dashboard',exact:true}).first().click();
  await expect(guard).toBeVisible();
  await guard.getByRole('button',{name:'Discard unsaved changes',exact:true}).click();
  await expect(page.getByText('Welcome back')).toBeVisible();
  await page.unroute('**/clinical/connected/pdf/save-draft');
  } finally {
    await testInfo.attach('pdf-download-phases', { body: JSON.stringify(phases, null, 2), contentType: 'application/json' });
  }
});
