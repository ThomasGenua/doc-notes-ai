import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { intakeLabels, useWorkflowClient, type IntakeKey } from '@/lib/connectedWorkflows';
interface Context { intakeId: string; appointmentId: string; submittedAt: string; language: string; attribution: string; answers: Partial<Record<IntakeKey, string>> }
export function NoteIntakeContext({ patientId, noteId }: { patientId: string; noteId: string }) {
  const client = useWorkflowClient(`${patientId}:${noteId}`), [data, setData] = useState<{ context: Context | null } | null>(null);
  return <details className="rounded border p-3"><summary className="cursor-pointer font-medium">Pre-visit patient report attached to this note</summary>
    <Button className="my-3" variant="outline" disabled={client.busy} onClick={async () => { const result = await client.run<{ context: Context | null }>('intake/note-context', { patientId, noteId }); if (result) setData(result); }}>Load original intake context</Button>
    {client.error && <p role="alert">{client.error}</p>}{data && !data.context && <p>No pre-visit intake context was attached to this note.</p>}
    {data?.context && <div className="space-y-2"><p>{data.context.attribution}</p><p>Submitted {new Date(data.context.submittedAt).toLocaleString()} · {data.context.language}</p>
      {Object.entries(data.context.answers).map(([key, value]) => <div key={key}><h4 className="font-medium">{intakeLabels[key as IntakeKey]}</h4><p className="whitespace-pre-wrap">{value}</p></div>)}
      <p className="text-sm">This report is not part of the encounter recording. Compare it separately when reviewing the note.</p>
    </div>}
  </details>;
}
