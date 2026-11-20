/**
 * The client half of "what changed since the last visit".
 *
 * Two things live here rather than in the dialog, because both are the kind
 * of logic that fails silently in a component and is testable as a function:
 *
 *   Reading the response defensively. The brief's structured half comes back
 *   as JSON from a route that stores it as jsonb, and a shape this module
 *   cannot make sense of is dropped rather than rendered — a source with no
 *   id is not a citation, and showing it as one would give a fabricated line
 *   the look of a traceable one.
 *
 *   Deciding whether a response is still wanted. Generation is slow enough to
 *   switch patients through, and a response for the previous patient landing
 *   in the current patient's dialog is not a display glitch: it is the wrong
 *   chart under the right name, at the moment the clinician is walking in.
 */

import { inEnglish, type Translate } from '@/lib/uiMessages';

export const CHANGE_KINDS = [
  'record-update',
  'problem-added',
  'problem-status-changed',
  'medication-started',
  'medication-stopped',
  'medication-dose-changed',
  'result-new',
  'action-outstanding',
  'conflict',
] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];

export interface BriefSource {
  id: string;
  type: string;
  /** When it happened clinically. Null when the record does not say. */
  clinicalDate: string | null;
  /** When the row was written. Never shown as the clinical date. */
  recordedAt: string;
  version: number | null;
  excerpt: string;
  recorder?: string;
}

export interface BriefChange {
  kind: ChangeKind;
  summary: string;
  sources: BriefSource[];
  conflict: boolean;
}

export interface BriefCoverage {
  category: string;
  available: boolean;
  reason?: string;
  truncated?: boolean;
}

export interface VisitBrief {
  brief: string;
  cached: boolean;
  generatedAt: string | null;
  changes: BriefChange[];
  coverage: BriefCoverage[];
  window: { from: string | null; to: string | null; fromEncounterId: string | null };
  prior: {
    id: string;
    scheduledAt: string;
    note: { id: string; assessment: string | null; plan: string | null } | null;
  } | null;
  stale: boolean;
  staleReason: string;
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

function readSource(raw: unknown): BriefSource | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = str(r.id);
  const recordedAt = str(r.recordedAt);
  // No id or no recorded date is not a citation. It is dropped, not shown.
  if (!id || !recordedAt) return null;
  return {
    id,
    type: str(r.type) ?? 'record',
    clinicalDate: str(r.clinicalDate),
    recordedAt,
    version: typeof r.version === 'number' ? r.version : null,
    excerpt: str(r.excerpt) ?? '',
    ...(str(r.recorder) ? {recorder: str(r.recorder)!} : {}),
  };
}

function readChange(raw: unknown): BriefChange | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const kind = str(r.kind);
  const summary = str(r.summary);
  if (!kind || !summary || !(CHANGE_KINDS as readonly string[]).includes(kind)) return null;
  const sources = Array.isArray(r.sources)
    ? r.sources.map(readSource).filter((s): s is BriefSource => s !== null)
    : [];
  // A change with no surviving source is a claim with nothing behind it. The
  // server should never send one; if it does, it is not shown as a fact.
  if (sources.length === 0) return null;
  return { kind: kind as ChangeKind, summary, sources, conflict: r.conflict === true };
}

/** Reads a route response into something the dialog can trust. */
export function parseVisitBrief(raw: unknown): VisitBrief | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const brief = str(r.brief);
  if (!brief) return null;

  const window = (r.window && typeof r.window === 'object' ? r.window : {}) as Record<string, unknown>;
  const prior = r.prior && typeof r.prior === 'object' ? (r.prior as Record<string, unknown>) : null;
  const priorNote =
    prior?.note && typeof prior.note === 'object' ? (prior.note as Record<string, unknown>) : null;

  return {
    brief,
    cached: r.cached === true,
    generatedAt: str(r.generated_at) ?? str(r.generatedAt),
    changes: Array.isArray(r.changes)
      ? r.changes.map(readChange).filter((c): c is BriefChange => c !== null)
      : [],
    coverage: Array.isArray(r.coverage)
      ? r.coverage
          .filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === 'object')
          .map((c) => ({
            category: str(c.category) ?? 'Records',
            available: c.available === true,
            ...(str(c.reason) ? { reason: str(c.reason)! } : {}),
            ...(c.truncated === true ? { truncated: true } : {}),
          }))
      : [],
    window: {
      from: str(window.from),
      to: str(window.to),
      fromEncounterId: str(window.fromEncounterId),
    },
    prior:
      prior && str(prior.id) && str(prior.scheduledAt)
        ? {
            id: str(prior.id)!,
            scheduledAt: str(prior.scheduledAt)!,
            note:
              priorNote && str(priorNote.id)
                ? {
                    id: str(priorNote.id)!,
                    assessment: str(priorNote.assessment),
                    plan: str(priorNote.plan),
                  }
                : null,
          }
        : null,
    stale: r.stale === true,
    staleReason: str(r.staleReason) ?? '',
  };
}

type ChangeGroup = 'conflict' | 'problems' | 'medications' | 'results' | 'actions' | 'records';

/** Groups, in the order a clinician reads a brief. */
export const CHANGE_GROUPS: Array<{ group: ChangeGroup; kinds: ChangeKind[] }> = [
  { group: 'conflict', kinds: ['conflict'] },
  { group: 'problems', kinds: ['problem-added', 'problem-status-changed'] },
  { group: 'medications', kinds: ['medication-started', 'medication-stopped', 'medication-dose-changed'] },
  { group: 'results', kinds: ['result-new'] },
  { group: 'actions', kinds: ['action-outstanding'] },
  { group: 'records', kinds: ['record-update'] },
];

function groupHeading(group: ChangeGroup, ui: Translate): string {
  switch (group) {
    case 'conflict': return ui('Sources disagree');
    case 'problems': return ui('Problems');
    case 'medications': return ui('Medications');
    case 'results': return ui('New results');
    case 'actions': return ui('Outstanding actions');
    case 'records': return ui('Reviewed records and patient updates');
  }
}

export function groupChanges(
  changes: readonly BriefChange[],
  ui: Translate = inEnglish,
): Array<{ label: string; changes: BriefChange[] }> {
  return CHANGE_GROUPS.map((group) => ({
    label: groupHeading(group.group, ui),
    changes: changes.filter((c) => group.kinds.includes(c.kind)),
  })).filter((group) => group.changes.length > 0);
}

/** "3 hours ago", for the line under a cached brief. Coarse on purpose. */
export function describeAge(
  generatedAt: string | null,
  now: Date = new Date(),
  ui: Translate = inEnglish,
): string {
  if (!generatedAt) return ui('age unknown');
  const ms = now.getTime() - new Date(generatedAt).getTime();
  if (!Number.isFinite(ms) || ms < 0) return ui('just now');
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return ui('just now');
  if (minutes < 60) return ui('{count} min ago', { count: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 48) return ui('{count} h ago', { count: hours });
  return ui('{count} days ago', { count: Math.round(hours / 24) });
}

/**
 * Whether a response belongs to the request the dialog is currently showing.
 *
 * Each generate() takes a token — the appointment id plus a counter — and a
 * response is applied only if its token is the latest. A late response for a
 * previous appointment, or an earlier click on the same one, is dropped.
 */
export function isCurrentRequest(token: string, latest: string): boolean {
  return token === latest;
}

export function requestToken(appointmentId: string, sequence: number): string {
  return `${appointmentId}#${sequence}`;
}

/** Sources this app can open in place. Others are shown as references only. */
export function canOpenSource(source: BriefSource): boolean {
  return source.type === 'clinical-note';
}
