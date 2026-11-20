import {it} from 'node:test';
import assert from 'node:assert/strict';
import { compareMedications,compareRegimenEvents,type RegimenEvent } from './chart-changes.js';
const window={from:'2026-03-01T08:00:00Z',to:'2026-03-03T08:00:00Z',fromEncounterId:'fixture'};
it('a frequency-only edit is dated by recording, never as a treatment date; either window boundary is explicit',()=>{
  const event:RegimenEvent={id:'fixture',origin:'chart-entry',old_name:'Test item',new_name:'Test item',old_dose:'1 unit',new_dose:'1 unit',
    old_frequency:'daily',new_frequency:'nightly',recorded_at:new Date(window.to),recorder:'Test clinician'};
  const results=compareRegimenEvents([{...event,recorded_at:new Date(window.from)},event,
    {...event,recorded_at:new Date(Date.parse(window.to)+1)}],window);
  assert.equal(results.length,1);assert.match(results[0]!.summary,/daily → Test item · 1 unit · nightly/);
  assert.equal(results[0]!.sources[0]!.clinicalDate,null);
});
it('does not backdate a current dose as the original dose on a pre-history row',()=>{
  const [record]=compareMedications([{id:'r',medication_name:'Test item',dosage:'3 units',frequency:'daily',status:'active',
    created_at:new Date(window.to),expiration_date:null,original_regimen:null}],window);
  assert.match(record!.summary,/prior dose unknown/);assert.doesNotMatch(record!.summary,/3 units prescribed/);
});
