import type {GuidanceTopic,GuidanceFinding} from './canadianGuidanceCatalog';
import {parseCalendarDate} from './calendarDate';
import {editorialPacket} from './guidanceEditorialPackets';
const object=(v:unknown,keys:string[]):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.prototype.hasOwnProperty.call(v,k));
const text=(v:unknown,max:number):v is string=>typeof v==='string'&&v.trim().length>0&&v.length<=max;
const iso=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!!parseCalendarDate(v);
function finding(v:unknown):v is GuidanceFinding{
  return object(v,['title','authors','jurisdiction','url','published','updated','licence','locator','summary','passage'])&&text(v.title,400)&&text(v.authors,350)&&
    (v.jurisdiction==='Canada'||v.jurisdiction==='Ontario')&&typeof v.url==='string'&&/^https:\/\/doi\.org\/10\.\d{4,9}\/[a-z0-9._-]+$/i.test(v.url)&&iso(v.published)&&(v.updated===null||iso(v.updated)&&v.updated>=v.published)&&
    v.licence==='CC BY 4.0'&&text(v.locator,600)&&text(v.summary,1500)&&text(v.passage,1000);
}
// The packet's scope and question are part of the release digest. Changing either withholds the old answer.
export function editorialCandidates(raw:unknown):GuidanceTopic[]{
  if(!Array.isArray(raw)||raw.length>24)throw Error('Invalid editorial catalog.');
  const seen=new Set<string>();
  return (raw as unknown[]).map(r=>{
    if(!object(r,['category','question','finding','withdrawn'])||!text(r.category,80)||!text(r.question,200)||!finding(r.finding)||typeof r.withdrawn!=='boolean')throw Error('Invalid editorial question or licensed finding.');
    const packet=editorialPacket(r.category),idx=packet?.questions.indexOf(r.question)??-1;
    if(!packet||idx<0||r.category==='sleep')throw Error('Candidate must match an exact unused editorial question.');
    const id='editorial-'+r.category+'-'+(idx+1);
    if(seen.has(id))throw Error('Duplicate editorial candidate.');seen.add(id);
    return {id,question:r.question,aliases:[],findings:[r.finding],differences:null,withdrawn:r.withdrawn,editorialScope:{population:packet.population,excludes:packet.excludes}};
  });
}
