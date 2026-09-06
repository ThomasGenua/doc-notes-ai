import { describe, it, expect } from 'vitest';
import {
  DEFAULT_NOTE_STYLE,
  NOTE_FORMATS,
  NOTE_LENGTHS,
  NOTE_ORGANIZATIONS,
  applySectionOrder,
  isDefaultNoteStyle,
  noteStyleRequestFields,
  parseNoteStyle,
  parseSectionOrder,
} from './noteStyle';
import { BUILT_IN_SECTIONS, PROBLEM_ORIENTED_SECTIONS, SOAP_SECTIONS } from './noteTemplate';
import { readFileSync } from 'node:fs';
import type { TemplateSection } from './noteTemplate';

describe('parseNoteStyle', () => {
  it('reads a profile row', () => {
    expect(
      parseNoteStyle({
        note_style_length: 'brief',
        note_style_format: 'bullets',
        note_style_organization: 'problem-oriented',
        note_section_order: ['Plan', 'Assessment'],
      }),
    ).toEqual({
      length: 'brief',
      format: 'bullets',
      organization: 'problem-oriented',
      sectionOrder: ['Plan', 'Assessment'],
    });
  });

  it('reads a profile that predates the columns as the neutral style', () => {
    // Which is what those profiles were already doing. A migration should not
    // change how anyone's existing notes come out.
    expect(parseNoteStyle({ full_name: 'Dr Example' })).toEqual(DEFAULT_NOTE_STYLE);
    expect(parseNoteStyle(null)).toEqual(DEFAULT_NOTE_STYLE);
    expect(parseNoteStyle(undefined)).toEqual(DEFAULT_NOTE_STYLE);
  });

  it('falls back per field rather than discarding the whole row', () => {
    const style = parseNoteStyle({
      note_style_length: 'enormous',
      note_style_format: 'prose',
    });
    expect(style.length).toBe('standard');
    expect(style.format).toBe('prose');
  });
});

describe('parseSectionOrder', () => {
  it('trims, drops blanks, and de-duplicates case-insensitively', () => {
    expect(parseSectionOrder(['  Plan ', '', 'Plan', 'plan', 'Objective'])).toEqual([
      'Plan',
      'Objective',
    ]);
  });

  it('ignores anything that is not a list of strings', () => {
    expect(parseSectionOrder('Plan')).toEqual([]);
    expect(parseSectionOrder(null)).toEqual([]);
    expect(parseSectionOrder([1, {}, null])).toEqual([]);
  });

  it('is bounded like a template, because it is rendered into a prompt', () => {
    const many = Array.from({ length: 40 }, (_, i) => `Section ${i}`);
    expect(parseSectionOrder(many)).toHaveLength(20);
  });
});

describe('isDefaultNoteStyle', () => {
  it('is true only when nothing would change a request', () => {
    expect(isDefaultNoteStyle(DEFAULT_NOTE_STYLE)).toBe(true);
    expect(isDefaultNoteStyle({ ...DEFAULT_NOTE_STYLE, length: 'brief' })).toBe(false);
    expect(isDefaultNoteStyle({ ...DEFAULT_NOTE_STYLE, sectionOrder: ['Plan'] })).toBe(false);
  });
});

describe('applySectionOrder', () => {
  const shape: TemplateSection[] = [
    { heading: 'Subjective' },
    { heading: 'Objective' },
    { heading: 'Assessment' },
    { heading: 'Plan' },
  ];

  it('leaves the shape alone when nothing was ordered', () => {
    expect(applySectionOrder(shape, [])).toEqual(shape);
  });

  it('puts the sections in the order that was stored', () => {
    expect(applySectionOrder(shape, ['Plan', 'Assessment', 'Subjective', 'Objective']).map(
      (s) => s.heading,
    )).toEqual(['Plan', 'Assessment', 'Subjective', 'Objective']);
  });

  it('appends a section the stored order never saw, rather than losing the arrangement', () => {
    // A template gaining a section is the common way an order goes stale. The
    // clinician's arrangement survives it; the new heading lands at the end,
    // where the panel shows it.
    const withExtra = [...shape, { heading: 'Red Flags' }];
    expect(applySectionOrder(withExtra, ['Plan', 'Subjective']).map((s) => s.heading)).toEqual([
      'Plan',
      'Subjective',
      'Objective',
      'Assessment',
      'Red Flags',
    ]);
  });

  it('drops an ordered heading the shape no longer has', () => {
    expect(applySectionOrder(shape, ['Plan', 'Social History']).map((s) => s.heading)).toEqual([
      'Plan',
      'Subjective',
      'Objective',
      'Assessment',
    ]);
  });

  it('matches case-insensitively, so re-casing a heading does not reset the order', () => {
    expect(applySectionOrder(shape, ['plan', 'ASSESSMENT']).map((s) => s.heading)).toEqual([
      'Plan',
      'Assessment',
      'Subjective',
      'Objective',
    ]);
  });

  it('never invents, duplicates or loses a section', () => {
    for (const order of [[], ['Plan'], ['Plan', 'Subjective'], ['Nope'], ['plan', 'plan']]) {
      const result = applySectionOrder(shape, order);
      expect(result).toHaveLength(shape.length);
      expect(new Set(result.map((s) => s.heading)).size).toBe(shape.length);
      for (const section of result) expect(shape).toContain(section);
    }
  });

  it('returns the section objects themselves, so instructions and roles survive reordering', () => {
    const ordered = applySectionOrder(SOAP_SECTIONS, ['Plan']);
    expect(ordered[0]?.role).toBe('plan');
    expect(ordered[0]?.instruction).toBe(SOAP_SECTIONS[3]?.instruction);
  });
});

describe('noteStyleRequestFields', () => {
  it('sends length and format, and not organization or order', () => {
    // Organization and order are already expressed in the `sections` list the
    // request carries. Sending them again would let the two disagree.
    expect(noteStyleRequestFields({ ...DEFAULT_NOTE_STYLE, length: 'brief' })).toEqual({
      noteLength: 'brief',
      noteFormat: 'mixed',
    });
  });
});

describe('the vocabularies match the database', () => {
  const migration = readFileSync(
    new URL('../../supabase/migrations/20260905120000_note-style-preferences.sql', import.meta.url),
    'utf8',
  );

  // The CHECK constraints are what actually refuse an unknown value. A choice
  // added here and not there is offered in the panel and rejected on save.
  it.each([
    ['profiles_note_style_length_known', NOTE_LENGTHS],
    ['profiles_note_style_format_known', NOTE_FORMATS],
    ['profiles_note_style_organization_known', NOTE_ORGANIZATIONS],
  ])('%s allows exactly the values this module offers', (constraint, values) => {
    const clause = migration.slice(migration.indexOf(constraint));
    const allowed = clause.slice(clause.indexOf('IN ('), clause.indexOf('));'));
    for (const value of values) {
      expect(allowed, `${constraint} does not allow ${value}`).toContain(`'${value}'`);
    }
    expect(allowed.match(/'/g)?.length).toBe(values.length * 2);
  });
});

describe('the built-in shapes', () => {
  it('covers every organization a clinician can choose', () => {
    for (const organization of NOTE_ORGANIZATIONS) {
      expect(BUILT_IN_SECTIONS[organization]?.length).toBeGreaterThan(0);
    }
  });

  it('gives the problem-oriented shape every structured role the app reads', () => {
    // Billing reads the assessment and the after-visit summary reads the plan.
    // A shape that left either unassigned would empty those fields for anyone
    // who chose it, silently.
    const roles = PROBLEM_ORIENTED_SECTIONS.map((s) => s.role);
    for (const role of ['subjective', 'objective', 'assessment', 'plan']) {
      expect(roles).toContain(role);
    }
    expect(new Set(roles).size).toBe(PROBLEM_ORIENTED_SECTIONS.length);
  });

  it('keeps its headings unique, since the parser splits on them', () => {
    for (const sections of Object.values(BUILT_IN_SECTIONS)) {
      const headings = sections.map((s) => s.heading.toLowerCase());
      expect(new Set(headings).size).toBe(headings.length);
    }
  });
});
