import { describe, expect, it } from 'vitest';
import { VISIT_PRESETS, presetSections } from './visitPresets';
import { parseSections } from './noteTemplate';
import { sectionsToText, parseSectionsText } from './templateSections';
import { MAX_HEADING_CHARS, MAX_INSTRUCTION_CHARS, MAX_SECTIONS } from './noteTemplate';
import { UI_MESSAGES } from './uiMessages';

describe('visit presets', () => {
  it('offers nine distinct documentation structures accepted by the existing engine', () => {
    expect(new Set(VISIT_PRESETS.map(p => p.id)).size).toBe(9);
    expect(VISIT_PRESETS.map(p => p.id)).toEqual(['chronic-disease', 'acute', 'periodic-health', 'mental-health', 'pediatrics', 'well-baby', 'prenatal', 'procedure', 'telephone']);
    for (const p of VISIT_PRESETS) {
      const sections = presetSections(p, p.optionalSections.map(s => s.heading));
      expect(parseSections(sections)).toEqual(sections);
      expect(parseSectionsText(sectionsToText(sections))).toEqual(sections);
      expect(sections.every(s => s.instruction?.includes('Use only documented information'))).toBe(true);
      expect(sectionsToText(sections)).not.toContain(p.example);
    }
  });
  it('stays within the template limits', () => {
    for (const p of VISIT_PRESETS) {
      const sections = presetSections(p, p.optionalSections.map(s => s.heading));
      expect(sections.length).toBeLessThanOrEqual(MAX_SECTIONS);
      expect(new Set(sections.map(s => s.heading)).size, p.id).toBe(sections.length);
      for (const s of sections) {
        expect(s.heading.length).toBeLessThanOrEqual(MAX_HEADING_CHARS);
        expect((s.instruction ?? '').length).toBeLessThanOrEqual(MAX_INSTRUCTION_CHARS);
      }
    }
  });
  it('has every name, description and heading in the interface catalog', () => {
    // The editor shows these through ui(), but they are built by a helper the
    // catalog-coverage check cannot follow, so it is checked here: before this,
    // most preset text rendered in English in every language.
    const shown = VISIT_PRESETS.flatMap(p => [p.name, p.description, ...p.sections.map(s => s.heading), ...p.optionalSections.map(s => s.heading)]);
    expect(shown.filter(text => !(text in UI_MESSAGES))).toEqual([]);
  });
  it('keeps optional sections opt-in and returns editable copies', () => {
    const preset = VISIT_PRESETS[0];
    const sections = presetSections(preset, ['unknown']);
    expect(sections).toEqual(preset.sections);
    sections[0].heading = 'Changed';
    expect(preset.sections[0].heading).not.toBe('Changed');
    expect(presetSections(preset, [preset.optionalSections[0].heading])).toHaveLength(preset.sections.length + 1);
  });
});
