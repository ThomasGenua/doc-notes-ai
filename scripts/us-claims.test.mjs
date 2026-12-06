import { it } from 'node:test';
import assert from 'node:assert/strict';
import { checkUsClaims } from './us-claims.mjs';
it('rejects assurance and submission claims in source and rendered copy', () => {
  for (const phrase of ['HIPAA'+'-ready','SOC'+' 2','auto-'+'submit','submits '+'claims','integrates with '+'Epic','Cerner '+'integration','BAA '+'available','automatic claim '+'submission','submits electronic '+'claims','BAA '+'exists','secure for '+'PHI','assigns '+'billing codes'])
    assert.throws(()=>checkUsClaims(phrase,'fixture'));
  assert.doesNotThrow(()=>checkUsClaims('Prepared for your biller. GPTDoc does not submit claims.','footer'));
});
