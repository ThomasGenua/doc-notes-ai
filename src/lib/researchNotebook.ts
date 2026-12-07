import type { ResourceRegion } from './workspaceRegion';
import type { ResearchQuestion } from './researchWorkbench';
import type { ResearchWatchStatus } from './api/database.types';

export type CpdFramework = 'none' | 'cfpc_mainpro_self_learning' | 'rcpsc_section_2_plp';

export interface QuestionEntry {
  id: string;
  name: string;
  version: number;
  watch?: ResearchWatchStatus | null;
  content: { question: ResearchQuestion; archived: boolean };
}

export interface LearningEntry {
  id: string;
  name: string;
  version: number;
  source_available: boolean;
  content: {
    question: string;
    reflection: string;
    minutes: number;
    learnedOn: string;
    libraryId: string;
    libraryHash: string;
    sourceName: string;
    sourceVersion: number;
    sourceUrl: string;
    archived: boolean;
    accredited: false;
    cpdFramework?: CpdFramework;
    learningOutcome?: string;
    practiceImpact?: string;
  };
}

export const CPD_FRAMEWORK_LABELS: Record<CpdFramework, string> = {
  none: 'General personal reflection',
  cfpc_mainpro_self_learning: 'CFPC Mainpro+ Self-Learning (Linking Learning)',
  rcpsc_section_2_plp: 'Royal College MOC Section 2 (Personal Learning Project)',
};

export interface CpdSummary {
  totalEntries: number;
  totalMinutes: number;
  totalHours: number;
  mainproSelfLearningHours: number;
  rcpscSection2Hours: number;
}

/**
 * Computes self-documented Canadian CPD summary figures from displayed learning
 * entries. Explicitly an estimate for physician self-reporting to CFPC Mainpro+
 * or Royal College MAINPORT — never an accredited certificate.
 */
export function summarizeCanadianCpd(entries: readonly LearningEntry[]): CpdSummary {
  let totalMinutes = 0;
  let mainproMinutes = 0;
  let rcpscMinutes = 0;
  for (const entry of entries) {
    const mins = entry.content.minutes;
    totalMinutes += mins;
    if (entry.content.cpdFramework === 'cfpc_mainpro_self_learning') mainproMinutes += mins;
    if (entry.content.cpdFramework === 'rcpsc_section_2_plp') rcpscMinutes += mins;
  }
  return {
    totalEntries: entries.length,
    totalMinutes,
    totalHours: Number((totalMinutes / 60).toFixed(2)),
    mainproSelfLearningHours: Number((mainproMinutes / 60).toFixed(2)),
    rcpscSection2Hours: Number((rcpscMinutes / 60).toFixed(2)),
  };
}

export function learningExport(entries: LearningEntry[], region: ResourceRegion = 'CA') {
  const summary = summarizeCanadianCpd(entries);
  return [
    'PERSONAL LEARNING JOURNAL — displayed entries only; self-reported time, not accredited credits',
    `Entries: ${entries.length}; self-reported minutes: ${summary.totalMinutes} (${summary.totalHours} hr)`,
    ...(region === 'CA' ? [`Recorded learning time: Mainpro+ Self-Learning ${summary.mainproSelfLearningHours} hr; RCPSC Section 2 PLP ${summary.rcpscSection2Hours} hr`] : []),
    ...entries.map((e) =>
      [
        e.name,
        `Date: ${e.content.learnedOn}; minutes: ${e.content.minutes}`,
        ...(e.content.cpdFramework && e.content.cpdFramework !== 'none'
          ? [`CPD Framework: ${CPD_FRAMEWORK_LABELS[e.content.cpdFramework]}`]
          : []),
        `Question: ${e.content.question}`,
        `Reflection: ${e.content.reflection}`,
        ...(e.content.learningOutcome ? [`Learning outcome: ${e.content.learningOutcome}`] : []),
        ...(e.content.practiceImpact ? [`Planned practice impact: ${e.content.practiceImpact}`] : []),
        `Reference: ${e.content.sourceName} v${e.content.sourceVersion}`,
        e.content.sourceUrl,
        `Saved evidence ID: ${e.content.libraryId}; hash: ${e.content.libraryHash}`,
        `Source currently available: ${e.source_available ? 'yes — not clinical validation' : 'no — review independently'}`,
      ].join('\n'),
    ),
  ].join('\n\n');
}

function csvCell(value: string | number): string {
  const s = String(value);
  // Prefix formula-leading characters to prevent spreadsheet formula injection.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** Submission-ready CSV for physician self-entry into CFPC Mainpro+ or Royal College MAINPORT. */
export function learningExportCsv(entries: readonly LearningEntry[], region: ResourceRegion = 'CA'): string {
  const header = [
    'Entry Name',
    'Learning Date',
    'Self-Reported Minutes',
    'Hours',
    region === 'CA' ? 'Canadian CPD Framework (Self-Documented)' : 'Recorded Learning Framework',
    'Clinical Question',
    'Reflection',
    'Learning Outcome',
    'Practice Impact',
    'Reference Title',
    'Reference URL',
    'Evidence Snapshot Hash',
    'Accredited Status',
  ];
  const rows = entries.map((e) => {
    const fw = e.content.cpdFramework ?? 'none';
    const hours = (e.content.minutes / 60).toFixed(2);
    return [
      e.name,
      e.content.learnedOn,
      e.content.minutes,
      hours,
      CPD_FRAMEWORK_LABELS[fw],
      e.content.question,
      e.content.reflection,
      e.content.learningOutcome ?? '',
      e.content.practiceImpact ?? '',
      `${e.content.sourceName} v${e.content.sourceVersion}`,
      e.content.sourceUrl,
      e.content.libraryHash,
      'Self-documented only (not accredited by GPTDoc)',
    ]
      .map(csvCell)
      .join(',');
  });
  return [header.map(csvCell).join(','), ...rows].join('\r\n');
}

export function downloadLearning(entries: LearningEntry[], region: ResourceRegion = 'CA') {
  const url = URL.createObjectURL(new Blob([learningExport(entries, region)], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'personal-learning-journal.txt';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadLearningCsv(entries: LearningEntry[], region: ResourceRegion = 'CA') {
  const url = URL.createObjectURL(new Blob([learningExportCsv(entries, region)], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = region === 'CA' ? 'canadian-cpd-learning-log.csv' : 'personal-learning-log.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
