import {it} from 'node:test';
import assert from 'node:assert/strict';
import {PUBLIC_FORM_EXAMPLES,publicExampleForHash,validatePublicFormAnswers} from './public-form-examples.js';
import {pdfFields} from './pdf.js';
it('pins all public mapping examples to exact original hashes, with no signatures',()=>{
  assert.equal(PUBLIC_FORM_EXAMPLES.length,3);
  assert.equal(publicExampleForHash('0'.repeat(64)),undefined);
  for(const e of PUBLIC_FORM_EXAMPLES){assert.equal(e.hash.length,64);pdfFields.parse(e.fields);assert.equal(e.fields.some(f=>/signature/i.test(f.label)),false);assert.equal(new URL(e.sourceUrl).protocol,'https:');
    const mapped=e.fields.filter(f=>f.placement);for(const f of mapped){assert.ok(f.placement!.x+f.placement!.width<=612);assert.ok(f.placement!.y+f.placement!.height<=792);}
    for(const group of e.exclusiveGroups){validatePublicFormAnswers(e.hash,{[group[0]!]: 'true'});assert.throws(()=>validatePublicFormAnswers(e.hash,Object.fromEntries(group.map(g=>[g,'true']))),/only one/);}
  }
});
