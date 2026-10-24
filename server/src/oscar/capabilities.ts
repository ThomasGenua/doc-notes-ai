export type OscarCapabilityState =
  | 'unverified'
  | 'supported'
  | 'unsupported'
  | 'requires_reauth'
  | 'test_supported';

export interface OscarCapabilities {
  oauth: OscarCapabilityState;
  provider: OscarCapabilityState;
  schedule: OscarCapabilityState;
  patient_exact: OscarCapabilityState;
  patient_search: OscarCapabilityState;
  note_writeback: OscarCapabilityState;
  record_ux: OscarCapabilityState;
}

export function initialOscarCapabilities(mode: 'live' | 'test'): OscarCapabilities {
  if (mode === 'test') {
    return {
      oauth: 'test_supported',
      provider: 'test_supported',
      schedule: 'test_supported',
      patient_exact: 'test_supported',
      patient_search: 'test_supported',
      note_writeback: 'test_supported',
      record_ux: 'unsupported',
    };
  }
  return {
    oauth: 'unverified',
    provider: 'unverified',
    schedule: 'unverified',
    patient_exact: 'unverified',
    patient_search: 'unverified',
    note_writeback: 'unverified',
    record_ux: 'unverified',
  };
}
