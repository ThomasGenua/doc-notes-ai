// Editorial snapshots, not a feed. Only original article body text licensed for
// commercial reuse is excerpted. See docs/canadian-guidance-review.md.
import additions from './guidanceEditorialCandidates.json';
import {editorialCandidates} from './guidanceEditorialIntake';
import { bedsideCandidates } from './ontarioBedside';
export interface GuidanceFinding {
  title: string;
  authors: string;
  jurisdiction: 'Canada' | 'Ontario';
  url: string;
  published: string;
  updated: string | null;
  licence: 'CC BY 4.0';
  locator: string;
  summary: string;
  passage: string;
}

export interface GuidanceTopic {
  editorialScope?:{population:string;excludes:string};
  uncertainty?: string;
  // This wording and the cited source are part of the SAME clinical release digest.
  patientCard?: { title: string; options: readonly [string, string]; upside: string; downside: string; unknown: string; ask: string; sourceUrl: string };
  id: string;
  question: string;
  aliases: readonly string[];
  findings: readonly GuidanceFinding[];
  // Only record a comparison explicitly supported by the cited findings.
  // Null never implies consensus.
  differences: { note: string; sourceUrls: readonly string[] } | null;
  withdrawn: boolean;
}

export const guidanceTopics: readonly GuidanceTopic[] = [
  {
    id: 'sleep-adults-18-64',
    question: 'How much sleep do adults aged 18–64 need?',
    aliases: ['How much sleep do adults aged 18 to 64 need?', 'Sleep duration for adults aged 18–64',
      'How many hours of sleep should adults aged 18–64 get?', 'What is the recommended sleep duration for adults aged 18 to 64 in Canada?'],
    findings: [{
      title: 'Canadian 24-Hour Movement Guidelines for Adults aged 18–64 years and Adults aged 65 years or older: an integration of physical activity, sedentary behaviour, and sleep',
      authors: 'Robert Ross et al.', jurisdiction: 'Canada',
      url: 'https://doi.org/10.1139/apnm-2020-0467', published: '2020-10-15', updated: null, licence: 'CC BY 4.0',
      locator: 'GRADE evidence-to-decision summary · adults aged 18–64 · sleep',
      summary: 'For adults aged 18–64, this population guideline describes a regular sleep duration of 7–9 hours and consistent times for going to bed and waking.',
      passage: 'Getting 7 to 9 h of good-quality sleep on a regular basis, with consistent bed and wake-up times.',
    }],
    differences: null, withdrawn: false,
  },
  {
    id: 'sleep-toddlers-1-2',
    question: 'How much sleep do toddlers aged 1–2 need, including naps?',
    aliases: ['How much sleep do toddlers aged 1 to 2 need including naps?', 'Sleep duration including naps for toddlers aged 1–2',
      'How many hours of sleep should toddlers aged 1–2 get in 24 hours?', 'How much total sleep is recommended for toddlers aged 1 to 2?'],
    findings: [{
      title: 'Canadian 24-Hour Movement Guidelines for the Early Years (0–4 years): An Integration of Physical Activity, Sedentary Behaviour, and Sleep',
      authors: 'Mark S. Tremblay et al.', jurisdiction: 'Canada',
      url: 'https://doi.org/10.1186/s12889-017-4859-6', published: '2017-11-20', updated: null, licence: 'CC BY 4.0',
      locator: 'GRADE evidence to decision framework: Summary · toddlers (1–2 years) · sleep',
      summary: 'For apparently healthy children aged 1–2, this guideline describes 11–14 hours of sleep across 24 hours, counting naps, with a regular bedtime and wake time.',
      passage: '11–14 h of good-quality sleep, including naps, with consistent bedtimes and wake-up times.',
    }],
    differences: null, withdrawn: false,
  },
  ...editorialCandidates(additions),
  ...bedsideCandidates,
];

export interface GuidanceRelease {
  topicId: string;
  sha256: string;
  reviewRecord: string; // Non-identifying reference to the Ontario clinician's signed review.
  reviewedOn: string;
  expiresOn: string; // Exclusive calendar day in the clinic's time zone.
}
