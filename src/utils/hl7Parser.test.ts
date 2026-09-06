import { describe, expect, it } from 'vitest';
import {
  parseHL7Batch,
  parseHL7Document,
  SAMPLE_HL7,
  SAMPLE_HL7_HRM_REPORT,
  SAMPLE_HL7_OLIS_BATCH,
} from './hl7Parser';

/**
 * OLIS deliveries carry several orders per message and HRM delivers documents,
 * not results. These tests hold the two behaviours that keep an import honest:
 * every OBR group survives, and a document message is never mistaken for an
 * importable result set.
 */

describe('parseHL7Batch', () => {
  it('keeps every order in a multi-OBR message, not just the last header', () => {
    const groups = parseHL7Batch(SAMPLE_HL7_OLIS_BATCH);
    expect(groups).toHaveLength(3);
    expect(groups.map((g) => g.obr.testName)).toEqual([
      'COMPREHENSIVE METABOLIC PANEL',
      'CBC PANEL',
      'TSH',
    ]);
    // OBX rows land under their own OBR, not pooled under the first.
    expect(groups[0].obx).toHaveLength(2);
    expect(groups[1].obx).toHaveLength(2);
    expect(groups[2].obx).toHaveLength(1);
  });

  it('shares the patient across groups — one PID governs the message', () => {
    const groups = parseHL7Batch(SAMPLE_HL7_OLIS_BATCH);
    for (const group of groups) {
      expect(group.pid.patientName).toBe('JANE DOE');
      expect(group.pid.dateOfBirth).toBe('1978-11-02');
    }
  });

  it('treats a single-order message as a batch of one', () => {
    const groups = parseHL7Batch(SAMPLE_HL7);
    expect(groups).toHaveLength(1);
    expect(groups[0].obx).toHaveLength(8);
  });

  it('returns nothing for garbage rather than a half-parsed shape', () => {
    expect(parseHL7Batch('not hl7 at all')).toEqual([]);
  });

  it('carries abnormal flags through, because that is what triage reads', () => {
    const groups = parseHL7Batch(SAMPLE_HL7_OLIS_BATCH);
    const potassium = groups[0].obx.find((o) => o.testName === 'Potassium');
    expect(potassium?.abnormalFlag).toBe('H');
    const hemoglobin = groups[1].obx.find((o) => o.testName === 'Hemoglobin');
    expect(hemoglobin?.abnormalFlag).toBe('L');
  });
});

describe('parseHL7Document', () => {
  it('parses an HRM-style MDM message into a report', () => {
    const doc = parseHL7Document(SAMPLE_HL7_HRM_REPORT);
    expect(doc).not.toBeNull();
    expect(doc?.documentType).toBe('DS');
    expect(doc?.documentDate).toBe('2026-02-15');
    expect(doc?.pid.patientName).toBe('JANE DOE');
    expect(doc?.text).toContain('community-acquired pneumonia');
    expect(doc?.text).toContain('repeat chest x-ray in 6 weeks');
  });

  it('refuses to call a results message a document', () => {
    expect(parseHL7Document(SAMPLE_HL7_OLIS_BATCH)).toBeNull();
    expect(parseHL7Document(SAMPLE_HL7)).toBeNull();
  });
});
