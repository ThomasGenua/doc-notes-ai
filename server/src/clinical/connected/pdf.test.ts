import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { PDFDocument, PDFName, PDFNumber, PDFString, StandardFonts } from 'pdf-lib';
import { fillOriginalPdf, inspectPdf, resolvePdfControls, type PdfField } from './pdf.js';

async function blank() {
  const doc = await PDFDocument.create(); const page = doc.addPage([612, 792]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText('SYNTHETIC CLINIC FORM - TEST DATA ONLY', { x: 40, y: 740, size: 16, font });
  page.drawText('Patient label', { x: 40, y: 693, size: 11, font });
  page.drawText('Reviewed factual information', { x: 40, y: 617, size: 11, font });
  page.drawText('Patient report attached', { x: 70, y: 488, size: 11, font });
  const form = doc.getForm(); form.createTextField('patient').addToPage(page, { x: 40, y: 650, width: 350, height: 30 });
  const context = form.createTextField('context'); context.enableMultiline(); context.addToPage(page, { x: 40, y: 530, width: 500, height: 75 });
  form.createCheckBox('attached').addToPage(page, { x: 40, y: 483, width: 18, height: 18 });
  return { doc, bytes: await doc.save() };
}
const fields: PdfField[] = [
  { name: 'patient', label: 'Patient', answerKind: 'factual', required: true },
  { name: 'context', label: 'Context', answerKind: 'factual', required: false },
  { name: 'attached', label: 'Report attached', answerKind: 'judgment', required: false },
];
describe('original-layout clinical PDF forms', () => {
  it('retains small positioned checkbox values and transparent appearances',async()=>{
    const doc=await PDFDocument.create();doc.addPage([612,792]);const bytes=await doc.save();
    const mapped:PdfField[]=[{name:'small',label:'Reviewed option',type:'checkbox',answerKind:'judgment',required:false,placement:{page:1,x:30,y:30,width:8,height:8,multiline:false}}];
    for(const value of ['true','false']){
      const output=await PDFDocument.load(await fillOriginalPdf(bytes,mapped,{small:value},true));
      const field=output.getForm().getCheckBox('small');assert.equal(field.isChecked(),value==='true');
      const widget=field.acroField.getWidgets()[0]!;assert.ok(widget.getNormalAppearance());
      assert.equal(widget.getAppearanceCharacteristics()?.dict.has(PDFName.of('BG')),false);
      assert.equal(output.getPages()[0]!.node.Annots()!.size(),1);
    }
  });
  it('restores typed controls for older immutable templates without changing clinical field labels',async()=>{
    const {bytes}=await blank();const controls=await resolvePdfControls(bytes,fields);
    assert.equal(controls[2]!.type,'checkbox');assert.equal(controls[0]!.type,'text');assert.equal(controls[0]!.label,'Patient');assert.equal(fields[2]!.type,undefined);
  });
  it('refuses mapping on shifted or scaled coordinates instead of producing a misleading preview',async()=>{
    const doc=await PDFDocument.create(),page=doc.addPage([612,792]);
    const mapped:PdfField[]=[{name:'mapped',label:'Mapped',answerKind:'judgment',required:false,placement:{page:1,x:30,y:30,width:150,height:30,multiline:false}}];
    page.setCropBox(10,10,600,780);await assert.rejects(fillOriginalPdf(await doc.save(),mapped,{},false),{status:422});
    page.setCropBox(0,0,612,792);page.node.set(PDFName.of('UserUnit'),PDFNumber.of(2));await assert.rejects(fillOriginalPdf(await doc.save(),mapped,{},false),{status:422});
  });
  it('discovers canonical fields and preserves the original page and values after filling', async () => {
    const { bytes } = await blank(); const inspected = await inspectPdf(bytes);
    assert.equal(inspected.pages.length, 1); assert.equal(inspected.fields.length, 3);
    const output = await fillOriginalPdf(bytes, fields, { patient: 'Synthetic patient - Élise', context: 'Patient-reported concerns, reviewed by the clinician.\nNo signature or submission is implied.', attached: 'true' }, true);
    const doc = await PDFDocument.load(output); assert.equal(doc.getPageCount(), 1);
    assert.equal(doc.getForm().getTextField('patient').getText(), 'Synthetic patient - Élise');
    assert.equal(doc.getForm().getCheckBox('attached').isChecked(), true);
    for (const field of doc.getForm().getFields()) assert.ok(field.acroField.getWidgets().every(w => w.getNormalAppearance()));
    if (process.env.PDF_TEST_OUTPUT) { await mkdir(process.env.PDF_TEST_OUTPUT, { recursive: true }); await writeFile(`${process.env.PDF_TEST_OUTPUT}/original-form-verified.pdf`, output); }
  });
  it('refuses overflow instead of clipping or silently shrinking below readable size', async () => {
    const { bytes } = await blank(); await assert.rejects(fillOriginalPdf(bytes, fields, { patient: 'Very long text '.repeat(200) }, true), /overflow/);
  });
  it('refuses missing required answers and unmapped canonical fields', async () => {
    const { bytes } = await blank(); await assert.rejects(fillOriginalPdf(bytes, fields, {}, true), /required/);
    await assert.rejects(fillOriginalPdf(bytes, fields.slice(0, 1), {}, false), /Map every/);
  });
  it('adds positioned text fields on static originals and rejects out-of-page coordinates', async () => {
    const doc = await PDFDocument.create(); doc.addPage([612, 792]); const bytes = await doc.save();
    const mapping: PdfField[] = [{ name: 'clinic_field', label: 'Entry', required: true, answerKind: 'judgment', placement: { page: 1, x: 50, y: 600, width: 300, height: 35, multiline: false } }];
    const output = await fillOriginalPdf(bytes, mapping, { clinic_field: 'Reviewed entry' }, true);
    assert.equal((await PDFDocument.load(output)).getForm().getTextField('clinic_field').getText(), 'Reviewed entry');
    await assert.rejects(fillOriginalPdf(bytes, [{ ...mapping[0]!, placement: { ...mapping[0]!.placement!, x: 600 } }], {}, false), /fit an unrotated page/);
    await assert.rejects(fillOriginalPdf(bytes, [mapping[0]!, { ...mapping[0]!, name: 'overlapping' }], {}, false), /overlap/);
  });
  it('uses actual widget wrapping and prevents oversized widget-level font overrides', async () => {
    const { doc } = await blank();
    const field = doc.getForm().getTextField('patient');
    field.acroField.getWidgets()[0]!.setDefaultAppearance('/Helv 44 Tf 0 g');
    const result = await fillOriginalPdf(await doc.save(), fields, { patient: 'Synthetic patient name' }, true);
    const widget = (await PDFDocument.load(result)).getForm().getTextField('patient').acroField.getWidgets()[0]!;
    assert.doesNotMatch(widget.getDefaultAppearance() ?? '', /44 Tf/);
    const narrow = await PDFDocument.create(); narrow.addPage([612, 792]);
    const mapping: PdfField[] = [{ name: 'narrow', label: 'Narrow', required: false, answerKind: 'judgment', placement: { page: 1, x: 50, y: 200, width: 60, height: 300, multiline: true } }];
    await assert.rejects(fillOriginalPdf(await narrow.save(), mapping, { narrow: 'X'.repeat(100) }, true), /overflow/);
  });
  it('rejects active content, signatures and prefilled templates', async () => {
    const active = await blank(); active.doc.catalog.set(PDFName.of('OpenAction'), active.doc.context.obj({ S: 'JavaScript', JS: PDFString.of('app.alert("test")') }));
    await assert.rejects(inspectPdf(await active.doc.save()), /Active content/);
    const filled = await blank(); filled.doc.getForm().getTextField('patient').setText('Not blank'); await assert.rejects(inspectPdf(await filled.doc.save()), /empty fields/);
    const signature = await blank(); const raw = signature.doc.getForm().getTextField('patient').acroField.dict; raw.set(PDFName.of('FT'), PDFName.of('Sig'));
    await assert.rejects(inspectPdf(await signature.doc.save({ updateFieldAppearances: false })), /Signature/);
  });
  it('rejects orphaned widgets and wrong checkbox values', async () => {
    const orphan = await blank(); orphan.doc.getForm().acroForm.dict.set(PDFName.of('Fields'), orphan.doc.context.obj([]));
    await assert.rejects(inspectPdf(await orphan.doc.save()), /not linked/);
    await assert.rejects(fillOriginalPdf((await blank()).bytes, fields, { patient: 'Synthetic', attached: 'maybe' }, true), /true or false/);
  });
});
