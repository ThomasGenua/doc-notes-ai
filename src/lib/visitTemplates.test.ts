import { describe, expect, it } from 'vitest';
import {
  VISIT_TEMPLATES, applyTemplateText, customTemplateBody, expandTemplatePhrases,
  normalizeBlanks, templateNeedsConfirm, visitTemplateLabels,
} from './visitTemplates';
import { unfilledBlanks } from './smartPhrases';
import { inEnglish } from './uiMessages';

describe('visit templates', () => {
  it('offers annual exam, follow-up, acute, mental health and prenatal starters', () => {
    expect(VISIT_TEMPLATES.map((t) => t.id)).toEqual(['annual', 'follow-up', 'acute', 'mental-health', 'prenatal']);
    expect(visitTemplateLabels(inEnglish).annual.name).toBe('Annual health exam');
  });

  it('every starter has blanks, so it cannot be signed untouched', () => {
    for (const t of VISIT_TEMPLATES) expect(unfilledBlanks(t.body)).toBeGreaterThan(0);
  });

  it('no starter pre-fills a normal finding, denial or completed action', () => {
    const banned = /\b(NAD|RRR|CTA|no murmurs|well-appearing|denies|normal|unremarkable|updated|ordered|no acute)\b/i;
    for (const t of VISIT_TEMPLATES) expect(t.body).not.toMatch(banned);
  });

  it('no starter uses underscore blanks the sign check cannot see', () => {
    for (const t of VISIT_TEMPLATES) expect(t.body).not.toContain('___');
  });
});

describe('saved templates', () => {
  it('turns ___ blanks into *** so they block signing', () => {
    expect(normalizeBlanks('BP ___, HR ___')).toBe('BP ***, HR ***');
    expect(unfilledBlanks(customTemplateBody({ objective: 'Severity: ___/10' }))).toBe(1);
  });

  it('expands known smart phrases inside a template and leaves unknown ones', () => {
    const phrases = [{ trigger: '.htn', expansion: 'Hypertension, BP ***' }];
    expect(expandTemplatePhrases('Assessment:\n.htn\nSee .other', phrases)).toBe('Assessment:\nHypertension, BP ***\nSee .other');
    expect(expandTemplatePhrases('Dose 1.5 mg', phrases)).toBe('Dose 1.5 mg');
  });
});

describe('applying a template', () => {
  it('fills an empty note without asking', () => {
    expect(templateNeedsConfirm('   \n')).toBe(false);
    expect(applyTemplateText('', 'BODY', 'append')).toBe('BODY');
  });

  it('asks before touching a note that has text, then replaces or adds below', () => {
    expect(templateNeedsConfirm('Patient seen.')).toBe(true);
    expect(applyTemplateText('Patient seen.', 'BODY', 'replace')).toBe('BODY');
    expect(applyTemplateText('Patient seen.\n', 'BODY', 'append')).toBe('Patient seen.\n\nBODY');
  });
});
