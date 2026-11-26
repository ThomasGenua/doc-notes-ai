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
