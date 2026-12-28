// Synthetic identities shared by the Playwright journeys and their database seed.
// The permissions journey deliberately revokes access; never reuse its seats for callbacks.
export const FRONT_DESK_ACCOUNTS = {
  clinician: { email: 'e2e.desk-clinician@example.test', fullName: 'Imani Clarke' },
  staff: { email: 'e2e.desk-staff@example.test', fullName: 'Rosa Delgado' },
  patient: { first: 'Marisol', last: 'Ortega', dob: '1979-05-14' },
  practice: 'Lakeshore Family Practice',
} as const;

export const CALLBACK_ACCOUNTS = {
  clinician: { email: 'e2e.callback-clinician@example.test', fullName: 'Callback Clinician' },
  staff: { email: 'e2e.callback-staff@example.test', fullName: 'Callback Coordinator' },
  practice: 'Synthetic Callback Clinic',
} as const;

// Keep claim mutations, fee books and the per-clinician write budget independent
// of the other Ontario workflows, even when Playwright schedules them together.
export const OHIP_ACCOUNTS = {
  clinician: { email: 'e2e.ohip-clinician@example.test', fullName: 'Billing Clinician' },
  staff: { email: 'e2e.ohip-staff@example.test', fullName: 'Billing Coordinator' },
  practice: 'Synthetic Billing Clinic',
} as const;
