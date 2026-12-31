import { useUiTranslation } from '@/hooks/useUiTranslation';
import type { useRevisionReview } from '@/hooks/useRevisionReview';
import { MedicationDirectionReview } from './MedicationDirectionReview';
import type { checkChanges } from '@/lib/noteRefineNumbers';

export function RevisionReview({ check }: { check: ReturnType<typeof checkChanges> }) {
  const ui = useUiTranslation();
  if (!check) return null;
  return (
    <section
      role="alert"
      className="space-y-2 rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm break-words"
    >
      <h4 className="font-semibold">{ui('Check these passages against the source')}</h4>
      <div className="max-h-44 space-y-2 overflow-y-auto" tabIndex={0}>
        {(check.dropped.length > 0 || check.addedUnverified.length > 0) && (
          <p className="font-medium">{ui('Numeric dose or measurement check:')}</p>
        )}
        {check.dropped.length > 0 && (
          <p>
            {ui('Removed from original note:')} <span translate="no">{check.dropped.join(', ')}</span>
          </p>
        )}
        {check.addedUnverified.length > 0 && (
          <p>
            {ui('Added and not found in note or transcript:')}{' '}
            <span translate="no">{check.addedUnverified.join(', ')}</span>
          </p>
        )}
        {check.signals.map((s, i) => (
          <div key={i}>
            <p className="font-medium">
              {s.kind === 'negation'
                ? ui('Possible negation change')
                : s.kind === 'side'
                  ? ui('Check laterality')
                  : s.kind === 'dose'
                    ? ui('Check which medicine the dose belongs to')
                    : ui('Possible conflicting statements')}
            </p>
            <p translate="no">
              {s.from} → {s.to}
            </p>
          </div>
        ))}
        {check.source.length > 0 && (
          <>
            <p className="font-medium">{ui('Check the transcript against the draft')}</p>
            {check.source.map((s, i) => (
              <p key={i} translate="no">
                {s.from} → {s.to}
              </p>
            ))}
          </>
        )}
      </div>
      <p className="text-xs">{ui('Text matches can miss errors. Check context and timing.')}</p>
    </section>
  );
}

export function RevisionConfirmation({ state }: { state: ReturnType<typeof useRevisionReview> }) {
  const ui = useUiTranslation();
  if (!state.review) return null;
  return (
    <div className="space-y-2">
      <MedicationDirectionReview rows={state.review.medications} />
      <RevisionReview check={state.review.check} />
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={state.confirmed} onChange={(e) => state.confirm(e.target.checked)} />
        {ui('I checked these changes against the source.')}
      </label>
    </div>
  );
}
