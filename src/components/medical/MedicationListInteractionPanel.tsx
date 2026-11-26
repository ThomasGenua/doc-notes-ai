import { useState } from 'react';
import { AlertTriangle, Loader2, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiPost } from '@/lib/api/client';
import { findDuplicateIngredients, type DuplicateFinding } from '@/lib/duplicateIngredients';

export type InteractionSeverity =
  | 'contraindicated'
  | 'major'
  | 'moderate'
  | 'minor'
  | 'unknown';

export interface InteractionPair {
  a: string;
  b: string;
  severity: InteractionSeverity;
  summary: string;
  sourceId: string;
}

export interface InteractionResponse {
  source: 'licensed' | 'unconfigured';
  pairs: InteractionPair[];
  warnings: string[];
  dataset?: string;
  retrievedAt?: string;
  cached?: boolean;
}

interface MedicationEntry {
  name: string;
  din?: string;
}

const MAX_MEDICATIONS = 10;

export const UNCONFIGURED_COPY = 'No interaction data available — source not licensed';

const severityRank: Record<InteractionSeverity, number> = {
  contraindicated: 0,
  major: 1,
  moderate: 2,
  minor: 3,
  unknown: 4,
};

const severityContainer: Record<InteractionSeverity, string> = {
  contraindicated: 'border-destructive bg-destructive/10',
  major: 'border-orange-500 bg-orange-500/10',
  moderate: 'border-amber-500 bg-amber-500/10',
  minor: 'border-border bg-muted/40',
  unknown: 'border-dashed border-muted-foreground/50 bg-muted/20',
};

/**
 * A medication-list check over the provider seam.
 *
 * The request body is built here and deliberately contains only `name` and an
 * optional `din`: no patient, note, indication or date is read from the chart
 * at all. Duplicate-ingredient findings are computed locally, before the
 * request, so they still appear when the licensed source is unconfigured or
 * the request fails.
 */
export function MedicationListInteractionPanel() {
  const [name, setName] = useState('');
  const [din, setDin] = useState('');
  const [medications, setMedications] = useState<MedicationEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<InteractionResponse | null>(null);
  const [duplicates, setDuplicates] = useState<DuplicateFinding[]>([]);
  const [error, setError] = useState<string | null>(null);

  const resetCheck = () => {
    setResult(null);
    setDuplicates([]);
    setError(null);
  };

  const add = () => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      toast.error('Enter a medication name');
      return;
    }
    if (medications.length >= MAX_MEDICATIONS) {
      toast.error(`Check at most ${MAX_MEDICATIONS} medications at a time`);
      return;
    }
    const trimmedDin = din.trim();
    setMedications((current) => [
      ...current,
      trimmedDin ? { name: trimmedName, din: trimmedDin } : { name: trimmedName },
    ]);
    setName('');
    setDin('');
    resetCheck();
  };

  const remove = (index: number) => {
    setMedications((current) => current.filter((_medication, position) => position !== index));
    resetCheck();
  };

  const check = async () => {
    if (medications.length < 2) return;
    setLoading(true);
    setError(null);
    setResult(null);
    // Local and licence-free: set before awaiting so a failed or unconfigured
    // source can never hide a duplicate already visible in the list.
    setDuplicates(findDuplicateIngredients(medications));

    const { data, error: requestError } = await apiPost<InteractionResponse>(
      '/terminology/interactions',
      {
        drugs: medications.map((medication) =>
          medication.din ? { name: medication.name, din: medication.din } : { name: medication.name },
        ),
      },
    );
    setLoading(false);
    if (requestError || !data) {
      setError(
        requestError?.message ??
          'The interaction check could not be completed. No interaction data is available.',
      );
      return;
    }
    setResult(data);
  };

  const sortedPairs = result
    ? [...result.pairs].sort(
        (left, right) => severityRank[left.severity] - severityRank[right.severity],
      )
    : [];
  const visibleWarnings = result
    ? result.warnings.filter(
        (warning) => result.source !== 'unconfigured' || !/not licensed/i.test(warning),
      )
    : [];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          <AlertTriangle className="h-5 w-5 text-primary" />
          Check a medication list
        </CardTitle>
        <CardDescription>
          Sends only medication names and DINs to the interaction source. No patient identifier,
          note, indication or date is included.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form
          className="grid gap-3 sm:grid-cols-[1fr_10rem_auto]"
          onSubmit={(event) => {
            event.preventDefault();
            add();
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="interaction-medication-name">Medication name</Label>
            <Input
              id="interaction-medication-name"
              value={name}
              maxLength={120}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. warfarin"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="interaction-medication-din">DIN (optional)</Label>
            <Input
              id="interaction-medication-din"
              value={din}
              maxLength={32}
              onChange={(event) => setDin(event.target.value)}
              placeholder="e.g. 02242837"
            />
          </div>
          <div className="flex items-end">
            <Button type="submit" variant="outline">
              <Plus className="mr-2 h-4 w-4" />
              Add medication
            </Button>
          </div>
        </form>

        {medications.length > 0 && (
          <ul aria-label="Medication list" className="space-y-2">
            {medications.map((medication, index) => (
              <li
                key={`${medication.name}-${medication.din ?? ''}-${index}`}
                className="flex items-center justify-between gap-2 rounded-lg border border-border p-2 text-sm"
              >
                <span>
                  {medication.name}
                  {medication.din && (
                    <span className="ml-2 text-xs text-muted-foreground">DIN {medication.din}</span>
                  )}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label={`Remove ${medication.name}`}
                  onClick={() => remove(index)}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </li>
            ))}
          </ul>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="medical"
            onClick={() => void check()}
            disabled={loading || medications.length < 2}
          >
            {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Check medications
          </Button>
          <p className="text-xs text-muted-foreground">
            At least two medications, up to {MAX_MEDICATIONS}.
          </p>
        </div>

        {duplicates.length > 0 && (
          <div className="rounded-lg border border-amber-500/60 bg-amber-500/10 p-3">
            <p className="text-sm font-medium">Duplicate checks in this list</p>
            <ul aria-label="Duplicate checks" className="mt-2 space-y-1 text-sm">
              {duplicates.map((finding, index) => (
                <li key={`${finding.kind}-${finding.label}-${index}`}>
                  {finding.kind === 'din'
                    ? `DIN ${finding.label} is listed more than once`
                    : `Shared ingredient: ${finding.label}`}
                  {' — '}
                  {finding.drugs.join(', ')}
                </li>
              ))}
            </ul>
          </div>
        )}

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}

        {result && (
          <div className="space-y-3">
            {result.source === 'unconfigured' ? (
              <div role="status" className="rounded-lg border border-dashed p-4 text-sm">
                <p className="font-medium">{UNCONFIGURED_COPY}</p>
                <p className="mt-1 text-muted-foreground">
                  Absence of interaction data is not a statement that this combination is safe.
                </p>
              </div>
            ) : (
              <>
                <p className="text-xs text-muted-foreground">
                  Source: {result.dataset ?? 'licensed interaction source'}
                  {result.retrievedAt
                    ? ` · Retrieved ${new Date(result.retrievedAt).toLocaleString()}`
                    : ''}
                  {result.cached ? ' · cached' : ''}
                </p>
                {sortedPairs.length === 0 && visibleWarnings.length === 0 && (
                  <p role="status" className="text-sm">
                    No interaction records returned for this set in{' '}
                    {result.dataset ?? 'the licensed source'}. This does not establish that the
                    combination is safe.
                  </p>
                )}
                <ul aria-label="Interaction pairs" className="space-y-2">
                  {sortedPairs.map((pair) => (
                    <li
                      key={`${pair.sourceId}-${pair.a}-${pair.b}-${pair.severity}`}
                      data-severity={pair.severity}
                      className={`rounded-lg border p-3 text-sm ${severityContainer[pair.severity]}`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium">
                          {pair.a} ↔ {pair.b}
                        </span>
                        <Badge
                          variant={
                            pair.severity === 'contraindicated' || pair.severity === 'major'
                              ? 'destructive'
                              : 'outline'
                          }
                        >
                          {pair.severity.toUpperCase()}
                        </Badge>
                      </div>
                      <p className="mt-2 text-muted-foreground">{pair.summary}</p>
                      {pair.sourceId && pair.sourceId !== 'unidentified' && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          Source record {pair.sourceId}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
            {visibleWarnings.map((warning) => (
              <p key={warning} role="alert" className="text-sm text-destructive">
                {warning}
              </p>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
