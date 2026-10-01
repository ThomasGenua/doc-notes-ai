import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { MAX_PROBLEM_NAME, MAX_VISIT_PROBLEMS, validVisitProblems } from '@/lib/problemVisit';

export function ProblemVisitSetup({ problems, onChange, disabled }: {
  problems: string[] | null; onChange: (names: string[] | null) => void; disabled: boolean;
}) {
  const ui = useUiTranslation();
  const [name, setName] = useState('');
  const names = problems ?? [];
  const add = () => { if (validVisitProblems([...names, name])) { onChange([...names, name.trim()]); setName(''); } };
  return <fieldset disabled={disabled} className="space-y-2 rounded-lg border p-3">
    <label className="flex gap-2 items-center text-sm font-medium">
      <input type="checkbox" checked={problems !== null} onChange={e => onChange(e.target.checked ? [] : null)} />
      {ui('Per-problem visit sections')}
    </label>
    {problems !== null && <>
      <p className="text-xs text-muted-foreground">{ui('Add up to five topics before generating. Each gets its own history, assessment, plan and follow-up. Labels are not diagnoses.')}</p>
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
