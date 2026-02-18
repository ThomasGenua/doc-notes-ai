

# Plan: Add Five New Features

## Overview
Adding all five requested features to the EHR system:
1. **Pediatric Growth Charts** - CDC/WHO growth curve visualization
2. **Patient Check-In Kiosk** - Self-service check-in mode
3. **Provider Productivity Dashboard** - RVU tracking and productivity metrics
4. **Inventory Management** - Vaccine/supply tracking
5. **Custom Form Builder** - Drag-and-drop form creation

---

## 1. Pediatric Growth Charts

Interactive growth charts plotting patient measurements against CDC/WHO percentile curves for weight-for-age, height-for-age, BMI-for-age, and head circumference.

### New Files
- `src/components/medical/PediatricGrowthChartsView.tsx` - Main view with:
  - Patient selector (filters to pediatric patients under 18)
  - Chart type selector (weight, height, BMI, head circumference)
  - Gender toggle (boy/girl curves)
  - Recharts `LineChart` plotting patient data points against CDC percentile reference curves (3rd, 10th, 25th, 50th, 75th, 90th, 97th)
  - Table of historical measurements
  - Print/export capability

### Data Source
- Pulls from existing `vitals` table (weight, height) and `patients` table (date_of_birth, gender)
- CDC percentile data will be embedded as static reference arrays in the component (no external API needed)

### Modified Files
- `src/types/medical.ts` - Add `'growth-charts'` to ViewType
- `src/components/medical/Sidebar.tsx` - Add nav item under main nav (near Vitals)
- `src/pages/Index.tsx` - Add route handler
- `src/hooks/useRoleAccess.tsx` - Add permission mapping: `'growth-charts': ['view_vitals']`

---

## 2. Patient Check-In Kiosk

A simplified, large-button UI for patients to self-check-in at the front desk. Launches in a dedicated full-screen mode.

### New Files
- `src/components/medical/CheckInKioskView.tsx` - Kiosk interface with:
  - Large search/lookup by name or DOB
  - Today's appointment list for the matched patient
  - One-tap check-in button that updates `appointments.check_in_status`
  - Optional: update demographics, confirm allergies, sign consent
  - Auto-reset after 30 seconds of inactivity
  - Full-screen toggle button
  - Large, touch-friendly UI elements

### Modified Files
- `src/types/medical.ts` - Add `'check-in-kiosk'` to ViewType
- `src/components/medical/Sidebar.tsx` - Add nav item under Tools
- `src/pages/Index.tsx` - Add route handler
- `src/hooks/useRoleAccess.tsx` - Add permission mapping: `'check-in-kiosk': ['view_appointments']`

---

## 3. Provider Productivity Dashboard

Analytics view showing provider performance metrics including RVU (Relative Value Unit) tracking, patient volume, visit duration analysis, and revenue per provider.

### Database Changes
```sql
CREATE TABLE public.provider_productivity (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL,
  visit_date DATE NOT NULL,
  patient_id UUID,
  patient_name TEXT,
  appointment_id UUID,
  cpt_code TEXT,
  rvu_work NUMERIC DEFAULT 0,
  rvu_practice NUMERIC DEFAULT 0,
  rvu_malpractice NUMERIC DEFAULT 0,
  rvu_total NUMERIC DEFAULT 0,
  visit_duration_minutes INTEGER,
  charge_amount NUMERIC DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.provider_productivity ENABLE ROW LEVEL SECURITY;
-- RLS: physicians can manage their own productivity data
```

### New Files
- `src/components/medical/ProviderProductivityView.tsx` - Dashboard with:
  - Date range picker
  - KPI cards: total RVUs, patients seen, avg visit duration, revenue estimate
  - Daily RVU trend chart (Recharts BarChart)
  - CPT code distribution pie chart
  - Productivity by day-of-week heatmap
  - Comparison to targets/benchmarks
  - Export to CSV

### Modified Files
- `src/types/medical.ts` - Add `'provider-productivity'` to ViewType
- `src/components/medical/Sidebar.tsx` - Add nav item under Tools
- `src/pages/Index.tsx` - Add route handler
- `src/hooks/useRoleAccess.tsx` - Add permission mapping: `'provider-productivity': ['view_analytics']`

---

## 4. Inventory Management

Track vaccines, medical supplies, and equipment with stock levels, expiration dates, and reorder alerts.

### Database Changes
```sql
CREATE TABLE public.inventory_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL,
  item_name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'supply',  -- 'vaccine', 'supply', 'equipment', 'medication'
  sku TEXT,
  current_quantity INTEGER NOT NULL DEFAULT 0,
  reorder_level INTEGER DEFAULT 10,
  unit TEXT DEFAULT 'each',
  lot_number TEXT,
  expiration_date DATE,
  supplier TEXT,
  cost_per_unit NUMERIC,
  location TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.inventory_items ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.inventory_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL,
  item_id UUID REFERENCES public.inventory_items(id) ON DELETE CASCADE,
  transaction_type TEXT NOT NULL DEFAULT 'usage',  -- 'received', 'usage', 'adjustment', 'expired', 'returned'
  quantity INTEGER NOT NULL,
  patient_id UUID,
  patient_name TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.inventory_transactions ENABLE ROW LEVEL SECURITY;
```

### New Files
- `src/components/medical/InventoryManagementView.tsx` - Full inventory UI with:
  - Dashboard: low stock alerts, expiring soon items, total value
  - Item list with search, filter by category
  - Add/edit item dialog
  - Record usage (link to patient if applicable)
  - Transaction history log
  - Reorder report generation

### Modified Files
- `src/types/medical.ts` - Add `'inventory'` to ViewType
- `src/components/medical/Sidebar.tsx` - Add nav item under Tools
- `src/pages/Index.tsx` - Add route handler
- `src/hooks/useRoleAccess.tsx` - Add permission mapping: `'inventory': ['manage_practice']`

---

## 5. Custom Form Builder

A drag-and-drop interface for building custom clinical forms (intake, screening, assessments) without coding.

### Database Changes
```sql
CREATE TABLE public.custom_forms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL,
  form_name TEXT NOT NULL,
  description TEXT,
  category TEXT DEFAULT 'general',  -- 'intake', 'screening', 'assessment', 'general'
  fields JSONB NOT NULL DEFAULT '[]',  -- Array of field definitions
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.custom_forms ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.custom_form_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL,
  form_id UUID REFERENCES public.custom_forms(id) ON DELETE CASCADE,
  patient_id UUID,
  patient_name TEXT,
  responses JSONB NOT NULL DEFAULT '{}',
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.custom_form_submissions ENABLE ROW LEVEL SECURITY;
```

### New Files
- `src/components/medical/FormBuilderView.tsx` - Form builder with:
  - Form list (create, edit, duplicate, delete)
  - Builder mode:
    - Drag-and-drop field palette (text, number, date, select, checkbox, radio, textarea, section header, signature)
    - Field configuration panel (label, required, placeholder, options for select/radio)
    - Reorder fields by dragging
    - Live preview panel
  - Submissions view: list of completed forms per patient
  - Fill mode: render a form for a patient and save responses

### Modified Files
- `src/types/medical.ts` - Add `'form-builder'` to ViewType
- `src/components/medical/Sidebar.tsx` - Add nav item under Tools
- `src/pages/Index.tsx` - Add route handler
- `src/hooks/useRoleAccess.tsx` - Add permission mapping: `'form-builder': ['manage_templates']`

---

## Navigation Updates

### New Sidebar Items

**Main Nav** (near Vitals/Immunizations):
| Item | View ID | Icon |
|------|---------|------|
| Growth Charts | `growth-charts` | TrendingUp |

**Tools section**:
| Item | View ID | Icon |
|------|---------|------|
| Check-In Kiosk | `check-in-kiosk` | Monitor |
| Productivity | `provider-productivity` | BarChart3 |
| Inventory | `inventory` | Package |
| Form Builder | `form-builder` | PenTool |

---

## New ViewTypes
```typescript
| 'growth-charts'
| 'check-in-kiosk'
| 'provider-productivity'
| 'inventory'
| 'form-builder'
```

---

## Technical Notes

- **Growth Charts**: CDC reference data (LMS parameters) will be hardcoded as static arrays for the 0-20 age range. No external API needed. Charts use Recharts with percentile bands rendered as semi-transparent area fills.
- **Kiosk Mode**: Uses the existing `check_in_status` column on `appointments`. The kiosk auto-resets to the search screen after inactivity. No new database tables needed.
- **Productivity**: RVU values are based on standard CMS RVU tables embedded as a lookup. The component can also calculate metrics from existing `appointments` and `superbills` tables.
- **Inventory**: Simple CRUD with transaction logging. No external integrations -- just local tracking with alerts.
- **Form Builder**: Uses JSONB `fields` column for schema-less field definitions. The drag-and-drop is implemented with native HTML5 drag events (no additional library needed). Field types support validation rules stored in the JSON.

## File Summary

### New Files (5)
1. `src/components/medical/PediatricGrowthChartsView.tsx`
2. `src/components/medical/CheckInKioskView.tsx`
3. `src/components/medical/ProviderProductivityView.tsx`
4. `src/components/medical/InventoryManagementView.tsx`
5. `src/components/medical/FormBuilderView.tsx`

### Database Migration
- `provider_productivity` table with RLS
- `inventory_items` table with RLS
- `inventory_transactions` table with RLS
- `custom_forms` table with RLS
- `custom_form_submissions` table with RLS

### Modified Files (4)
1. `src/types/medical.ts` - Add 5 new ViewType values
2. `src/components/medical/Sidebar.tsx` - Add 5 new nav items
3. `src/pages/Index.tsx` - Add 5 new route handlers
4. `src/hooks/useRoleAccess.tsx` - Add 5 new permission mappings

