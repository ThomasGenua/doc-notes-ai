import {describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {emrReadiness,requireEmrAdapter} from './emr-adapter.js';
describe('Canadian EMR readiness boundary',()=>{
  it('does not turn manual export profiles into live connections',()=>{
    const readiness=emrReadiness();assert.equal(readiness.live,false);assert.deepEqual(readiness.configuredVendors,[]);
    assert.ok(readiness.requirements.includes('approved-sandbox-and-api-documentation'));
    for(const vendor of ['oscar-pro','ps-suite','accuro','med-access','unknown'])assert.throws(()=>requireEmrAdapter(vendor),{status:503});
  });
});
