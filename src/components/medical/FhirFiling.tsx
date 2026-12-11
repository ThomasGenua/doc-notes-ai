import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import type { FhirFilingPreview, FhirFilingStatus } from '@/lib/api/database.types';

export function FhirFiling({ noteId }: { noteId: string }) {
  const ui = useUiTranslation();
  const client = useWorkflowClient('fhir:' + noteId);
  const [status, setStatus] = useState<FhirFilingStatus | null>(null);
  const [patientRef, setPatient] = useState(''),
    [encounterRef, setEncounter] = useState('');
  const [preview, setPreview] = useState<FhirFilingPreview | null>(null);
  const checkConnection = async () => {
    setPreview(null);
    setStatus(null);
    setStatus(await client.run<FhirFilingStatus>('fhir-filing/status', { noteId }));
  };
  return (
    <details className="space-y-2 rounded border p-3">
      <summary>{ui('File through a clinic FHIR connection')}</summary>
      <Button
        variant="outline"
        disabled={client.busy}
        onClick={checkConnection}
      >
        {ui('Check clinic connection')}
      </Button>
      {status?.enabled === false && (
        <p>
          {ui(
            'Your practice has no configured FHIR destination. The manual filing tools are available below.',
          )}
        </p>
      )}
      {status?.enabled && (
        <>
          <p>{status.name}</p>
          {status.records.map((r) => (
            <div key={r.id}>
              {r.remoteId ? (
                <p role="status">
                  {ui(
                    r.matchesCurrent
                      ? 'Verified in the EMR · {reference}'
                      : 'Earlier signed copy in the EMR · {reference}',
                    { reference: 'DocumentReference/' + r.remoteId },
                  )}
                </p>
              ) : (
                <Button
                  variant="outline"
                  disabled={client.busy}
                  onClick={async () => {
                    const result = await client.run<{ remoteId: string }>('fhir-filing/reconcile', {
                      noteId,
                      filingId: r.id,
                    });
                    if (result) await checkConnection();
                  }}
                >
                  {ui('Reconcile previous filing with the EMR')}
                </Button>
              )}
            </div>
          ))}
          {status.records.some((r) => r.remoteId) && !status.records.some((r) => r.matchesCurrent) && (
            <p role="status">
              {ui('The current signed note and addenda are not verified in this EMR. Preview and file the current copy.')}
            </p>
          )}
          <label className="block">
            {ui('EMR patient ID')}{' '}
            <input
              disabled={client.busy}
              maxLength={64}
              value={patientRef}
              onChange={(e) => {
                setPatient(e.target.value);
                setPreview(null);
              }}
            />
          </label>
          <label className="block">
            {ui('EMR encounter ID')}{' '}
            <input
              disabled={client.busy}
              maxLength={64}
              value={encounterRef}
              onChange={(e) => {
                setEncounter(e.target.value);
                setPreview(null);
              }}
            />
          </label>
          <Button
            variant="outline"
            disabled={client.busy || !patientRef || !encounterRef}
            onClick={async () => {
              setPreview(null);
              setPreview(await client.run<FhirFilingPreview>('fhir-filing/preview', { noteId, patientRef, encounterRef }));
            }}
          >
            {ui('Match chart and preview signed copy')}
          </Button>
          {preview && (
            <div>
              <p>
                {preview.patient} · {preview.birthDate} · {ui('Visit {day}', { day: preview.day })} ·{' '}
                {preview.destination}
              </p>
              {preview.earlierCopy && (
                <p role="status">
                  {ui(
                    'An earlier signed copy is pending. Verify this copy first, then preview the updated note to file its addenda.',
                  )}
                </p>
              )}
              <pre className="my-2 max-h-64 overflow-auto whitespace-pre-wrap">{preview.text}</pre>
              <Button
                disabled={client.busy}
                onClick={async () => {
                  const r = await client.run<{ remoteId: string }>('fhir-filing/file', {
                    noteId,
                    patientRef,
                    encounterRef,
                    reviewHash: preview.reviewHash,
                    confirmed: true,
                  });
                  if (r) await checkConnection();
                }}
              >
                {ui('Confirm destination and file signed copy')}
              </Button>
            </div>
          )}
        </>
      )}
      {client.error && <p role="alert">{client.error}</p>}
    </details>
  );
}
