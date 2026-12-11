import { TYPED_NOTE_FUNCTIONS } from '../ai/registry.js';
import type { Request, RequestHandler } from 'express';

export type PlatformRole = 'doctor' | 'admin_staff' | 'superadmin';
export type VerificationStatus = 'pending' | 'verified' | 'rejected' | 'needs_more_information' | 'suspended' | 'not_required';
type Capability = 'documentation' | 'schedule' | 'account' | 'scribe' | 'sign' | 'prescribe' | 'clinical';
const STAFF_CAPABILITIES = new Set<Capability>(['documentation', 'schedule', 'account']);

export function hasAccountCapability(role: PlatformRole, capability: Capability): boolean {
  return role === 'doctor' || role === 'superadmin' || (role === 'admin_staff' && STAFF_CAPABILITIES.has(capability));
}

export function requireAccountCapability(capability: Capability | ((req: Request) => Capability)): RequestHandler {
  return (req, res, next) => {
    const needed = typeof capability === 'function' ? capability(req) : capability;
    if (!hasAccountCapability(req.actor.platformRole, needed)) {
      res.status(403).json({ error: 'This action is unavailable for your account type.', code: 'account_capability_required' });
      return;
    }
    next();
  };
}

export const STAFF_PERMISSIONS = ['view_notes', 'edit_notes', 'view_appointments', 'edit_appointments'];

const STAFF_TABLES: Readonly<Record<string, Capability>> = {
  appointments: 'schedule', patients: 'documentation', patient_notes: 'documentation',
  note_drafts: 'documentation', saved_searches: 'account', profiles: 'account',
  login_history: 'account', audit_logs: 'account', pilot_metric_events: 'account',
};
const SCRIBE_FIELDS = ['ai_consent_confirmed_at', 'ai_consent_notice_version', 'ai_draft',
  'audio_path', 'audio_duration_seconds', 'transcript', 'transcript_turns', 'encounter_language',
  'ai_processing_consented_at', 'ai_processing_consent_kind', 'encounter_audio_retention_days'];
const PATIENT_REFERENCE_FIELDS = new Set(['id', 'physician_id', 'external_reference', 'first_name', 'last_name']);

export function dataCapability(req: Request): Capability {
  const table = String(req.params.table);
  if (req.method === 'GET' || req.method === 'HEAD') {
    if (['encounter_recordings', 'patient_ai_consent_events'].includes(table)) return 'scribe';
    return 'documentation'; // Existing RLS and ownership scopes still govern reads.
  }
  if (table === 'prescriptions') return 'prescribe';
  if (table === 'note_cosignatures' || table === 'note_addenda') return 'sign';
  const rows: unknown[] = Array.isArray(req.body) ? req.body : [req.body];
  for (const item of rows) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    // New V1 notes default to approved in PostgreSQL. A missing status on an
    // insert must be treated as a signature before reserving plan capacity.
    if (table === 'patient_notes' && (req.method === 'POST' && row.status == null ||
      row.status === 'approved' || row.status === 'rejected' ||
      row.signed_at != null || row.signed_by != null)) return 'sign';
    // Recovery drafts always carry a transcript field, empty for typed notes.
    if (SCRIBE_FIELDS.some(field => Object.hasOwn(row, field) &&
      !(table === 'note_drafts' && field === 'transcript' && !row[field]))) return 'scribe';
    if (table === 'patients' && Object.keys(row).some(key => !PATIENT_REFERENCE_FIELDS.has(key))) return 'clinical';
    if (table === 'profiles' && ['license_number', 'licensing_college', 'specialty'].some(key => Object.hasOwn(row, key))) return 'clinical';
  }
  return Object.hasOwn(STAFF_TABLES, table) ? STAFF_TABLES[table]! : 'clinical';
}

export function rpcCapability(req: Request): Capability {
  switch (req.params.function) {
    case 'cosign_note':
    case 'add_note_addendum': return 'sign';
    case 'create_prescription_with_override': return 'prescribe';
    default: return 'clinical';
  }
}

export function aiCapability(req: Request): Capability {
  const name = String(req.params.function);
  return name === 'note-from-image' || Object.hasOwn(TYPED_NOTE_FUNCTIONS, name) ? 'documentation' : 'clinical';
}
