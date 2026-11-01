import { it } from 'node:test';
import assert from 'node:assert/strict';
import { AI_FUNCTIONS } from './registry.js';
it('treatment suggestions require the named patient’s recorded encounter consent', () => {
  const spec = AI_FUNCTIONS['treatment-suggestions'];
  assert.equal(spec.requiresEncounterConsent, true);
  assert.equal(spec.patientIdFrom({ patient: { id: 'patient-1' } }), 'patient-1');
  assert.equal(spec.patientIdFrom({}), null);
});
