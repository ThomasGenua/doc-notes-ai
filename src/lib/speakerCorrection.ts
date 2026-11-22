import type {TranscriptSpeaker,TranscriptTurn} from '@/types/medical';

export type RoleChange={index:number;speaker:TranscriptSpeaker;participant?:string};
// The original edited text and turns remain the workspace's active values until review.
export type SpeakerFork={changes:RoleChange[];edited?:string};
export type PreviousSpeakerDraft={note:string;changes:RoleChange[]};
export const MAX_SPEAKER_VERSIONS=5;
export function changeRole(turns:TranscriptTurn[],fork:SpeakerFork,change:RoleChange):SpeakerFork{
  const old=turns[change.index];if(!old)return fork;
  const next={...change,participant:change.participant?.trimStart()||undefined};
  const changes=fork.changes.filter(c=>c.index!==next.index);
  if(next.speaker!==old.speaker||next.participant!==old.participant)changes.push(next);
  return {...fork,changes:changes.sort((a,b)=>a.index-b.index)};
}
export function correctedTurns(turns:TranscriptTurn[],changes:RoleChange[]){
  const byIndex=new Map(changes.map(c=>[c.index,c]));return turns.map((t,i)=>{
    const c=byIndex.get(i);return c?{...t,speaker:c.speaker,participant:c.participant}:t;
  });
}
