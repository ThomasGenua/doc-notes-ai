import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { test, expect, openApp, PATIENTS, listName } from './fixtures';

const { PDFDocument } = createRequire(new URL('../server/package.json', import.meta.url))('pdf-lib') as typeof import('../server/node_modules/pdf-lib');

// Real browser, API and restricted database. No clinical data, model call or
// external delivery. The synthetic records remain in the disposable test DB.
test('original PDF drafts survive reload and require a rendered, reviewed export', async ({ alicePage: page }) => {
  test.setTimeout(180000);
  page.setDefaultTimeout(15000);
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  const name = `Synthetic original form ${randomUUID()}`;
  const doc = await PDFDocument.create(), paper = doc.addPage([612,792]);
  paper.drawText('Synthetic clinic form — no patient information', {x:40,y:740,size:14});
  doc.getForm().createTextField('reason').addToPage(paper,{x:40,y:620,width:500,height:70});
  const bytes = await doc.save();
  const openForms = async () => {
    await openApp(page);
    await page.getByRole('button',{name:'Patients',exact:true}).first().click();
    await page.getByText(listName(PATIENTS.alice[0]),{exact:true}).first().click();
    await page.getByRole('tab',{name:'Clinical workflows',exact:true}).click();
    await page.getByRole('button',{name:'Original PDF forms',exact:true}).click();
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
  const downloadReady = page.waitForEvent('download');
  await exportButton.click();
  const download = await downloadReady;
  expect(await download.failure()).toBeNull();
  const output = await PDFDocument.load(await readFile((await download.path())!));
  expect(output.getForm().getTextField('reason').getText()).toBe('Synthetic answer retained after reload.');
  await editor.getByRole('textbox',{name:'Answer',exact:true}).fill('Changed answer must be reviewed again.');
  await expect(exportButton).toBeDisabled();await expect(approve).not.toBeChecked();
  await expect(editor.getByText('Draft saved',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Completed form history',exact:true}).click();
  const completed = page.getByRole('button',{name:'Download reviewed copy',exact:true}).locator('..').filter({hasText:name});
  await expect(completed.getByRole('button',{name:'Download reviewed copy',exact:true})).toBeVisible();
});
