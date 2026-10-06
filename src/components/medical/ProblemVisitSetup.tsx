import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { supabase } from '@/integrations/supabase/client';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { MAX_PROBLEM_NAME, MAX_VISIT_PROBLEMS, topicLabelsFromNote, validVisitProblems } from '@/lib/problemVisit';
import { VISIT_AGENDAS, selectedAgendaTopics } from '@/lib/visitAgenda';

export function ProblemVisitSetup({ problems, onChange, disabled, patientId }: {
  problems: string[] | null; onChange: (names: string[] | null) => void; disabled: boolean; patientId?: string | null;
}) {
  const ui = useUiTranslation();
  const [name, setName] = useState('');
  const [offered, setOffered] = useState<string[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const names = problems ?? [];
  const applyPicked = () => {
    const next = selectedAgendaTopics(offered, picked).slice(0, MAX_VISIT_PROBLEMS);
    if (validVisitProblems(next)) onChange(next);
  };
  const add = () => { if (validVisitProblems([...names, name])) { onChange([...names, name.trim()]); setName(''); } };
  return <fieldset disabled={disabled} className="space-y-2 rounded-lg border p-3">
    <label className="flex gap-2 items-center text-sm font-medium">
      <input type="checkbox" checked={problems !== null} onChange={e => onChange(e.target.checked ? [] : null)} />
      {ui('Per-problem visit sections')}
    </label>
    {problems !== null && <>
      <p className="text-xs text-muted-foreground">{ui('Add up to five topics before generating. Each gets its own history, assessment, plan and follow-up. Labels are not diagnoses.')}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" disabled={!patientId} onClick={() => void (async () => {
          const { data } = await supabase.from('patient_notes').select('notes').eq('patient_id', patientId).or('signed_at.not.is.null,status.eq.approved').order('created_at', { ascending: false }).limit(1).maybeSingle();
          const labels = topicLabelsFromNote(String((data as { notes?: string } | null)?.notes ?? ''));
          setOffered(labels); setPicked([]);
        })()}>{ui('Use topics from the last note')}</Button>
        {VISIT_AGENDAS.map(agenda => <Button key={agenda.id} type="button" size="sm" variant="outline" onClick={() => { setOffered(agenda.topics); setPicked([]); }}>{agenda.name}</Button>)}
      </div>
      {offered.length > 0 && <div className="space-y-1">
        <p className="text-xs text-muted-foreground">{ui('These are topic labels from an earlier visit, not today’s findings. Nothing from that note is copied.')}</p>
        {offered.map(topic => <label key={topic} className="flex gap-2 text-sm"><input type="checkbox" checked={picked.includes(topic)} onChange={event => setPicked(current => event.target.checked ? [...current, topic] : current.filter(item => item !== topic))} />{topic}</label>)}
        <Button type="button" size="sm" variant="outline" onClick={applyPicked}>{ui('Use selected topics')}</Button>
      </div>}
      <ol className="space-y-1">{names.map((value, index) => <li key={value} className="flex gap-2 items-center text-sm">
        <span className="flex-1">{index + 1}. {value}</span>
        <Button type="button" size="sm" variant="ghost" onClick={() => onChange(names.filter((_, i) => i !== index))}>{ui('Remove')}</Button>
      </li>)}</ol>
      <div className="flex gap-2">
        <Input aria-label={ui('Problem label')} value={name} maxLength={MAX_PROBLEM_NAME} onChange={e => setName(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
        <Button type="button" variant="outline" disabled={disabled || names.length >= MAX_VISIT_PROBLEMS || !validVisitProblems([...names, name])} onClick={add}>{ui('Add problem')}</Button>
      </div>
      {!names.length && <p role="status" className="text-sm">{ui('Add a problem before generating a note.')}</p>}
    </>}
  </fieldset>;
}
