import {lookupGuidance,type GuidanceResult} from './canadianGuidance';
import type {GuidanceRelease} from './canadianGuidanceCatalog';
export {editorialPacket,editorialPackets} from './guidanceEditorialPackets';
export async function verifiedPacketAnswers(questions:readonly string[],day:string,releases:readonly GuidanceRelease[]){
  const matches=await Promise.all(questions.map(q=>lookupGuidance(q,day,{releases})));
  return matches.filter((x):x is Extract<GuidanceResult,{kind:'reviewed'}>=>x.kind==='reviewed');
}
