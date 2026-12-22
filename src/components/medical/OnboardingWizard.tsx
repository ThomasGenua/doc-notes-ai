import { REGION_LABELS } from '@/lib/workspaceRegion';
import { jurisdictionOf } from '@/lib/jurisdiction';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { PROVINCES, licenseLabel } from "@/lib/provinces";
import { LanguageToggle } from '@/components/LanguageToggle';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { MicrophoneSetup } from './MicrophoneSetup';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { CLINIC_TIME_ZONE } from '@/lib/clinicTime';
import { readScribeSetup } from '@/lib/scribeOnboarding';
import { DEFAULT_NOTE_STYLE, NOTE_LENGTHS, NOTE_FORMATS, NOTE_ORGANIZATIONS,
  NOTE_LENGTH_LABELS, NOTE_FORMAT_LABELS, NOTE_ORGANIZATION_LABELS, parseNoteStyle,
  type NoteStyle } from '@/lib/noteStyle';

interface Props { completed?: boolean; onComplete: () => void }

export function OnboardingWizard({ completed = false, onComplete }: Props) {
  const ui = useUiTranslation();
  const { user } = useAuth();
  const [profile, setProfile] = useState({ fullName: '', specialty: '', license: '', country: 'CA' });
  const [province, setProvince] = useState('');
  const [style, setStyle] = useState<NoteStyle>(DEFAULT_NOTE_STYLE);
  const [practiceName, setPracticeName] = useState('');
  const [npi, setNpi] = useState('');
  const [hasPractice, setHasPractice] = useState(false);
  const [device, setDevice] = useState<string | null>(null);
  const [micOpen, setMicOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);

  useEffect(() => {
    if (!user || completed) return;
    let cancelled = false;
    setLoaded(false);
    setError(null);
    void (async () => {
      const [saved, memberships] = await Promise.all([
        supabase.from('profiles').select('full_name,specialty,license_number,country,province,note_style_length,note_style_format,note_style_organization,note_section_order')
          .eq('user_id', user.id).maybeSingle(),
        supabase.from('practice_members').select('id').eq('user_id', user.id).eq('is_active', true).limit(1),
      ]);
      if (cancelled) return;
      if (saved.error || memberships.error) {
        setError('Your existing settings could not be loaded. Retry before making changes.');
        return;
      }
      setProfile({ fullName: saved.data?.full_name ?? user.user_metadata.full_name ?? '',
        specialty: saved.data?.specialty ?? '', license: saved.data?.license_number ?? '',
        country: saved.data?.country ?? user.user_metadata.country ?? 'CA' });
      setProvince(typeof user.user_metadata?.province === 'string' && user.user_metadata.province
        ? user.user_metadata.province : saved.data?.province ?? '');
      setStyle(parseNoteStyle(saved.data));
      setHasPractice(!!memberships.data?.length);
      setLoaded(true);
    })();
    return () => { cancelled = true; };
  }, [user, attempt, completed]);

  const save = async (skip: boolean) => {
    if (busy || !user) return;
    setBusy(true);
    setError(null);
    try {
      const result = await supabase.rpc('complete_scribe_setup', skip ? { p_skip: true } : {
        p_full_name: profile.fullName.trim(), p_specialty: profile.specialty.trim(),
        p_license: profile.license.trim(), p_country: profile.country,
        p_practice_name: hasPractice ? '' : practiceName.trim(),
        p_npi: profile.country === 'US' && !hasPractice && practiceName.trim() ? npi.trim() : null,
        p_note_length: style.length, p_note_format: style.format,
        p_note_organization: style.organization, p_clinic_time_zone: CLINIC_TIME_ZONE,
      });
      const savedSetup = readScribeSetup(result.data);
      if (result.error || !savedSetup || (!skip && savedSetup.status !== 'completed')) {
        setError('Setup was not confirmed. Your entries are still here; retry is safe, even if the connection dropped after saving.');
        return;
      }
      if (!skip && profile.country === 'CA' && province && province !== user.user_metadata?.province) {
        // Older accounts store their regional preference in auth metadata.
        const updated = await supabase.auth.updateUser({ data: { province } });
        if (updated.error) {
          setError('Could not save your province. Retry to finish setup.');
          return;
        }
      }
      window.dispatchEvent(new Event('workspace-region-changed'));
      onComplete();
    } catch {
      setError('Setup was not confirmed. Retry with the same entries; no duplicate practice will be created.');
    } finally { setBusy(false); }
  };

  return (
    <main className="min-h-dvh bg-background p-4 sm:p-8">
      <Card className="max-w-2xl mx-auto">
        <CardHeader>
          <LanguageToggle showNotice />
          <p className="text-sm text-primary font-medium">{ui("GPTDoc · Scribe setup")}</p>
          <CardTitle className="text-2xl">{ui("Make the scribe yours")}</CardTitle>
          <p className="text-muted-foreground">{ui("Set your identity and note style, then rehearse a visit. No sample patients will be added to your practice.")}</p>
        </CardHeader>
        <CardContent className="space-y-6">
          {completed ? <>
            <p>{ui("Your setup is already saved. Change your identity in Profile Settings, and templates or note style in the scribe settings.")}</p>
            <Button onClick={onComplete}>{ui("Return to workspace")}</Button>
          </> : <form onSubmit={(event) => { event.preventDefault(); void save(false); }} className="space-y-5">
            {error && <p role="alert" className="text-destructive">{ui(error)}</p>}
            {!loaded ? <>
              {!error && <p role="status">{ui("Loading your existing settings…")}</p>}
              {error && <Button type="button" onClick={() => setAttempt(attempt + 1)}>{ui("Retry loading settings")}</Button>}
            </> : <fieldset disabled={busy} className="space-y-4">
              <legend className="font-semibold mb-3">{ui("Clinician and practice")}</legend>
              <div className="space-y-1"><Label htmlFor="setup-name">{ui("Clinician name")}</Label>
                <Input id="setup-name" required maxLength={150} value={profile.fullName} onChange={e => setProfile({ ...profile, fullName: e.target.value })} /></div>
              <div className="grid sm:grid-cols-2 gap-4">
                <div className="space-y-1"><Label htmlFor="setup-specialty">{ui("Specialty (optional)")}</Label>
                  <Input id="setup-specialty" maxLength={100} value={profile.specialty} onChange={e => setProfile({ ...profile, specialty: e.target.value })} /></div>
                <div className="space-y-1"><Label htmlFor="setup-license">{licenseLabel(profile.country, province, ui)}</Label>
                  <Input id="setup-license" maxLength={100} value={profile.license} onChange={e => setProfile({ ...profile, license: e.target.value })} /></div>
              </div>
              <label className="block space-y-1">{ui('Profile country')}
                <select className="w-full rounded border bg-background p-2" value={profile.country} onChange={e => setProfile({ ...profile, country: e.target.value })}>
                  {(['CA','US','GB'] as const).map(code => <option key={code} value={code}>{ui(REGION_LABELS[code])}</option>)}
                </select></label>
              {profile.country === 'CA' && <div className="space-y-1"><Label htmlFor="setup-province">{ui('Province or territory')}</Label>
                <select id="setup-province" className="w-full border rounded-md p-2 bg-background" value={province} onChange={e => setProvince(e.target.value)}>
                  <option value="" disabled>{ui("Optional")}</option>
                  {PROVINCES.map(p => <option key={p.code} value={p.code}>{p.name}</option>)}
                </select></div>}
              <p className="text-sm">{ui('Account region: {region}. Clinic timezone: {timezone}.', { region: ui(REGION_LABELS[jurisdictionOf(profile.country).code]), timezone: CLINIC_TIME_ZONE })}
                <span className="block text-muted-foreground">{ui("The clinic timezone is deployment-wide. Ask your administrator to change it if it is incorrect.")}</span></p>
              {hasPractice ? <p className="text-sm">{ui("Your existing practice membership will be kept.")}</p> : <>
                <div className="space-y-1"><Label htmlFor="setup-practice">{ui("New practice name (optional)")}</Label>
                  <Input id="setup-practice" maxLength={150} value={practiceName} onChange={e => setPracticeName(e.target.value)} />
                  <p className="text-xs text-muted-foreground">{ui("Your clinic's name. Name it if you run the clinic: you can then invite colleagues and buy one clinic plan for all of them. If a clinic invited you, leave it blank and accept the invitation on the dashboard.")}</p></div>
                {profile.country === 'US' && practiceName.trim() && <div className="space-y-1"><Label htmlFor="setup-npi">{ui("Practice NPI (optional)")}</Label>
                  <Input id="setup-npi" inputMode="numeric" pattern="[0-9]{10}" maxLength={10} value={npi} onChange={e => setNpi(e.target.value)} /></div>}
              </>}
              <h2 className="font-semibold pt-2">{ui("Default note style")}</h2>
              <div className="grid sm:grid-cols-3 gap-3">
                <div><Label htmlFor="setup-organization">{ui("Built-in structure")}</Label>
                  <select id="setup-organization" className="w-full border rounded-md p-2 bg-background" value={style.organization} onChange={e => setStyle({ ...style, organization: e.target.value as NoteStyle['organization'] })}>
                    {NOTE_ORGANIZATIONS.map(v => <option key={v} value={v}>{ui(NOTE_ORGANIZATION_LABELS[v].label)}</option>)}
                  </select></div>
                <div><Label htmlFor="setup-length">{ui("Length")}</Label>
                  <select id="setup-length" className="w-full border rounded-md p-2 bg-background" value={style.length} onChange={e => setStyle({ ...style, length: e.target.value as NoteStyle['length'] })}>
                    {NOTE_LENGTHS.map(v => <option key={v} value={v}>{ui(NOTE_LENGTH_LABELS[v].label)}</option>)}
                  </select></div>
                <div><Label htmlFor="setup-format">{ui("Format")}</Label>
                  <select id="setup-format" className="w-full border rounded-md p-2 bg-background" value={style.format} onChange={e => setStyle({ ...style, format: e.target.value as NoteStyle['format'] })}>
                    {NOTE_FORMATS.map(v => <option key={v} value={v}>{ui(NOTE_FORMAT_LABELS[v].label)}</option>)}
                  </select></div>
              </div>
              <p className="text-xs text-muted-foreground">{ui("Custom templates can be selected in the scribe. An already-selected template takes precedence over this built-in structure. Style never substitutes for source review.")}</p>
              <label className="flex items-start gap-3 text-sm"><input type="checkbox" checked={acknowledged} onChange={e => setAcknowledged(e.target.checked)} className="mt-1" />
                <span>{ui("I have checked the clinic timezone. I understand that drafts need clinician review, signing is separate from export, and copying a note does not confirm it was filed in the EMR.")}</span></label>
              <Button type="submit" disabled={!acknowledged || !profile.fullName.trim()}>{ui(busy ? 'Saving…' : 'Save setup')}</Button>
            </fieldset>}
            <Button type="button" variant="ghost" disabled={busy} onClick={() => void save(true)}>{ui("Skip setup for now")}</Button>
          </form>}
          <section className="border-t pt-4 space-y-3">
            <h2 className="font-semibold">{ui("Optional microphone check")}</h2>
            <p className="text-sm text-muted-foreground">{ui("A local level meter only — no recording is stored or uploaded. You may skip this and return later.")}</p>
            <Button variant="outline" disabled={busy} onClick={() => setMicOpen(!micOpen)}>{ui(micOpen ? 'Close microphone check' : 'Open microphone check')}</Button>
            {micOpen && <MicrophoneSetup deviceId={device} onDeviceChange={setDevice} canChange />}
          </section>
          <section className="border-t pt-4 space-y-3">
            <h2 className="font-semibold">{ui("Try one fictional visit")}</h2>
            <p className="text-sm text-muted-foreground">{ui("Practice review, correction, signing and handoff. The tutorial never changes your clinical records or marks real work complete. Unsaved setup entries will be discarded when you leave this page.")}</p>
            <Button variant="outline" asChild><a href="/practice">{ui("Practice an encounter")}</a></Button>
          </section>
        </CardContent>
      </Card>
    </main>
  );
}
