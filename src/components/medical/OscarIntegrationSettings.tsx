import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle, CheckCircle2, ExternalLink, Link2Off, Loader2, Plug, RefreshCw,
} from 'lucide-react';
import { api, type OscarIntegrationSummary } from '@/lib/api/client';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

export function OscarIntegrationSettings() {
  const [integrations, setIntegrations] = useState<OscarIntegrationSummary[]>([]);
  const [liveModeEnabled, setLiveModeEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const result = await api.oscar.integrations();
    setLoading(false);
    if (result.error) { setError(result.error.message); return; }
    setIntegrations(result.data?.integrations ?? []);
    setLiveModeEnabled(result.data?.liveModeEnabled ?? false);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const connect = async (integration: OscarIntegrationSummary) => {
    setWorkingId(integration.id);
    setError(null);
    setMessage(null);
    const { data, error: connectError } = await api.oscar.initiate(integration.id);
    setWorkingId(null);
    if (connectError || !data?.authorizationUrl) {
      setError(connectError?.message ?? 'Could not start OSCAR authorization.');
      return;
    }
    window.location.assign(data.authorizationUrl);
  };

  const disconnect = async (integration: OscarIntegrationSummary) => {
    if (!window.confirm(`Disconnect your provider authorization from ${integration.display_name}?`)) return;
    setWorkingId(integration.id);
    setError(null);
    setMessage(null);
    const { error: disconnectError } = await api.oscar.disconnect(integration.id);
    setWorkingId(null);
    if (disconnectError) setError(disconnectError.message);
    else void load();
  };

  const testConnection = async (integration: OscarIntegrationSummary) => {
    setWorkingId(integration.id);
    setError(null);
    setMessage(null);
    const { data, error: testError } = await api.oscar.testConnection(integration.id);
    setWorkingId(null);
    if (testError) setError(testError.message);
    else setMessage(`Connection verified for ${data?.provider.displayName ?? 'your OSCAR provider'}.`);
    await load();
  };

  return (
    <Card id="integrations">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Plug className="h-5 w-5 text-primary" />OSCAR Pro</CardTitle>
        <CardDescription>Connect once to use your OSCAR appointments in GPTDoc and prepare reviewed, finalized notes for supported write-back.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {loading && <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading OSCAR connections…</div>}
        {error && <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</div>}
        {message && <div role="status" className="rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm text-primary">{message}</div>}
        {!liveModeEnabled && integrations.some((integration) => integration.mode === 'live') && (
          <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
            Live OSCAR is disabled until an authorized clinic installation completes vendor and sandbox qualification. No live credentials are accepted while this gate is closed.
          </div>
        )}
        {!loading && integrations.length === 0 && <div className="rounded-lg border bg-muted/30 p-4 text-sm text-muted-foreground">No OSCAR installation is configured for your organization. Ask your clinic or GPTDoc administrator to register it first.</div>}
        {integrations.map((integration) => {
          const connected = integration.connection_status === 'connected';
          const needsAttention = integration.connection_status === 'requires_reauth';
          const busy = workingId === integration.id;
          return (
            <div key={integration.id} className="space-y-4 rounded-xl border p-4">
              <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-medium">{integration.display_name}</h3>
                    <Badge variant={integration.mode === 'test' ? 'secondary' : 'outline'}>{integration.mode === 'test' ? 'Mock/Test OSCAR' : 'Live OSCAR'}</Badge>
                    {connected && <Badge className="gap-1"><CheckCircle2 className="h-3 w-3" />Connected</Badge>}
                    {needsAttention && <Badge variant="destructive">Needs attention</Badge>}
                  </div>
                  <p className="mt-1 truncate text-xs text-muted-foreground">{integration.organization_name} · {integration.base_url}</p>
                  {connected && <p className="mt-2 text-sm">OSCAR provider: <span className="font-medium">{integration.provider_display_name}</span></p>}
                  {integration.last_connection_test_at && <p className="mt-1 text-xs text-muted-foreground">Connection test {integration.last_connection_test_status ?? 'completed'} · {new Date(integration.last_connection_test_at).toLocaleString()}</p>}
                </div>
                <div className="flex flex-wrap gap-2">
                  {connected && <Button variant="outline" disabled={busy || (integration.mode === 'live' && !liveModeEnabled)} onClick={() => void testConnection(integration)}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}Test connection</Button>}
                  {connected
                    ? <Button variant="outline" disabled={busy} onClick={() => void disconnect(integration)}><Link2Off className="mr-2 h-4 w-4" />Disconnect</Button>
                    : <Button disabled={busy || (integration.mode === 'live' && !liveModeEnabled)} onClick={() => void connect(integration)}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ExternalLink className="mr-2 h-4 w-4" />}{needsAttention ? 'Reconnect OSCAR Pro' : 'Connect OSCAR Pro'}</Button>}
                </div>
              </div>
              {needsAttention && <div role="alert" className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><span>OSCAR connection needs attention. Reconnect before loading appointments or sending notes.</span></div>}
              <CapabilitySummary integration={integration} />
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

function CapabilitySummary({ integration }: { integration: OscarIntegrationSummary }) {
  const items = [
    ['Appointments', integration.capabilities.schedule],
    ['Patient matching', integration.capabilities.patient_exact],
    ['Patient search', integration.capabilities.patient_search],
    ['Note write-back', integration.capabilities.note_writeback],
  ] as const;
  return <div className="grid gap-2 border-t pt-4 sm:grid-cols-2 xl:grid-cols-4">{items.map(([label, state]) => <div key={label} className="rounded-lg bg-muted/35 px-3 py-2"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-sm font-medium">{capabilityLabel(state)}</p></div>)}</div>;
}

function capabilityLabel(state: string | undefined): string {
  if (state === 'supported') return 'Available';
  if (state === 'test_supported') return 'Available in test mode';
  if (state === 'requires_reauth') return 'Reconnect required';
  if (state === 'unsupported') return 'Not available';
  return 'Awaiting verification';
}
