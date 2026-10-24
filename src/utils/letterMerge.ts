import type { Patient } from "@/types/medical";

/**
 * Merge {{token}} placeholders against a patient + extras.
 * Supported tokens: patient.firstName, patient.lastName, patient.fullName,
 * patient.dob, patient.age, patient.phone, patient.email, patient.address,
 * date.today, date.todayLong, practice.name, plus anything in `extras`.
 */
export function mergeLetter(
  template: string,
  patient: Patient | null,
  extras: Record<string, string> = {}
): string {
  const now = new Date();
  const age = patient?.dateOfBirth
    ? Math.floor(
        (now.getTime() - new Date(patient.dateOfBirth).getTime()) /
          (365.25 * 24 * 3600 * 1000)
      )
    : "";

  const tokens: Record<string, string> = {
    "patient.firstName": patient?.firstName ?? "",
    "patient.lastName": patient?.lastName ?? "",
    "patient.fullName": patient
      ? `${patient.firstName} ${patient.lastName}`.trim()
      : "",
    "patient.dob": patient?.dateOfBirth
      ? new Date(patient.dateOfBirth).toLocaleDateString()
      : "",
    "patient.age": String(age),
    "patient.phone": patient?.phone ?? "",
    "patient.email": patient?.email ?? "",
    "patient.address": patient?.address ?? "",
    "date.today": now.toLocaleDateString(),
    "date.todayLong": now.toLocaleDateString(undefined, {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
    }),
    ...extras,
  };

  return template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (m, key) =>
    key in tokens ? tokens[key] : m
  );
}

/**
 * Preview a template without turning a missing value into a blank that looks filled in.
 * Unknown or empty tokens stay visible. Nothing here supplies a normal finding.
 */
export function previewTemplateInsertion(
  template: string,
  patient: Patient | null,
  extras: Record<string, string> = {},
): { text: string; missing: string[] } {
  const missing: string[] = [];
  const text = template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (match, key: string) => {
    const filled = mergeLetter(`{{${key}}}`, patient, extras);
    if (!filled || filled === `{{${key}}}`) { missing.push(key); return match; }
    return filled;
  });
  return { text, missing: [...new Set(missing)] };
}

export const AVAILABLE_TOKENS = [
  "patient.firstName",
  "patient.lastName",
  "patient.fullName",
  "patient.dob",
  "patient.age",
  "patient.phone",
  "patient.email",
  "patient.address",
  "date.today",
  "date.todayLong",
  "practice.name",
];

// Templates themselves live in public.letter_templates now — see
// src/lib/letterTemplates.ts, which also owns the LetterTemplate type and the
// one-time import of what this file used to keep in localStorage.
//
// This module is left with the merge alone, which is what it was named for:
// substitution against a patient chosen on the screen, producing text that is
// handed to the clinician and never written back to storage.
