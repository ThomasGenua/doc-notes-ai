import {useUiTranslation} from '@/hooks/useUiTranslation';
import {evidenceDesigns,evidenceFieldLabels,evidenceStrength} from '@/lib/evidenceStrength';
import type {EvidenceSource} from '@/lib/researchWorkbench';

export function CitedStrength({pmid,sources}:{pmid:string;sources:EvidenceSource[]}){
  const source=sources.find(s=>s.pmid===pmid);
  return source ? <EvidenceStrength source={source}/> : null;
}

export function EvidenceStrength({source}:{source:EvidenceSource}){
  const ui=useUiTranslation();
  const profile=evidenceStrength(source);
  return <details className="space-y-2 rounded border p-2 text-sm">
    <summary className="cursor-pointer font-medium">{ui('Evidence strength & applicability · PMID {pmid}',{pmid:source.pmid})}</summary>
    {profile.flagged && <p role="alert">{ui("Publication notice or correction flag: check the original record before relying on this citation.")}</p>}
    {profile.designs.length ? profile.designs.map(d=><p key={d.id}><strong>{ui(evidenceDesigns[d.id].label)}.</strong> {ui(evidenceDesigns[d.id].check)}</p>)
      : <p>{ui("No supported study design identified from the indexed publication types. Read the methods.")}</p>}
    <p>{ui("Study design is not a certainty grade. A rating belongs to the outcome the authors assessed, not every claim citing this paper.")}</p>
    <dl className="space-y-2">{profile.fields.map(f=><div key={f.id}><dt className="font-medium">{ui(evidenceFieldLabels[f.id])}</dt>
      <dd>{f.excerpts.length ? f.excerpts.map((e,i)=><blockquote key={i} cite={source.url} className="border-l-2 pl-2" translate="no">{e.heading}: {e.text}</blockquote>)
        : ui('Not identified in the available abstract structure or wording. Check the full text.')}</dd></div>)}</dl>
    <p>{ui("Applicability to this patient or to Canadian practice has not been assessed. Check eligibility, setting, absolute effects and harms.")}</p>
    <a className="underline" href={source.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{ui('Open original PubMed record · {pmid}',{pmid:source.pmid})}</a>
  </details>;
}
