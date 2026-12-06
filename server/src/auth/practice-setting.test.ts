import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
process.env.DATABASE_URL ??= 'postgres://unused:unused@127.0.0.1:1/unused';
process.env.JWT_SIGNING_KEY ??= 'synthetic-unit-signing-key-at-least-32-bytes';
const { registerSchema, register } = await import('./registration.js');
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
    assert.ok(valid.success && valid.data.accountType === 'doctor');
    assert.equal(valid.data.userMetadata.privacy_officer_approval, true);
  });
});

describe('account type at registration', () => {
  const fields = { email: 'staff@example.test', password: 'Synthetic123!' };
  const staff = { full_name: 'Synthetic Office Staff', country: 'GB' };
  const signup = (accountType: string, userMetadata: Record<string, unknown>) =>
    registerSchema.safeParse({ ...fields, accountType, userMetadata });

  it('accepts staff with or without office details', () => {
    assert.ok(signup('admin_staff', staff).success);
    assert.ok(signup('admin_staff', { ...staff, job_title: 'Coordinator', organization_name: 'Synthetic Office' }).success);
  });
  it('rejects professional fields on staff accounts', () => {
    for (const [key, value] of Object.entries({ ...metadata, practice_setting: 'independent_custodian', privacy_officer_approval: true })) {
      if (key !== 'full_name' && key !== 'country') assert.equal(signup('admin_staff', { ...staff, [key]: value }).success, false, key);
    }
  });
  it('enforces the common fields and refuses privileged roles at signup', () => {
    assert.equal(signup('admin_staff', { ...staff, full_name: '' }).success, false);
    assert.equal(signup('admin_staff', { ...staff, country: 'XX' }).success, false);
    assert.equal(signup('superadmin', staff).success, false);
    assert.equal(registerSchema.safeParse({ ...fields, userMetadata: staff }).success, false);
  });
  it('refuses invalid direct registrations before opening a database connection', async () => {
    for (const input of [
      { ...fields, accountType: 'admin_staff', userMetadata: { ...staff, license_number: 'SYN123' } },
      { ...fields, accountType: 'doctor', userMetadata: staff },
    ]) await assert.rejects(register(input), { code: 'invalid_registration' });
  });
  it('requires the doctor licence, College and specialty', () => {
    const complete = { ...metadata, practice_setting: 'independent_custodian' };
    assert.ok(signup('doctor', complete).success);
    for (const field of ['license_number', 'licensing_college', 'specialty']) {
      assert.equal(signup('doctor', { ...complete, [field]: undefined }).success, false);
    }
  });
});
