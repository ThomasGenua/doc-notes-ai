import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import type { ReferralQueue, ReferralDocuments, ReferralReport } from '@/lib/api/database.types';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { ResultReviewButton } from './ResultReviewDialog';

type Referral = ReferralQueue['items'][number];
export function ReferralReports({
  row,
  today,
  onSaved,
}: {
  row: Referral;
  today: string;
  onSaved: (acknowledged: boolean) => void;
}) {
  const ui = useUiTranslation();
  const { run, busy, error } = useWorkflowClient('referral-reports-' + row.id);
  const [list, setList] = useState<ReferralDocuments | null>(null);
  const [report, show] = useState<(ReferralReport & { id: string }) | null>(null);
  const [received, setReceived] = useState('');
  const [confirmed, confirm] = useState(false);
  const linked = !!row.document;
  const target = { patientId: row.patientId, referralId: row.id, snapshot: row.snapshot };
  function reset() {
    show(null);
    setReceived(row.received ?? '');
    confirm(false);
  }
  async function browse(offset = 0) {
    reset();
    setList(null);
    setList(await run<ReferralDocuments>('continuity/referral-documents', { ...target, offset }));
  }
  async function preview(id: string) {
    reset();
    const data = await run<ReferralReport>('continuity/referral-report', { ...target, documentId: id });
    if (data) show({ ...data, id });
  }
  async function save() {
    if (!report || !confirmed) return;
    const data = await run<{ saved: boolean }>(
      linked ? 'continuity/referral-acknowledge' : 'continuity/referral-receive',
      {
        ...target,
        documentId: report.id,
        proof: report.proof,
        confirmed,
        ...(linked ? {} : { receivedOn: received }),
      },
    );
    reset();
    setList(null);
    if (data?.saved) onSaved(linked);
  }
  const valid = linked ? report?.canAcknowledge : received >= row.created && received <= today;
  return (
    <fieldset disabled={busy} className="rounded-lg border p-3 bg-background space-y-3 min-w-0">
      <legend className="font-semibold">{ui('Specialist report')}</legend>
      {linked ? (
        <Button variant="outline" type="button" size="sm" onClick={() => void preview(row.document!)}>
          {ui('Open linked report')}
        </Button>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            {ui(
              'These are unlinked, approved documents uploaded to this chart since the referral. Verify the patient, specialist and report.',
            )}
          </p>
          <Button type="button" size="sm" variant="outline" onClick={() => void browse()}>
            {ui('Find documents')}
          </Button>
        </>
      )}
      {busy && <p role="status">{ui('Loading…')}</p>}
      {error && <p role="alert">{error}</p>}
      {list && (
        <>
          {!list.items.length && <p>{ui('No reports on this page.')}</p>}
          <ul className="max-h-56 divide-y overflow-y-auto">
            {list.items.map((d) => (
              <li key={d.id}>
                <button
                  type="button"
                  aria-pressed={report?.id === d.id}
                  className="w-full text-left p-2 hover:bg-muted aria-pressed:bg-muted rounded-md break-words"
                  onClick={() => void preview(d.id)}
                >
                  <span className="text-xs text-muted-foreground">{d.day}</span> · {d.label}
                </button>
              </li>
            ))}
          </ul>
          {(list.more || list.offset > 0) && (
            <div className="flex gap-2">
              <Button
                size="sm"
                type="button"
                variant="outline"
                disabled={!list.offset}
                onClick={() => void browse(Math.max(0, list.offset - 20))}
              >
                {ui('Previous')}
              </Button>
              <Button
                size="sm"
                type="button"
                variant="outline"
                disabled={!list.more}
                onClick={() => void browse(list.offset + 20)}
              >
                {ui('Next')}
              </Button>
            </div>
          )}
        </>
      )}
      {report && (
        <div className="space-y-3">
          <div className="bg-muted rounded-md p-3 break-words">
            <p className="font-semibold">
              {report.patient.first_name} {report.patient.last_name} ·{' '}
              {report.patient.date_of_birth || ui('Date of birth unknown')}
            </p>
            <p>
              {row.specialist} · {row.specialty} · {row.created}
            </p>
            <p className="text-xs">
              {report.title} · {ui('Uploaded')} {report.uploaded}
            </p>
          </div>
          <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words text-sm font-sans border-l-2 border-primary pl-3">
            {report.content}
          </pre>
          {linked ? (
            <div className="space-y-2">
              <ResultReviewButton
                patientId={row.patientId}
                patient={[row.name, report.patient.date_of_birth].filter(Boolean).join(' · ')}
                source={{ id: report.id, kind: 'document', day: row.received, label: report.title }}
                onReturn={() => void preview(report.id)}
              />
              {!report.canAcknowledge && (
                <p className="text-muted-foreground">
                  {row.exception
                    ? ui('Resolve the open exception before closing this referral.')
                    : ui('Record clinical review in Results follow-up before closing this referral.')}
                </p>
              )}
            </div>
          ) : (
            <label className="grid gap-1 max-w-xs">
              {ui('Received on')}
              <input
                type="date"
                className="border rounded p-2 bg-background"
                readOnly={!!row.received}
                min={row.created}
                max={today}
                value={received}
                onChange={(e) => {
                  setReceived(e.target.value);
                  confirm(false);
                }}
              />
            </label>
          )}
          {(!linked || report.canAcknowledge) && (
            <>
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  className="mt-1"
                  disabled={!valid}
                  checked={confirmed}
                  onChange={(e) => confirm(e.target.checked)}
                />
                {linked
                  ? ui('I reviewed this report. Close the referral and keep result follow-up separate.')
                  : ui(
                      'I verified this patient, referral, document and receipt date. Clinical review is still required.',
                    )}
              </label>
              <Button type="button" size="sm" disabled={!confirmed || !valid} onClick={() => void save()}>
                {linked
                  ? ui('Acknowledge and close referral')
                  : row.received
                    ? ui('Link report and keep receipt date')
                    : ui('Link report and record receipt')}
              </Button>
            </>
          )}
        </div>
      )}
    </fieldset>
  );
}
