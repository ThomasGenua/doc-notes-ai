import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkVisitDocumentGrounding } from './visit-documents-grounding.js';
import {
  healthCanadaMonographLink,
  searchCanadianGuidelines,
} from './canadian-guidelines-index.js';
import {
  buildNaturalPubmedQuery,
  classifyEvidenceTier,
  extractPmcIdsFromMedline,
  extractPmcOpenAccessExcerpt,
  verifyDeepEvidenceBrief,
  type DeepResearchSource,
} from './research-deep-helpers.js';

describe('visit document deterministic grounding check', () => {
  it('flags blanks and any numeric dose or duration absent from the note and transcript', () => {
    const note = 'Assessment: Acute lumbar strain. Plan: Naproxen 500 mg BID for 5 days. Off work until ***.';
    const transcript = 'Clinician: Take naproxen 500 mg twice daily for five days.';
    const clean = checkVisitDocumentGrounding(
      'Patient was prescribed naproxen 500 mg for 5 days and should return on ***.',
      note,
      transcript,
    );
    assert.equal(clean.blanksRemaining, 1);
    assert.deepEqual(clean.unverifiedNumbers, []);
    assert.ok(clean.verifiedNumbers.some((t) => t.includes('500 mg')));

    const hallucinated = checkVisitDocumentGrounding(
      'Take ibuprofen 800 mg for 14 days.',
      note,
      transcript,
    );
    assert.ok(hallucinated.unverifiedNumbers.some((t) => t.includes('800 mg')));
    assert.ok(hallucinated.unverifiedNumbers.some((t) => t.includes('14 days')));
  });
});

describe('open-licence Canadian guidelines index', () => {
  it('finds Ontario and federal public screening, immunization and monograph entries', () => {
    const cervical = searchCanadianGuidelines('cervical hpv');
    assert.ok(cervical.some((e) => e.id === 'ontario-ocsp-cervical'));
    assert.ok(cervical.some((e) => e.id === 'ctfphc-cervical-screening'));

    const vaccines = searchCanadianGuidelines('rsv shingles', 'immunization');
    assert.ok(vaccines.length >= 2);
    assert.ok(vaccines.every((e) => e.category === 'immunization'));

    assert.equal(
      healthCanadaMonographLink('02242925'),
      'https://health-products.canada.ca/dpd-bdpp/dispatch-repartition?lang=eng&din=02242925',
    );
    assert.equal(healthCanadaMonographLink('metformin'), 'https://health-products.canada.ca/dpd-bdpp/');
  });
});

describe('deep research helpers & verbatim citation verification', () => {
  it('builds explicit inspectable PubMed queries and classifies evidence tiers', () => {
    const q = buildNaturalPubmedQuery('SGLT2 inhibitors for CKD progression in diabetes', 'trial', '2020');
    assert.match(q, /sglt2\[Title\/Abstract\]/);
    assert.match(q, /Randomized Controlled Trial/);
    assert.match(q, /2020\/01\/01/);

    assert.equal(classifyEvidenceTier(['Practice Guideline']), 'guideline');
    assert.equal(classifyEvidenceTier(['Meta-Analysis', 'Journal Article']), 'systematic_review');
    assert.equal(classifyEvidenceTier(['Randomized Controlled Trial']), 'randomized_trial');
    assert.equal(classifyEvidenceTier(['Case Reports']), 'observational_or_other');
  });

  it('extracts PMCIDs from MEDLINE and plain text from PMC Open Access JATS XML', () => {
    const medline = 'PMID- 38000001\nTI  - Example trial\nPMC - PMC10987654\n';
    assert.deepEqual(extractPmcIdsFromMedline(medline), { '38000001': 'PMC10987654' });

    const xml = '<article><body><sec><title>Results</title><p>Among 4200 adults followed for 2.4 years, the primary renal composite endpoint occurred in 13.1% vs 16.9% (HR 0.72, 95% CI 0.64 to 0.82).</p></sec></body></article>';
    const excerpt = extractPmcOpenAccessExcerpt(xml);
    assert.ok(excerpt && excerpt.includes('HR 0.72, 95% CI 0.64 to 0.82'));
  });

  it('verifies every Deep Evidence Brief quote verbatim and rejects altered quotes', () => {
    const source: DeepResearchSource = {
      pmid: '38000001',
      title: 'EMPA-KIDNEY trial',
      journal: 'NEJM',
      date: '2023',
      authors: ['Herrington WG'],
      publicationTypes: ['Randomized Controlled Trial'],
      abstract: 'Empagliflozin reduced progression of kidney disease or death from cardiovascular causes (13.1% vs 16.9%; hazard ratio 0.72).',
      notices: [],
      url: 'https://pubmed.ncbi.nlm.nih.gov/38000001/',
      hash: 'a'.repeat(64),
      pmcid: 'PMC10987654',
      openAccessExcerpt: 'Serious ketoacidosis occurred in 6 patients in the empagliflozin group versus 1 in placebo.',
      evidenceTier: 'randomized_trial',
    };

    const valid = verifyDeepEvidenceBrief(
      {
        summary: 'Empagliflozin lowered kidney progression [1].',
        claims: [
          {
            index: 1,
            pmid: '38000001',
            sourceType: 'abstract',
            quote: 'Empagliflozin reduced progression of kidney disease or death from cardiovascular causes',
            statement: 'Reduced composite renal progression or CV death.',
          },
          {
            index: 2,
            pmid: '38000001',
            sourceType: 'pmc_oa',
            quote: 'Serious ketoacidosis occurred in 6 patients in the empagliflozin group',
            statement: 'Rare ketoacidosis signal noted in full text.',
          },
        ],
        comparisonTable: [
          {
            pmid: '38000001',
            studyLabel: 'EMPA-KIDNEY (2023)',
            design: 'RCT',
            population: 'Adults with CKD',
            intervention: 'Empagliflozin vs placebo',
            keyOutcome: '13.1% vs 16.9% (HR 0.72)',
            harmsAndLimits: '6 ketoacidosis events vs 1',
            quote: 'hazard ratio 0.72',
          },
        ],
        followUpQuestions: ['What was the eGFR lower inclusion bound?'],
        mentionedDrugs: ['empagliflozin'],
      },
      [source],
    );
    assert.equal(valid.claims.length, 2);

    assert.throws(() =>
      verifyDeepEvidenceBrief(
        {
          summary: 'Fabricated quote check [1].',
          claims: [
            {
              index: 1,
              pmid: '38000001',
              sourceType: 'abstract',
              quote: 'This quote does not exist anywhere in the retrieved abstract text',
              statement: 'Invalid claim.',
            },
          ],
          comparisonTable: [],
          followUpQuestions: [],
          mentionedDrugs: [],
        },
        [source],
      ),
    );
  });
});
