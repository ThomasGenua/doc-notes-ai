-- patients.photo_url, which the application has been writing to a column that
-- does not exist.
--
-- Found by the first end-to-end test that created a patient through the UI
-- (issue #18). PatientDetailView.handleSave() builds its payload with
--
--     photo_url: formData.photoUrl || null,
--
-- and public.patients has no such column, so the insert fails:
--
--     column "photo_url" of relation "patients" does not exist   → HTTP 500
--
-- The same payload is used for the update branch, so **creating and editing a
-- patient were both broken** — the two most basic writes in an EHR. The screen
-- catches the error and shows "Failed to create patient", which reads like a
-- transient problem rather than a permanent one, and the row never appears.
--
-- No migration ever added the column. src/components/medical/PatientPhotoUpload.tsx
-- is a complete feature built around it — upload, clear, signed-URL resolution,
-- a documented distinction between legacy full URLs and storage keys — and it
-- has never had anywhere to store its result.
--
-- Nothing typed-checked this: the generated types in
-- src/integrations/platform/types.ts do not list photo_url either, but the
-- payload object is built inline and passed to .insert(), which the API shim
-- types loosely enough that an extra key is not an error. Every unit test
-- passed, both typechecks passed, and the feature had never worked.
--
-- Holds a STORAGE KEY (`<physicianId>/<uuid>.<ext>`), not a URL. Objects in the
-- patient-documents bucket are private and reached through a short-lived signed
-- URL, so there is no durable URL to keep — the column is named photo_url for
-- continuity with the frontend and with rows written before the move off
-- previous hosted database platform, which do hold full public URLs. PatientPhotoUpload tells the two
-- apart and passes legacy URLs through untouched.

ALTER TABLE public.patients ADD COLUMN IF NOT EXISTS photo_url text;

COMMENT ON COLUMN public.patients.photo_url IS
  'Storage key for the patient photo (<physicianId>/<uuid>.<ext>) in the patient-documents bucket. Rows predating the move off previous hosted database platform may hold a full public URL instead; src/components/medical/PatientPhotoUpload.tsx handles both.';

-- No separate GRANT or policy: the column belongs to public.patients, which is
-- already granted to authenticated/service_role and covered by its own RLS
-- policies and the audit trigger. A photo of a patient is as identifying as the
-- chart it hangs on, and it inherits exactly the same protection.
