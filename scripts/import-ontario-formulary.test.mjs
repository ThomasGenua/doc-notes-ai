import test from 'node:test';
import assert from 'node:assert/strict';
import {parseExtract} from './import-ontario-formulary.mjs';
const rows = '<drug id="00123456" sec12="Y"><name>Example</name></drug><drug id="00123457" sec12="Y" notABenefit="Y"><name>Other</name></drug>';
const doc=rows=>Buffer.from('<extract><formulary formularyDate="2026-10-30" edition="4345"><pcgGroup lccId="x"><pcg9 id="081800412"><strength>5mg</strength><dosageForm>Tab</dosageForm>'+rows+'</pcg9></pcgGroup></formulary></extract>');
test('imports exact, separate strengths/groups; non-benefit wins over shared LU group',()=>{
  const {products}=parseExtract(doc(rows),'test');
  assert.deepEqual(products['00123456'],['Example','5mg','Tab','limited-use','081800412']);
  assert.deepEqual(products['00123457'],['Other','5mg','Tab','non-benefit',null]);
  assert.throws(()=>parseExtract(doc(rows+rows),'test'));
  assert.throws(()=>parseExtract(doc(rows.replace('notABenefit="Y"','notABenefit="?"')),'test'));
});
