import * as Dialog from '@radix-ui/react-dialog';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import type {GuidanceResult} from '@/lib/canadianGuidance';

// Deliberately no patient/chart props and no copy, print, decision or send action.
// The opaque cover remains even if the release is withdrawn while the monitor faces the patient.
export function PatientEvidenceCard({answer,onClose}:{answer:Extract<GuidanceResult,{kind:'reviewed'}>|null;onClose:()=>void}){
  const ui=useUiTranslation(),card=answer?.topic.patientCard,source=answer?.topic.findings.find(f=>f.url===card?.sourceUrl);
  return <Dialog.Root open onOpenChange={open=>{if(!open)onClose();}}><Dialog.Portal>
    <Dialog.Overlay className="fixed inset-0 z-[9998] bg-background"/>
    <Dialog.Content data-patient-evidence-view="" className="fixed inset-0 z-[9999] overflow-y-auto bg-background text-foreground p-5 sm:p-10"
      onPointerDownOutside={e=>e.preventDefault()} onEscapeKeyDown={e=>e.preventDefault()}>
      <div className="mx-auto max-w-2xl space-y-5">
        <Dialog.Title className="text-2xl font-bold">{ui('A decision to talk through')}</Dialog.Title>
        <Dialog.Description>{ui('For discussion with your clinician. No decision is being recorded.')}</Dialog.Description>
        {answer&&card&&source?<article className="space-y-4" lang="en" translate="no">
          <h2 className="text-xl font-semibold">{card.title}</h2>
          <p>{answer.topic.editorialScope?.population}</p><p><strong>{ui('Outside this discussion')}: </strong>{answer.topic.editorialScope?.excludes}</p>
          <h3>{ui('Options to discuss')}</h3><ul className="list-disc pl-5">{card.options.map(o=><li key={o}>{o}</li>)}</ul>
          <p><strong>{ui('Possible benefit')}: </strong>{card.upside}</p><p><strong>{ui('Possible downside')}: </strong>{card.downside}</p>
          <p><strong>{ui('What is uncertain')}: </strong>{card.unknown}</p><p className="font-semibold">{card.ask}</p>
          <p className="text-sm">{ui('Based on')}: <a href={source.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="underline">{source.title}</a>
            {' · '}{source.authors} · {source.published} · {ui('Clinical review')}: {answer.release.reviewedOn}.{' '}
            <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="underline">{source.licence}</a>
          </p>
        </article>:<p role="status">{ui('This discussion card is no longer available. Please turn the screen back to your clinician.')}</p>}
        <Button onClick={onClose}>{ui('Return to clinician view')}</Button>
      </div>
    </Dialog.Content></Dialog.Portal></Dialog.Root>;
}
