/**
 * Official Canadian forms, as references plus a mapping — never as files.
 *
 * This registry exists because a government blank cannot be shipped here. The
 * clinic obtains the current original from the publisher, keeps it, and uploads
 * it for the request that fills it (see pdf-fill.ts). Nothing in this module
 * contains a PDF, a base64 blob, or a link that a deployment fetches at runtime.
 *
 * EVERY ENTRY IS UNVERIFIED. `verified: false` is not a placeholder to be
 * flipped once somebody has looked at a render: it means no clinic has supplied
 * a blank, nobody has checked that this mapping matches the current revision of
 * the form, and no clinician has reviewed the printed result. A form that reads
 * as supported because it appears in a list is exactly the failure this field
 * prevents.
 *
 * `mapping` may legitimately be empty. The canonical names live in the AcroForm
 * of the blank the clinic holds, and guessing them from a form number would
 * produce answers written into the wrong boxes. An empty mapping means "answers
 * must already be keyed by the blank's own field names"; a filled mapping is
 * recorded only after somebody has read those names off a specific blank.
 */
import { createHash } from 'node:crypto';

export interface OfficialFormFieldMapping {
  /**
   * The name this answer carries in the draft: a template field id, or the
   * field's label. Matched exactly (ids first, then trimmed labels).
   */
  canadianField: string;
  /** The field name inside the blank's AcroForm. Never invented. */
  canonicalName: string;
  /** Applied to the approved value before it is written. Must not add facts. */
  transform?: (value: string) => string;
}

export interface OfficialFormRegistryEntry {
  /** The template id the route takes: POST /forms/:templateId/pdf. */
  id: string;
  title: string;
  jurisdiction: 'ON' | 'CA';
  publisher: string;
  /**
   * The publisher's own page for the form. Null where this repository has no
   * verified URL: a guessed government URL is worse than none, because it looks
   * authoritative and can point at a superseded revision. Fill it in when the
   * clinic confirms the page it downloaded from.
   */
  sourceUrl: string | null;
  /** ISO date the source was last retrieved/inspected, or null if unrecorded. */
  retrievedAt: string | null;
  /** SHA-256 of the exact blank a clinic supplied. Null until one is supplied. */
  blankSha256: string | null;
  /** Canonical fields in the inspected blank, or null if nobody has counted. */
  canonicalFieldCount: number | null;
  /** Always false in this change. See the module comment. */
  verified: false;
  /** The blank is never copied into this repository or an image of it. */
  redistributed: false;
  /** What a clinician still has to do before the output is clinically usable. */
  notes: string;
  mapping: readonly OfficialFormFieldMapping[];
}

export const OFFICIAL_FORMS: readonly OfficialFormRegistryEntry[] = [
  {
    id: 'on-4422-84',
    title: 'Ontario Laboratory Requisition (4422-84)',
    jurisdiction: 'ON',
    publisher: 'King’s Printer for Ontario',
    sourceUrl:
      'https://forms.mgcs.gov.on.ca/en/dataset/014-4422-84/resource/76306080-2495-46a2-a9b0-80e371ec4eca',
    retrievedAt: '2026-10-22',
    blankSha256: null,
    // Inspected read-only on 2026-10-22: one page, encrypted, 109 canonical
    // fields, 112 widgets, no XFA. docs/clinic-practice-workflows.md records it.
    canonicalFieldCount: 109,
    verified: false,
    redistributed: false,
    notes:
      'Encrypted original. A clinic supplies its own copy; the password is used for that request only and never stored. Layout and every mapped field need a human review on the exact revision before clinical use.',
    mapping: [],
  },
  {
    id: 'wsib-form-8',
    title: 'WSIB Form 8 — Health Professional’s Report (Chiropractic)',
    jurisdiction: 'ON',
    publisher: 'Workplace Safety and Insurance Board',
    sourceUrl: 'https://www.wsib.ca/en/healthcareforms',
    retrievedAt: null,
    blankSha256: null,
    canonicalFieldCount: null,
    verified: false,
    redistributed: false,
    notes:
      'Encrypted originals are recorded in this repository as blocked, not imported. Confirm the current Form 8 revision for the discipline on the WSIB page before supplying a blank.',
    mapping: [],
  },
  {
    id: 'ocf-18',
    title: 'OCF-18 — Treatment and Assessment Plan',
    jurisdiction: 'ON',
    publisher: 'Financial Services Regulatory Authority of Ontario',
    // No verified URL in this repository, and the Ontario Central Forms
    // Repository does not hold the OCF series (checked 2026-11-26). Left null
    // rather than guessed.
    sourceUrl: null,
    retrievedAt: null,
    blankSha256: null,
    canonicalFieldCount: null,
    verified: false,
    redistributed: false,
    notes:
      'The clinic must obtain the current OCF-18 from the regulator or the insurer that requested it, and confirm which revision that insurer accepts. No mapping exists yet.',
    mapping: [],
  },
  {
    id: 'ocf-23',
    title: 'OCF-23 — Treatment Confirmation Form',
    jurisdiction: 'ON',
    publisher: 'Financial Services Regulatory Authority of Ontario',
    sourceUrl: null,
    retrievedAt: null,
    blankSha256: null,
    canonicalFieldCount: null,
    verified: false,
    redistributed: false,
    notes:
      'As with OCF-18: the clinic supplies the blank and confirms the accepted revision. No mapping exists yet.',
    mapping: [],
  },
  {
    id: 'cra-t2201',
    title: 'T2201 — Disability Tax Credit Certificate',
    jurisdiction: 'CA',
    publisher: 'Canada Revenue Agency',
    sourceUrl:
      'https://www.canada.ca/en/revenue-agency/services/forms-publications/forms/t2201.html',
    retrievedAt: '2026-10-20',
    blankSha256: null,
    canonicalFieldCount: null,
    verified: false,
    redistributed: false,
    notes:
      'Recorded here as a reference only since 2026-10-20. The part completed by the medical practitioner and the part completed by the patient are separate; this route must not fill the patient’s declarations.',
    mapping: [],
  },
  {
    id: 'mto-medical-condition-report',
    title: 'MTO Medical Condition Report',
    jurisdiction: 'ON',
    publisher: 'Ministry of Transportation of Ontario',
    sourceUrl: null,
    retrievedAt: null,
    blankSha256: null,
    canonicalFieldCount: null,
    verified: false,
    redistributed: false,
    notes:
      'No verified source URL or blank inspection is recorded in this repository. The clinic must obtain the current form from the Ministry and confirm which conditions it reports before any mapping is written.',
    mapping: [],
  },
  {
    id: 'cpp-disability',
    title: 'ISP-2519 — Medical Report for Canada Pension Plan Disability Benefits',
    jurisdiction: 'CA',
    publisher: 'Service Canada',
    sourceUrl: 'https://catalogue.servicecanada.gc.ca/apps/EForms/pdf/en/ISP-2519.pdf',
    retrievedAt: '2026-10-20',
    blankSha256: null,
    // The inspected 2026-09-01 blank is 15 pages with 215 page widgets and XFA.
    // That is a widget count, not a canonical field count, so the field count
    // stays null until somebody counts the canonical fields.
    canonicalFieldCount: null,
    verified: false,
    redistributed: false,
    notes:
      'The inspected blank is XFA-based; XFA handling is not part of this change and is not implied by it. The clinic must supply a compatible blank and a human must review the layout.',
    mapping: [],
  },
];

/**
 * Rejects an ambiguous mapping at load.
 *
 * Two rows writing the same canonical field means one answer silently overwrites
 * another, and which one survives depends on object order. Nothing downstream
 * could tell that from the finished PDF, so it is refused here.
 */
export function assertMappingsAreUnambiguous(forms: readonly OfficialFormRegistryEntry[]): void {
  const ids = new Set<string>();
  for (const form of forms) {
    if (ids.has(form.id)) throw new Error(`official forms: duplicate registry id ${form.id}`);
    ids.add(form.id);
    const canonical = new Set<string>();
    const claimed = new Set<string>();
    for (const row of form.mapping) {
      if (!row.canadianField.trim() || !row.canonicalName.trim()) {
        throw new Error(`official form ${form.id}: a mapping row has an empty name`);
      }
      if (canonical.has(row.canonicalName)) {
        throw new Error(
          `official form ${form.id}: two mapping rows claim the canonical field ${row.canonicalName}`,
        );
      }
      if (claimed.has(row.canadianField)) {
        throw new Error(`official form ${form.id}: ${row.canadianField} is mapped twice`);
      }
      canonical.add(row.canonicalName);
      claimed.add(row.canadianField);
    }
  }
}

assertMappingsAreUnambiguous(OFFICIAL_FORMS);

export function officialForm(id: string): OfficialFormRegistryEntry | null {
  return OFFICIAL_FORMS.find((form) => form.id === id) ?? null;
}

export function blankSha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * The approved answers, placed on the blank's own field names.
 *
 * `snapshot` is the draft's frozen template, so a label match is against the
 * fields this draft was created with, not the template as it is today. A mapped
 * row wins; an answer no row claims is used as a canonical name as-is, which
 * only works when the clinic's template ids already match the blank. Anything
 * the blank does not contain is refused by pdf-fill.ts, not skipped.
 */
export function answersForBlank(
  form: Pick<OfficialFormRegistryEntry, 'id' | 'mapping'>,
  snapshot: readonly unknown[],
  answers: Readonly<Record<string, string>>,
): { canonical: Record<string, string>; unmapped: string[] } {
  const labelToId = new Map<string, string>();
  for (const field of snapshot) {
    if (!field || typeof field !== 'object') continue;
    const row = field as Record<string, unknown>;
    const id = typeof row.id === 'string' ? row.id : '';
    const label = typeof row.label === 'string' ? row.label.trim() : '';
    if (id && label && !labelToId.has(label)) labelToId.set(label, id);
  }

  const canonical: Record<string, string> = {};
  const claimedAnswers = new Set<string>();
  for (const row of form.mapping) {
    const key = Object.hasOwn(answers, row.canadianField)
      ? row.canadianField
      : labelToId.get(row.canadianField.trim());
    if (!key || !Object.hasOwn(answers, key)) continue;
    const value = row.transform ? row.transform(answers[key]!) : answers[key]!;
    if (Object.hasOwn(canonical, row.canonicalName)) {
      throw new Error(
        `official form ${form.id}: two answers resolve to the canonical field ${row.canonicalName}`,
      );
    }
    canonical[row.canonicalName] = value;
    claimedAnswers.add(key);
  }

  const unmapped = Object.keys(answers).filter((key) => !claimedAnswers.has(key));
  for (const key of unmapped) {
    if (Object.hasOwn(canonical, key)) {
      throw new Error(
        `official form ${form.id}: ${key} is both mapped and used as a canonical field name`,
      );
    }
    canonical[key] = answers[key]!;
  }
  return { canonical, unmapped };
}
