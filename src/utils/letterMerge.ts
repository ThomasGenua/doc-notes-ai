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

export interface LetterTemplate {
  id: string;
  name: string;
  subject: string;
  body: string;
  createdAt: string;
  updatedAt: string;
}

const STORAGE_KEY = "letter_templates_v1";

export function loadLetterTemplates(): LetterTemplate[] {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
  } catch {
    return [];
  }
}

export function saveLetterTemplates(t: LetterTemplate[]) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(t));
}
