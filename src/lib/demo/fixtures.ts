import { sampleDurationQuote } from '../sampleDuration';

// Demo-mode fixtures.
//
// Demo mode used to inject a synthetic physician with the nil UUID and then let
// every view query the real database with it. Row-level security correctly
// returned zero rows for that ID, so "Try Live Demo" landed on an app of empty
// tables and blank charts. These fixtures are what the demo shim
// (src/lib/demo/demoClient.ts) serves instead, so the tour shows a populated
// practice without any real patient data ever being involved.
// Kept as a literal (not imported from the demo hook) so this module stays
// free of React imports and can be pulled into the backend client shim.
export const DEMO_USER_ID = '00000000-0000-0000-0000-000000000000';

const now = Date.now();
const day = 86_400_000;
const iso = (offsetDays: number, hour = 9) => {
  const d = new Date(now - offsetDays * day);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
};
const dateOnly = (offsetDays: number) => iso(offsetDays).slice(0, 10);

export const DEMO_PATIENT_IDS = {
  emily: 'd0000000-0000-4000-8000-000000000001',
  michael: 'd0000000-0000-4000-8000-000000000002',
  sarah: 'd0000000-0000-4000-8000-000000000003',
  robert: 'd0000000-0000-4000-8000-000000000004',
  amara: 'd0000000-0000-4000-8000-000000000005',
};

const P = DEMO_PATIENT_IDS;

const patients = [
  {
    id: P.emily, physician_id: DEMO_USER_ID, first_name: 'Emily', last_name: 'Johnson',
    date_of_birth: '1985-03-15', gender: 'female', phone: '(555) 123-4567',
    email: 'emily.johnson@example.com', address: '14 Grove St, Springfield',
    allergies: ['Penicillin', 'Peanuts'],
    medical_history: ['Type 2 Diabetes', 'Hypertension'],
    current_medications: ['Metformin 500mg', 'Lisinopril 10mg'],
    emergency_contact_name: 'Paul Johnson', emergency_contact_phone: '(555) 123-9000',
    preferred_contact_method: 'email', language_preference: 'en',
    created_at: iso(420), updated_at: iso(2),
  },
  {
    id: P.michael, physician_id: DEMO_USER_ID, first_name: 'Michael', last_name: 'Chen',
    date_of_birth: '1972-08-22', gender: 'male', phone: '(555) 234-5678',
    email: 'michael.chen@example.com', address: '88 Lakeview Ave, Springfield',
    allergies: [], medical_history: ['Hyperlipidemia'],
    current_medications: ['Atorvastatin 20mg'],
    preferred_contact_method: 'phone', language_preference: 'en',
    created_at: iso(380), updated_at: iso(5),
  },
  {
    id: P.sarah, physician_id: DEMO_USER_ID, first_name: 'Sarah', last_name: 'Williams',
    date_of_birth: '1990-11-08', gender: 'female', phone: '(555) 345-6789',
    email: 'sarah.williams@example.com', address: '3 Birch Rd, Springfield',
    allergies: ['Sulfa drugs'], medical_history: ['Asthma', 'Seasonal allergies'],
    current_medications: ['Albuterol inhaler PRN', 'Cetirizine 10mg'],
    preferred_contact_method: 'sms', language_preference: 'en',
    created_at: iso(300), updated_at: iso(9),
  },
  {
    id: P.robert, physician_id: DEMO_USER_ID, first_name: 'Robert', last_name: 'Alvarez',
    date_of_birth: '1958-01-30', gender: 'male', phone: '(555) 456-7890',
    email: 'robert.alvarez@example.com', address: '221 Maple Dr, Springfield',
    allergies: ['Codeine'], medical_history: ['CHF', 'Atrial fibrillation', 'CKD stage 3'],
    current_medications: ['Apixaban 5mg', 'Furosemide 40mg', 'Metoprolol 25mg'],
    preferred_contact_method: 'phone', language_preference: 'es',
    created_at: iso(700), updated_at: iso(1),
  },
  {
    id: P.amara, physician_id: DEMO_USER_ID, first_name: 'Amara', last_name: 'Okafor',
    date_of_birth: '1996-06-12', gender: 'female', phone: '(555) 567-8901',
    email: 'amara.okafor@example.com', address: '9 Cedar Ct, Springfield',
    allergies: [], medical_history: ['Generalized anxiety disorder'],
    current_medications: ['Sertraline 50mg'],
    preferred_contact_method: 'email', language_preference: 'en',
    created_at: iso(120), updated_at: iso(3),
  },
];

/** Identity reused by the isolated rehearsal; never looked up in a real chart. */
export const DEMO_PRACTICE_PATIENT = patients[1];

const nameOf = (id: string) => {
  const p = patients.find((x) => x.id === id)!;
  return `${p.first_name} ${p.last_name}`;
};

const patient_notes = [
  {
    id: 'd1000000-0000-4000-8000-000000000001', physician_id: DEMO_USER_ID,
    patient_id: P.emily, patient_name: nameOf(P.emily),
    chief_complaint: 'Follow-up for diabetes management',
    notes: 'SUBJECTIVE: Reports good adherence to metformin. Home glucose logs 110-140 fasting.\n\nOBJECTIVE: BP 128/78, BMI 29.4. Feet examined, no ulcers, monofilament intact.\n\nASSESSMENT: Type 2 diabetes mellitus, improving control (E11.9). Hypertension, controlled (I10).\n\nPLAN: Continue metformin 500mg BID. Repeat HbA1c in 3 months. Dietitian referral placed.',
    diagnosis: 'Type 2 Diabetes Mellitus, controlled', treatment_plan: 'Continue current regimen; HbA1c in 3 months',
    follow_up_date: dateOnly(-90), status: 'approved',
    created_at: iso(1), updated_at: iso(1),
  },
  {
    id: 'd1000000-0000-4000-8000-000000000002', physician_id: DEMO_USER_ID,
    patient_id: P.michael, patient_name: nameOf(P.michael),
    chief_complaint: 'Annual physical examination',
    notes: 'SUBJECTIVE: No new complaints. Exercising 3x weekly.\n\nOBJECTIVE: Vitals within normal limits. Lipid panel improved (LDL 96).\n\nASSESSMENT: Hyperlipidemia, improved (E78.5).\n\nPLAN: Continue atorvastatin 20mg nightly. Recheck lipids in 6 months.',
    diagnosis: 'Hyperlipidemia, improved', treatment_plan: 'Continue statin; lipids in 6 months',
    status: 'approved', created_at: iso(2), updated_at: iso(2),
  },
  {
    id: 'd1000000-0000-4000-8000-000000000003', physician_id: DEMO_USER_ID,
    patient_id: P.robert, patient_name: nameOf(P.robert),
    chief_complaint: 'Increasing ankle swelling',
    notes: 'SUBJECTIVE: Two weeks of worsening bilateral ankle edema, 2 kg weight gain.\n\nOBJECTIVE: 2+ pitting edema to mid-shin, JVP elevated, lungs with bibasilar crackles.\n\nASSESSMENT: Acute on chronic heart failure exacerbation (I50.33).\n\nPLAN: Increase furosemide to 60mg daily x5 days, daily weights, BMP in one week, nurse call in 48 hours.',
    diagnosis: 'CHF exacerbation', treatment_plan: 'Diuretic uptitration, BMP in 1 week',
    status: 'approved', created_at: iso(3), updated_at: iso(3),
  },
  {
    id: 'd1000000-0000-4000-8000-000000000004', physician_id: DEMO_USER_ID,
    patient_id: P.amara, patient_name: nameOf(P.amara),
    chief_complaint: 'Anxiety follow-up',
    notes: 'Draft generated from ambient transcript, awaiting clinician review.',
    diagnosis: 'Generalized anxiety disorder', treatment_plan: 'Pending review',
    status: 'soap_pending',
    transcript: 'Patient states her anxiety has been better since starting sertraline six weeks ago. Sleeping about seven hours. Denies suicidal ideation. Still gets chest tightness before presentations. We discussed continuing fifty milligrams and adding CBT referral.',
    created_at: iso(0, 8), updated_at: iso(0, 8),
  },
  {
    id: 'd1000000-0000-4000-8000-000000000005', physician_id: DEMO_USER_ID,
    patient_id: P.sarah, patient_name: nameOf(P.sarah),
    chief_complaint: 'Asthma review',
    notes: 'SUBJECTIVE: Two rescue inhaler uses per week, no night-time symptoms.\n\nOBJECTIVE: Chest clear, peak flow 92% predicted.\n\nASSESSMENT: Mild persistent asthma, well controlled (J45.30).\n\nPLAN: Continue albuterol PRN, spacer technique reviewed, action plan updated.',
    diagnosis: 'Asthma, well controlled', treatment_plan: 'Continue PRN albuterol',
    status: 'approved', created_at: iso(8), updated_at: iso(8),
  },
  {
    id: 'd1000000-0000-4000-8000-000000000006', physician_id: DEMO_USER_ID,
    patient_id: P.emily, patient_name: nameOf(P.emily),
    chief_complaint: 'Telehealth: medication side effects',
    notes: 'SUBJECTIVE: Mild GI upset with metformin, improving with food.\n\nASSESSMENT: Medication intolerance, mild (T88.7XA).\n\nPLAN: Take with meals; extended-release option discussed.',
    diagnosis: 'Metformin GI intolerance', treatment_plan: 'Take with meals',
    status: 'approved', created_at: iso(14), updated_at: iso(14),
  },
];

const appointments = [
  { id: 'd2000000-0000-4000-8000-000000000001', physician_id: DEMO_USER_ID, patient_id: P.emily, patient_name: nameOf(P.emily), appointment_type: 'Follow-up', scheduled_at: iso(-0.1, 9), duration_minutes: 20, status: 'scheduled', check_in_status: 'checked_in', notes: 'Diabetes review', created_at: iso(6), updated_at: iso(6) },
  { id: 'd2000000-0000-4000-8000-000000000002', physician_id: DEMO_USER_ID, patient_id: P.robert, patient_name: nameOf(P.robert), appointment_type: 'Urgent', scheduled_at: iso(-0.1, 11), duration_minutes: 30, status: 'scheduled', check_in_status: 'waiting', notes: 'CHF recheck', created_at: iso(2), updated_at: iso(2) },
  { id: 'd2000000-0000-4000-8000-000000000003', physician_id: DEMO_USER_ID, patient_id: P.amara, patient_name: nameOf(P.amara), appointment_type: 'Telehealth', scheduled_at: iso(-0.1, 14), duration_minutes: 15, status: 'scheduled', check_in_status: 'not_arrived', notes: 'Anxiety follow-up', created_at: iso(4), updated_at: iso(4) },
  { id: 'd2000000-0000-4000-8000-000000000004', physician_id: DEMO_USER_ID, patient_id: P.sarah, patient_name: nameOf(P.sarah), appointment_type: 'Annual', scheduled_at: iso(-3, 10), duration_minutes: 30, status: 'scheduled', check_in_status: 'not_arrived', created_at: iso(10), updated_at: iso(10) },
  { id: 'd2000000-0000-4000-8000-000000000005', physician_id: DEMO_USER_ID, patient_id: P.michael, patient_name: nameOf(P.michael), appointment_type: 'Follow-up', scheduled_at: iso(4, 13), duration_minutes: 20, status: 'completed', check_in_status: 'completed', created_at: iso(20), updated_at: iso(4) },
];

const tasks = [
  { id: 'd3000000-0000-4000-8000-000000000001', physician_id: DEMO_USER_ID, patient_id: P.robert, patient_name: nameOf(P.robert), title: 'Review BMP after diuretic increase', description: 'Confirm potassium and creatinine stable', priority: 'high', status: 'pending', due_date: dateOnly(-2), task_type: 'lab', created_at: iso(3), updated_at: iso(3) },
  { id: 'd3000000-0000-4000-8000-000000000002', physician_id: DEMO_USER_ID, patient_id: P.emily, patient_name: nameOf(P.emily), title: 'Send dietitian referral', description: 'Diabetes nutrition counselling', priority: 'medium', status: 'pending', due_date: dateOnly(-5), task_type: 'referral', created_at: iso(1), updated_at: iso(1) },
  { id: 'd3000000-0000-4000-8000-000000000003', physician_id: DEMO_USER_ID, patient_id: P.amara, patient_name: nameOf(P.amara), title: 'Approve ambient SOAP draft', description: 'Draft generated from today\'s visit', priority: 'high', status: 'pending', due_date: dateOnly(0), task_type: 'documentation', created_at: iso(0, 8), updated_at: iso(0, 8) },
  { id: 'd3000000-0000-4000-8000-000000000004', physician_id: DEMO_USER_ID, patient_id: P.michael, patient_name: nameOf(P.michael), title: 'Call with lipid results', priority: 'low', status: 'completed', due_date: dateOnly(6), task_type: 'follow_up', created_at: iso(9), updated_at: iso(6) },
];

const vitals = [
  { id: 'd4000000-0000-4000-8000-000000000001', physician_id: DEMO_USER_ID, patient_id: P.emily, patient_name: nameOf(P.emily), systolic: 128, diastolic: 78, heart_rate: 74, temperature: 36.8, respiratory_rate: 16, oxygen_saturation: 98, weight: 82.1, height: 166, bmi: 29.8, recorded_at: iso(1), created_at: iso(1), updated_at: iso(1) },
  { id: 'd4000000-0000-4000-8000-000000000002', physician_id: DEMO_USER_ID, patient_id: P.robert, patient_name: nameOf(P.robert), systolic: 142, diastolic: 86, heart_rate: 88, temperature: 36.6, respiratory_rate: 20, oxygen_saturation: 94, weight: 94.6, height: 175, bmi: 30.9, recorded_at: iso(3), created_at: iso(3), updated_at: iso(3) },
  { id: 'd4000000-0000-4000-8000-000000000003', physician_id: DEMO_USER_ID, patient_id: P.sarah, patient_name: nameOf(P.sarah), systolic: 114, diastolic: 72, heart_rate: 68, temperature: 36.7, respiratory_rate: 14, oxygen_saturation: 99, weight: 61.2, height: 170, bmi: 21.2, recorded_at: iso(8), created_at: iso(8), updated_at: iso(8) },
];

const lab_results = [
  { id: 'd5000000-0000-4000-8000-000000000001', physician_id: DEMO_USER_ID, patient_id: P.emily, patient_name: nameOf(P.emily), test_name: 'HbA1c', test_category: 'Chemistry', value: 7.1, unit: '%', reference_range: '4.0-5.6', is_abnormal: true, test_date: dateOnly(6), released_to_patient: true, released_at: iso(5), created_at: iso(6) },
  { id: 'd5000000-0000-4000-8000-000000000002', physician_id: DEMO_USER_ID, patient_id: P.michael, patient_name: nameOf(P.michael), test_name: 'LDL Cholesterol', test_category: 'Lipids', value: 96, unit: 'mg/dL', reference_range: '<100', is_abnormal: false, test_date: dateOnly(4), released_to_patient: true, released_at: iso(3), created_at: iso(4) },
  { id: 'd5000000-0000-4000-8000-000000000003', physician_id: DEMO_USER_ID, patient_id: P.robert, patient_name: nameOf(P.robert), test_name: 'Creatinine', test_category: 'Chemistry', value: 1.6, unit: 'mg/dL', reference_range: '0.7-1.3', is_abnormal: true, test_date: dateOnly(2), released_to_patient: false, created_at: iso(2) },
  { id: 'd5000000-0000-4000-8000-000000000004', physician_id: DEMO_USER_ID, patient_id: P.robert, patient_name: nameOf(P.robert), test_name: 'Potassium', test_category: 'Chemistry', value: 4.4, unit: 'mmol/L', reference_range: '3.5-5.1', is_abnormal: false, test_date: dateOnly(2), released_to_patient: false, created_at: iso(2) },
];

const prescriptions = [
  { id: 'd6000000-0000-4000-8000-000000000001', physician_id: DEMO_USER_ID, patient_id: P.emily, patient_name: nameOf(P.emily), medication_name: 'Metformin', dosage: '500mg', frequency: 'BID', duration: '90 days', quantity: 180, refills: 3, refills_remaining: 2, instructions: 'Take with meals', warnings: ['GI upset common'], status: 'active', expiration_date: dateOnly(-300), last_refill_date: iso(20), created_at: iso(120) },
  { id: 'd6000000-0000-4000-8000-000000000002', physician_id: DEMO_USER_ID, patient_id: P.robert, patient_name: nameOf(P.robert), medication_name: 'Furosemide', dosage: '60mg', frequency: 'Daily x5 days', duration: '5 days', quantity: 5, refills: 0, refills_remaining: 0, instructions: 'Take in the morning', warnings: ['Monitor potassium'], status: 'active', created_at: iso(3) },
  { id: 'd6000000-0000-4000-8000-000000000003', physician_id: DEMO_USER_ID, patient_id: P.amara, patient_name: nameOf(P.amara), medication_name: 'Sertraline', dosage: '50mg', frequency: 'Daily', duration: '90 days', quantity: 90, refills: 1, refills_remaining: 0, instructions: 'Take in the morning', warnings: [], status: 'refill_due', created_at: iso(60) },
];

const claims = [
  { id: 'd7000000-0000-4000-8000-000000000001', physician_id: DEMO_USER_ID, patient_id: P.emily, patient_name: nameOf(P.emily), claim_number: 'CLM-10241', status: 'paid', service_date: dateOnly(30), submitted_at: iso(28), payer_name: 'Blue Shield', total_billed: 210, total_allowed: 168, total_paid: 168, patient_responsibility: 0, scrub_passed: true, created_at: iso(28), updated_at: iso(20) },
  { id: 'd7000000-0000-4000-8000-000000000002', physician_id: DEMO_USER_ID, patient_id: P.michael, patient_name: nameOf(P.michael), claim_number: 'CLM-10242', status: 'submitted', service_date: dateOnly(12), submitted_at: iso(10), payer_name: 'Aetna', total_billed: 340, total_allowed: 0, total_paid: 0, patient_responsibility: 0, scrub_passed: true, created_at: iso(10), updated_at: iso(10) },
  { id: 'd7000000-0000-4000-8000-000000000003', physician_id: DEMO_USER_ID, patient_id: P.robert, patient_name: nameOf(P.robert), claim_number: 'CLM-10243', status: 'denied', service_date: dateOnly(24), submitted_at: iso(22), payer_name: 'Medicare', total_billed: 480, total_allowed: 0, total_paid: 0, patient_responsibility: 0, denial_code: 'CO-16', denial_reason: 'Missing referring provider NPI', suggested_action: 'Add referring NPI and resubmit', scrub_passed: false, created_at: iso(22), updated_at: iso(15) },
  { id: 'd7000000-0000-4000-8000-000000000004', physician_id: DEMO_USER_ID, patient_id: P.sarah, patient_name: nameOf(P.sarah), claim_number: 'CLM-10244', status: 'paid', service_date: dateOnly(40), submitted_at: iso(38), payer_name: 'Cigna', total_billed: 165, total_allowed: 140, total_paid: 120, patient_responsibility: 20, scrub_passed: true, created_at: iso(38), updated_at: iso(30) },
];

const behavioral_screenings = [
  { id: 'd8000000-0000-4000-8000-000000000001', patient_id: P.amara, physician_id: DEMO_USER_ID, screening_type: 'PHQ-9', responses: { q1: 2, q2: 2, q3: 2, q4: 2, q5: 1, q6: 2, q7: 2, q8: 1, q9: 0 }, total_score: 14, severity: 'moderate', status: 'completed', completed_at: iso(56), completed_by: 'patient', created_at: iso(56) },
  { id: 'd8000000-0000-4000-8000-000000000002', patient_id: P.amara, physician_id: DEMO_USER_ID, screening_type: 'PHQ-9', responses: { q1: 1, q2: 1, q3: 1, q4: 1, q5: 1, q6: 1, q7: 2, q8: 1, q9: 0 }, total_score: 9, severity: 'mild', status: 'completed', completed_at: iso(28), completed_by: 'patient', created_at: iso(28) },
  { id: 'd8000000-0000-4000-8000-000000000003', patient_id: P.amara, physician_id: DEMO_USER_ID, screening_type: 'PHQ-9', responses: { q1: 1, q2: 0, q3: 1, q4: 1, q5: 1, q6: 1, q7: 1, q8: 0, q9: 0 }, total_score: 6, severity: 'mild', status: 'completed', completed_at: iso(3), completed_by: 'patient', created_at: iso(3) },
  { id: 'd8000000-0000-4000-8000-000000000004', patient_id: P.amara, physician_id: DEMO_USER_ID, screening_type: 'GAD-7', responses: { q1: 2, q2: 2, q3: 2, q4: 2, q5: 1, q6: 2, q7: 1 }, total_score: 12, severity: 'moderate', status: 'completed', completed_at: iso(56), completed_by: 'patient', created_at: iso(56) },
  { id: 'd8000000-0000-4000-8000-000000000005', patient_id: P.amara, physician_id: DEMO_USER_ID, screening_type: 'GAD-7', responses: { q1: 1, q2: 1, q3: 1, q4: 1, q5: 1, q6: 1, q7: 1 }, total_score: 7, severity: 'mild', status: 'completed', completed_at: iso(3), completed_by: 'patient', created_at: iso(3) },
  { id: 'd8000000-0000-4000-8000-000000000006', patient_id: P.emily, physician_id: DEMO_USER_ID, screening_type: 'PHQ-9', responses: { q1: 0, q2: 1, q3: 1, q4: 1, q5: 0, q6: 0, q7: 0, q8: 0, q9: 0 }, total_score: 3, severity: 'minimal', status: 'completed', completed_at: iso(10), completed_by: 'patient', created_at: iso(10) },
];

const sdoh_screenings = [
  { id: 'd9000000-0000-4000-8000-000000000001', patient_id: P.robert, physician_id: DEMO_USER_ID, screening_type: 'PRAPARE', responses: { food_insecurity: true, transportation: false, housing_instability: false, utilities: false, interpersonal_safety: true, employment: 'Retired' }, total_score: 2, risk_level: 'moderate', status: 'completed', completed_at: iso(18), completed_by: 'patient', created_at: iso(18) },
  { id: 'd9000000-0000-4000-8000-000000000002', patient_id: P.amara, physician_id: DEMO_USER_ID, screening_type: 'PRAPARE', responses: { food_insecurity: false, transportation: true, housing_instability: false, utilities: false, interpersonal_safety: true, employment: 'Full-time' }, total_score: 0, risk_level: 'low', status: 'completed', completed_at: iso(7), completed_by: 'patient', created_at: iso(7) },
];

const sdoh_factors = [
  { id: 'da000000-0000-4000-8000-000000000001', patient_id: P.robert, factor_type: 'food_insecurity', severity: 'moderate', status: 'active', description: 'Food insecurity', z_code: 'Z59.41', first_identified_at: iso(18), created_at: iso(18), updated_at: iso(18) },
  { id: 'da000000-0000-4000-8000-000000000002', patient_id: P.robert, factor_type: 'transportation', severity: 'moderate', status: 'active', description: 'Transportation barrier', z_code: 'Z59.82', first_identified_at: iso(18), created_at: iso(18), updated_at: iso(18) },
];

const care_gaps = [
  { id: 'db000000-0000-4000-8000-000000000001', physician_id: DEMO_USER_ID, patient_id: P.robert, patient_name: nameOf(P.robert), gap_type: 'sdoh', description: 'SDOH: Food insecurity (Z-code Z59.41)', status: 'open', priority: 'medium', due_date: dateOnly(-12), created_at: iso(18), updated_at: iso(18) },
  { id: 'db000000-0000-4000-8000-000000000002', physician_id: DEMO_USER_ID, patient_id: P.emily, patient_name: nameOf(P.emily), gap_type: 'screening', description: 'Diabetic eye exam overdue', status: 'open', priority: 'high', due_date: dateOnly(20), created_at: iso(60), updated_at: iso(60) },
  { id: 'db000000-0000-4000-8000-000000000003', physician_id: DEMO_USER_ID, patient_id: P.sarah, patient_name: nameOf(P.sarah), gap_type: 'immunization', description: 'Influenza vaccine due', status: 'closed', priority: 'low', due_date: dateOnly(45), last_completed: dateOnly(30), created_at: iso(90), updated_at: iso(30) },
];

const rpm_enrollments = [
  { id: 'dc000000-0000-4000-8000-000000000001', patient_id: P.robert, physician_id: DEMO_USER_ID, device_type: 'blood_pressure', device_name: 'Omron BP7350', status: 'active', enrollment_date: iso(45), target_readings_per_day: 2, expected_duration_days: 90, billing_code: '99454', total_care_minutes: 22, created_at: iso(45), updated_at: iso(1) },
  { id: 'dc000000-0000-4000-8000-000000000002', patient_id: P.emily, physician_id: DEMO_USER_ID, device_type: 'glucometer', device_name: 'Contour Next One', status: 'active', enrollment_date: iso(30), target_readings_per_day: 2, expected_duration_days: 90, billing_code: '99454', total_care_minutes: 14, created_at: iso(30), updated_at: iso(1) },
];

const rpm_readings = Array.from({ length: 14 }).flatMap((_, i) => ([
  { id: `dd000000-0000-4000-8000-0000000${(100 + i * 2).toString().padStart(5, '0')}`, enrollment_id: 'dc000000-0000-4000-8000-000000000001', patient_id: P.robert, recorded_at: iso(i, 8), systolic: 132 + ((i * 5) % 22), diastolic: 78 + ((i * 3) % 12), heart_rate: 72 + (i % 9), is_manual_entry: false, created_at: iso(i, 8) },
  { id: `dd000000-0000-4000-8000-0000000${(101 + i * 2).toString().padStart(5, '0')}`, enrollment_id: 'dc000000-0000-4000-8000-000000000002', patient_id: P.emily, recorded_at: iso(i, 7), blood_glucose: 108 + ((i * 7) % 40), is_manual_entry: true, created_at: iso(i, 7) },
]));

const rpm_alerts = [
  { id: 'de000000-0000-4000-8000-000000000001', enrollment_id: 'dc000000-0000-4000-8000-000000000001', patient_id: P.robert, alert_type: 'hypertension', severity: 'high', status: 'open', message: 'Systolic above 150 on 3 consecutive readings', triggered_at: iso(1, 8), created_at: iso(1, 8) },
  { id: 'de000000-0000-4000-8000-000000000002', enrollment_id: 'dc000000-0000-4000-8000-000000000002', patient_id: P.emily, alert_type: 'adherence', severity: 'medium', status: 'acknowledged', message: 'Fewer than 8 readings in the last 7 days', triggered_at: iso(4, 9), acknowledged_at: iso(3, 10), created_at: iso(4, 9) },
];

const profiles = [
  { id: 'df000000-0000-4000-8000-000000000001', user_id: DEMO_USER_ID, full_name: 'Demo Physician', specialty: 'Family Medicine', license_number: 'DEMO-0001', country: 'US', two_factor_enabled: false, identity_verified: true, identity_verified_at: iso(200), created_at: iso(400), updated_at: iso(1) },
];

const user_roles = [
  { id: 'e0000000-0000-4000-8000-000000000001', user_id: DEMO_USER_ID, role: 'physician', created_at: iso(400), updated_at: iso(400) },
];

const immunizations = [
  { id: 'e1000000-0000-4000-8000-000000000001', physician_id: DEMO_USER_ID, patient_id: P.sarah, patient_name: nameOf(P.sarah), vaccine_name: 'Influenza (quadrivalent)', administered_date: dateOnly(30), dose_number: 1, lot_number: 'FLU-2291', manufacturer: 'Sanofi', route: 'IM', site: 'Left deltoid', created_at: iso(30), updated_at: iso(30) },
  { id: 'e1000000-0000-4000-8000-000000000002', physician_id: DEMO_USER_ID, patient_id: P.robert, patient_name: nameOf(P.robert), vaccine_name: 'Pneumococcal PCV20', administered_date: dateOnly(120), dose_number: 1, lot_number: 'PCV-8812', manufacturer: 'Pfizer', route: 'IM', site: 'Right deltoid', created_at: iso(120), updated_at: iso(120) },
];

const portal_messages = [
  { id: 'e2000000-0000-4000-8000-000000000001', patient_id: P.emily, physician_id: DEMO_USER_ID, sender_type: 'patient', subject: 'Question about metformin', body: 'Should I keep taking it with breakfast?', status: 'unread', priority: 'normal', created_at: iso(1, 11) },
  { id: 'e2000000-0000-4000-8000-000000000002', patient_id: P.robert, physician_id: DEMO_USER_ID, sender_type: 'patient', subject: 'Swelling not improving', body: 'My ankles are still puffy after 3 days.', status: 'unread', priority: 'urgent', created_at: iso(0, 7) },
];

const onboarding_progress = [
  { id: 'e3000000-0000-4000-8000-000000000001', user_id: DEMO_USER_ID, completed_steps: ['profile', 'patient', 'note'], dismissed: false, created_at: iso(10), updated_at: iso(1) },
];

const audit_logs = [
  { id: 'e4000000-0000-4000-8000-000000000001', physician_id: DEMO_USER_ID, action: 'view', table_name: 'patients', record_id: P.emily, patient_id: P.emily, created_at: iso(1, 9) },
  { id: 'e4000000-0000-4000-8000-000000000002', physician_id: DEMO_USER_ID, action: 'create', table_name: 'patient_notes', record_id: 'd1000000-0000-4000-8000-000000000001', patient_id: P.emily, created_at: iso(1, 10) },
];

const health_exams = [
  {
    id: 'f1000000-0000-4000-8000-000000000001', physician_id: DEMO_USER_ID, patient_id: P.michael,
    patient_name: nameOf(P.michael), exam_type: 'annual', exam_date: dateOnly(-3), status: 'completed',
    preventive_items: [
      { id: 'bp', label: 'Blood pressure check', done: true },
      { id: 'lipids', label: 'Fasting lipid panel', done: true },
      { id: 'colon', label: 'Colorectal cancer screening up to date', done: true },
      { id: 'vaccines', label: 'Immunizations reviewed', done: true },
    ],
    screenings_reviewed: true, immunizations_reviewed: true, care_gaps_reviewed: true,
    notes: 'Annual exam completed. Counselling on diet and exercise documented.',
    completed_at: iso(3), created_at: iso(10), updated_at: iso(3),
  },
  {
    id: 'f1000000-0000-4000-8000-000000000002', physician_id: DEMO_USER_ID, patient_id: P.sarah,
    patient_name: nameOf(P.sarah), exam_type: 'annual', exam_date: dateOnly(-1), status: 'in_progress',
    preventive_items: [
      { id: 'bp', label: 'Blood pressure check', done: true },
      { id: 'depression', label: 'Depression screening (PHQ-2)', done: false },
      { id: 'cervical', label: 'Cervical cancer screening up to date', done: false },
      { id: 'vaccines', label: 'Immunizations reviewed', done: false },
    ],
    screenings_reviewed: false, immunizations_reviewed: false, care_gaps_reviewed: false,
    notes: null,
    completed_at: null, created_at: iso(2), updated_at: iso(1),
  },
];

const econsults = [
  {
    id: 'f2000000-0000-4000-8000-000000000001', physician_id: DEMO_USER_ID, patient_id: P.robert,
    patient_name: nameOf(P.robert), clinical_question: 'eGFR 38 on apixaban — continue or switch to warfarin?',
    specialty: 'Cardiology', urgency: 'urgent', status: 'awaiting_specialist',
    specialist_name: 'Dr. Chen (Cardiology)',
    clinical_summary: '78M with AF, CHF and CKD3. CHA2DS2-VASc 5. CrCl trending down over 6 months.',
    billed_code: null, billed_at: null, closed_at: null, created_at: iso(2), updated_at: iso(1),
  },
  {
    id: 'f2000000-0000-4000-8000-000000000002', physician_id: DEMO_USER_ID, patient_id: P.emily,
    patient_name: nameOf(P.emily), clinical_question: 'Best second-line agent after metformin GI intolerance?',
    specialty: 'Endocrinology', urgency: 'routine', status: 'closed',
    specialist_name: 'Dr. Osei (Endocrinology)',
    clinical_summary: 'T2DM on metformin 500mg BID with persistent GI upset.',
    billed_code: '99446', billed_at: iso(6), closed_at: iso(6), created_at: iso(9), updated_at: iso(6),
  },
];

const econsult_messages = [
  { id: 'f2100000-0000-4000-8000-000000000001', econsult_id: 'f2000000-0000-4000-8000-000000000001', author_role: 'requesting', author_name: 'Requesting clinician', body: 'eGFR 38 on apixaban — continue or switch to warfarin?', created_at: iso(2) },
  { id: 'f2100000-0000-4000-8000-000000000002', econsult_id: 'f2000000-0000-4000-8000-000000000001', author_role: 'requesting', author_name: 'Requesting clinician', body: 'Also on furosemide 40mg; potassium 4.4 last week. Patient prefers fewer INR checks.', created_at: iso(1) },
  { id: 'f2100000-0000-4000-8000-000000000003', econsult_id: 'f2000000-0000-4000-8000-000000000002', author_role: 'requesting', author_name: 'Requesting clinician', body: 'Best second-line agent after metformin GI intolerance?', created_at: iso(9) },
  { id: 'f2100000-0000-4000-8000-000000000004', econsult_id: 'f2000000-0000-4000-8000-000000000002', author_role: 'specialist', author_name: 'Dr. Osei (Endocrinology)', body: 'Try extended-release metformin with the evening meal first; if intolerance persists, SGLT2 inhibitor is reasonable given A1c 7.1 and BMI 29.4.', created_at: iso(7) },
];

const patient_instructions = [
  {
    id: 'f3000000-0000-4000-8000-000000000001', physician_id: DEMO_USER_ID, patient_id: P.robert,
    note_id: 'd1000000-0000-4000-8000-000000000003', title: 'CHF flare — what to do this week',
    source_text: 'Increase furosemide to 60mg daily for 5 days. Weigh yourself every morning and call if you gain more than 2 pounds in a day. Salt: no added salt. BMP blood test in one week.',
    language: 'es', translated_text: 'Aumente el furosemida a 60 mg al día durante 5 días. Pésese cada mañana y llame si aumenta más de 2 libras en un día. Sin sal añadida. Análisis de sangre en una semana.',
    status: 'released', error: null, released_to_patient: true, released_at: iso(2), created_at: iso(3), updated_at: iso(2),
  },
  {
    id: 'f3000000-0000-4000-8000-000000000002', physician_id: DEMO_USER_ID, patient_id: P.sarah,
    note_id: null, title: 'Asthma action plan',
    source_text: 'Continue albuterol as needed, no more than twice weekly. Use the spacer with every puff. If you need the inhaler more often, call the office.',
    language: 'es', translated_text: null, status: 'pending_translation', error: null,
    released_to_patient: false, released_at: null, created_at: iso(1), updated_at: iso(1),
  },
];

const group_visits = [
  {
    id: 'f4000000-0000-4000-8000-000000000001', physician_id: DEMO_USER_ID, title: 'Diabetes Group Visit — Session 2',
    topic: 'Carb counting and reading food labels', session_date: iso(-0.2, 15), duration_minutes: 90,
    location: 'Conference Room B', status: 'scheduled', shared_note: null, billed_code: null,
    created_at: iso(12), updated_at: iso(12),
  },
  {
    id: 'f4000000-0000-4000-8000-000000000002', physician_id: DEMO_USER_ID, title: 'Diabetes Group Visit — Session 1',
    topic: 'Understanding A1c', session_date: iso(14, 15), duration_minutes: 90,
    location: 'Conference Room B', status: 'completed',
    shared_note: 'Covered A1c basics. Strong questions about alcohol; handout given. Follow-up on meters at session 2.',
    billed_code: '99456', created_at: iso(45), updated_at: iso(14),
  },
];

const group_visit_attendees = [
  { id: 'f4100000-0000-4000-8000-000000000001', group_visit_id: 'f4000000-0000-4000-8000-000000000001', patient_id: P.emily, patient_name: nameOf(P.emily), attended: false, billed: false, billed_code: '99456', notes: null, created_at: iso(12) },
  { id: 'f4100000-0000-4000-8000-000000000002', group_visit_id: 'f4000000-0000-4000-8000-000000000001', patient_id: P.michael, patient_name: nameOf(P.michael), attended: false, billed: false, billed_code: '99456', notes: null, created_at: iso(12) },
  { id: 'f4100000-0000-4000-8000-000000000003', group_visit_id: 'f4000000-0000-4000-8000-000000000002', patient_id: P.emily, patient_name: nameOf(P.emily), attended: true, billed: true, billed_code: '99456', notes: null, created_at: iso(45) },
  { id: 'f4100000-0000-4000-8000-000000000004', group_visit_id: 'f4000000-0000-4000-8000-000000000002', patient_id: P.michael, patient_name: nameOf(P.michael), attended: true, billed: true, billed_code: '99456', notes: null, created_at: iso(45) },
];

const TABLES: Record<string, any[]> = {
  patients,
  patient_notes,
  appointments,
  tasks,
  vitals,
  lab_results,
  prescriptions,
  claims,
  behavioral_screenings,
  sdoh_screenings,
  sdoh_factors,
  care_gaps,
  rpm_enrollments,
  rpm_readings,
  rpm_alerts,
  health_exams,
  econsults,
  econsult_messages,
  patient_instructions,
  group_visits,
  group_visit_attendees,
  profiles,
  user_roles,
  immunizations,
  portal_messages,
  onboarding_progress,
  audit_logs,
};

/** Rows for a table in demo mode. Unknown tables intentionally return []. */
export function demoRows(table: string): any[] {
  return TABLES[table] ? JSON.parse(JSON.stringify(TABLES[table])) : [];
}

export const DEMO_SOAP_NOTE = `SUBJECTIVE:
Patient reports symptoms have improved since the last visit. Adherent to prescribed therapy, no new complaints. Denies fever, chest pain, or shortness of breath.

OBJECTIVE:
Vital signs stable and within normal limits. Physical examination unremarkable for the presenting complaint.

ASSESSMENT:
Condition stable and responding to current management.

PLAN:
1. Continue current medications at present doses.
2. Reinforce lifestyle measures discussed today.
3. Follow up in 3 months, sooner if symptoms recur.

(Demo mode: this SOAP note is a sample and was not generated from your recording.)`;

/**
 * Stands in for the diarization pass so the demo tour can show the speaker
 * view without a recording. Kept short and obviously generic — a demo visitor
 * should not mistake it for output from their own microphone.
 */
export const DEMO_TRANSCRIPT_TURNS = [
  { speaker: 'clinician', text: 'Good morning. What brings you in today?' },
  { speaker: 'patient', text: "I've been having some tightness in my chest when I walk uphill. It settles after a few minutes." },
  { speaker: 'clinician', text: 'How long has that been going on, and does it happen at rest?' },
  { speaker: 'patient', text: sampleDurationQuote },
  { speaker: 'clinician', text: "Let's check your blood pressure and listen to your heart. I'd also like to order an ECG today." },
  { speaker: 'other', text: 'He also mentioned being more short of breath climbing the stairs at home.' },
  { speaker: 'clinician', text: '(Demo mode: these speaker turns are a sample and were not derived from your recording.)' },
];
