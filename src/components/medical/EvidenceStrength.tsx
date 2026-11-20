import {evidenceStrength} from '@/lib/evidenceStrength';
import type {EvidenceSource} from '@/lib/researchWorkbench';

export function CitedStrength({pmid,sources}:{pmid:string;sources:EvidenceSource[]}){
  const source=sources.find(s=>s.pmid===pmid);
  return source ? <EvidenceStrength source={source}/> : null;
}

export function EvidenceStrength({source}:{source:EvidenceSource}){
  const profile=evidenceStrength(source);
  return <details className="space-y-2 rounded border p-2 text-sm">
    <summary className="cursor-pointer font-medium">Evidence strength &amp; applicability · PMID {source.pmid}</summary>
    {profile.flagged && <p role="alert">Publication notice or correction flag: check the original record before relying on this citation.</p>}
    {profile.designs.length ? profile.designs.map(d=><p key={d.label}><strong>{d.label}.</strong> {d.check}</p>)
      : <p>No supported study design identified from the indexed publication types. Read the methods.</p>}
    <p>Study design is not a certainty grade. A rating belongs to the outcome the authors assessed, not every claim citing this paper.</p>
    <dl className="space-y-2">{profile.fields.map(f=><div key={f.label}><dt className="font-medium">{f.label}</dt>
      <dd>{f.excerpts.length ? f.excerpts.map((e,i)=><blockquote key={i} cite={source.url} className="border-l-2 pl-2" translate="no">{e.heading}: {e.text}</blockquote>)
        : 'Not identified in the available abstract structure or wording. Check the full text.'}</dd></div>)}</dl>
    <p>Applicability to this patient or to Canadian practice has not been assessed. Check eligibility, setting, absolute effects and harms.</p>
    <a className="underline" href={source.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Open original PubMed record · {source.pmid}</a>
  </details>;
}
