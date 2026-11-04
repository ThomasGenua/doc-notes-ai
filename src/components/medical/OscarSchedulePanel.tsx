import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { AlertTriangle, ExternalLink, Loader2, Search } from 'lucide-react';
import {
  api,
  type OscarAppointmentSummary,
  type OscarIntegrationSummary,
  type OscarPatientSummary,
} from '@/lib/api/client';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

interface OscarSchedulePanelProps {
  date: string;
  onStartConsultation?: (integrationId: string, appointment: OscarAppointmentSummary) => void;
  onStartPatientConsultation?: (integrationId: string, patient: OscarPatientSummary) => void;
}

type LinkedAppointment = OscarAppointmentSummary & { integrationId: string };
type LinkedPatient = OscarPatientSummary & { integrationId: string; integrationName: string };

export function OscarSchedulePanel({
  date,
  onStartConsultation,
  onStartPatientConsultation,
}: OscarSchedulePanelProps) {
  const [integrations, setIntegrations] = useState<OscarIntegrationSummary[]>([]);
  const [liveModeEnabled, setLiveModeEnabled] = useState(false);
  const [appointments, setAppointments] = useState<LinkedAppointment[]>([]);
  const [loading, setLoading] = useState(true);
  const [scheduleError, setScheduleError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [patientResults, setPatientResults] = useState<LinkedPatient[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setScheduleError(null);
    const connections = await api.oscar.integrations();
    if (connections.error) {
      setScheduleError(connections.error.message);
      setLoading(false);
      return;
    }
    const available = connections.data?.integrations ?? [];
    const liveEnabled = connections.data?.liveModeEnabled ?? false;
    setLiveModeEnabled(liveEnabled);
    const connected = available.filter((item) => (
      item.connection_status === 'connected' && (item.mode === 'test' || liveEnabled)
    ));
    setIntegrations(available);
    const results = await Promise.all(connected.map(async (integration) => ({
      integration,
      result: await api.oscar.schedule(integration.id, date),
    })));
    const firstError = results.find(({ result }) => result.error)?.result.error;
    if (firstError) setScheduleError(firstError.message);
    setAppointments(results.flatMap(({ integration, result }) => (
      result.data?.appointments ?? []
    ).map((appointment) => ({ ...appointment, integrationId: integration.id }))));
    setLoading(false);
  }, [date]);

  useEffect(() => { void load(); }, [load]);

  const attention = integrations.filter((item) => item.connection_status === 'requires_reauth');
  const connected = integrations.filter((item) => (
    item.connection_status === 'connected' && (item.mode === 'test' || liveModeEnabled)
  ));
  const liveBlocked = !liveModeEnabled && integrations.some((item) => item.mode === 'live');
  const searchable = connected.filter((item) => item.capabilities.patient_search !== 'unsupported');

  const searchPatients = async (event: FormEvent) => {
    event.preventDefault();
    const query = searchQuery.trim();
    setHasSearched(true);
    setSearchError(null);
    setPatientResults([]);
    if (query.length < 2) {
      setSearchError('Enter at least two characters to search OSCAR Pro.');
      return;
    }
    if (searchable.length === 0) {
      setSearchError('Patient search is not available for the connected OSCAR installation.');
      return;
    }

    setSearching(true);
    const results = await Promise.all(searchable.map(async (integration) => ({
      integration,
      result: await api.oscar.searchPatients(integration.id, query),
    })));
    setSearching(false);
    const firstError = results.find(({ result }) => result.error)?.result.error;
    if (firstError) setSearchError(firstError.message);
    setPatientResults(results.flatMap(({ integration, result }) => (
      result.data?.patients ?? []
    ).map((patient) => ({
      ...patient,
      integrationId: integration.id,
      integrationName: integration.display_name,
    }))));
  };

  if (!loading && connected.length === 0 && attention.length === 0 && !scheduleError && !liveBlocked) return null;

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle className="text-base">OSCAR Pro</CardTitle>
          <Badge variant="outline">External source</Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {loading && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />Loading connected OSCAR schedules…
          </div>
        )}
        {attention.length > 0 && (
          <div role="alert" className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>OSCAR connection needs attention. Reconnect it under Settings → Integrations before loading appointments.</span>
          </div>
        )}
        {liveBlocked && (
          <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
            Live OSCAR access is disabled until an authorized clinic installation completes vendor and sandbox qualification.
          </div>
        )}
        {scheduleError && (
          <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
            {scheduleError}
          </div>
        )}

        {!loading && connected.length > 0 && appointments.length === 0 && (
          <p className="text-sm text-muted-foreground">No appointments were returned by connected OSCAR installations for this date.</p>
        )}
        {appointments.map((appointment) => (
          <div key={`${appointment.integrationId}:${appointment.reference}`} className="flex flex-col gap-3 rounded-lg border bg-muted/20 p-3 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{appointment.patientLabel}</span>
                <Badge variant={appointment.source === 'Mock/Test OSCAR' ? 'secondary' : 'outline'}>
                  Source: {appointment.source}
                </Badge>
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                {formatOscarStart(appointment.startsAt, appointment.timeZone)} · {appointment.reason || 'OSCAR appointment'}
              </p>
            </div>
            {appointment.selectionToken && onStartConsultation && (
              <Button size="sm" onClick={() => onStartConsultation(appointment.integrationId, appointment)}>
                <ExternalLink className="mr-2 h-4 w-4" />Start consultation
              </Button>
            )}
          </div>
        ))}

        {connected.length > 0 && (
          <div className="space-y-3 border-t pt-4">
            <div>
              <h3 className="text-sm font-medium">Find another OSCAR patient</h3>
              <p className="text-xs text-muted-foreground">Search the connected OSCAR chart without copying the patient’s full chart into GPTDoc.</p>
            </div>
            <form className="flex flex-col gap-2 sm:flex-row" onSubmit={(event) => void searchPatients(event)}>
              <Input
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Patient name or chart number"
                aria-label="Search OSCAR patients"
              />
              <Button type="submit" variant="outline" disabled={searching}>
                {searching ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Search className="mr-2 h-4 w-4" />}
                Search OSCAR
              </Button>
            </form>
            {searchError && <p role="alert" className="text-sm text-destructive">{searchError}</p>}
            {hasSearched && !searching && !searchError && patientResults.length === 0 && (
              <p className="text-sm text-muted-foreground">No matching OSCAR patients were found.</p>
            )}
            {patientResults.map((patient) => (
              <div key={`${patient.integrationId}:${patient.demographicReference}`} className="flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{patient.displayName}</p>
                  <p className="text-xs text-muted-foreground">
                    {patient.integrationName}{patient.birthDate ? ` · DOB ${patient.birthDate}` : ''} · Source: {patient.source}
                  </p>
                </div>
                {onStartPatientConsultation && (
                  <Button size="sm" onClick={() => onStartPatientConsultation(patient.integrationId, patient)}>
                    <ExternalLink className="mr-2 h-4 w-4" />Start consultation
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function formatOscarStart(value: string, timeZone: string): string {
  // Some OSCAR versions return a local wall-clock value without an offset.
  // Do not reinterpret that value in the browser's zone; label it explicitly.
  if (!/(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) {
    return `${value.replace('T', ' ').slice(0, 16)} (${timeZone})`;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return `${value} (${timeZone})`;
  return `${new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium', timeStyle: 'short', timeZone,
  }).format(date)} (${timeZone})`;
}
