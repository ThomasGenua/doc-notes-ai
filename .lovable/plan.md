

# Plan: Add Referral Tracking, Internal Messaging Enhancements, MIPS Dashboard, Claim Scrubbing, Care Plan Builder, Incident Reporting, Payment Plans, Automated Recall, Audit Analytics, and Medication Timeline

## Overview

Adding the following features to the EHR system:

1. **Referral Tracking** - End-to-end referral status management
2. **Claim Scrubbing/Validation** - Pre-submission denial checks
3. **Care Plan Builder** - Collaborative patient goal tracking
4. **MIPS/MACRA Quality Dashboard** - CMS quality measure benchmarks
5. **Incident Reporting** - Safety event logging and tracking
6. **Payment Plan Management** - Patient payment installment plans
7. **Automated Appointment Recall** - Recall system for overdue patients
8. **Audit Trail Analytics** - Enhanced audit log visualizations
9. **Medication Interaction Timeline** - Visual timeline of med changes and interactions

---

## 1. Referral Tracking

Track referrals sent to specialists with status updates, documents, and follow-up tracking.

### Database Changes

```sql
CREATE TABLE public.referrals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL,
  patient_id UUID,
  patient_name TEXT NOT NULL,
  referring_provider TEXT,
  specialist_name TEXT NOT NULL,
  specialty TEXT NOT NULL,
  reason TEXT NOT NULL,
  icd_code TEXT,
  urgency TEXT DEFAULT 'routine',
  status TEXT DEFAULT 'pending',
  scheduled_date DATE,
  notes TEXT,
  outcome TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- RLS: physician_id = auth.uid() for all operations
```

### New Files
- `src/components/medical/ReferralTrackingView.tsx` - Referral list with status pipeline (pending, sent, scheduled, completed, cancelled), create/edit dialog, patient selector, specialist lookup, urgency badges, and follow-up reminders.

---

## 2. Claim Scrubbing / Validation

Pre-submission validation that checks claims for common denial reasons before submitting.

### New Files
- `src/components/medical/ClaimScrubberView.tsx` - Validates claims against rules:
  - Missing patient demographics or insurance info
  - Invalid/expired ICD-10 or CPT codes
  - Duplicate claims detection
  - Missing modifiers or place-of-service
  - Authorization requirements
  - Displays pass/fail results with fix suggestions
  - "Scrub All Pending Claims" batch operation

No new database tables needed -- works against existing `claims` and `patient_insurance` tables.

---

## 3. Care Plan Builder

Collaborative care plans with goals, interventions, and progress tracking for chronic disease management.

### Database Changes

```sql
CREATE TABLE public.care_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL,
  patient_id UUID,
  patient_name TEXT NOT NULL,
  title TEXT NOT NULL,
  diagnosis TEXT,
  icd_code TEXT,
  status TEXT DEFAULT 'active',
  start_date DATE DEFAULT CURRENT_DATE,
  target_date DATE,
  goals JSONB NOT NULL DEFAULT '[]',
  interventions JSONB NOT NULL DEFAULT '[]',
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- RLS: physician_id = auth.uid() for all operations
```

### New Files
- `src/components/medical/CarePlanBuilderView.tsx` - Care plan management with:
  - Plan list filtered by patient or status
  - Builder: add SMART goals (Specific, Measurable, Achievable, Relevant, Time-bound) with progress percentage
  - Interventions list (medications, lifestyle changes, follow-ups)
  - Progress tracking with timeline
  - Print/export care plan summary

---

## 4. MIPS/MACRA Quality Dashboard

Dashboard tracking CMS quality measures, improvement activities, and promoting interoperability scores.

### New Files
- `src/components/medical/MIPSDashboardView.tsx` - Dashboard with:
  - Overall MIPS composite score gauge
  - Quality category breakdown (quality, cost, improvement activities, promoting interoperability)
  - Measure-level performance with benchmarks
  - Trend charts showing score progression
  - Action items for improvement
  - Based on data from existing tables (quality_measures, appointments, prescriptions, labs)

No new database tables -- aggregates from existing data.

---

## 5. Incident Reporting

Safety event and incident reporting system for tracking medical errors, near-misses, and adverse events.

### Database Changes

```sql
CREATE TABLE public.incident_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL,
  patient_id UUID,
  patient_name TEXT,
  incident_date TIMESTAMPTZ NOT NULL,
  category TEXT NOT NULL DEFAULT 'other',
  severity TEXT NOT NULL DEFAULT 'low',
  location TEXT,
  description TEXT NOT NULL,
  contributing_factors TEXT,
  immediate_actions TEXT,
  follow_up_actions TEXT,
  status TEXT DEFAULT 'reported',
  reported_by TEXT,
  reviewed_by UUID,
  reviewed_at TIMESTAMPTZ,
  root_cause TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- RLS: physician_id = auth.uid() for all operations
```

### New Files
- `src/components/medical/IncidentReportingView.tsx` - Incident management with:
  - Report form (category: medication error, fall, equipment failure, near-miss, etc.)
  - Severity matrix (low, moderate, high, critical)
  - Status workflow (reported, under review, action taken, resolved)
  - Analytics: incidents by category, severity trends, time-to-resolution
  - Root cause analysis section

---

## 6. Payment Plan Management

Create and manage patient payment installment plans for outstanding balances.

### Database Changes

```sql
CREATE TABLE public.payment_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL,
  patient_id UUID,
  patient_name TEXT NOT NULL,
  total_amount NUMERIC NOT NULL,
  monthly_amount NUMERIC NOT NULL,
  remaining_balance NUMERIC NOT NULL,
  start_date DATE NOT NULL,
  next_payment_date DATE,
  num_installments INTEGER NOT NULL,
  installments_paid INTEGER DEFAULT 0,
  status TEXT DEFAULT 'active',
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- RLS: physician_id = auth.uid() for all operations
```

### New Files
- `src/components/medical/PaymentPlanView.tsx` - Payment plan management:
  - Create plans with total, installments, schedule
  - Active plans dashboard with next-payment-due alerts
  - Payment recording
  - Plan status tracking (active, completed, defaulted)
  - Patient balance overview

---

## 7. Automated Appointment Recall

System for identifying patients overdue for visits and sending recall notifications.

### Database Changes

```sql
CREATE TABLE public.recall_list (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL,
  patient_id UUID,
  patient_name TEXT NOT NULL,
  recall_type TEXT NOT NULL DEFAULT 'annual_visit',
  last_visit_date DATE,
  due_date DATE NOT NULL,
  status TEXT DEFAULT 'pending',
  attempts INTEGER DEFAULT 0,
  last_contact_date TIMESTAMPTZ,
  contact_method TEXT DEFAULT 'phone',
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- RLS: physician_id = auth.uid() for all operations
```

### New Files
- `src/components/medical/RecallManagementView.tsx` - Recall system:
  - Auto-generated recall list based on last visit dates and appointment types
  - Filter by recall type (annual physical, follow-up, screening)
  - Contact tracking (attempts, method, outcome)
  - Batch operations (mark contacted, schedule, dismiss)
  - Overdue patient statistics

---

## 8. Audit Trail Analytics

Enhanced visualization of the existing audit log data with charts and insights.

### New Files
- `src/components/medical/AuditAnalyticsView.tsx` - Analytics dashboard:
  - Activity heatmap (actions by hour/day)
  - Most modified records chart
  - Action type distribution (create, update, delete)
  - Table-level activity breakdown
  - User activity timeline
  - Anomaly detection highlights (unusual patterns)
  - Based on existing `audit_logs` table -- no new tables needed

---

## 9. Medication Interaction Timeline

Visual timeline showing medication changes, overlaps, and potential interaction windows.

### New Files
- `src/components/medical/MedicationTimelineView.tsx` - Timeline visualization:
  - Horizontal timeline showing active medication periods
  - Overlap highlighting for potential interaction windows
  - Color-coded by medication class
  - Patient selector
  - Click to view interaction details
  - Based on existing `prescriptions` table -- no new tables needed

---

## Navigation Updates

### New Sidebar Items (Tools section)
| Item | View ID | Icon |
|------|---------|------|
| Referral Tracking | `referral-tracking` | FileSignature |
| Claim Scrubber | `claim-scrubber` | Shield |
| Care Plans | `care-plans` | Heart |
| MIPS Dashboard | `mips-dashboard` | BarChart3 |
| Incident Reports | `incident-reports` | AlertTriangle |
| Payment Plans | `payment-plans` | DollarSign |
| Recall System | `recall-management` | Phone |
| Audit Analytics | `audit-analytics` | BarChart3 |
| Med Timeline | `medication-timeline` | Clock |

---

## New ViewTypes
```typescript
| 'referral-tracking'
| 'claim-scrubber'
| 'care-plans'
| 'mips-dashboard'
| 'incident-reports'
| 'payment-plans'
| 'recall-management'
| 'audit-analytics'
| 'medication-timeline'
```

---

## Permission Mappings
```
referral-tracking: ['view_patients']
claim-scrubber: ['manage_billing']
care-plans: ['view_patients']
mips-dashboard: ['view_analytics']
incident-reports: ['manage_practice']
payment-plans: ['manage_billing']
recall-management: ['view_appointments']
audit-analytics: ['view_audit_log']
medication-timeline: ['view_prescriptions']
```

---

## Database Migration Summary
New tables (5):
1. `referrals` - Referral tracking with status pipeline
2. `care_plans` - Care plan goals and interventions (JSONB)
3. `incident_reports` - Safety event tracking
4. `payment_plans` - Patient installment plans
5. `recall_list` - Overdue patient recall tracking

All tables get RLS policies scoped to `physician_id = auth.uid()`.

## File Summary

### New Files (9)
1. `src/components/medical/ReferralTrackingView.tsx`
2. `src/components/medical/ClaimScrubberView.tsx`
3. `src/components/medical/CarePlanBuilderView.tsx`
4. `src/components/medical/MIPSDashboardView.tsx`
5. `src/components/medical/IncidentReportingView.tsx`
6. `src/components/medical/PaymentPlanView.tsx`
7. `src/components/medical/RecallManagementView.tsx`
8. `src/components/medical/AuditAnalyticsView.tsx`
9. `src/components/medical/MedicationTimelineView.tsx`

### Modified Files (4)
1. `src/types/medical.ts` - Add 9 new ViewType values
2. `src/components/medical/Sidebar.tsx` - Add 9 new nav items
3. `src/pages/Index.tsx` - Add 9 new route handlers + imports
4. `src/hooks/useRoleAccess.tsx` - Add 9 new permission mappings

