import { api } from '@/lib/api/client';
import { extractSoapNote } from '@/lib/scribe';
import { shortComplaint } from '../../server/src/ai/chief-complaint';

export async function structureWrittenNote(note: string, patientId: string | null, source?: 'written-note' | 'image/upload') {
  const { data, error } = await api.functions.invoke('regenerate-soap-from-transcript', {
    body: { note, patientId, ...(source && { source, aiConsent: true }) },
  });
  if (error) throw new Error(error.message);
  const draft = extractSoapNote(data);
  if (!draft) throw new Error('No structured note was returned. Please try again.');
  return { soap: draft, chiefComplaint: shortComplaint(data?.chiefComplaint) };
}
