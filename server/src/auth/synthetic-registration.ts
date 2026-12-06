/** Synthetic inputs shared by the authentication tests and standalone E2E seed. */
export function syntheticDoctorMetadata(fullName: string) {
  return {
    full_name: fullName, country: 'CA', province: 'ON', licensing_college: 'Synthetic College',
    license_number: 'SYN-' + fullName.replace(/\s+/g, '-'), specialty: 'Family medicine',
    practice_setting: 'independent_custodian',
  };
}
