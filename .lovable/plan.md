

# Plan: Add Chronic Disease Flowsheets, Automated AVS, Population Health Dashboard, Demographics Analytics, Credentialing Tracker, Multi-Location Support, Batch Printing, HL7 Lab Interface, and CCD Import

## Overview

Adding 9 new feature modules to the EHR system:

1. **Chronic Disease Flowsheets** - Condition-specific tracking grids for Diabetes, HTN, Asthma
2. **Automated After-Visit Summary (AVS)** - Auto-generate and deliver visit summaries
3. **Population Health Dashboard** - Panel-level risk distribution and care gap analytics
4. **Demographics Analytics** - Patient population demographics breakdown
5. **Provider Credentialing Tracker** - License, DEA, CME expiration tracking
6. **Multi-Location Support** - Manage multiple practice locations
7. **Batch Document Printing** - Bulk print superbills, statements, letters
8. **HL7 Lab Interface Simulation** - Simulated inbound lab result feeds
9. **CCD/C-CDA Import** - Import patient records from other EHR systems

---

## 1. Chronic Disease Flowsheets

Condition-specific tracking grids showing key metrics over time (e.g., HbA1c trend for Diabetes, BP log for Hypertension, peak flow for Asthma).

### Database Changes
```sql
CREATE TABLE public.disease_flowsheets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL,
  patient_id UUID,
  patient_name TEXT NOT NULL,
  condition_type TEXT NOT NULL DEFAULT 'diabetes',
  recorded_date DATE NOT NULL DEFAULT CURRENT_DATE,
  metrics JSONB NOT NULL DEFAULT '{}',
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- RLS: physician_id = auth.uid() for all CRUD
```

The `metrics` JSONB stores condition-specific values:
- Diabetes: `{ "hba1c": 7.2, "fasting_glucose": 130, "ldl": 100, "blood_pressure": "130/80", "foot_exam": true, "eye_exam_date": "2025-06-01" }`
- HTN: `{ "systolic": 140, "diastolic": 90, "heart_rate": 72, "medication_adherence": "good" }`
- Asthma: `{ "peak_flow": 450, "fev1": 85, "symptom_days": 3, "rescue_inhaler_uses": 2, "control_level": "well-controlled" }`

### New Files
- `src/components/medical/DiseaseFlowsheetsView.tsx` - Tabular flowsheet with:
  - Condition selector (Diabetes, HTN, Asthma, custom)
  - Patient selector
  - Grid showing metrics over time (columns = dates, rows = metrics)
  - Add new entry form
  - Trend sparklines per metric
  - Color-coded out-of-range values

---

## 2. Automated After-Visit Summary (AVS)

Auto-generate visit summaries from the note, prescriptions, and orders, with option to deliver to patient portal.

### New Files
- `src/components/medical/AutoAVSView.tsx` - AVS management:
  - Select a completed note to generate AVS from
  - Auto-populates: diagnoses, medications prescribed, lab orders, follow-up instructions, patient education links
  - Edit/customize before sending
  - Deliver to patient portal messages or print
  - History of generated AVS documents
  - Uses existing `PrintableAVS` component for rendering

No new database tables -- uses existing `notes`, `prescriptions`, `appointments` data and the `portal_messages` pattern.

---

## 3. Population Health Dashboard

Panel-level analytics showing risk distribution, care gaps, and quality metrics across the entire patient population.

### New Files
- `src/components/medical/PopulationHealthView.tsx` - Dashboard with:
  - Total panel size and active patient count
  - Risk stratification distribution (pie chart: low/medium/high/critical)
  - Care gap summary (% patients overdue for screenings, immunizations, follow-ups)
  - Chronic condition prevalence (bar chart)
  - Age/gender distribution
  - Top uncontrolled conditions
  - Aggregates from existing tables: `patients`, `patient_problems`, `appointments`, `lab_results`, `vitals`, `risk_scores`

No new database tables needed.

---

## 4. Demographics Analytics

Detailed breakdown of patient population demographics for reporting and compliance.

### New Files
- `src/components/medical/DemographicsAnalyticsView.tsx` - Analytics with:
  - Age distribution histogram
  - Gender breakdown pie chart
  - Geographic distribution (by address/zip)
  - Language preference breakdown
  - Insurance type distribution
  - New patient trends over time
  - Aggregates from `patients` and `patient_insurance` tables

No new database tables needed.

---

## 5. Provider Credentialing Tracker

Track provider licenses, DEA registrations, board certifications, and CME credits with expiration alerts.

### Database Changes
```sql
CREATE TABLE public.provider_credentials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL,
  credential_type TEXT NOT NULL,
  credential_name TEXT NOT NULL,
  issuing_body TEXT,
  credential_number TEXT,
  issue_date DATE,
  expiration_date DATE,
  status TEXT DEFAULT 'active',
  reminder_days INTEGER DEFAULT 90,
  document_url TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- RLS: physician_id = auth.uid() for all CRUD
```

### New Files
- `src/components/medical/CredentialingTrackerView.tsx` - Credential management:
  - List of credentials with expiration status (active, expiring soon, expired)
  - Add/edit credential form
  - Types: medical license, DEA, board certification, CME, malpractice insurance, NPI
  - Dashboard showing upcoming expirations
  - Color-coded alerts (green = valid, yellow = expiring within reminder period, red = expired)
  - CME credit tracking with hours logged

---

## 6. Multi-Location Support

Manage multiple practice locations with address, hours, and provider assignments.

### Database Changes
```sql
CREATE TABLE public.practice_locations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL,
  location_name TEXT NOT NULL,
  address TEXT,
  city TEXT,
  state TEXT,
  zip_code TEXT,
  phone TEXT,
  fax TEXT,
  is_primary BOOLEAN DEFAULT false,
  is_active BOOLEAN DEFAULT true,
  operating_hours JSONB DEFAULT '{}',
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- RLS: physician_id = auth.uid() for all CRUD
```

### New Files
- `src/components/medical/MultiLocationView.tsx` - Location management:
  - List of practice locations with address and status
  - Add/edit location form with address fields, phone, fax
  - Operating hours editor (per day of week)
  - Set primary location
  - Activate/deactivate locations

---

## 7. Batch Document Printing

Bulk print or export multiple documents at once (superbills, statements, letters, lab results).

### New Files
- `src/components/medical/BatchPrintView.tsx` - Batch printing:
  - Document type selector (superbills, patient statements, referral letters, lab results, prescriptions)
  - Date range filter
  - Patient filter
  - Select all / individual checkboxes
  - Preview before printing
  - Print all selected or export as combined PDF
  - Uses existing print utilities (`printUtils.ts`, `pdfGenerator.ts`)

No new database tables needed.

---

## 8. HL7 Lab Interface Simulation

Simulated inbound lab feed that parses HL7 v2 ORU messages and creates lab results in the system.

### New Files
- `src/components/medical/HL7LabInterfaceView.tsx` - Lab interface with:
  - HL7 message viewer/editor (paste or upload HL7 v2 ORU^R01 messages)
  - Parse and display structured results
  - Map to existing patients by name/DOB
  - Review and approve before importing into `lab_results` table
  - Message history log
  - Sample HL7 messages for testing
- `src/utils/hl7Parser.ts` - HL7 v2 message parser:
  - Parse MSH, PID, OBR, OBX segments
  - Extract patient demographics, test names, values, units, reference ranges, abnormal flags
  - Map to internal lab result format

No new database tables -- imports into existing `lab_results`.

---

## 9. CCD/C-CDA Import

Import patient records from other EHR systems via C-CDA XML documents.

### New Files
- `src/components/medical/CCDAImportView.tsx` - Import interface:
  - Upload or paste C-CDA XML
  - Parse and display structured patient data (demographics, problems, medications, allergies, immunizations, labs)
  - Review each section before importing
  - Map to existing patient or create new
  - Conflict resolution (duplicate medication, etc.)
  - Import history log
- `src/utils/ccdaImporter.ts` - C-CDA XML parser:
  - Parse ClinicalDocument sections
  - Extract patient demographics, problem list, medication list, allergy list, immunizations, lab results
  - Map to internal data types

No new database tables -- imports into existing tables (`patients`, `patient_problems`, `prescriptions`, `immunizations`, `lab_results`).

---

## Navigation Updates

### New Sidebar Items (Tools section)
| Item | View ID | Icon |
|------|---------|------|
| Disease Flowsheets | `disease-flowsheets` | Activity |
| Auto AVS | `auto-avs` | FileText |
| Population Health | `population-health` | Users |
| Demographics | `demographics-analytics` | BarChart3 |
| Credentialing | `credentialing` | Shield |
| Locations | `multi-location` | Building2 |
| Batch Print | `batch-print` | FileText |
| HL7 Lab Feed | `hl7-lab-interface` | FlaskConical |
| CCD Import | `ccda-import` | Share2 |

---

## New ViewTypes
```typescript
| 'disease-flowsheets'
| 'auto-avs'
| 'population-health'
| 'demographics-analytics'
| 'credentialing'
| 'multi-location'
| 'batch-print'
| 'hl7-lab-interface'
| 'ccda-import'
```

---

## Permission Mappings
```
disease-flowsheets: ['view_patients']
auto-avs: ['view_notes']
population-health: ['view_analytics']
demographics-analytics: ['view_analytics']
credentialing: ['manage_practice']
multi-location: ['manage_practice']
batch-print: ['view_reports']
hl7-lab-interface: ['view_labs']
ccda-import: ['view_patients']
```

---

## Database Migration Summary

New tables (3):
1. `disease_flowsheets` - Condition-specific metric tracking with JSONB metrics
2. `provider_credentials` - License/DEA/CME tracking with expiration dates
3. `practice_locations` - Multi-location management with operating hours

All tables get RLS policies scoped to `physician_id = auth.uid()`.

---

## File Summary

### New Files (11)
1. `src/components/medical/DiseaseFlowsheetsView.tsx`
2. `src/components/medical/AutoAVSView.tsx`
3. `src/components/medical/PopulationHealthView.tsx`
4. `src/components/medical/DemographicsAnalyticsView.tsx`
5. `src/components/medical/CredentialingTrackerView.tsx`
6. `src/components/medical/MultiLocationView.tsx`
7. `src/components/medical/BatchPrintView.tsx`
8. `src/components/medical/HL7LabInterfaceView.tsx`
9. `src/utils/hl7Parser.ts`
10. `src/components/medical/CCDAImportView.tsx`
11. `src/utils/ccdaImporter.ts`

### Modified Files (4)
1. `src/types/medical.ts` - Add 9 new ViewType values
2. `src/components/medical/Sidebar.tsx` - Add 9 new nav items
3. `src/pages/Index.tsx` - Add 9 new route handlers + imports
4. `src/hooks/useRoleAccess.tsx` - Add 9 new permission mappings

