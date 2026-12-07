import { useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { api, type OscarAppointmentSummary } from '@/lib/api/client';
import { supabase } from '@/integrations/supabase/client';
import { formatClinicTime } from '@/lib/clinicTime';
import { Button } from '@/components/ui/button';
import { OscarIntegrationSettings } from '@/components/medical/OscarIntegrationSettings';
import { OscarSchedulePanel } from '@/components/medical/OscarSchedulePanel';
import { OscarNoteSyncCard } from '@/components/medical/OscarNoteSyncCard';

interface Visit {
  id: string;
  patientName: string;
  startsAt: string;
  noteId: string | null;
}

function FilingDesk({ physicianId }: { physicianId: string }) {
  const [date, setDate] = useState(() => formatClinicTime(new Date(), 'yyyy-MM-dd'));
  const [visit, setVisit] = useState<Visit | null>(null);
  const [notes, setNotes] = useState<{id:string; chief_complaint:string|null; created_at:string}[]>([]);
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function open(integration: string, appointment: OscarAppointmentSummary) {
    if (!appointment.selectionToken || busy) return;
    setBusy(true); setError(''); setVisit(null); setSelected(''); setNotes([]);
    try {
      const result = await api.oscar.createConsultation(integration, {appointmentSelectionToken: appointment.selectionToken});
      if (result.error || !result.data) throw Error(result.error?.message ?? 'Consultation could not be opened.');
      const {consultation, localPatient} = result.data;
      if (!consultation.note_id) {
        const response = await supabase.from('patient_notes').select('id,chief_complaint,created_at')
          .eq('patient_id', localPatient.id).eq('physician_id', physicianId).eq('status','approved').order('created_at',{ascending:false});
        if (response.error) throw Error(response.error.message);
        setNotes(response.data ?? []);
      }
      setVisit({id:consultation.id, patientName:localPatient.firstName+' '+localPatient.lastName,
        startsAt:appointment.startsAt, noteId:consultation.note_id});
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not open the selected appointment.'); }
    finally { setBusy(false); }
  }
  async function attach() {
    if (!visit || !selected || busy) return;
    setBusy(true); setError('');
    try {
      const response = await api.oscar.attachNote(visit.id, selected);
      if (!response.data || response.error) throw Error(response.error?.message ?? 'Link could not be confirmed.');
      setVisit({...visit,noteId:response.data.consultation.note_id});
    } catch (e) { setError(e instanceof Error ? e.message : 'The note could not be linked.'); }
    finally { setBusy(false); }
  }
  return <main className="mx-auto max-w-3xl space-y-5 p-5">
    <Link to="/app?view=settings" className="underline">Return to settings</Link>
    <h1 className="text-xl font-semibold">OSCAR filing</h1>
    <OscarIntegrationSettings />
    <fieldset disabled={busy} className="space-y-3">
      <label>Appointment date <input type="date" value={date} onChange={e=>{ setDate(e.target.value); setVisit(null); setError(''); }}/></label>
      {date && <OscarSchedulePanel key={date} date={date} onStartConsultation={open}/>}
      {visit && <section className="rounded border p-3 space-y-3">
        <h2>{visit.patientName} · {visit.startsAt}</h2>
        {visit.noteId ? <OscarNoteSyncCard key={visit.noteId} noteId={visit.noteId}/> : notes.length ?
          <><label>Signed note for this appointment <select value={selected} onChange={e=>setSelected(e.target.value)}>
            <option value="">Select a signed note</option>
            {notes.map(note=><option key={note.id} value={note.id}>{note.chief_complaint || 'Clinical note'} · {formatClinicTime(new Date(note.created_at),'yyyy-MM-dd HH:mm')}</option>)}
          </select></label>
          <Button disabled={!selected} onClick={()=>void attach()}>Link selected note to this appointment</Button></> :
          <p>Sign the visit note in this patient’s GPTDoc chart, then reopen this appointment.</p>}
      </section>}
    </fieldset>
    {error && <p role="alert">{error}</p>}
  </main>;
}

export default function OscarFiling() {
  const {user,loading} = useAuth();
  if (loading) return <p role="status">Loading account…</p>;
  return user ? <FilingDesk key={user.id} physicianId={user.id}/> : <Navigate to="/auth" replace/>;
}
