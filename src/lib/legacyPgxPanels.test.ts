import { describe, it, expect } from 'vitest';
import { parseLegacyPgxPanels } from './legacyPgxPanels';

/**
 * These guard the parsing half of a one-way move of genetic data. What is
 * parsed here gets attached to a real patient chart and then drives prescribing
 * alerts, so the failure modes are asymmetric: dropping a panel loses a result
 * the clinician can still see in the browser, while admitting a malformed one
 * produces a panel that looks populated and silently matches no CPIC rule.
 */
const valid = {
  id: 'panel-1',
  patientName: 'Margaret Okonkwo',
  lab: 'Genome Labs',
  reportedAt: '2026-03-01',
  results: [
    { gene: 'DPYD', diplotype: '*2A/*2A', phenotype: 'Poor Metabolizer' },
    { gene: 'CYP2C19', diplotype: '*1/*2', phenotype: 'Intermediate Metabolizer' },
  ],
  notes: 'Referred by oncology',
};

describe('parseLegacyPgxPanels', () => {
  it('carries a well-formed panel across', () => {
    const [panel] = parseLegacyPgxPanels([valid]);
    expect(panel.patientName).toBe('Margaret Okonkwo');
    expect(panel.lab).toBe('Genome Labs');
    expect(panel.reportedAt).toBe('2026-03-01');
    expect(panel.notes).toBe('Referred by oncology');
    expect(panel.results).toHaveLength(2);
  });

  it('never produces a patient id from the stored name', () => {
    // The whole reason this screen exists. A name is a label for a human to
    // read, not an identity — resolving it here would reintroduce the exact
    // defect pgx_panels was created to remove.
    const [panel] = parseLegacyPgxPanels([valid]);
    expect(panel).not.toHaveProperty('patientId');
    expect(Object.values(panel)).not.toContain(undefined);
  });

  it('drops a result whose phenotype the rules engine does not recognise', () => {
    // An unrecognised phenotype matches no CPIC rule, so importing it yields a
    // panel that looks populated on the chart and raises no alert — worse than
    // a visibly missing one, because the clinician has been shown something
    // reassuring.
    const [panel] = parseLegacyPgxPanels([
      { ...valid, results: [
        { gene: 'DPYD', diplotype: '*2A/*2A', phenotype: 'Poor Metabolizer' },
        { gene: 'DPYD', diplotype: '*1/*1', phenotype: 'Slow-ish' },
      ] },
    ]);
    expect(panel.results).toHaveLength(1);
    expect(panel.results[0].phenotype).toBe('Poor Metabolizer');
  });

  it('drops a result whose gene is not one the rules cover', () => {
    const [panel] = parseLegacyPgxPanels([
      { ...valid, results: [
        { gene: 'BRCA1', diplotype: 'x', phenotype: 'Positive' },
        { gene: 'TPMT', diplotype: '*3A/*3A', phenotype: 'Poor Metabolizer' },
      ] },
    ]);
    expect(panel.results.map((r) => r.gene)).toEqual(['TPMT']);
  });

  it('drops a panel left with no interpretable result', () => {
    // Nothing genetic survives, so there is nothing to attach to a patient.
    expect(parseLegacyPgxPanels([{ ...valid, results: [{ gene: 'BRCA1', phenotype: 'Positive' }] }])).toEqual([]);
    expect(parseLegacyPgxPanels([{ ...valid, results: [] }])).toEqual([]);
    expect(parseLegacyPgxPanels([{ ...valid, results: 'none' }])).toEqual([]);
  });

  it('keeps a panel whose name was never filled in', () => {
    // That is the panel most in need of a human deciding who it belongs to,
    // so it must reach the screen rather than be discarded quietly.
    const [panel] = parseLegacyPgxPanels([{ ...valid, patientName: '' }]);
    expect(panel.patientName).toBe('');
    expect(panel.results).toHaveLength(2);
  });

  it('keeps the good panels when one is malformed', () => {
    const out = parseLegacyPgxPanels([valid, null, 'nonsense', { ...valid, id: 'panel-2' }]);
    expect(out.map((p) => p.id)).toEqual(['panel-1', 'panel-2']);
  });

  it('tolerates a missing lab or report date rather than losing the genotype', () => {
    const [panel] = parseLegacyPgxPanels([{ ...valid, lab: undefined, reportedAt: undefined }]);
    expect(panel.lab).toBe('');
    expect(panel.reportedAt).toBe('');
    expect(panel.results).toHaveLength(2);
  });

  it('survives the shapes storage holds when something has gone wrong', () => {
    expect(parseLegacyPgxPanels(null)).toEqual([]);
    expect(parseLegacyPgxPanels(undefined)).toEqual([]);
    expect(parseLegacyPgxPanels({})).toEqual([]);
    expect(parseLegacyPgxPanels('[]')).toEqual([]);
  });
});
