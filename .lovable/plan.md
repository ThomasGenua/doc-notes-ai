
# Plan: Add Five Major Features

## Overview
Implementing all five suggested features:
1. **Appointment Reminders** - Automated SMS/email notification system
2. **Role-Based Access Control (RBAC)** - Permission levels for different staff roles
3. **Online Patient Scheduling** - Self-service booking via the patient portal
4. **AI Coding Suggestions** - Analyze clinical notes for ICD/CPT recommendations
5. **Payment Processing** - Credit card payment UI in the patient portal

---

## 1. Appointment Reminders

The system already has `ReminderSettingsView` for configuring templates and timing. This enhancement adds an actual reminder execution engine and tracking.

### Database Changes
```sql
CREATE TABLE public.appointment_reminders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  appointment_id UUID REFERENCES public.appointments(id) ON DELETE CASCADE,
  physician_id UUID NOT NULL,
  patient_id UUID,
  patient_name TEXT NOT NULL,
  patient_email TEXT,
  patient_phone TEXT,
  channel TEXT NOT NULL DEFAULT 'email',  -- 'email', 'sms', 'both'
  status TEXT NOT NULL DEFAULT 'pending',  -- 'pending', 'sent', 'failed', 'cancelled'
  scheduled_for TIMESTAMPTZ NOT NULL,
  sent_at TIMESTAMPTZ,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.appointment_reminders ENABLE ROW LEVEL SECURITY;
-- RLS: physicians can manage their own reminders
```

### New Files
- `src/components/medical/AppointmentRemindersView.tsx` - View to see reminder queue, send/resend, track delivery status
- `supabase/functions/send-reminder/index.ts` - Edge function to generate and "send" reminders (simulated with status tracking)

### Modified Files
- `src/types/medical.ts` - Add `'appointment-reminders'` view type
- `src/components/medical/Sidebar.tsx` - Add nav item
- `src/pages/Index.tsx` - Add route handler

---

## 2. Role-Based Access Control (RBAC)

The `user_roles` table already exists with a `has_role` security definer function. This enhancement adds a management UI and enforces permissions across the app.

### Database Changes
```sql
-- Add a permissions table mapping roles to allowed actions
CREATE TABLE public.role_permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role TEXT NOT NULL,
  permission TEXT NOT NULL,  -- e.g., 'view_patients', 'edit_notes', 'manage_billing', 'admin_settings'
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(role, permission)
);

ALTER TABLE public.role_permissions ENABLE ROW LEVEL SECURITY;
-- Only admins/physicians can view/manage permissions
```

### New Files
- `src/components/medical/RoleManagementView.tsx` - UI for assigning roles to users, viewing permissions grid
- `src/hooks/useRoleAccess.tsx` - Hook to check current user's role and permissions, used throughout the app to show/hide features

### Modified Files
- `src/types/medical.ts` - Add `'role-management'` view type
- `src/components/medical/Sidebar.tsx` - Add nav item (under Tools, visible only to admins)
- `src/pages/Index.tsx` - Add route handler

---

## 3. Online Patient Scheduling

Enhance the existing patient portal with a proper self-service scheduling flow that checks real-time availability.

### New Files
- `src/components/portal/PatientSelfScheduling.tsx` - Full scheduling interface with:
  - Appointment type selection
  - Real-time availability calendar (queries existing appointments to find open slots)
  - Time slot picker with conflict detection
  - Confirmation and cancellation

### Modified Files
- `src/pages/PatientPortal.tsx` - Add new "Schedule" tab using the new component
- `src/components/portal/PatientPortalAppointments.tsx` - Update booking dialog to use shared scheduling logic

---

## 4. AI Coding Suggestions

Analyze clinical notes to suggest appropriate ICD-10 and CPT codes using the existing Lovable AI integration.

### New Files
- `supabase/functions/ai-coding-suggestions/index.ts` - Edge function that takes note text and returns suggested ICD-10/CPT codes with confidence scores and rationale
- `src/components/medical/AICodingSuggestionsWidget.tsx` - Inline widget showing suggestions with one-click apply

### Modified Files
- `src/components/medical/NoteDetailView.tsx` - Add "Suggest Codes" button that triggers the AI and displays the `AICodingSuggestionsWidget`
- `supabase/config.toml` - Register new edge function

---

## 5. Payment Processing

Add a payment collection UI to the patient portal for paying outstanding balances.

### Database Changes
```sql
CREATE TABLE public.patient_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id UUID NOT NULL,
  claim_id UUID REFERENCES public.claims(id),
  amount NUMERIC NOT NULL,
  payment_method TEXT NOT NULL DEFAULT 'card',  -- 'card', 'bank', 'cash', 'check'
  card_last_four TEXT,
  status TEXT NOT NULL DEFAULT 'pending',  -- 'pending', 'completed', 'failed', 'refunded'
  reference_number TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.patient_payments ENABLE ROW LEVEL SECURITY;
-- Patients can view their own payments; physicians can view all for their patients
```

### New Files
- `src/components/portal/PatientPayments.tsx` - Payment history and "Make a Payment" form with card input UI, amount entry, and confirmation
- `src/components/portal/PaymentReceiptDialog.tsx` - Printable receipt after payment

### Modified Files
- `src/pages/PatientPortal.tsx` - Add "Payments" tab

---

## Navigation Updates

### New Sidebar Items (Tools section)
| Item | View ID | Icon |
|------|---------|------|
| Reminders Queue | `appointment-reminders` | Bell |
| Role Management | `role-management` | Shield |

### New Patient Portal Tabs
| Tab | Component |
|-----|-----------|
| Schedule | `PatientSelfScheduling` |
| Payments | `PatientPayments` |

---

## New View Types to Add
```typescript
| 'appointment-reminders'
| 'role-management'
```

---

## Technical Notes

- **AI Coding Suggestions**: Uses the Lovable AI API (same pattern as existing `clinical-documentation` and `icd-lookup` edge functions). No API key needed from the user.
- **Payment Processing**: This is a simulated payment flow (no real Stripe integration) -- it records payment intent and status. The user can enable Stripe later for real processing.
- **RBAC**: Uses the existing `user_roles` table and `has_role()` function. The new `useRoleAccess` hook will be a lightweight wrapper that caches the user's role and provides permission-checking helpers.
- **Patient Scheduling**: Queries the `appointments` table to compute available slots based on the physician's staff schedule.
- **Reminders**: The edge function simulates sending (logs the reminder and marks it sent). Real SMS/email integration can be added later with a connector.

## File Summary

### New Files (10)
1. `src/components/medical/AppointmentRemindersView.tsx`
2. `supabase/functions/send-reminder/index.ts`
3. `src/components/medical/RoleManagementView.tsx`
4. `src/hooks/useRoleAccess.tsx`
5. `src/components/portal/PatientSelfScheduling.tsx`
6. `supabase/functions/ai-coding-suggestions/index.ts`
7. `src/components/medical/AICodingSuggestionsWidget.tsx`
8. `src/components/portal/PatientPayments.tsx`
9. `src/components/portal/PaymentReceiptDialog.tsx`
10. Migration file for new tables

### Modified Files (6)
1. `src/types/medical.ts`
2. `src/components/medical/Sidebar.tsx`
3. `src/pages/Index.tsx`
4. `src/pages/PatientPortal.tsx`
5. `src/components/medical/NoteDetailView.tsx`
6. `supabase/config.toml`
