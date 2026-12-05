import { AudioLines, ClipboardCheck, FileText, Mic, PenLine } from 'lucide-react';

const chips = [
  ['Record', 'Enregistrer', Mic, 'tone-coral'],
  ['Transcribe', 'Transcrire', AudioLines, 'tone-mint'],
  ['Draft SOAP', 'Rédiger la note SOAP', FileText, 'tone-violet'],
  ['Review', 'Réviser', ClipboardCheck, 'tone-sun'],
  ['Sign', 'Signer', PenLine, 'tone-mint'],
  ['Family medicine', 'Médecine familiale', null, 'tone-mint'],
  ['Pediatrics', 'Pédiatrie', null, 'tone-violet'],
  ['Internal medicine', 'Médecine interne', null, 'tone-sun'],
  ['Urgent care', 'Soins urgents', null, 'tone-coral'],
  ['Psychiatry', 'Psychiatrie', null, 'tone-violet'],
] as const;

export function WorkflowMarquee({ fr }: { fr: boolean }) {
  const pills = chips.map(([en, french, Icon, tone]) => (
    <li key={en} className={`marquee-chip ${tone}`}>
      {Icon ? <Icon className="size-4" aria-hidden="true" /> : <span className="marquee-dot" aria-hidden="true" />}
      {fr ? french : en}
    </li>
  ));

  return (
    <div className="workflow-marquee" data-motion-region>
      <div className="marquee-track">
        <ul className="marquee-list" role="list" aria-label={fr ? 'Étapes de documentation et spécialités' : 'Documentation steps and specialties'}>
          {pills}
        </ul>
        <ul className="marquee-list" aria-hidden="true">{pills}</ul>
      </div>
    </div>
  );
}
