import { describe, expect, it } from 'vitest';
import {
  TEMPLATES_FR_APPROVED, VISIT_TEMPLATES, VISIT_TEMPLATES_FR, applyTemplateText, customTemplateBody,
  expandTemplatePhrases, normalizeBlanks, templateNeedsConfirm, templateSections, visitTemplateLabels,
  visitTemplatesFor,
} from './visitTemplates';
import { unfilledBlanks } from './smartPhrases';
import { inEnglish, translatorFor } from './uiMessages';

describe('visit templates', () => {
  it('offers annual exam, follow-up, acute, mental health and prenatal starters', () => {
    expect(VISIT_TEMPLATES.map((t) => t.id)).toEqual(['annual', 'follow-up', 'acute', 'mental-health', 'prenatal']);
    expect(visitTemplateLabels(inEnglish).annual.name).toBe('Annual health exam');
  });

  it('offers US SOAP and office decision-making blanks only in US practices', () => {
    const templates = visitTemplatesFor('en', false, 'US');
    expect(templates.map(t => t.id)).toEqual(['us-soap', 'us-office']);
    for (const template of templates) {
      const fields = template.body.split('\n').filter(line => line && !line.endsWith(':'));
      expect(fields.every(line => line.endsWith('***'))).toBe(true);
      expect(unfilledBlanks(template.body)).toBe(fields.length);
    }
    expect(visitTemplatesFor('en', false, 'CA')).toBe(VISIT_TEMPLATES);
    expect(visitTemplatesFor('fr', true, 'CA')).toBe(VISIT_TEMPLATES_FR);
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

describe('French starter bodies (review-gated)', () => {
  it('offers the same five visit types, in the same order', () => {
    expect(VISIT_TEMPLATES_FR.map((t) => t.id)).toEqual(VISIT_TEMPLATES.map((t) => t.id));
  });

  it('keeps the same section structure as the English starter for each visit type', () => {
    for (const english of VISIT_TEMPLATES) {
      const french = VISIT_TEMPLATES_FR.find((t) => t.id === english.id)!;
      expect(templateSections(french.body), french.id).toEqual(templateSections(english.body));
    }
  });

  it('has the same blank-only rule: every field is *** and no underscore blank is used', () => {
    for (const t of VISIT_TEMPLATES_FR) {
      expect(unfilledBlanks(t.body), t.id).toBeGreaterThan(0);
      expect(t.body, t.id).not.toContain('___');
    }
  });

  it('pre-fills no finding, normal exam, denial or completed action in French either', () => {
    const banned = /\b(normal|normale|sans particularité|sans anomalie|aucun|nie|rien à signaler|effectué|effectuée|prescrit|commandé)\b/i;
    for (const t of VISIT_TEMPLATES_FR) expect(t.body, t.id).not.toMatch(banned);
  });

  it('cannot be signed with an unfilled blank', () => {
    for (const t of VISIT_TEMPLATES_FR) {
      expect(unfilledBlanks(t.body)).toBeGreaterThan(0);
      expect(unfilledBlanks(t.body.replace(/\*\*\*/g, 'x'))).toBe(0);
    }
  });

  it('stays off while the review flag is false, and is only offered in French after review', () => {
    expect(TEMPLATES_FR_APPROVED).toBe(false);
    expect(visitTemplatesFor('fr')).toBe(VISIT_TEMPLATES);
    expect(visitTemplatesFor('fr', false)).toBe(VISIT_TEMPLATES);
    expect(visitTemplatesFor('en')).toBe(VISIT_TEMPLATES);
    expect(visitTemplatesFor('en', true)).toBe(VISIT_TEMPLATES);
    expect(visitTemplatesFor('fr', true)).toBe(VISIT_TEMPLATES_FR);
  });

  it('has French names and descriptions for the picker', () => {
    const labels = visitTemplateLabels(translatorFor('fr'));
    expect(labels.annual.name).toBe('Examen médical annuel');
    expect(labels['follow-up'].name).toBe('Visite de suivi');
    expect(labels.acute.description).toContain('Motif de consultation');
  });
});

describe('saved templates', () => {  it('turns ___ blanks into *** so they block signing', () => {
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
