import { createHash } from 'node:crypto';

export type CanadianGuidelineCategory =
  | 'preventive_screening'
  | 'immunization'
  | 'infectious_disease'
  | 'ontario_cancer_screening'
  | 'drug_monograph_safety';

export interface CanadianGuidelineEntry {
  id: string;
  title: string;
  publisher: string;
  jurisdiction: 'Canada' | 'Ontario';
  category: CanadianGuidelineCategory;
  licence: string;
  checkedOn: string;
  scope: string;
  exclusions: string;
  keywords: readonly string[];
  url: string;
  digest: string;
}

type RawEntry = Omit<CanadianGuidelineEntry, 'digest'>;

function withDigest(entry: RawEntry): CanadianGuidelineEntry {
  const digest = createHash('sha256')
    .update(JSON.stringify([entry.id, entry.title, entry.publisher, entry.checkedOn, entry.url]))
    .digest('hex')
    .slice(0, 16);
  return { ...entry, digest };
}

/**
 * Curated index of open-licence / Crown-copyright Canadian clinical reference
 * entry points (Open Government Licence – Canada / Ontario). Contains only
 * provenance metadata, scope/exclusions and official links — never copied
 * proprietary publisher prose or clinical decision rules.
 */
export const CANADIAN_GUIDELINE_INDEX: readonly CanadianGuidelineEntry[] = ([
  {
    id: 'ctfphc-breast-screening',
    title: 'CTFPHC — Breast Cancer Screening Guideline',
    publisher: 'Canadian Task Force on Preventive Health Care',
    jurisdiction: 'Canada',
    category: 'preventive_screening',
    licence: 'Public Canadian federal guideline reference',
    checkedOn: '2026-11-26',
    scope: 'Average-risk women aged 40–74 without personal/hereditary high-risk breast cancer factors.',
    exclusions: 'Not for BRCA carriers, prior chest radiation, or symptomatic breast lumps.',
    keywords: ['breast', 'mammogram', 'mammography', 'cancer', 'screening', 'ctfphc', 'preventive'],
    url: 'https://canadiantaskforce.ca/guidelines/published-guidelines/breast-cancer-update/',
  },
  {
    id: 'ctfphc-colorectal-screening',
    title: 'CTFPHC — Colorectal Cancer Screening Guideline',
    publisher: 'Canadian Task Force on Preventive Health Care',
    jurisdiction: 'Canada',
    category: 'preventive_screening',
    licence: 'Public Canadian federal guideline reference',
    checkedOn: '2026-11-26',
    scope: 'Asymptomatic adults aged 50–74 at average risk using FIT/FOBT or flexible sigmoidoscopy.',
    exclusions: 'Not for IBD, hereditary colorectal syndromes, prior polyps/CRC, or rectal bleeding.',
    keywords: ['colorectal', 'colon', 'fit', 'fobt', 'colonoscopy', 'cancer', 'screening', 'ctfphc'],
    url: 'https://canadiantaskforce.ca/guidelines/published-guidelines/colorectal-cancer/',
  },
  {
    id: 'ctfphc-cervical-screening',
    title: 'CTFPHC — Cervical Cancer Screening Guideline',
    publisher: 'Canadian Task Force on Preventive Health Care',
    jurisdiction: 'Canada',
    category: 'preventive_screening',
    licence: 'Public Canadian federal guideline reference',
    checkedOn: '2026-11-26',
    scope: 'Asymptomatic individuals with a cervix; check provincial HPV primary screening transition (e.g., Ontario OCSP).',
    exclusions: 'Not for abnormal bleeding, prior high-grade CIN follow-up, or immunocompromised pathways.',
    keywords: ['cervical', 'pap', 'hpv', 'cancer', 'screening', 'ctfphc'],
    url: 'https://canadiantaskforce.ca/guidelines/published-guidelines/cervical-cancer/',
  },
  {
    id: 'ctfphc-lung-screening',
    title: 'CTFPHC — Lung Cancer Screening Guideline',
    publisher: 'Canadian Task Force on Preventive Health Care',
    jurisdiction: 'Canada',
    category: 'preventive_screening',
    licence: 'Public Canadian federal guideline reference',
    checkedOn: '2026-11-26',
    scope: 'Adults aged 55–74 with ≥30 pack-year smoking history who smoke or quit within 15 years (low-dose CT).',
    exclusions: 'Not for never-smokers or patients unable to undergo curative-intent lung therapy.',
    keywords: ['lung', 'ldct', 'smoking', 'tobacco', 'cancer', 'screening', 'ctfphc'],
    url: 'https://canadiantaskforce.ca/guidelines/published-guidelines/lung-cancer/',
  },
  {
    id: 'ctfphc-fragility-fractures',
    title: 'CTFPHC — Screening for Primary Prevention of Fragility Fractures',
    publisher: 'Canadian Task Force on Preventive Health Care',
    jurisdiction: 'Canada',
    category: 'preventive_screening',
    licence: 'Public Canadian federal guideline reference',
    checkedOn: '2026-11-26',
    scope: 'Community-dwelling adults ≥40 years (risk-assessment-first approach with FRAX before BMD in females ≥65).',
    exclusions: 'Not for secondary prevention after fragility fracture or chronic systemic glucocorticoid therapy.',
    keywords: ['osteoporosis', 'fracture', 'bmd', 'dexa', 'frax', 'bone', 'screening', 'ctfphc'],
    url: 'https://canadiantaskforce.ca/guidelines/published-guidelines/fragility-fractures/',
  },
  {
    id: 'phac-canadian-immunization-guide',
    title: 'Canadian Immunization Guide (CIG) & NACI Statements',
    publisher: 'Public Health Agency of Canada (PHAC)',
    jurisdiction: 'Canada',
    category: 'immunization',
    licence: 'Open Government Licence – Canada',
    checkedOn: '2026-11-26',
    scope: 'Federal immunization guidance across pediatric, adult, pregnancy, travel and immunocompromised populations.',
    exclusions: 'Verify provincial public-funding eligibility schedules (e.g., Ontario Publicly Funded Immunization Schedules).',
    keywords: ['vaccine', 'immunization', 'naci', 'shingles', 'rsv', 'pneumococcal', 'influenza', 'covid', 'tdap', 'hpv', 'phac'],
    url: 'https://www.canada.ca/en/public-health/services/canadian-immunization-guide.html',
  },
  {
    id: 'phac-naci-statements',
    title: 'National Advisory Committee on Immunization (NACI) Statements',
    publisher: 'Public Health Agency of Canada (PHAC)',
    jurisdiction: 'Canada',
    category: 'immunization',
    licence: 'Open Government Licence – Canada',
    checkedOn: '2026-11-26',
    scope: 'Current NACI evidence reviews and vaccine updates including RSV, pneumococcal conjugate and seasonal vaccines.',
    exclusions: 'Federal recommendations may precede provincial formulary funding.',
    keywords: ['naci', 'vaccine', 'immunization', 'rsv', 'pcv20', 'shingrix', 'influenza', 'covid', 'phac'],
    url: 'https://www.canada.ca/en/public-health/services/immunization/national-advisory-committee-on-immunization-naci.html',
  },
  {
    id: 'phac-sti-guidelines',
    title: 'Sexually Transmitted and Blood-Borne Infections (STBBI) Guides',
    publisher: 'Public Health Agency of Canada (PHAC)',
    jurisdiction: 'Canada',
    category: 'infectious_disease',
    licence: 'Open Government Licence – Canada',
    checkedOn: '2026-11-26',
    scope: 'Canadian screening, syndromic management, treatment and partner notification for chlamydia, gonorrhea, syphilis, HSV, HPV and HIV.',
    exclusions: 'Confirm local public health resistance alerts and provincial reporting requirements.',
    keywords: ['sti', 'stbbi', 'chlamydia', 'gonorrhea', 'syphilis', 'hiv', 'prep', 'hsv', 'infection', 'phac'],
    url: 'https://www.canada.ca/en/public-health/services/infectious-diseases/sexual-health-sexually-transmitted-infections/canadian-guidelines.html',
  },
  {
    id: 'ontario-obsp-breast',
    title: 'Ontario Breast Screening Program (OBSP)',
    publisher: 'Ontario Health (Cancer Care Ontario)',
    jurisdiction: 'Ontario',
    category: 'ontario_cancer_screening',
    licence: 'Open Government Licence – Ontario',
    checkedOn: '2026-11-26',
    scope: 'Ontario average-risk self-referral starting age 40 and High Risk OBSP eligibility (ages 30–69).',
    exclusions: 'Diagnostic breast imaging is required for symptomatic patients.',
    keywords: ['ontario', 'obsp', 'breast', 'mammogram', 'cco', 'cancer', 'screening'],
    url: 'https://www.cancercareontario.ca/en/types-of-cancer/breast-cancer/screening',
  },
  {
    id: 'ontario-ocsp-cervical',
    title: 'Ontario Cervical Screening Program (OCSP — HPV Primary Testing)',
    publisher: 'Ontario Health (Cancer Care Ontario)',
    jurisdiction: 'Ontario',
    category: 'ontario_cancer_screening',
    licence: 'Open Government Licence – Ontario',
    checkedOn: '2026-11-26',
    scope: 'Ontario HPV-based cervical screening intervals, reflex cytology and colposcopy referral pathways.',
    exclusions: 'Verify current OCSP transition dates and immunocompromised 3-year intervals directly.',
    keywords: ['ontario', 'ocsp', 'cervical', 'hpv', 'pap', 'colposcopy', 'cco', 'screening'],
    url: 'https://www.cancercareontario.ca/en/types-of-cancer/cervical/screening',
  },
  {
    id: 'ontario-coloncancercheck',
    title: 'Ontario ColonCancerCheck (FIT & High-Risk Pathways)',
    publisher: 'Ontario Health (Cancer Care Ontario)',
    jurisdiction: 'Ontario',
    category: 'ontario_cancer_screening',
    licence: 'Open Government Licence – Ontario',
    checkedOn: '2026-11-26',
    scope: 'Ontario average-risk FIT every 2 years (ages 50–74) and increased-risk family-history colonoscopy guidance.',
    exclusions: 'Symptomatic GI bleeding or iron-deficiency anemia requires diagnostic evaluation, not screening FIT.',
    keywords: ['ontario', 'colon', 'colorectal', 'fit', 'colonoscopy', 'cco', 'screening'],
    url: 'https://www.cancercareontario.ca/en/types-of-cancer/colorectal/screening',
  },
  {
    id: 'ontario-olsp-lung',
    title: 'Ontario Lung Screening Program (OLSP)',
    publisher: 'Ontario Health (Cancer Care Ontario)',
    jurisdiction: 'Ontario',
    category: 'ontario_cancer_screening',
    licence: 'Open Government Licence – Ontario',
    checkedOn: '2026-11-26',
    scope: 'Ontario organized LDCT lung screening referral criteria (ages 55–74, smoking history risk model) and site list.',
    exclusions: 'Requires referral to a participating OLSP site; not for symptomatic hemoptysis or unexplained weight loss.',
    keywords: ['ontario', 'olsp', 'lung', 'ldct', 'smoking', 'cco', 'screening'],
    url: 'https://www.cancercareontario.ca/en/guidelines-advice/cancer-continuum/screening/lung-cancer-screening-pilot-people-high-risk',
  },
  {
    id: 'hc-dpd-monographs',
    title: 'Health Canada Drug Product Database & Product Monographs',
    publisher: 'Health Canada',
    jurisdiction: 'Canada',
    category: 'drug_monograph_safety',
    licence: 'Open Government Licence – Canada',
    checkedOn: '2026-11-26',
    scope: 'Official Canadian Product Monographs: approved indications, adult/pediatric dosing, renal/hepatic adjustments, contraindications and warnings.',
    exclusions: 'Off-label uses and provincial coverage rules must be verified separately.',
    keywords: ['monograph', 'dosing', 'renal', 'hepatic', 'pregnancy', 'lactation', 'contraindication', 'drug', 'din', 'health canada'],
    url: 'https://health-products.canada.ca/dpd-bdpp/',
  },
  {
    id: 'hc-medeffect-recalls',
    title: 'Health Canada MedEffect — Recalls, Safety Alerts & Advisories',
    publisher: 'Health Canada',
    jurisdiction: 'Canada',
    category: 'drug_monograph_safety',
    licence: 'Open Government Licence – Canada',
    checkedOn: '2026-11-26',
    scope: 'Canadian drug/device safety advisories, Health Product InfoWatch and adverse reaction reporting.',
    exclusions: 'Check live site for newly issued safety communications.',
    keywords: ['medeffect', 'safety', 'recall', 'advisory', 'adverse', 'warning', 'infowatch', 'drug', 'health canada'],
    url: 'https://www.canada.ca/en/health-canada/services/drugs-health-products/medeffect-canada.html',
  },
] as RawEntry[]).map(withDigest);

export function searchCanadianGuidelines(
  query: string,
  category?: CanadianGuidelineCategory | 'all',
): CanadianGuidelineEntry[] {
  const terms = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
  const pool =
    category && category !== 'all'
      ? CANADIAN_GUIDELINE_INDEX.filter((item) => item.category === category)
      : CANADIAN_GUIDELINE_INDEX;
  if (terms.length === 0) return [...pool];

  return pool
    .map((entry) => {
      const hay = `${entry.title} ${entry.publisher} ${entry.scope} ${entry.keywords.join(' ')}`.toLowerCase();
      const score = terms.reduce((sum, term) => {
        if (entry.keywords.includes(term)) return sum + 4;
        if (entry.title.toLowerCase().includes(term)) return sum + 3;
        if (hay.includes(term)) return sum + 1;
        return sum;
      }, 0);
      return { entry, score };
    })
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score || a.entry.title.localeCompare(b.entry.title))
    .map((row) => row.entry);
}

/** Direct official Health Canada DPD search link (no PHI sent). */
export function healthCanadaMonographLink(queryOrDin: string): string {
  const trimmed = queryOrDin.trim();
  if (/^\d{8}$/.test(trimmed)) {
    return `https://health-products.canada.ca/dpd-bdpp/dispatch-repartition?lang=eng&din=${trimmed}`;
  }
  return 'https://health-products.canada.ca/dpd-bdpp/';
}
