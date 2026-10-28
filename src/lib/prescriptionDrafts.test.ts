import { describe, expect, it } from 'vitest';
import { draftFromStatement, draftPrescriptions, planStatements, planText, prescriptionLine } from './prescriptionDrafts';

const sections = [
  { heading: 'Subjective' },
  { heading: 'Assessment' },
  { heading: 'Plan', role: 'plan' as const },
];

describe('prescriptions drafted from the plan', () => {
  it('drafts a fully written order, word for word, with nothing missing', () => {
    const draft = draftFromStatement('Start metformin 500 mg 1 tab PO BID with meals, dispense 180, 2 refills');
    expect(draft).toMatchObject({
      action: 'start', drug: 'metformin', strength: '500 mg', dose: '1 tab', route: 'PO', frequency: 'BID',
      instructions: 'with meals', quantity: '180', refills: '2', missing: [],
    });
    expect(prescriptionLine(draft!)).toBe('metformin 500 mg — 1 tab PO BID with meals — Dispense: 180 — Refills: 2');
  });

  it('names what the plan leaves out instead of filling it in', () => {
    const draft = draftFromStatement('Start amlodipine 5 mg');
    expect(draft).toMatchObject({ drug: 'amlodipine', strength: '5 mg', frequency: null, quantity: null, refills: null });
    expect(draft!.missing).toEqual(['directions', 'quantity', 'refills']);
    expect(prescriptionLine(draft!)).toBe('amlodipine 5 mg');
  });

  it('reads the shorthand a plan is often written in', () => {
    expect(draftFromStatement('Amoxicillin 500 mg PO TID x 7 days')).toMatchObject({
      action: 'listed', drug: 'Amoxicillin', route: 'PO', frequency: 'TID', duration: '7 days', missing: ['refills'],
    });
    expect(draftFromStatement('Rx: amoxicillin 875 mg BID x 10 days, disp #20, no refills')).toMatchObject({
      action: 'start', drug: 'amoxicillin', strength: '875 mg', frequency: 'BID', duration: '10 days', quantity: '20', refills: '0', missing: [],
    });
    expect(draftFromStatement('Salbutamol 100 mcg/actuation 2 puffs inhaled q4-6h PRN for wheeze')).toMatchObject({
      drug: 'Salbutamol', strength: '100 mcg/actuation', dose: '2 puffs', route: 'inhaled', frequency: 'q4-6h', instructions: 'PRN for wheeze',
    });
    expect(draftFromStatement('Start insulin glargine 10 units at bedtime')).toMatchObject({ drug: 'insulin glargine', strength: '10 units', frequency: 'at bedtime' });
    // The formulation and the site are not fields, so the sentence itself is copied.
    expect(draftFromStatement('Apply hydrocortisone 1% cream BID to the rash for 7 days')).toMatchObject({ drug: 'hydrocortisone', strength: '1%', frequency: 'BID', duration: '7 days', asWritten: true });
    expect(draftFromStatement('Vitamin D 1000 IU daily, repeats x3')).toMatchObject({ drug: 'Vitamin D', strength: '1000 IU', frequency: 'daily', refills: '3' });
  });

  it('takes the new dose for a dose change, and the new drug for a switch', () => {
    expect(draftFromStatement('Increase lisinopril from 10 mg to 20 mg daily')).toMatchObject({ action: 'change', drug: 'lisinopril', strength: '20 mg', frequency: 'daily' });
    expect(draftFromStatement('Increase lisinopril to 20 mg daily')).toMatchObject({ drug: 'lisinopril', strength: '20 mg' });
    expect(draftFromStatement('Change metformin to 1000 mg BID')).toMatchObject({ drug: 'metformin', strength: '1000 mg' });
    expect(draftFromStatement('Switch amlodipine to ramipril 5 mg daily')).toMatchObject({ drug: 'ramipril', strength: '5 mg' });
    expect(draftFromStatement('Switch from amlodipine 5 mg to ramipril 2.5 mg daily')).toMatchObject({ drug: 'ramipril', strength: '2.5 mg' });
    expect(draftFromStatement('Continue atorvastatin 20 mg nightly')).toMatchObject({ action: 'continue', drug: 'atorvastatin', frequency: 'nightly' });
  });

  it('copies a sentence as written when its fields would drop part of it', () => {
    // A second step, or a maximum daily dose, is not a field: losing it from the copy would change the prescription.
    for (const statement of [
      'Start sertraline 25 mg daily for 1 week then 50 mg daily',
      'Ibuprofen 400 mg PO q6h PRN pain, max 1200 mg/day',
      'Prednisone 50 mg daily, taper by 10 mg every 3 days',
      'Amoxicillin 500 mg PO TID x 7 days if not better in 48 hours',
      'Doxycycline 100 mg BID x 7 days, take upright with a full glass of water',
    ]) {
      const draft = draftFromStatement(statement)!;
      expect(draft.asWritten, statement).toBe(true);
      expect(prescriptionLine(draft)).toBe(statement);
    }
    expect(draftFromStatement('Cephalexin 500 mg QID x 7 days, 1 refill')!.asWritten).toBe(false);
  });

  it('reads a count after the directions as the quantity to dispense', () => {
    const draft = draftFromStatement('Renew levothyroxine 100 mcg once daily, 90 tabs, 3 refills')!;
    expect(draft).toMatchObject({ action: 'continue', dose: null, frequency: 'once daily', quantity: '90 tabs', refills: '3', missing: [], asWritten: false });
    expect(prescriptionLine(draft)).toBe('levothyroxine 100 mcg — once daily — Dispense: 90 tabs — Refills: 3');
  });

  it('drafts nothing for a drug stopped, held, avoided, already taken or given in clinic', () => {
    for (const statement of [
      'Stop amlodipine 5 mg',
      'Discontinue metformin 500 mg BID',
      'Hold metformin 500 mg if eGFR below 30',
      'Avoid NSAIDs such as ibuprofen 400 mg',
      'Patient takes metformin 500 mg BID',
      'Allergic to amoxicillin 500 mg',
      'Give influenza vaccine 0.5 mL IM today',
      'Ketorolac 30 mg IM administered in clinic',
    ]) expect(draftFromStatement(statement), statement).toBeNull();
  });

  it('never mistakes a measurement or a monitoring step for a prescription', () => {
    for (const statement of [
      'A1c 7.2% today',
      'Potassium 4.2 mmol/L, repeat in 3 months',
      'Recheck HbA1c 7.2% in 3 months',
      'BP controlled on amlodipine 5 mg daily',
      'Continue to monitor BP on amlodipine 5 mg',
      'Glucose 6.1 mmol/L fasting',
      'Weight down 2 kg',
      'Start physiotherapy twice weekly',
    ]) expect(draftFromStatement(statement), statement).toBeNull();
  });

  it('reads only the plan, split into its statements, from the signed body', () => {
    const note = [
      'Subjective:', 'Takes metformin 500 mg BID. Cough for three days.',
      'Assessment:', 'Type 2 diabetes, not at target.',
      'Plan:', '- Increase metformin to 1000 mg BID; recheck A1c in 3 months', '- Start empagliflozin 10 mg daily. Return if unwell.',
    ].join('\n');
    expect(planText(note, sections)).toContain('Increase metformin');
    expect(planText(note, sections)).not.toContain('Takes metformin');
    expect(planStatements(planText(note, sections))).toEqual([
      'Increase metformin to 1000 mg BID', 'recheck A1c in 3 months', 'Start empagliflozin 10 mg daily', 'Return if unwell',
    ]);
    expect(draftPrescriptions(note, sections).map((d) => `${d.drug} ${d.strength}`)).toEqual(['metformin 1000 mg', 'empagliflozin 10 mg']);
  });

  it('keeps a decimal strength whole when splitting sentences', () => {
    expect(planStatements('Start ramipril 2.5 mg daily. Follow up in 2 weeks.')).toEqual(['Start ramipril 2.5 mg daily', 'Follow up in 2 weeks']);
  });

  it('uses the plan role, or a heading that says Plan, and drafts nothing without either', () => {
    const note = 'History:\nStart amoxicillin 500 mg TID.\nManagement Plan:\nStart amoxicillin 500 mg TID x 7 days.';
    expect(draftPrescriptions(note, [{ heading: 'History' }, { heading: 'Management Plan' }])).toHaveLength(1);
    expect(draftPrescriptions(note, [{ heading: 'History' }])).toEqual([]);
    // Per-problem plans each carry the role.
    const problems = 'P1 — Cough — Plan:\nStart amoxicillin 500 mg TID x 7 days\nP2 — Knee — Plan:\nNaproxen 250 mg PO BID PRN for pain';
    expect(draftPrescriptions(problems, [
      { heading: 'P1 — Cough — Plan', role: 'plan' },
      { heading: 'P2 — Knee — Plan', role: 'plan' },
    ]).map((d) => d.drug)).toEqual(['amoxicillin', 'Naproxen']);
  });

  it('reads the Plan heading of a note written without a template', () => {
    const body = [
      'Cough for three days. Takes ramipril 5 mg daily.',
      'Assessment and plan: Viral URTI. Amoxicillin 500 mg PO TID x 7 days if not better',
      'Rx: salbutamol 100 mcg/actuation 2 puffs q4h PRN for wheeze',
      'Follow-up:',
      'Start amoxicillin 500 mg TID',
    ].join('\n');
    // The plan runs from its heading to the next heading-only line; "Rx:" inside it is plan text.
    expect(draftPrescriptions(body, []).map((d) => d.drug)).toEqual(['Amoxicillin', 'salbutamol']);
    expect(draftPrescriptions('Plan:\nStart amoxicillin 500 mg PO TID x 7 days', []).map((d) => d.drug)).toEqual(['amoxicillin']);
    // No Plan heading, no drafts: history and medication lists are not prescriptions.
    expect(draftPrescriptions('Medications:\nramipril 5 mg daily\nmetformin 500 mg BID', [])).toEqual([]);
  });
});
