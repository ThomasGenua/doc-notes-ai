/** Opt-in, local public blanks only. No network, model, patient data or database. */
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import assert from 'node:assert/strict';
import {PDFDocument,PDFTextField,PDFCheckBox} from 'pdf-lib';
import {PUBLIC_FORM_EXAMPLES,validatePublicFormAnswers} from '../src/clinical/connected/public-form-examples.js';
import {inspectPdf,fillOriginalPdf} from '../src/clinical/connected/pdf.js';
const directory=process.argv[2];if(!directory)throw new Error('Pass a directory of public blank uhn-cardiology.pdf, uhn-id.pdf and wch-gim.pdf files.');
const root=resolve(directory),out=join(root,'qualified');await mkdir(out,{recursive:true});
const reports=[];
for(const example of PUBLIC_FORM_EXAMPLES){
  const original=await readFile(join(root,`${example.key}.pdf`)),inspected=await inspectPdf(original);
  assert.equal(inspected.hash,example.hash,'Publisher file changed: do not reuse the mapping.');assert.equal(inspected.fields.length,0);
  const answers=Object.fromEntries(example.fields.map(f=>[f.name,f.type==='checkbox'?'false':f.placement!.width<80?'TEST':'TEST ONLY']));
  for(const group of example.exclusiveGroups)answers[group[0]!]='true';
  validatePublicFormAnswers(example.hash,answers);
  const output=await fillOriginalPdf(original,example.fields,answers,true),doc=await PDFDocument.load(output);
  assert.equal(doc.getPageCount(),inspected.pages.length);assert.equal(doc.getForm().getFields().length,example.fields.length);
  for(const mapping of example.fields){const field=doc.getForm().getField(mapping.name);assert.equal(field instanceof PDFTextField?field.getText():String((field as PDFCheckBox).isChecked()),answers[mapping.name]);for(const widget of field.acroField.getWidgets())assert.ok(widget.getNormalAppearance());}
  const text=example.fields.find(f=>f.type==='text')!;await assert.rejects(fillOriginalPdf(original,example.fields,{[text.name]:'UNBREAKABLE'.repeat(200)},false),/overflow/);
  await writeFile(join(out,`${example.key}-synthetic.pdf`),output);
  await writeFile(join(out,`${example.key}-expected.json`),JSON.stringify(answers,null,2));
  reports.push({key:example.key,sourceUrl:example.sourceUrl,sha256:inspected.hash,pages:inspected.pages.length,fields:example.fields.length,canonicalValues:true,appearances:true,overflowRejected:true,clinicalApproval:false,renderReview:'Required separately; inspect every page'});
}
await writeFile(join(out,'technical-results.json'),JSON.stringify(reports,null,2));console.log(JSON.stringify(reports,null,2));
