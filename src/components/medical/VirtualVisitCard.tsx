import { useState } from 'react';
import { Phone, Video } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { resolveUiLanguage } from '@/lib/uiLanguage';
import { translatorFor } from '@/lib/uiMessages';
import {
  missingVirtualVisitDetails,
  virtualVisitBlock,
  withVirtualVisitBlock,
  type VisitModality,
} from '@/lib/virtualVisit';

/**
 * What a virtual visit's note records about the call itself: how it happened,
 * where the patient was, consent and identity, and who else was there.
 *
 * Shown on an unsigned note linked to a video or phone visit. Every line is
 * something the clinician enters or ticks here; nothing is taken from the
 * transcript or a model. The paragraph goes at the top of the note in the
 * note's language and is edited there like the rest of the note. Adding it
 * again replaces the paragraph it added rather than stacking a second one.
 */
export function VirtualVisitCard({
  visit,
  noteLanguage,
  onAdd,
}: {
  /** The kind of visit the note is linked to; the clinician can correct it. */
  visit: VisitModality;
  noteLanguage: string | null;
  /** Applies the change to the note body. */
  onAdd: (update: (body: string) => string) => void;
}) {
  const ui = useUiTranslation();
  const [modality, setModality] = useState<VisitModality>(visit);
  const [location, setLocation] = useState('');
  const [consent, setConsent] = useState(false);
  const [identityConfirmed, setIdentityConfirmed] = useState(false);
  const [othersPresent, setOthersPresent] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [outcome, setOutcome] = useState<'incomplete' | 'added' | null>(null);

  const add = () => {
    const details = { modality, location, consent, identityConfirmed, othersPresent, start, end };
    if (missingVirtualVisitDetails(details).length > 0) {
      setOutcome('incomplete');
      return;
    }
    // The note's language, not the interface's: a French note gets French.
    const inNoteLanguage = translatorFor(resolveUiLanguage(noteLanguage) ?? 'en');
    const block = virtualVisitBlock(details, inNoteLanguage);
    onAdd((body) => withVirtualVisitBlock(body, block, inNoteLanguage));
    setOutcome('added');
  };
  const edited = () => setOutcome(null);

  return (
    <section aria-labelledby="virtual-visit-title" className="space-y-3 rounded-lg border p-4" data-testid="virtual-visit">
      <h3 id="virtual-visit-title" className="flex items-center gap-2 text-sm font-medium text-foreground">
        {modality === 'video'
          ? <Video className="w-4 h-4 text-primary" aria-hidden="true" />
          : <Phone className="w-4 h-4 text-primary" aria-hidden="true" />}
        {ui('Virtual visit')}
      </h3>
      <p className="text-xs text-muted-foreground">
        {ui('Confirm what happened on this call. It goes at the top of the note exactly as entered here. Nothing is filled in automatically.')}
      </p>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{ui('Visit by')}</legend>
        <RadioGroup
          value={modality}
          onValueChange={(value) => { setModality(value as VisitModality); edited(); }}
          className="flex flex-wrap gap-4"
        >
          <div className="flex items-center gap-2">
            <RadioGroupItem value="video" id="virtual-visit-video" />
            <Label htmlFor="virtual-visit-video" className="font-normal">{ui('Video')}</Label>
          </div>
          <div className="flex items-center gap-2">
            <RadioGroupItem value="phone" id="virtual-visit-phone" />
            <Label htmlFor="virtual-visit-phone" className="font-normal">{ui('Phone')}</Label>
          </div>
        </RadioGroup>
      </fieldset>
      <div className="space-y-2">
        <Label htmlFor="virtual-visit-location">{ui('Where the patient is')}</Label>
        <Input
          id="virtual-visit-location"
          value={location}
          onChange={(event) => { setLocation(event.target.value); edited(); }}
          placeholder={ui('For example: home, Ottawa, Ontario')}
          autoComplete="off"
        />
      </div>
      <div className="flex items-start gap-2">
        <Checkbox id="virtual-visit-consent" checked={consent} onCheckedChange={(value) => { setConsent(value === true); edited(); }} />
        <Label htmlFor="virtual-visit-consent" className="font-normal">{ui('The patient consented to a virtual visit.')}</Label>
      </div>
      <div className="flex items-start gap-2">
        <Checkbox id="virtual-visit-identity" checked={identityConfirmed} onCheckedChange={(value) => { setIdentityConfirmed(value === true); edited(); }} />
        <Label htmlFor="virtual-visit-identity" className="font-normal">{ui('I confirmed the patient’s identity.')}</Label>
      </div>
      <div className="space-y-2">
        <Label htmlFor="virtual-visit-others">{ui('Others present (optional)')}</Label>
        <Input
          id="virtual-visit-others"
          value={othersPresent}
          onChange={(event) => { setOthersPresent(event.target.value); edited(); }}
          placeholder={ui('For example: daughter, with the patient’s agreement')}
          autoComplete="off"
        />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="virtual-visit-start">{ui('Call started (optional)')}</Label>
          <Input id="virtual-visit-start" type="time" value={start} onChange={(event) => { setStart(event.target.value); edited(); }} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="virtual-visit-end">{ui('Call ended (optional)')}</Label>
          <Input id="virtual-visit-end" type="time" value={end} onChange={(event) => { setEnd(event.target.value); edited(); }} />
        </div>
      </div>
      {outcome === 'incomplete' && (
        <p role="alert" className="text-xs text-destructive">
          {ui('Enter where the patient is, and confirm consent and identity, before adding this to the note.')}
        </p>
      )}
      {outcome === 'added' && (
        <p role="status" className="text-xs text-muted-foreground">
          {ui('Added to the top of the note. Edit it there like the rest of the note.')}
        </p>
      )}
      <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={add}>
        {ui('Add to the note')}
      </Button>
    </section>
  );
}
