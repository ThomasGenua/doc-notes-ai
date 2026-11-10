import { useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { formatClinicTime } from '@/lib/clinicTime';
import { previousVisitsFrom, PREVIOUS_VISIT_COUNT, type PreviousVisit, type SignedNoteRow } from '@/lib/previousVisits';
import { activeDirectives, type DirectiveRecord } from '@/lib/privacyRules';

export interface PreviousVisitsState {
  visits: PreviousVisit[];
  /**
   * Why there are none to offer, when it is not simply that the patient has no
   * signed note: a consent directive is in force, or whether one is could not
   * be read. Either way the earlier visits stay out.
   */
  withheld: 'directive' | 'unchecked' | null;
}

const NONE: PreviousVisitsState = { visits: [], withheld: null };

/**
 * The patient's last signed visits, for the scribe to offer as background.
 *
 * A consent directive is the patient saying part of their record is not to be
 * shared. Its scope is free text, so nothing here can tell which earlier visit
 * it covers. While one is in force, none of them is offered: the clinician can
 * still read the chart and say what matters aloud.
 */
export function usePreviousVisits(patientId: string | null): PreviousVisitsState {
  const [state, setState] = useState<PreviousVisitsState>(NONE);

  useEffect(() => {
    setState(NONE);
    if (!patientId) return;
    let live = true;
    const load = async (): Promise<PreviousVisitsState> => {
      const directives = await supabase.from('consent_directives').select('effective_on, withdrawn_on').eq('patient_id', patientId);
      if (directives.error) return { visits: [], withheld: 'unchecked' };
      const today = formatClinicTime(new Date(), 'yyyy-MM-dd');
      if (activeDirectives((directives.data ?? []) as DirectiveRecord[], today).length > 0) {
        return { visits: [], withheld: 'directive' };
      }
      const notes = await supabase
        .from('patient_notes')
        .select('created_at, notes, sections')
        .eq('patient_id', patientId)
        .or('signed_at.not.is.null,status.eq.approved')
        .order('created_at', { ascending: false })
        // A few more than are used: a signed note with no assessment or plan is skipped.
        .limit(PREVIOUS_VISIT_COUNT + 3);
      if (notes.error) return NONE;
      return { visits: previousVisitsFrom((notes.data ?? []) as unknown as SignedNoteRow[]), withheld: null };
    };
    // Background is optional. Whatever goes wrong reading it, the note is
    // written without it, and nothing here is allowed to stop a visit.
    void load().then(
      (loaded) => { if (live) setState(loaded); },
      () => { if (live) setState({ visits: [], withheld: 'unchecked' }); },
    );
    return () => { live = false; };
  }, [patientId]);

  return state;
}
