import type { Actor } from '../db.js';
import { adminPool } from '../db.js';
import { config } from '../config.js';
import { hashOscarReference } from '../oscar/credentials.js';
import { WorkflowError } from '../clinical/connected/shared.js';
import type { FhirConnection } from './fhir-r4.js';

// An OSCAR bridge must use the linked demographic number as the external
// identifier. Never derive a chart mapping from a name or a birthday.
export async function authorizeProfile(
  c: FhirConnection,
  actor: Actor,
  patient: string,
  external: string | null,
  note?: string,
) {
  if (!c.profile) return;
  const denied = new WorkflowError(403, 'Check the approved clinician, installation and linked chart.');
  if (
    !external ||
    !c.schedulePractitioners?.[actor.userId] ||
    !c.identifierSystem ||
    !c.qualificationReference
  )
    throw denied;
  if (c.mode !== 'clinical' || 'vendorVersion' in c.profile) throw denied;
  if (c.profile.product !== 'oscar-bridge-r4') return;
  if (!config.OSCAR_LIVE_MODE_ENABLED || c.country === 'US') throw denied;
  const integration = c.profile.integrationId;
  const link = await adminPool.query(
    `SELECT 1 FROM public.oscar_consultation_links l
   JOIN public.oscar_integrations i ON i.id=l.integration_id AND i.mode='live' AND i.adapter_profile='oscar_rest_v1' AND i.status<>'disconnected'
   JOIN public.oscar_provider_connections p ON p.integration_id=i.id AND p.id=l.provider_connection_id AND p.user_id=$1 AND p.status='connected'
   JOIN public.practice_members m ON m.user_id=$1 AND m.practice_id=i.practice_id AND m.is_active AND m.role IN ('provider','admin','owner')
   WHERE l.physician_id=$1 AND l.patient_id=$2 AND i.practice_id=$3 AND i.id=$4 AND l.demographic_reference_hash=$5
   AND ($6::uuid IS NULL OR l.note_id=$6) LIMIT 1`,
    [
      actor.userId,
      patient,
      c.practiceId,
      integration,
      hashOscarReference(external, `integration:${integration}:demographic`),
      note ?? null,
    ],
  );
  if (!link.rowCount) throw denied;
}
