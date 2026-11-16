import { findProvince } from '@/lib/provinces';

/**
 * What the administrator's console says about an account, worked out from what
 * the server sends.
 *
 * The server decides what an account may do (server/src/billing/access-rule.ts)
 * and sends that decision with every account row. This turns it into the
 * words on the screen, in one place, so the accounts list, the licence queue
 * and the subscriptions list cannot describe the same account differently.
 */

/** The console's sections, in the order the navigation lists them. */
export const ADMIN_SECTIONS = ['dashboard', 'users', 'verifications', 'subscriptions', 'system', 'audit', 'settings'] as const;
export type AdminSection = (typeof ADMIN_SECTIONS)[number];

/**
 * The section a `?section=` value names; anything else is the dashboard.
 *
 * The console is one address, /admin, with the section in the query string.
 * The production web server serves the application only at the addresses it
 * lists (deploy/nginx-frontend.conf), so a section per path would need a line
 * there for each.
 */
export function adminSection(value: string | null | undefined): AdminSection {
  return (ADMIN_SECTIONS as readonly string[]).includes(value ?? '') ? (value as AdminSection) : 'dashboard';
}

/** Where a section lives. The dashboard is the bare address. */
export function adminSectionPath(section: AdminSection): string {
  return section === 'dashboard' ? '/admin' : `/admin?section=${section}`;
}

/** The plan decision the server attaches to every account row. */
export interface AccountAccessColumns {
  access_level: 'full' | 'finishing' | 'read_only' | 'none';
  access_reason: 'superadmin' | 'subscription' | 'clinic' | 'trial' | 'trial_ended' | 'lapsed' | 'no_plan';
  trial_note_limit: number | null;
  trial_notes_used: number | null;
  trial_finish_until: string | null;
  payment_due_by: string | null;
}

export interface AccessSummary {
  /** The short answer: subscribed, on free notes, ended. */
  label: string;
  /** What follows from it, when there is something to add. */
  detail: string | null;
  tone: 'paying' | 'trial' | 'attention' | 'stopped' | 'neutral';
}

const PLAN_NAMES: Record<string, string> = { pro_monthly: 'Monthly plan', pro_yearly: 'Yearly plan' };

/** What an account may do right now, as the console says it. */
export function accessSummary(
  row: AccountAccessColumns & { plan_key?: string | null },
  formatDate: (iso: string) => string,
): AccessSummary {
  switch (row.access_reason) {
    case 'superadmin':
      return { label: 'Administrator', detail: null, tone: 'neutral' };
    case 'subscription':
      if (row.payment_due_by) {
        return { label: 'Payment failed', detail: `Full access until ${formatDate(row.payment_due_by)}`, tone: 'attention' };
      }
      return { label: 'Subscribed', detail: PLAN_NAMES[row.plan_key ?? ''] ?? null, tone: 'paying' };
    case 'clinic':
      return { label: 'Clinic plan', detail: null, tone: 'paying' };
    case 'trial':
      return {
        label: `Free notes: ${row.trial_notes_used ?? 0} of ${row.trial_note_limit ?? 0} used`,
        detail: null,
        tone: 'trial',
      };
    case 'trial_ended':
      if (row.access_level === 'finishing') {
        return {
          label: 'Free notes used',
          detail: row.trial_finish_until ? `Can finish drafts until ${formatDate(row.trial_finish_until)}` : 'Can still finish drafts',
          tone: 'attention',
        };
      }
      return { label: 'Free notes used', detail: 'Read only', tone: 'stopped' };
    case 'lapsed':
      return { label: 'Subscription ended', detail: 'Read only', tone: 'stopped' };
    default:
      return { label: 'No plan', detail: 'Cannot document', tone: 'stopped' };
  }
}

export interface LicenceColumns {
  license_number: string | null;
  licensing_college: string | null;
  province: string | null;
  country: string | null;
  last_verified_license_number?: string | null;
  professional_verification_status?: string;
  verification_status?: string;
}

export interface LicenceSummary {
  /** The number as the clinician typed it, or null when none was given. */
  number: string | null;
  /** The body that would have issued it: what the clinician named, else the province's college. */
  college: string | null;
  /** Where they practise, for the reader: "Ontario", else whatever code is on file. */
  region: string | null;
}

/**
 * The licence an account gave, with the regulator to check it against.
 *
 * Setup asks for a number and a province and never for the regulator's name,
 * so for nearly every account the college is the province's (provinces.ts).
 */
export function licenceSummary(row: LicenceColumns): LicenceSummary {
  const province = findProvince(row.province);
  return {
    number: row.license_number?.trim() || null,
    college: row.licensing_college?.trim() || province?.college || null,
    region: province?.name ?? (row.province?.trim() || row.country?.trim() || null),
  };
}

/**
 * The number that was verified before, when the one on file is now different.
 *
 * Changing a verified number returns the account to the queue by itself (the
 * database does it). This is the reason to show the administrator: the number
 * in front of them is not the one that was checked.
 */
export function replacedVerifiedNumber(row: LicenceColumns): string | null {
  const before = row.last_verified_license_number?.trim() || null;
  const status = row.professional_verification_status ?? row.verification_status;
  if (!before || status === 'verified') return null;
  return before === (row.license_number?.trim() || null) ? null : before;
}

const VERIFICATION_LABELS: Record<string, string> = {
  pending: 'To review',
  verified: 'Verified',
  rejected: 'Rejected',
  needs_more_information: 'More information asked',
  suspended: 'Suspended',
};

export function verificationLabel(status: string | null | undefined): string {
  return VERIFICATION_LABELS[status ?? ''] ?? 'To review';
}

const AUDIT_LABELS: Record<string, string> = {
  ACCOUNT_SUSPENDED: 'Account suspended',
  ACCOUNT_REACTIVATED: 'Account restored',
  DOCTOR_VERIFIED: 'Licence verified',
  DOCTOR_VERIFICATION_REJECTED: 'Licence rejected',
  DOCTOR_VERIFICATION_NEEDS_MORE_INFORMATION: 'More information asked',
  DOCTOR_VERIFICATION_SUSPENDED: 'Account suspended',
  DOCTOR_VERIFICATION_PENDING: 'Returned to review',
  PROFESSIONAL_CREDENTIALS_CHANGED: 'Licence details changed by the clinician',
  ADMIN_PASSWORD_CHANGED: 'Administrator password changed',
};

/** What happened, in words. An event this list does not know is shown as recorded, lower-cased. */
export function auditEventLabel(eventType: string): string {
  const known = AUDIT_LABELS[eventType];
  if (known) return known;
  const words = eventType.replace(/_/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The part of an audit record worth reading next to it: the reason given, the change made, the number checked. */
export function auditDetailLine(detail: Record<string, string | number | boolean | null> | null | undefined): string {
  if (!detail) return '';
  const parts: string[] = [];
  if (typeof detail.reason === 'string' && detail.reason) parts.push(detail.reason);
  if (typeof detail.from === 'string' && typeof detail.to === 'string') {
    parts.push(`${verificationLabel(detail.from)} → ${verificationLabel(detail.to)}`);
  }
  if (typeof detail.licence === 'string' && detail.licence) parts.push(`Number ${detail.licence}`);
  if (detail.verification_reset === true) parts.push('Verification reset');
  return parts.join(' · ');
}
