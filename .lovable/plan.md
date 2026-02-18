

# Plan: Add Patient Satisfaction Surveys, Clinical Decision Support, Order Sets, and FHIR Export

## Overview
Adding four major feature sets to the EHR system:
1. **Patient Satisfaction Surveys** - Post-visit feedback collection with analytics
2. **Clinical Decision Support (CDS)** - Real-time drug-allergy alerts, duplicate order detection, guideline recommendations
3. **Order Sets** - Pre-built bundles of labs, meds, and orders for common diagnoses
4. **FHIR Patient Summary Export** - Standards-based health information exchange

---

## 1. Patient Satisfaction Surveys

The `patient_feedback` table and `PatientFeedbackView` already exist for the provider side. This adds a patient-facing survey widget in the portal and enhances analytics on the provider side.

### Database Changes
None needed -- the existing `patient_feedback` table has all the columns: `overall_rating`, `nps_score`, `wait_time_rating`, `provider_rating`, `staff_rating`, `facility_rating`, `would_recommend`, `comments`.

### New Files
- `src/components/portal/PatientSatisfactionSurvey.tsx` - Post-visit survey form with star ratings, NPS (0-10) scale, recommendation toggle, and comment box. Inserts into `patient_feedback`.

### Modified Files
- `src/pages/PatientPortal.tsx` - Add a "Feedback" tab using the survey component

---

## 2. Clinical Decision Support (CDS)

Enhance the existing drug interaction checker with real-time alerts that appear during prescribing, duplicate order detection, and guideline-based recommendations.

### Database Changes
```sql
CREATE TABLE public.order_sets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  diagnosis TEXT,
  icd_code TEXT,
  orders JSONB NOT NULL DEFAULT '[]',
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.order_sets ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Physicians can view their own order sets"
  ON public.order_sets FOR SELECT
  USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can insert their own order sets"
  ON public.order_sets FOR INSERT
  WITH CHECK (auth.uid() = physician_id);

CREATE POLICY "Physicians can update their own order sets"
  ON public.order_sets FOR UPDATE
  USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can delete their own order sets"
  ON public.order_sets FOR DELETE
  USING (auth.uid() = physician_id);
```

### New Files
- `src/components/medical/ClinicalDecisionSupportView.tsx` - A dedicated CDS dashboard with:
  - Real-time drug-drug interaction checker (enhances existing `DrugInteractionView`)
  - Drug-allergy cross-reference panel (checks patient allergies against prescribed medications)
  - Duplicate order detection (checks if a lab/prescription already exists for the patient)
  - Guideline-based recommendations using AI (via the existing Lovable AI gateway)
  - Alert severity levels: critical (blocks action), warning (requires acknowledgment), informational
- `supabase/functions/clinical-decision-support/index.ts` - Edge function that analyzes a patient's full context (meds, allergies, labs, problems) and returns guideline-based recommendations

### Modified Files
- `src/types/medical.ts` - Add `'clinical-decision-support'` to ViewType
- `src/components/medical/Sidebar.tsx` - Add nav item under Tools
- `src/pages/Index.tsx` - Add route handler
- `src/hooks/useRoleAccess.tsx` - Add permission mapping

---

## 3. Order Sets

Pre-built bundles of labs, medications, and orders for common diagnoses (e.g., "New Diabetes Workup", "Chest Pain Evaluation").

### New Files
- `src/components/medical/OrderSetsView.tsx` - Full order set management:
  - List of saved order sets with search and category filter
  - Create/edit order set builder:
    - Name, diagnosis, ICD code
    - Add items: labs (test name, urgency), medications (name, dosage, frequency), referrals, follow-up tasks
    - Reorder and remove items
  - "Apply Order Set" to a patient: creates the labs, prescriptions, and tasks in one click
  - Pre-built templates for common diagnoses (seeded as defaults)

### Modified Files
- `src/types/medical.ts` - Add `'order-sets'` to ViewType
- `src/components/medical/Sidebar.tsx` - Add nav item under Tools
- `src/pages/Index.tsx` - Add route handler
- `src/hooks/useRoleAccess.tsx` - Add permission mapping

---

## 4. FHIR Patient Summary Export

The `src/utils/fhirExport.ts` file already has FHIR R4 Bundle export and C-CDA generation. This adds a dedicated UI view to select patients and export their data in standard formats.

### New Files
- `src/components/medical/FHIRExportView.tsx` - Export interface with:
  - Patient selector
  - Format picker: FHIR R4 JSON, C-CDA XML, PDF Summary
  - Data section toggles: Demographics, Problems, Medications, Allergies, Labs, Vitals, Immunizations
  - Preview panel showing the generated document
  - Download buttons
  - Batch export option for multiple patients

### Modified Files
- `src/types/medical.ts` - Add `'fhir-export'` to ViewType
- `src/components/medical/Sidebar.tsx` - Add nav item under Tools (near Data Export)
- `src/pages/Index.tsx` - Add route handler
- `src/hooks/useRoleAccess.tsx` - Add permission mapping

---

## Navigation Updates

### New Sidebar Items (Tools section)
| Item | View ID | Icon |
|------|---------|------|
| Clinical Decision Support | `clinical-decision-support` | ShieldAlert |
| Order Sets | `order-sets` | ClipboardList |
| FHIR Export | `fhir-export` | Share2 |

### New Patient Portal Tab
| Tab | Component |
|-----|-----------|
| Feedback | `PatientSatisfactionSurvey` |

---

## New ViewTypes
```
| 'clinical-decision-support'
| 'order-sets'
| 'fhir-export'
```

---

## Technical Details

### Edge Function: clinical-decision-support
- Uses the Lovable AI gateway (no API key needed)
- Accepts patient context (medications, allergies, problems, recent labs)
- Returns structured JSON with alerts categorized by type and severity
- Model: `google/gemini-2.5-flash` for fast responses

### Order Sets JSONB Schema
```json
{
  "orders": [
    { "type": "lab", "name": "HbA1c", "urgency": "routine" },
    { "type": "lab", "name": "Lipid Panel", "urgency": "routine" },
    { "type": "medication", "name": "Metformin", "dosage": "500mg", "frequency": "twice daily" },
    { "type": "referral", "department": "Ophthalmology", "reason": "Annual diabetic eye exam" },
    { "type": "task", "title": "Schedule 3-month follow-up", "priority": "medium" }
  ]
}
```

### FHIR Export
- Reuses existing `exportPatientToFHIR()` and `generateCCDA()` from `src/utils/fhirExport.ts`
- Adds a UI wrapper with patient selection, format picking, and preview

### Patient Satisfaction Survey
- Reuses the existing `patient_feedback` table
- Survey is shown in the patient portal as a new "Feedback" tab
- The existing `PatientFeedbackView` on the provider side already shows analytics

---

## File Summary

### New Files (5)
1. `src/components/portal/PatientSatisfactionSurvey.tsx`
2. `src/components/medical/ClinicalDecisionSupportView.tsx`
3. `supabase/functions/clinical-decision-support/index.ts`
4. `src/components/medical/OrderSetsView.tsx`
5. `src/components/medical/FHIRExportView.tsx`

### Database Migration
- `order_sets` table with RLS policies

### Modified Files (5)
1. `src/types/medical.ts` - Add 3 new ViewType values
2. `src/components/medical/Sidebar.tsx` - Add 3 new nav items
3. `src/pages/Index.tsx` - Add 3 new route handlers
4. `src/hooks/useRoleAccess.tsx` - Add 3 new permission mappings
5. `src/pages/PatientPortal.tsx` - Add Feedback tab

