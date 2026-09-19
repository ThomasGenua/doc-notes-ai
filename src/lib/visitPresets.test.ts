import { describe, expect, it } from 'vitest';
import { VISIT_PRESETS, presetSections } from './visitPresets';
import { parseSections } from './noteTemplate';
import { sectionsToText, parseSectionsText } from './templateSections';

describe('visit presets', () => {
  it('offers five distinct documentation structures accepted by the existing engine', () => {
    expect(new Set(VISIT_PRESETS.map(p => p.id)).size).toBe(5);
    for (const p of VISIT_PRESETS) {
      const sections = presetSections(p, p.optionalSections.map(s => s.heading));
      expect(parseSections(sections)).toEqual(sections);
      expect(parseSectionsText(sectionsToText(sections))).toEqual(sections);
      expect(sections.every(s => s.instruction?.includes('Use only documented information'))).toBe(true);
      expect(sectionsToText(sections)).not.toContain(p.example);
    }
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
