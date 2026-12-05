import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
process.env.DATABASE_URL ??= 'postgres://unused:unused@127.0.0.1:1/unused';
process.env.JWT_SIGNING_KEY ??= 'synthetic-unit-signing-key-at-least-32-bytes';
const { registerSchema } = await import('./routes.js');
const metadata = { full_name: 'Synthetic Clinician', country: 'CA', province: 'ON', licensing_college: 'CPSO', license_number: 'SYN123', specialty: 'Family medicine' };
const parse = (values: Record<string, unknown>) => registerSchema.safeParse({ email: 'synthetic@example.test', password: 'Synthetic123!', userMetadata: { ...metadata, ...values } });
describe('registration practice setting', () => {
  it('requires a valid answer for new registrations', () => {
    assert.equal(parse({}).success, false);
    assert.equal(parse({ practice_setting: 'unknown' }).success, false);
  });
  it('accepts an independent custodian without institutional approval', () => {
    assert.equal(parse({ practice_setting: 'independent_custodian' }).success, true);
  });
  it('requires explicit institutional approval acknowledgement from an agent', () => {
    assert.equal(parse({ practice_setting: 'institution_agent' }).success, false);
    assert.equal(parse({ practice_setting: 'institution_agent', privacy_officer_approval: 'true' }).success, false);
    const valid = parse({ practice_setting: 'institution_agent', privacy_officer_approval: true });
    assert.ok(valid.success);
    assert.equal(valid.data.userMetadata.privacy_officer_approval, true);
  });
});
