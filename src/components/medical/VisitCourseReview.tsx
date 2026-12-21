import { useState } from 'react';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { courseEntries, prescriptionChanges, type VisitCourse } from '@/lib/visitCourse';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export function VisitCourseReview({ patientId }: { patientId: string }) {
  const ui = useUiTranslation();
  const client = useWorkflowClient(patientId);
  const [course, setCourse] = useState<VisitCourse | null>(null);
  const [term, setTerm] = useState('');
  const [showAll, setShowAll] = useState(false);
  const entries = course ? courseEntries(course.visits, term) : [];
  const changes = course ? prescriptionChanges(course.prescriptions) : [];
  async function load() {
    setCourse(null);
    setTerm('');
    setShowAll(false);
    setCourse(await client.run<VisitCourse>('continuity/course', { patientId }));
  }
  return (
    <div className="min-w-0 space-y-2 text-sm">
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" disabled={client.busy} onClick={load}>
          {client.busy ? ui('Loading…') : ui('Compare recent visits')}
        </Button>
        {course && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              setCourse(null);
              setTerm('');
            }}
          >
            {ui('Close')}
          </Button>
        )}
      </div>
      {client.error && <p role="alert">{ui('Prior signed visit could not be loaded for visit context.')}</p>}
      {course && (
        <section className="min-w-0 space-y-3 rounded-lg border bg-background p-3 break-words">
          <p className="font-medium">
            {ui('Up to five signed notes with addenda. Missing text does not mean a problem resolved.')}
          </p>
          {course.partial && (
            <p role="status" className="text-muted-foreground">
              {ui('Partial history. Check the chart.')}
            </p>
          )}
          <details open={course.pending.length > 0}>
            <summary className="cursor-pointer font-medium">
              {ui('Open follow-up')} ({course.pending.length})
            </summary>
            {course.pending.map((item) => (
              <p key={item.kind + item.id} className="border-t py-1" translate="no">
                {item.due ?? '—'} · {item.label}
              </p>
            ))}
          </details>
          <details>
            <summary className="cursor-pointer font-medium">
              {ui('Prescription changes')} ({changes.length})
            </summary>
            {changes.map(({ earlier, newer }) => (
              <div className="border-t py-2" key={newer.id} translate="no">
                <strong>{newer.name}</strong>
                {[earlier, newer].map((p) => (
                  <p key={p.id}>
                    {p.at.slice(0, 10)} · {[p.dosage, p.frequency, p.status].filter(Boolean).join(' · ')}
                  </p>
                ))}
              </div>
            ))}
            <details>
              <summary>
                {ui('Prescriptions')} ({course.prescriptions.length})
              </summary>
              {course.prescriptions.map((p) => (
                <p key={p.id} translate="no">
                  {p.at.slice(0, 10)} ·{' '}
                  {[p.name, p.dosage, p.frequency, p.status].filter(Boolean).join(' · ')}
                </p>
              ))}
            </details>
          </details>
          {entries.length ? (
            <>
              <label className="block">
                {ui('Find a symptom or phrase across visits')}
                <Input
                  type="search"
                  value={term}
                  maxLength={120}
                  autoComplete="off"
                  onChange={(e) => setTerm(e.target.value)}
                />
              </label>
              <label className="block">
                <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />{' '}
                {ui('Show unchanged passages')}
              </label>
              <div className="max-h-96 space-y-3 overflow-auto" tabIndex={0}>
                {entries.map((v, i) => (
                  <article key={v.id} className="space-y-1 border-l-2 border-primary/40 pl-3">
                    <h4 className="font-medium" translate="no">
                      {v.at.slice(0, 10)} · {v.label} ({v.matches.length})
                    </h4>
                    {showAll || i === entries.length - 1 ? (
                      v.matches.map((line, k) => (
                        <p key={k} translate="no">
                          {line}
                        </p>
                      ))
                    ) : (
                      <>
                        {v.added.length > 0 && <strong className="text-xs">{ui('New wording')}</strong>}
                        {v.added.map((line, k) => (
                          <p key={k} translate="no">
                            {line}
                          </p>
                        ))}
                        {v.absent.length > 0 && (
                          <details>
                            <summary className="cursor-pointer text-xs">
                              {ui('Only in the preceding note')} ({v.absent.length})
                            </summary>
                            {v.absent.map((line, k) => (
                              <p key={k} translate="no">
                                {line}
                              </p>
                            ))}
                          </details>
                        )}
                      </>
                    )}
                    <details>
                      <summary className="cursor-pointer text-xs underline">{ui('View full note')}</summary>
                      <p className="whitespace-pre-wrap" translate="no">
                        {v.body}
                      </p>
                    </details>
                  </article>
                ))}
              </div>
            </>
          ) : (
            <p>{ui('No prior signed visit is recorded on this chart.')}</p>
          )}
        </section>
      )}
    </div>
  );
}
