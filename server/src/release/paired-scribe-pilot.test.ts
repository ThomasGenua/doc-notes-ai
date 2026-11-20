import { it } from 'node:test';
import assert from 'node:assert/strict';
import { pairedPilot,summarizePairedPilot } from './paired-scribe-pilot.js';
const blank=()=>pairedPilot('a'.repeat(40),'b'.repeat(64));
it('prepares counterbalanced matched runs with no results, approval or patient fields',()=>{
  const p=blank(),empty=summarizePairedPilot(p);
  assert.equal(empty.completedPairs,0);assert.equal(empty.medianPairedActiveSecondsUsualMinusGptdoc,null);
  assert.equal(empty.outcomes.gptdoc.notRun,6);assert.equal(empty.clinicalReleaseReady,false);
  assert.notEqual(p.sessions[0]!.workflow,p.sessions[6]!.workflow);
  assert.throws(()=>summarizePairedPilot({...p,patient:'do not retain arbitrary fields'}));
  p.sessions.reverse();assert.throws(()=>summarizePairedPilot(p));
});
it('compares confirmed matched pairs only and does not drop unconfirmed or wrong-chart outcomes',()=>{
  const p=blank();
  for(const row of [p.sessions[0]!,p.sessions[3]!]){
    Object.assign(row,{filing:'CONFIRMED_TEST_CHART',writeSeconds:row.workflow==='usual'?75:10,reviewSeconds:30,fileSeconds:15,importantCorrections:1});
  }
  p.sessions[1]!.filing='WRONG_TEST_CHART';p.sessions[4]!.filing='UNCONFIRMED';
  const r=summarizePairedPilot(p);
  assert.equal(r.completedPairs,1);assert.equal(r.medianPairedActiveSecondsUsualMinusGptdoc,65);
  assert.equal(r.outcomes.gptdoc.wrongChart,1);assert.equal(r.outcomes.usual.unconfirmed,1);
  p.sessions[0]!.fileSeconds=null;assert.throws(()=>summarizePairedPilot(p));
});
