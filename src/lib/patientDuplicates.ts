import { asLocalCalendarDate, toCalendarDate } from './calendarDate';

/**
 * Which charts are probably the same person.
 *
 * The dialog used to flag anything sharing a name, a phone number or an email,
 * merge every chart in a flagged group into one, and ask nothing. A household
 * landline, a parent's email on a child's chart, a father and son with the
 * same name: each is a routine reason for two different people to match, and a
 * merge cannot be undone.
 *
 * So the rule is narrow. Two charts are the same person when they have the
 * same name — ignoring accents, capitals, spaces and hyphens — AND the same
 * date of birth. A chart with no date of birth can only be a WEAK match: it
 * might be the same person, and nothing says so, so it is listed but never
 * ticked for you. Phone and email never make a group; they are shown as
 * supporting evidence on charts that are already grouped. Same name with a
 * different date of birth is two people — twins, a father and son — and is
 * never grouped, however much else matches.
 */
export interface DuplicateCandidate {
  id: string;
  firstName: string;
  lastName: string;
  dateOfBirth?: Date | string | null;
  phone?: string | null;
  email?: string | null;
  legalHold?: boolean;
  createdAt?: Date;
}

/** Why a chart is in its group; worded at render, in the current language. */
export type MatchReason = 'name' | 'dob' | 'noDob' | 'phone' | 'email';

export interface DuplicateMember<P extends DuplicateCandidate = DuplicateCandidate> {
  patient: P;
  reasons: MatchReason[];
  /** No date of birth to confirm it: listed, never ticked by default. */
  weak: boolean;
  /** On legal hold: cannot be kept into, or merged. */
  locked: boolean;
  tickedByDefault: boolean;
}

export interface DuplicateGroup<P extends DuplicateCandidate = DuplicateCandidate> {
  /** Stable across scans while the same charts are in it. */
  key: string;
  members: DuplicateMember<P>[];
  /** The chart suggested as the one to keep, or null when fewer than two charts can be merged. */
  suggestedKeepId: string | null;
}

/** Lower-case, accent-free, letters and digits only: "Zoë  O'Brien-Smith" -> "zoeobriensmith". */
export function normalizeName(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
}

function nameKey(p: DuplicateCandidate): string {
  return `${normalizeName(p.firstName)}|${normalizeName(p.lastName)}`;
}

/** The DOB as 'YYYY-MM-DD', or null. */
function dobKey(p: DuplicateCandidate): string | null {
  const date = asLocalCalendarDate(p.dateOfBirth ?? null);
  return date ? toCalendarDate(date) : null;
}

const digits = (value: string | null | undefined) => (value ?? '').replace(/\D/g, '');

function sharedContactReasons(p: DuplicateCandidate, others: DuplicateCandidate[]): MatchReason[] {
  const reasons: MatchReason[] = [];
  const phone = digits(p.phone);
  // Seven digits is a local number; anything shorter is not a phone number worth matching on.
  if (phone.length >= 7 && others.some((o) => digits(o.phone) === phone)) reasons.push('phone');
  const email = (p.email ?? '').trim().toLowerCase();
  if (email && others.some((o) => (o.email ?? '').trim().toLowerCase() === email)) reasons.push('email');
  return reasons;
}

/** The chart to suggest keeping: one that can be merged into, has a date of birth, and has the longest history. */
function suggestKeep<P extends DuplicateCandidate>(members: DuplicateMember<P>[]): string | null {
  const open = members.filter((m) => !m.locked);
  if (open.length < 2) return null;
  const ranked = [...open].sort((a, b) => {
    if (a.weak !== b.weak) return a.weak ? 1 : -1;
    const at = a.patient.createdAt?.getTime() ?? Number.MAX_SAFE_INTEGER;
    const bt = b.patient.createdAt?.getTime() ?? Number.MAX_SAFE_INTEGER;
    if (at !== bt) return at - bt;
    return a.patient.id.localeCompare(b.patient.id);
  });
  return ranked[0]!.patient.id;
}

function toGroup<P extends DuplicateCandidate>(
  key: string,
  strong: P[],
  weak: P[],
): DuplicateGroup<P> | null {
  const everyone: P[] = [...strong, ...weak];
  if (everyone.length < 2) return null;
  // A group of one dated chart and nothing else was filtered above; a group
  // needs at least two charts in it, at least one of them confirmed unless
  // the group is entirely undated.
  const members: DuplicateMember<P>[] = everyone.map((patient) => {
    const isWeak = weak.includes(patient);
    const locked = Boolean(patient.legalHold);
    const reasons: MatchReason[] = ['name', ...(isWeak ? (['noDob'] as MatchReason[]) : (['dob'] as MatchReason[]))];
    reasons.push(...sharedContactReasons(patient, everyone.filter((o) => o !== patient)));
    return { patient, reasons, weak: isWeak, locked, tickedByDefault: !isWeak && !locked };
  });
  return { key, members, suggestedKeepId: suggestKeep(members) };
}

/**
 * Groups of two or more charts that may be one person. Order is stable:
 * confirmed groups first, then by the name on the first chart.
 */
export function findDuplicateGroups<P extends DuplicateCandidate>(patients: readonly P[]): DuplicateGroup<P>[] {
  const byName = new Map<string, P[]>();
  for (const p of patients) {
    const key = nameKey(p);
    // A chart with no usable name at all matches nothing.
    if (key === '|') continue;
    byName.set(key, [...(byName.get(key) ?? []), p]);
  }

  const groups: DuplicateGroup<P>[] = [];
  for (const [name, bucket] of byName) {
    if (bucket.length < 2) continue;

    const byDob = new Map<string, P[]>();
    const undated: P[] = [];
    for (const p of bucket) {
      const dob = dobKey(p);
      if (dob) byDob.set(dob, [...(byDob.get(dob) ?? []), p]);
      else undated.push(p);
    }

    const dated = [...byDob.entries()];
    // Different dates of birth are different people. An undated chart can be
    // attributed to a date of birth only when there is exactly one candidate.
    for (const [dob, charts] of dated) {
      const attach = dated.length === 1 ? undated : [];
      const group = toGroup(`${name}|${dob}`, charts, attach);
      if (group) groups.push(group);
    }
    if (dated.length !== 1) {
      const group = toGroup(`${name}|undated`, [], undated);
      if (group) groups.push(group);
    }
  }

  return groups.sort((a, b) => {
    const aWeak = a.members.every((m) => m.weak) ? 1 : 0;
    const bWeak = b.members.every((m) => m.weak) ? 1 : 0;
    if (aWeak !== bWeak) return aWeak - bWeak;
    const an = `${a.members[0]!.patient.lastName} ${a.members[0]!.patient.firstName}`.toLowerCase();
    const bn = `${b.members[0]!.patient.lastName} ${b.members[0]!.patient.firstName}`.toLowerCase();
    return an.localeCompare(bn) || a.key.localeCompare(b.key);
  });
}

export interface MergePlan {
  keepId: string;
  /** Charts to fold into `keepId`, in the order they will be merged. */
  duplicateIds: string[];
}

/**
 * What a merge will actually do, from what is ticked. Only ticked charts are
 * merged, never the keeper, never a chart on hold, never one outside the group.
 * Null when nothing would happen.
 */
export function planMerge<P extends DuplicateCandidate>(
  group: DuplicateGroup<P>,
  keepId: string | null,
  tickedIds: ReadonlySet<string>,
): MergePlan | null {
  if (!keepId) return null;
  const keeper = group.members.find((m) => m.patient.id === keepId);
  if (!keeper || keeper.locked) return null;
  const duplicateIds = group.members
    .filter((m) => m.patient.id !== keepId && !m.locked && tickedIds.has(m.patient.id))
    .map((m) => m.patient.id);
  return duplicateIds.length > 0 ? { keepId, duplicateIds } : null;
}
