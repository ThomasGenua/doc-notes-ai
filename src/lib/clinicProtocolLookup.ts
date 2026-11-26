import type {ClinicProtocolSource} from './api/database.types';
const stop=new Set('a an the how what which who where when why do does did can is are for to this that our your here clinic protocol please need needs require required requirement requirements according before after at in of should and or with from'.split(' '));
function terms(s:string){return new Set((s.toLowerCase().match(/[\p{L}\p{N}]+/gu)??[]).filter(w=>!stop.has(w)&&w.length>1).map(w=>w.length>4?w.replace(/s$/,''):w));}
export function rankPassages(question:string,sources:ClinicProtocolSource[]){
  const keywords=terms(question);if(!keywords.size)return [];
  return sources.flatMap(source=>{
    const name=terms(source.name);
    const rows=source.body.split(/\r?\n\s*\r?\n/).map((text,index)=>{
      const words=terms(text),hits=[...keywords].filter(k=>words.has(k)),context=[...keywords].filter(k=>name.has(k)&&!words.has(k));
      return {source,text,index,hits:hits.length+context.length,score:hits.length*2+context.length,bodyMatch:hits.length>0};
    }).filter(x=>x.bodyMatch&&x.hits>=Math.min(2,keywords.size));
    return rows.sort((a,b)=>b.score-a.score||a.index-b.index).slice(0,1);
  }).sort((a,b)=>b.score-a.score||a.source.name.localeCompare(b.source.name)).slice(0,5);
}
