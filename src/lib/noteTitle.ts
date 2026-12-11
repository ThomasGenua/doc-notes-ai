import { SOAP_SECTIONS, splitByHeadings } from '@/lib/noteTemplate';
import { shortComplaint } from '../../server/src/ai/chief-complaint';

export function noteDisplayTitle(complaint?: string | null): string {
  const title = complaint?.trim();
  return title && !/^not specified[.]?$/i.test(title) ? title : 'SOAP Note';
}

export function writtenSubject(text: string, source?: string): string {
  if (source === undefined) return text;
  const { sections, preamble } = splitByHeadings(text, SOAP_SECTIONS.map(section => section.heading));
  return sections.Subjective || preamble || source;
}

export function complaintFromText(text: string): string | undefined {
  const firstLine = text.trim().split('\n', 1)[0];
  const concern = firstLine.replace(/^(?:(?:a|an|the)\s+)?(?:\d{1,3}[- ]?(?:years?[- ]old|y\/?o)\s+)?(?:male|female|man|woman|patient)\s+(?:presents?(?:\s+with|\s+for)|reports?|complains?\s+of)\s+/i, '');
  const firstClause = concern.split(/[;]|(?<=[.!?])\s|,(?=\s)/, 1)[0];
  return shortComplaint(firstClause);
}

export function writtenNoteTitle(text: string, source?: string, generated?: { subject: string; chiefComplaint?: string } | null): string | undefined {
  const subject = writtenSubject(text, source);
  if (generated?.chiefComplaint && generated.subject === subject) return generated.chiefComplaint;
  return complaintFromText(subject) || complaintFromText(source ?? '');
}
