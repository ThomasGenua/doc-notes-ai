import { useState, type FormEvent } from 'react';
import { Building2, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { api } from '@/lib/api/client';

/**
 * Names a clinic, for a clinician who is in none.
 *
 * The clinic plan and office staff seats are bought for a clinic, and colleagues
 * are invited to one. Setup makes it from the clinic's name, which is optional
 * there and asked for once: without this, leaving it blank was the end of both.
 */
export function StartClinicCard({ onCreated }: { onCreated: () => void }) {
  const ui = useUiTranslation();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setFailed(false);
    const result = await api.billing.createClinic(name.trim());
    setBusy(false);
    // Made already, in another tab: what is there now is what to show.
    if (result.error && result.error.code !== 'already_in_clinic') {
      setFailed(true);
      return;
    }
    // The clinic's country is the workspace's from here on.
    window.dispatchEvent(new Event('workspace-region-changed'));
    onCreated();
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2">
          <Building2 className="h-5 w-5 text-primary" aria-hidden />
          <CardTitle>{ui('Your clinic')}</CardTitle>
        </div>
        <p className="text-sm text-muted-foreground">
          {ui('The clinic plan and office staff seats are bought for a clinic. Name yours to start. You become its owner, and invite colleagues and office staff under Clinic invitations on the dashboard.')}
        </p>
        <p className="text-sm text-muted-foreground">{ui('If a clinic invited you, accept that invitation on the dashboard instead.')}</p>
      </CardHeader>
      <CardContent>
        <form className="space-y-3" onSubmit={(event) => void create(event)}>
          <div className="max-w-sm space-y-1">
            <Label htmlFor="new-clinic-name">{ui('Clinic name')}</Label>
            <Input id="new-clinic-name" value={name} maxLength={150} autoComplete="organization" onChange={(event) => setName(event.target.value)} />
          </div>
          {failed && <p role="alert" className="text-sm text-destructive">{ui('The clinic was not created. Try again.')}</p>}
          <Button type="submit" variant="medical" disabled={busy || name.trim().length < 2}>
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}{ui('Create clinic')}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
