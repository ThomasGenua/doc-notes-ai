import { adminPool } from '../db.js';
import { ADMIN_VERIFICATION_RECIPIENTS, mailDeliveryConfigured, send, templates } from '../email/mailer.js';

export async function notifyAdminsOfVerificationSubmission(userId: string): Promise<void> {
  // Do not claim an event that has no configured delivery destination.
  if (ADMIN_VERIFICATION_RECIPIENTS.length === 0 || !mailDeliveryConfigured()) return;
  const eventKey = `verification_submitted:${userId}`;
  const claimed = await adminPool.query<{ event_key: string }>(
    `INSERT INTO public.gptdoc_admin_notification_ledger (event_key, event_type, target_user_id)
     VALUES ($1, 'verification_submitted', $2)
     ON CONFLICT (event_key) DO NOTHING
     RETURNING event_key`,
    [eventKey, userId],
  );
  if (!claimed.rows[0]) return;

  const { rows } = await adminPool.query<{
    email: string;
    name: string | null;
    country: string | null;
    province: string | null;
    licensing_college: string | null;
    license_number: string | null;
    specialty: string | null;
    verification_status: string;
    subscription_status: string | null;
  }>(
    `SELECT u.email,
            COALESCE(u.user_metadata->>'full_name', '') AS name,
            prof.country, prof.province, prof.licensing_college, prof.license_number, prof.specialty,
            u.professional_verification_status AS verification_status,
            s.status AS subscription_status
       FROM public.users u
       LEFT JOIN public.profiles prof ON prof.user_id = u.id
       LEFT JOIN public.gptdoc_subscriptions s ON s.user_id = u.id
      WHERE u.id = $1`,
    [userId],
  );
  const row = rows[0];
  if (!row) return;

  const body = templates.doctorVerificationSubmitted({
    doctorName: row.name || '',
    accountEmail: row.email,
    country: row.country || '',
    region: row.province || '',
    regulator: row.licensing_college || '',
    licence: row.license_number || '',
    specialty: row.specialty || '',
    practice: '',
    subscriptionStatus: row.subscription_status || 'inactive',
    verificationStatus: row.verification_status,
    submittedAt: new Date().toISOString(),
  });

  for (const to of ADMIN_VERIFICATION_RECIPIENTS) {
    await send({ to, ...body });
  }
}
