import {useUiTranslation} from '@/hooks/useUiTranslation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { apiPost } from '@/lib/api/client';
import { ONTARIO_EAP, ONTARIO_FORMULARY, ontarioFormularyLinks } from '@/lib/provinces';
import {DrugReferencePanel} from './DrugReferencePanel';
import {CoveragePaperwork} from './CoveragePaperwork';
import {VisitDrugPicker,type PickedProduct} from './VisitDrugPicker';
import type {CoverageChart,CoverageListing} from '@/lib/coveragePaperwork';

const labels = {
  'limited-use': 'Limited Use benefit — check the criteria for this exact product.',
  'listed': 'Listed in the Ontario formulary — verify benefit conditions and product notes.',
  'non-benefit': 'Recorded in the Comparative Drug Index as not a formulary benefit.',
  'not-found': 'No exact listing in this snapshot. This does not rule out other funding.',
  'outdated': 'No current snapshot. Check the live Ministry formulary before relying on a listing.',
};
type Listing = CoverageListing;
const external = {target:'_blank', rel:'noopener noreferrer', referrerPolicy:'no-referrer'} as const;

export function OntarioDrugCoverage({ productDin,chart }: { productDin?:string;chart?:CoverageChart }) {
  const ui=useUiTranslation();
  const [din,setDin]=useState(productDin ?? ''),[listing,setListing]=useState<Listing|null>(null);
  const [busy,setBusy]=useState(false),[failed,setFailed]=useState(false);
  const seq=useRef(0);
  const [manualRevision,setManualRevision]=useState(0);
  useEffect(() => () => { seq.current++; }, []);
  function changeDin(value:string){seq.current++;setDin(value);setListing(null);setBusy(false);setFailed(false);}
  async function checkDin(value:string,pick?:PickedProduct) {
    if (!/^\d{8}$/.test(value)) return;
    setDin(value);
    const token=++seq.current; setBusy(true); setFailed(false); setListing(null);
    try {
      const {data,error}=await apiPost<Listing>('/clinical/health-canada-drugs/ontario-coverage',{din:value});
      if (token!==seq.current) return;
      if (error || !data || data.din!==value || !Object.prototype.hasOwnProperty.call(labels,data.status)) setFailed(true);
      else if(pick&&data.strength&&data.form&&(pick.strength!==data.strength||pick.form!==data.form||pick.name!==data.name))setFailed(true);
      else if(pick?.directoryVerified&&(!data.name||!data.strength||!data.form))setListing({...data,name:pick.name,strength:pick.strength,form:pick.form,identitySource:'Health Canada DPD'});
      else setListing(data);
    } catch { if(token===seq.current)setFailed(true); }
    finally { if(token===seq.current)setBusy(false); }
  }
  function lookup(event:FormEvent){event.preventDefault();if(!busy)void checkDin(din);}
  const links=ontarioFormularyLinks(din, listing?.criteriaGroup);
  return <details className="mt-3 space-y-2 rounded border p-3 text-sm">
    <summary className="cursor-pointer font-medium">{ui("Ontario drug coverage (ODB)")}</summary>
    <p>{ui('Coverage is checked by exact product identifier. Ontario name searches stay on this server.')}</p>
    {!productDin&&<VisitDrugPicker key={manualRevision} onClear={()=>changeDin('')} onConfirm={p=>void checkDin(p.din,p)}/>}
    <form className="flex flex-wrap items-end gap-2" onSubmit={lookup}>
      {productDin ? <span>{ui('DIN {din}',{din})}</span> : <label>{ui("Product identifier (DIN, PIN or NPN)")}<input className="block rounded border bg-background p-2" inputMode="numeric" autoComplete="off" maxLength={8} value={din} onChange={e=>{changeDin(e.target.value);setManualRevision(v=>v+1);}}/></label>}
      <Button type="submit" size="sm" variant="outline" disabled={busy||!/^\d{8}$/.test(din)}>{ui(busy?'Checking…':'Check Ontario listing')}</Button>
    </form>
    {/^[0-9]{8}$/.test(din)&&<DrugReferencePanel key={din} din={din}/>}
    {failed && <p role="alert">{ui("The Ontario snapshot could not be checked. Retry or open the Ministry formulary.")}</p>}
    {listing && <div role="status"><p className="font-medium">{ui(labels[listing.status])}</p>
      {listing.name && <p>{[listing.name,listing.strength,listing.form].filter(Boolean).join(' · ')}</p>}
      {listing.identitySource&&<p>{ui('Presentation from Health Canada; coverage status from Ontario.')}</p>}
      <p>{ui('Product identifier {id} · Ministry snapshot effective {date}',{id:listing.din,date:listing.effective})}</p></div>}
    <div className="flex flex-wrap gap-3 underline">
      <a href={listing && !['not-found','outdated'].includes(listing.status)?links.product:ONTARIO_FORMULARY} {...external}>{ui("Live Ministry formulary")}</a>
      {links.criteria && <a href={links.criteria} {...external}>{ui("Full Limited Use criteria, reason codes and authorization periods")}</a>}
      <a href={ONTARIO_EAP} {...external}>{ui("Exceptional Access Program")}</a>
    </div>
    <p className="text-muted-foreground">{ui("A listing does not confirm patient eligibility, reimbursement or EAP approval. No reason code is selected and no application is sent.")}</p>
    {listing&&<CoveragePaperwork key={JSON.stringify([chart?.physicianId,chart?.patientId,listing.din,listing.effective])} listing={listing} chart={chart}/>}
    <p className="text-xs">{ui("Contains information from the Ontario Ministry of Health licensed under the")} <a className="underline" href="https://www.ontario.ca/page/open-government-licence-ontario" {...external}>{ui("Open Government Licence – Ontario")}</a>.</p>
  </details>;
}
