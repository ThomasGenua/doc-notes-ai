import { describe, expect, it } from 'vitest';
import { exportTemplateJson, importTemplateJson, parseTemplateFromExample } from './templateFromExample';
import { SPECIALTY_VISIT_PRESETS } from './specialtyPresets';
import { presetSections } from './visitPresets';
import { MAX_HEADING_CHARS, MAX_INSTRUCTION_CHARS, MAX_SECTIONS, parseSections } from './noteTemplate';
import { parseSectionsText, sectionsToText } from './templateSections';
import { UI_MESSAGES } from './uiMessages';

describe('template from example parser & sharing', () => {
  it('extracts headings and roles while discarding all clinical body text', () => {
    const sample = [
      'HISTORY OF PRESENT ILLNESS:',
      'Patient John Doe reports 3 days of right knee swelling after running.',
      '',
      '## Physical Examination',
      'Mild effusion on the right knee, no erythema.',
      '',
      'Assessment: Suspected meniscal irritation.',
      'Plan: Physiotherapy and naproxen 500 mg BID.',
    ].join('\n');

    const result = parseTemplateFromExample(sample);
    expect(result.sections.map((s) => s.heading)).toEqual([
      'HISTORY OF PRESENT ILLNESS',
      'Physical Examination',
      'Assessment',
      'Plan',
    ]);
    expect(result.sections.map((s) => s.role)).toEqual(['subjective', 'objective', 'assessment', 'plan']);
    expect(result.strippedBodyLines).toBeGreaterThanOrEqual(4);
    const rendered = sectionsToText(result.sections);
    expect(rendered).not.toContain('John Doe');
    expect(rendered).not.toContain('naproxen');
    expect(result.sections.every((s) => s.instruction?.includes('Use only documented information'))).toBe(true);
  });

  it('round-trips shared template JSON and rejects invalid files', () => {
    const json = exportTemplateJson('Orthopedic follow-up', [
      { heading: 'Mechanism', instruction: 'Document mechanism.' },
      { heading: 'Plan', role: 'plan' },
    ]);
    const loaded = importTemplateJson(json);
    expect('error' in loaded).toBe(false);
    if (!('error' in loaded)) {
      expect(loaded.name).toBe('Orthopedic follow-up');
      expect(loaded.sections).toHaveLength(2);
    }
    expect('error' in importTemplateJson('{bad json')).toBe(true);
    expect('error' in importTemplateJson(JSON.stringify({ schema: 'other', name: 'x', sections: [] }))).toBe(true);
  });
});

describe('specialty visit presets', () => {
  it('provides ten valid zero-fabrication specialty templates within engine limits', () => {
    expect(SPECIALTY_VISIT_PRESETS).toHaveLength(10);
    for (const p of SPECIALTY_VISIT_PRESETS) {
      const sections = presetSections(p, p.optionalSections.map((s) => s.heading));
      expect(sections.length).toBeLessThanOrEqual(MAX_SECTIONS);
      expect(parseSections(sections)).toEqual(sections);
      expect(parseSectionsText(sectionsToText(sections)).map((s) => s.heading)).toEqual(sections.map((s) => s.heading));
      expect(sections.every((s) => s.instruction?.includes('Use only documented information'))).toBe(true);
      for (const s of sections) {
        expect(s.heading.length).toBeLessThanOrEqual(MAX_HEADING_CHARS);
        expect((s.instruction ?? '').length).toBeLessThanOrEqual(MAX_INSTRUCTION_CHARS);
        expect(Object.prototype.hasOwnProperty.call(UI_MESSAGES, s.heading), s.heading).toBe(true);
      }
      expect(Object.prototype.hasOwnProperty.call(UI_MESSAGES, p.name), p.name).toBe(true);
      expect(Object.prototype.hasOwnProperty.call(UI_MESSAGES, p.description), p.description).toBe(true);
    }
  });
});
