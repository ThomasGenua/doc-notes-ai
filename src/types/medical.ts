export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: Date;
}

export interface PatientNote {
  id: string;
  patientName: string;
  chiefComplaint: string;
  notes: string;
  createdAt: Date;
  updatedAt: Date;
}

export type ViewType = 'chat' | 'notes' | 'note-detail';
