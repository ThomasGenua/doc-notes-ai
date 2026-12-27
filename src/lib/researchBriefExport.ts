import { escapeHtml, httpHref } from './htmlEscape';
import { citationUrl, type EvidenceTier, type LiteratureSource } from './literatureReview';

export interface ExportableBriefClaim {
  index: number;
  pmid: string;
  sourceType: 'abstract' | 'pmc_oa';
  quote: string;
  statement: string;
}

export interface ExportableBriefRow {
  pmid: string;
  studyLabel: string;
  design: string;
  population: string;
  intervention: string;
  keyOutcome: string;
  harmsAndLimits: string;
  quote: string;
}

export interface ExportableBrief {
  summary: string;
  claims: readonly ExportableBriefClaim[];
  comparisonTable: readonly ExportableBriefRow[];
  generatedAt: string;
}

export interface StarterLiteraturePrompt {
  topic: string;
  question: string;
}

/** Strictly patient-free example clinical literature questions across Canadian primary care & internal medicine. */
export const RESEARCH_STARTER_PROMPTS: readonly StarterLiteraturePrompt[] = [
  {
    topic: 'Endocrine / Renal',
    question: 'SGLT2 inhibitors vs GLP-1 receptor agonists for CKD progression in type 2 diabetes',
  },
  {
    topic: 'Cardiology',
    question: 'DOACs vs warfarin for stroke prevention and major bleeding in older adults with atrial fibrillation',
  },
  {
    topic: 'Respirology',
    question: 'Single inhaler budesonide-formoterol MART vs SABA reliever in mild to moderate adult asthma',
  },
  {
    topic: 'Infectious Disease',
    question: 'Short-course 5-day vs 7-to-10-day oral antibiotics for outpatient community-acquired pneumonia',
  },
  {
    topic: 'Preventive Care',
    question: 'Recombinant zoster vaccine efficacy and durability in immunocompetent adults aged 50 and older',
  },
];

export type EvidencePyramidCounts = Record<EvidenceTier, number>;

export function summarizeEvidencePyramid(sources: readonly Pick<LiteratureSource, 'evidenceTier'>[]): EvidencePyramidCounts {
  const counts: EvidencePyramidCounts = {
    guideline: 0,
    systematic_review: 0,
    randomized_trial: 0,
    observational_or_other: 0,
  };
  for (const s of sources) {
    counts[s.evidenceTier] = (counts[s.evidenceTier] ?? 0) + 1;
  }
  return counts;
}

function mdCell(value: string): string {
  // Backslash first: escaping the pipe afterwards must not double the escape it
  // produces for a value that already carried a backslash.
  return value.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

export function formatDeepBriefMarkdown(
  question: string,
  brief: ExportableBrief,
  sources: readonly Pick<LiteratureSource, 'pmid' | 'title' | 'journal' | 'date' | 'pmcid'>[],
): string {
  const lines: string[] = [
    `# Deep Evidence Brief`,
    ``,
    `**Question:** ${question.trim()}`,
    `**Generated:** ${brief.generatedAt}`,
    `**Notice:** General clinical evidence summary verified against retrieved PubMed/PMC text — not a patient treatment order.`,
    ``,
    `## Synthesis`,
    brief.summary.trim(),
  ];

  if (brief.claims.length > 0) {
    lines.push('', '## Verified Supporting Quotes');
    for (const c of brief.claims) {
      const origin = c.sourceType === 'pmc_oa' ? 'PMC Open Access' : 'PubMed Abstract';
      lines.push(`- **[${c.index}] PMID ${c.pmid} (${origin}):** ${c.statement}`);
      lines.push(`  > "${c.quote}"`);
    }
  }

  if (brief.comparisonTable.length > 0) {
    lines.push(
      '',
      '## Study Comparison',
      '| Study | Design | Population | Intervention | Key Outcome | Harms & Limits |',
      '| --- | --- | --- | --- | --- | --- |',
    );
    for (const row of brief.comparisonTable) {
      lines.push(
        `| ${mdCell(row.studyLabel)} (PMID ${row.pmid}) | ${mdCell(row.design)} | ${mdCell(row.population)} | ${mdCell(row.intervention)} | ${mdCell(row.keyOutcome)} | ${mdCell(row.harmsAndLimits)} |`,
      );
    }
  }

  if (sources.length > 0) {
    lines.push('', '## References');
    for (const s of sources) {
      const pmc = s.pmcid ? ` · ${s.pmcid}` : '';
      lines.push(`- ${s.title} *${s.journal}* (${s.date}). PMID: ${s.pmid}${pmc}. ${citationUrl(s.pmid)}`);
    }
  }

  return lines.join('\n');
}

export function formatDeepBriefPrintHtml(
  question: string,
  brief: ExportableBrief,
  sources: readonly Pick<LiteratureSource, 'pmid' | 'title' | 'journal' | 'date' | 'pmcid'>[],
): string {
  const claimsHtml = brief.claims
    .map((c) => {
      const origin = c.sourceType === 'pmc_oa' ? 'PMC Open Access' : 'PubMed Abstract';
      return `<div class="claim"><p><strong>[${c.index}] PMID ${escapeHtml(c.pmid)} (${escapeHtml(origin)}):</strong> ${escapeHtml(c.statement)}</p><blockquote>&ldquo;${escapeHtml(c.quote)}&rdquo;</blockquote></div>`;
    })
    .join('');

  const tableHtml = brief.comparisonTable.length
    ? `<h2>Study Comparison</h2><table><thead><tr><th>Study</th><th>Design</th><th>Population</th><th>Intervention</th><th>Key Outcome</th><th>Harms &amp; Limits</th></tr></thead><tbody>${brief.comparisonTable
        .map(
          (r) =>
            `<tr><td>${escapeHtml(r.studyLabel)} (PMID ${escapeHtml(r.pmid)})</td><td>${escapeHtml(r.design)}</td><td>${escapeHtml(r.population)}</td><td>${escapeHtml(r.intervention)}</td><td>${escapeHtml(r.keyOutcome)}</td><td>${escapeHtml(r.harmsAndLimits)}</td></tr>`,
        )
        .join('')}</tbody></table>`
    : '';

  const refsHtml = sources
    .map((s) => {
      const url = httpHref(citationUrl(s.pmid));
      const link = url ? `<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>` : escapeHtml(s.pmid);
      const pmc = s.pmcid ? ` &middot; ${escapeHtml(s.pmcid)}` : '';
      return `<li>${escapeHtml(s.title)} <em>${escapeHtml(s.journal)}</em> (${escapeHtml(s.date)}). PMID ${escapeHtml(s.pmid)}${pmc} &mdash; ${link}</li>`;
    })
    .join('');

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Deep Evidence Brief</title><style>body{font-family:system-ui,-apple-system,sans-serif;max-width:860px;margin:24px auto;padding:0 16px;color:#111;line-height:1.5}h1,h2{margin-top:20px}p,li{font-size:13px}.meta{color:#444;font-size:12px}.banner{border:1px solid #cbd5e1;background:#f8fafc;padding:10px 12px;border-radius:6px;font-size:12px;margin:12px 0}.claim{border:1px solid #e2e8f0;border-radius:6px;padding:8px 10px;margin-bottom:8px}blockquote{margin:6px 0 0;padding-left:10px;border-left:3px solid #64748b;color:#334155;font-size:12px}table{width:100%;border-collapse:collapse;font-size:12px;margin-top:8px}th,td{border:1px solid #cbd5e1;padding:6px;text-align:left;vertical-align:top}th{background:#f1f5f9}</style></head><body><h1>Deep Evidence Brief</h1><p class="meta"><strong>Question:</strong> ${escapeHtml(question.trim())}<br><strong>Generated:</strong> ${escapeHtml(brief.generatedAt)}</p><div class="banner">General clinical evidence summary verified against retrieved PubMed/PMC text. Not a patient treatment order; verify full publications and local guidelines.</div><h2>Synthesis</h2><p style="white-space:pre-wrap">${escapeHtml(brief.summary.trim())}</p>${claimsHtml ? `<h2>Verified Supporting Quotes</h2>${claimsHtml}` : ''}${tableHtml}${refsHtml ? `<h2>References</h2><ol>${refsHtml}</ol>` : ''}</body></html>`;
}

/**
 * Formats a patient-free reflection starter structured for Canadian self-documented
 * CPD (CFPC Mainpro+ Self-Learning / Royal College MOC Section 2 Personal Learning
 * Project). Clinicians record their own learning time and reflections; GPTDoc
 * awards no accredited credits.
 */
export function formatDeepBriefCpdStarter(
  question: string,
  brief: ExportableBrief,
  sources: readonly Pick<LiteratureSource, 'pmid' | 'title' | 'date'>[],
): string {
  const pmids = sources.map((s) => `PMID ${s.pmid} (${s.date})`).join(', ');
  const keyQuotes = brief.claims
    .slice(0, 4)
    .map((c) => `- [PMID ${c.pmid}] ${c.statement}`)
    .join('\n');

  return [
    'Canadian Self-Documented CPD Reflection Starter (Personal Learning — No Accredited Credits Claimed)',
    'Suggested framework: CFPC Mainpro+ Self-Learning (Linking Learning) or Royal College MOC Section 2 (Personal Learning Project)',
    `Date: ${brief.generatedAt.slice(0, 10)}`,
    `Clinical question (patient-free): ${question.trim()}`,
    pmids ? `PubMed sources reviewed: ${pmids}` : '',
    '',
    'Key evidence findings:',
    keyQuotes || brief.summary.trim(),
    '',
    'Key learning outcome (complete in your own words):',
    '***',
    '',
    'Planned practice change or confirmation (complete in your own words):',
    '***',
  ]
    .filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''))
    .join('\n');
}
