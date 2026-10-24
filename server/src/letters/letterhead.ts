import type { PoolClient } from 'pg';
import { InstructionError } from '../instructions/shared.js';
import type { LetterPresentation } from '../clinical/letter-pdf.js';

export async function readPresentation(tx: Pick<PoolClient, 'query'>, userId: string): Promise<LetterPresentation> {
  const profile = (await tx.query<{ full_name: string | null; specialty: string | null; license_number: string | null }>(
    'SELECT full_name, specialty, license_number FROM public.profiles WHERE user_id=$1', [userId])).rows[0];
  const head = (await tx.query<{
    clinic_name: string; clinic_address: string; clinic_phone: string; clinic_fax: string; clinic_email: string;
    credentials: string; logo_image: string | null;
  }>('SELECT clinic_name, clinic_address, clinic_phone, clinic_fax, clinic_email, credentials, logo_image FROM public.physician_letterhead WHERE physician_id=$1', [userId])).rows[0];
  return {
    clinicName: head?.clinic_name ?? '',
    clinicAddress: head?.clinic_address ?? '',
    clinicPhone: head?.clinic_phone ?? '',
    clinicFax: head?.clinic_fax ?? '',
    clinicEmail: head?.clinic_email ?? '',
    clinicianName: profile?.full_name?.trim() ?? '',
    credentials: head?.credentials ?? '',
    specialty: profile?.specialty?.trim() ?? '',
    licence: profile?.license_number?.trim() ?? '',
    logoImage: head?.logo_image ?? null,
  };
}

const imagePattern = /^(?:data:image\/(?:png|jpeg);base64,)?[A-Za-z0-9+/=\s]+$/;

export function checkedImage(value: unknown, label: string): string | null {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.length > 200000 || !imagePattern.test(value)) {
    throw new InstructionError(400, `${label} must be a small PNG or JPEG`);
  }
  const raw = value.replace(/^data:image\/[a-z+]+;base64,/i, '');
  const bytes = Buffer.from(raw, 'base64');
  const png = bytes[0] === 0x89 && bytes[1] === 0x50;
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
  if (!png && !jpeg) throw new InstructionError(400, `${label} must be a small PNG or JPEG`);
  return value;
}
