export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: Date;
}

export interface PatientNote {
  id: string;
  patientId?: string;
  patientName: string;
  chiefComplaint: string;
  notes: string;
  diagnosis?: string;
  treatmentPlan?: string;
  followUpDate?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface Patient {
  id: string;
  firstName: string;
  lastName: string;
  dateOfBirth?: Date;
  gender?: string;
  phone?: string;
  email?: string;
  address?: string;
  allergies: string[];
  medicalHistory: string[];
  currentMedications: string[];
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface Prescription {
  id: string;
  patientId?: string;
  patientName: string;
  medicationName: string;
  dosage: string;
  frequency: string;
  duration?: string;
  quantity?: number;
  refills: number;
  instructions?: string;
  warnings: string[];
  createdAt: Date;
}

export type ViewType = 'chat' | 'notes' | 'note-detail' | 'patients' | 'patient-detail' | 'prescriptions' | 'prescription-form';
