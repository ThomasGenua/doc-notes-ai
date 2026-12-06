import { createContext, useContext } from 'react';
import type { ViewType } from '@/types/medical';

export type AccountType = 'doctor' | 'admin_staff';
export type PlatformRole = AccountType | 'superadmin';
export const AccountRoleContext = createContext<PlatformRole | null>(null);

// The V1 chat assistant provides clinical decision support. Staff documentation
// AI lives in the note editor, alongside the typed source and revision preview.
const STAFF_VIEWS = new Set<ViewType>([
  'dashboard', 'appointment-calendar', 'daily-schedule', 'appointments', 'appointment-form',
  'check-in-kiosk', 'notes', 'note-detail', 'settings', 'security-settings', 'subscription',
]);

function forRole(role: PlatformRole | null) {
  const clinician = role === 'doctor' || role === 'superadmin';
  const accountType: AccountType | null = clinician ? 'doctor' : role === 'admin_staff' ? 'admin_staff' : null;
  return {
    accountType,
    scribe: clinician,
    signNotes: clinician,
    clinicalDecision: clinician,
    professionalProfile: clinician,
    typedNotes: role === 'admin_staff',
    canOpenView: (view: ViewType) => clinician || (role === 'admin_staff' && STAFF_VIEWS.has(view)),
  };
}

const byRole = { doctor: forRole('doctor'), superadmin: forRole('superadmin'), admin_staff: forRole('admin_staff') };
const unresolved = forRole(null);

export function accountCapabilities(role: PlatformRole | null) {
  return role ? byRole[role] : unresolved;
}

export function useAccountCapabilities() {
  return accountCapabilities(useContext(AccountRoleContext));
}
