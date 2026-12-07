import { supabase } from '@/integrations/supabase/client';
import { extractSoapNote } from './scribe';
import { noteStyleRequestFields, type NoteStyle } from './noteStyle';
import type { TemplateSection } from './noteTemplate';

// The endpoint uses a fixed server-owned fictional transcript.
export async function generateStylePreview(style: NoteStyle, sections: readonly TemplateSection[], noteLanguage: string | null) {
  const { data, error } = await supabase.functions.invoke('note-style-preview', {
    body: { sections: sections.map(({heading,instruction}) => ({heading,instruction})), noteLanguage, ...noteStyleRequestFields(style) },
  });
  if (error) throw error;
  const text = extractSoapNote(data);
  if (!text) throw Error('The service returned nothing to show.');
  return text;
}
