import {
  MAX_HEADING_CHARS,
  MAX_INSTRUCTION_CHARS,
  MAX_SECTIONS,
  parseSections,
  type SectionRole,
  type TemplateSection,
} from './noteTemplate';

export interface ExampleTemplateResult {
  sections: TemplateSection[];
  strippedBodyLines: number;
  warnings: string[];
}

const ROLE_PATTERNS: ReadonlyArray<readonly [RegExp, SectionRole]> = [
  [/^(subjective|chief complaint|reason for visit|hpi|history of present illness|interval history|history|presenting complaint|symptoms?)/i, 'subjective'],
  [/^(objective|physical exam|examination|mental status|observations?|vitals?|investigations?|labs?|diagnostic results)/i, 'objective'],
  [/^(assessment|impression|diagnosis|diagnoses|formulation|differential)/i, 'assessment'],
  [/^(plan|management|treatment|follow[\s-]?up|recommendations?|disposition|return precautions|safety plan)/i, 'plan'],
];

function inferRole(heading: string): SectionRole | undefined {
  for (const [pattern, role] of ROLE_PATTERNS) {
    if (pattern.test(heading)) return role;
  }
  return undefined;
}

function cleanHeading(raw: string): string {
  return raw
    .replace(/^#{1,6}\s+/, '')
    .replace(/^\d+[.)]\s+/, '')
    .replace(/:\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function looksLikeHeading(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 90) return null;
  if (/^#{1,6}\s+\S/.test(trimmed)) return cleanHeading(trimmed);
  const colonMatch = /^([A-Za-z][A-Za-z0-9 /&(),'-]{1,70}):(?:\s+.*)?$/.exec(trimmed);
  if (colonMatch) {
    const label = colonMatch[1]!.trim();
    const words = label.split(/\s+/);
    if (words.length <= 7 && !/\d{2,}/.test(label)) return cleanHeading(label);
  }
  if (/^[A-Z][A-Z0-9 /&()-]{2,60}$/.test(trimmed) && trimmed.split(/\s+/).length <= 6) {
    const titled = trimmed
      .toLowerCase()
      .replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
    return cleanHeading(titled);
  }
  return null;
}

/**
 * Extracts only section headings and safe zero-fabrication instructions from a
 * pasted de-identified example note. All body lines are discarded so patient
 * text or pre-filled findings never become part of a reusable template.
 */
export function parseTemplateFromExample(exampleText: string): ExampleTemplateResult {
  const warnings: string[] = [];
  const seen = new Set<string>();
  const sections: TemplateSection[] = [];
  let strippedBodyLines = 0;

  for (const rawLine of exampleText.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const heading = looksLikeHeading(trimmed);
    if (!heading) {
      strippedBodyLines += 1;
      continue;
    }
    // If content appeared inline after "Heading: value", count it as stripped body text.
    if (/:\s+\S/.test(trimmed)) strippedBodyLines += 1;
    const boundedHeading = heading.slice(0, MAX_HEADING_CHARS);
    const key = boundedHeading.toLowerCase();
    if (seen.has(key)) continue;
    if (sections.length >= MAX_SECTIONS) {
      warnings.push(`Limited to the first ${MAX_SECTIONS} unique headings.`);
      break;
    }
    seen.add(key);
    const role = inferRole(boundedHeading);
    const instruction = `Document only information stated in the visit for ${boundedHeading}. Use only documented information; do not infer normal findings, negatives, consent, or actions.`.slice(0, MAX_INSTRUCTION_CHARS);
    sections.push({ heading: boundedHeading, instruction, ...(role ? { role } : {}) });
  }

  if (sections.length === 0) {
    warnings.push('No clear section headings were detected. Use headings like "History:", "Examination:", "Assessment:" and "Plan:" on separate lines.');
  }

  return { sections, strippedBodyLines, warnings };
}

export interface SharedTemplateBundle {
  schema: 'gptdoc-note-template-v1';
  name: string;
  sections: TemplateSection[];
}

export function exportTemplateJson(name: string, sections: readonly TemplateSection[]): string {
  const bundle: SharedTemplateBundle = {
    schema: 'gptdoc-note-template-v1',
    name: name.trim() || 'Shared template',
    sections: sections.map((s) => ({
      heading: s.heading,
      ...(s.instruction ? { instruction: s.instruction } : {}),
      ...(s.role ? { role: s.role } : {}),
    })),
  };
  return JSON.stringify(bundle, null, 2);
}

export function importTemplateJson(raw: string): { name: string; sections: TemplateSection[] } | { error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { error: 'Template file is not valid JSON.' };
  }
  if (!parsed || typeof parsed !== 'object') return { error: 'Template JSON must be an object.' };
  const record = parsed as Record<string, unknown>;
  if (record.schema !== 'gptdoc-note-template-v1') {
    return { error: 'Unsupported template format. Export a GPTDoc note template JSON file.' };
  }
  const name = typeof record.name === 'string' ? record.name.trim().slice(0, 120) : '';
  const sections = parseSections(record.sections);
  if (!name || !sections || sections.length === 0) {
    return { error: 'Template JSON must contain a valid name and at least one section.' };
  }
  return { name, sections };
}
