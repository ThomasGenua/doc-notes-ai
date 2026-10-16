/** Synthetic visual QA only. No patient records, network calls or database writes. */
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {FORM_PACKS,buildFormPack} from '../src/clinical/connected/form-packs.js';
import {fillOriginalPdf} from '../src/clinical/connected/pdf.js';
const out=resolve(process.argv[2] ?? '../tmp/pdfs/clinic-packs');
await mkdir(out,{recursive:true});
for(const pack of FORM_PACKS){
  const {original,fields}=await buildFormPack(pack.key,pack.version);
  await writeFile(resolve(out,`${pack.key}-blank.pdf`),original);
  const answers=Object.fromEntries(fields.map(field=>[field.name,field.answerKind==='factual'
    ? 'Synthetic chart fact, recorded 2026-10-15. Verify the date and attribution in the selected source before accepting this answer.'
    : 'Synthetic clinician-entered assessment. This value is not a model-generated judgment and does not certify eligibility or capacity.']));
  await writeFile(resolve(out,`${pack.key}-filled.pdf`),await fillOriginalPdf(original,fields,answers,true));
}
console.log(`Rendered ${FORM_PACKS.length} blank and synthetic filled clinic worksheets to ${out}`);
