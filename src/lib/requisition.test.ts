import { describe, expect, it } from 'vitest';
import {
  newRequisitionNumber, ordersForRequisition, requisitionPriority, requisitionProblems, requisitionText, requisitionWarnings,
  type RequisitionInput,
} from './requisition';
import { bundleCounts, initialBundleSelection, selectedBundleItems } from './orderBundles';

const base = (over: Partial<RequisitionInput> = {}): RequisitionInput => ({
  language: 'en',
  date: '2026-11-16',
  requisitionNumber: 'REQ-ABC',
  country: 'CA',
  province: 'ON',
  patient: {
    id: 'p1', firstName: 'Ada', lastName: 'Lovelace', dateOfBirth: '1980-02-03', gender: 'female',
    healthCardNumber: '1234567897AB', healthCardProvince: 'ON', address: '1 Main St', phone: '555-0100',
  },
  clinician: { fullName: 'Dr. Grace Hopper', licenceNumber: '12345', college: 'CPSO' },
  orders: [
    { id: 'o1', patientId: 'p1', testName: 'Complete Blood Count (CBC)', priority: 'routine', orderingDiagnosis: 'E11.9 Type 2 diabetes' },
    { id: 'o2', patientId: 'p1', testName: 'Hemoglobin A1c', priority: 'urgent', orderingDiagnosis: 'E11.9 Type 2 diabetes', notes: 'Fasting not required' },
  ],
  payment: 'insured',
  clinicalInformation: '',
  copyTo: '',
  ...over,
});

describe('requisitionText', () => {
  it('writes chart facts, the orders as entered, the Ontario form and payment', () => {
    const text = requisitionText(base());
    expect(text).toContain('LABORATORY REQUISITION');
    expect(text).toContain('Use with: Ontario Laboratory Requisition (form 4422-84)');
    expect(text).toContain('Priority: Urgent');
    expect(text).toContain('Name: LOVELACE, Ada');
    expect(text).toContain('Date of birth: 1980-02-03');
    expect(text).toContain('Health card: 1234567897AB (ON)');
    expect(text).toContain('PAYMENT: OHIP/Insured');
    expect(text).toContain('1. Complete Blood Count (CBC)\n2. Hemoglobin A1c — Urgent');
    // The same reason on two orders is listed once.
    expect(text.match(/E11\.9 Type 2 diabetes/g)).toHaveLength(1);
    expect(text).toContain('- Hemoglobin A1c: Fasting not required');
    expect(text).toContain('Dr. Grace Hopper\nCPSO Licence no. 12345');
  });

  it('adds no clinical information the clinician did not type, and nothing else from the chart', () => {
    const text = requisitionText(base());
    expect(text).not.toContain('CLINICAL INFORMATION');
    expect(text).not.toContain('***');
    expect(text).not.toMatch(/allerg|medication/i);
    expect(requisitionText(base({ clinicalInformation: '  Polyuria x 2 weeks  ' }))).toContain('CLINICAL INFORMATION\nPolyuria x 2 weeks');
  });

  it('leaves out blank chart fields and the form line where no province-wide form exists', () => {
    const text = requisitionText(base({
      province: 'QC', payment: null,
      patient: { id: 'p1', firstName: 'Ada', lastName: 'Lovelace', dateOfBirth: '1980-02-03' },
      orders: [{ id: 'o1', patientId: 'p1', testName: 'TSH' }],
    }));
    expect(text).not.toMatch(/Use with|Health card|Address|Phone|Sex|PAYMENT|REASON/);
    expect(text).toContain('Priority: Routine');
  });

  it('writes French labels for a French requisition', () => {
    const text = requisitionText(base({ language: 'fr', copyTo: 'Dr. Smith' }));
    expect(text).toContain('DEMANDE D’ANALYSES DE LABORATOIRE');
    expect(text).toContain('Date de naissance: 1980-02-03');
    expect(text).toContain('Copie à: Dr. Smith');
    expect(text).toContain('PAIEMENT: OHIP/Assuré');
  });
});

describe('requisition checks', () => {
  it('requires a payment choice in Ontario only', () => {
    expect(requisitionProblems(base({ payment: null }))).toEqual(['no_payment']);
    expect(requisitionProblems(base({ province: 'BC', payment: null }))).toEqual([]);
  });
  it('refuses no tests, mixed patients, a missing birth date or an unsigned clinician', () => {
    expect(requisitionProblems(base({ orders: [] }))).toEqual(['no_tests']);
    expect(requisitionProblems(base({ orders: [{ id: 'x', patientId: 'p2', testName: 'TSH' }] }))).toEqual(['mixed_patients']);
    expect(requisitionProblems(base({ patient: { ...base().patient, dateOfBirth: null } }))).toEqual(['no_birth_date']);
    expect(requisitionProblems(base({ clinician: { fullName: ' ' } }))).toEqual(['no_clinician']);
  });
  it('warns about an insured requisition with no health card on the chart', () => {
    expect(requisitionWarnings(base({ patient: { ...base().patient, healthCardNumber: null } }))).toEqual(['no_health_card']);
    expect(requisitionWarnings(base({ clinician: { fullName: 'Dr. X' } }))).toEqual(['no_licence']);
    expect(requisitionWarnings(base())).toEqual([]);
  });
});

describe('requisition grouping', () => {
  const orders = [
    { id: 'a', patientId: 'p1', testName: 'CBC', requisitionNumber: 'R1' },
    { id: 'b', patientId: 'p1', testName: 'TSH', requisitionNumber: 'R1' },
    { id: 'c', patientId: 'p1', testName: 'Ferritin', requisitionNumber: 'R1', status: 'cancelled' },
    { id: 'd', patientId: 'p2', testName: 'CBC', requisitionNumber: 'R1' },
    { id: 'e', patientId: 'p1', testName: 'B12', requisitionNumber: null },
  ];
  it('covers live tests for the same patient sharing a number', () => {
    expect(ordersForRequisition(orders, orders[0]).map((o) => o.id)).toEqual(['a', 'b']);
    expect(ordersForRequisition(orders, orders[4]).map((o) => o.id)).toEqual(['e']);
  });
  it('takes the most urgent priority', () => {
    expect(requisitionPriority([{ id: '1', patientId: null, testName: 'x', priority: 'urgent' }, { id: '2', patientId: null, testName: 'y', priority: 'stat' }])).toBe('stat');
    expect(requisitionPriority([])).toBe('routine');
  });
  it('makes distinct numbers', () => {
    expect(newRequisitionNumber(1000, () => 0)).toBe('REQ-RS000');
    expect(newRequisitionNumber(1000, () => 0.5)).not.toBe(newRequisitionNumber(1000, () => 0));
  });
});

describe('order bundles', () => {
  const bundle = {
    id: 'b1',
    orders: [
      { type: 'lab' as const, name: 'HbA1c' },
      { type: 'medication' as const, name: 'Metformin', dosage: '500mg' },
      { type: 'referral' as const, name: 'Ophthalmology' },
      { type: 'task' as const, name: 'Follow up in 3 months' },
    ],
  };
  it('starts medications unticked and everything else ticked', () => {
    expect(initialBundleSelection([bundle])).toEqual({ 'b1:0': true, 'b1:1': false, 'b1:2': true, 'b1:3': true });
  });
  it('returns only ticked items and counts them', () => {
    const [chosen] = selectedBundleItems([bundle], initialBundleSelection([bundle]));
    expect(chosen.items.map((i) => i.name)).toEqual(['HbA1c', 'Ophthalmology', 'Follow up in 3 months']);
    expect(bundleCounts(chosen.items)).toEqual({ lab: 1, medication: 0, referral: 1, task: 1 });
  });
});
