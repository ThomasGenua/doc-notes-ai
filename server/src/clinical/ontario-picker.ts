import { z } from 'zod';
import { ontarioListing, type OntarioIndex } from './ontario-formulary.js';

export const pickerRequest = z.object({
  query: z.string().trim().min(2).max(80),
  source: z.enum(['ontario', 'directory']),
}).strict();
type Directory = { search(query: string): Promise<{ partial?: boolean; products: Array<{ din: string|null; brandName: string|null }> }> };
const fold = (v: string) => v.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
export async function findOntarioProducts(input:z.infer<typeof pickerRequest>, index:OntarioIndex, directory:Directory, now=new Date()) {
  const exact = (din:string, fallback:string) => {
    const row=ontarioListing(din,index,now);
    return {din,name:('name' in row && row.name) || fallback,strength:('strength' in row && row.strength) || '',form:('form' in row && row.form) || ''};
  };
  // Never attach clinical/coverage classifications to a name-only result.
  if(input.source==='directory'){
    const r=await directory.search(input.query),seen=new Set<string>();
    const items=r.products.flatMap(p=>{
      if(!p.din||!/^\d{8}$/.test(p.din)||seen.has(p.din))return [];
      seen.add(p.din);return [exact(p.din,p.brandName??'')];
    });
    return {items,partial:Boolean(r.partial)||items.length>=8,effective:index.effective};
  }
  if(ontarioListing('00000000',index,now).status==='outdated')return {items:[],partial:false,outdated:true,effective:index.effective};
  const term=fold(input.query);
  const matches=Object.entries(index.products).filter(([,p])=>fold(p[0]).includes(term))
    .sort(([a,x],[b,y])=>Number(fold(y[0])===term)-Number(fold(x[0])===term)||x[0].localeCompare(y[0],'en')||a.localeCompare(b));
  return {items:matches.slice(0,20).map(([din,p])=>exact(din,p[0])),partial:matches.length>20,effective:index.effective};
}
