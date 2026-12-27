import {createHash,randomBytes,randomInt,randomUUID} from 'node:crypto';
export class PairingError extends Error {constructor(public status:number,message:string){super(message);}}
export interface IceServerConfig {urls:string[];username?:string;credential?:string}
export interface TurnConfig {TURN_URL?:string|undefined;TURN_USERNAME?:string|undefined;TURN_CREDENTIAL?:string|undefined}
/**
 * A production capture session needs a relay: host candidates alone only work
 * on the same LAN, and silently falling back to them is the failure this
 * function exists to prevent. Development may still run without TURN for local
 * qualification.
 */
export const companionEnabled=(configured:boolean,production:boolean,turnConfigured=false)=>configured&&(!production||turnConfigured);
export function companionRefusal(configured:boolean,production:boolean,turnConfigured:boolean):string|null {
  if(!configured)return 'Phone capture is disabled. Set COMPANION_PAIRING_ENABLED=true only for an approved deployment.';
  if(production&&!turnConfigured)return 'Phone capture requires a TURN relay in production. Configure TURN_URL, TURN_USERNAME and TURN_CREDENTIAL; host candidates alone are not accepted.';
  return null;
}
export function companionIceServers(env:TurnConfig):IceServerConfig[] {
  if(!env.TURN_URL||!env.TURN_USERNAME||!env.TURN_CREDENTIAL)return [];
  const urls=env.TURN_URL.split(',').map(url=>url.trim()).filter(Boolean);
  if(!urls.length)return [];
  return [{urls,username:env.TURN_USERNAME,credential:env.TURN_CREDENTIAL}];
}
type Role='desktop'|'phone';
type Description={type:'offer'|'answer';sdp:string};
interface Pair {id:string;owner:string;patientId:string;visitId:string;identityHash:string;inviteHash:string;desktopHash:string;phoneHash:string|null;code:string;expires:number;approved:boolean;last:Record<Role,number>;offer:Description|null;answer:Description|null;revision:number}
function validDescription(role:Role,description:Description):boolean {
  return description.type===(role==='desktop'?'offer':'answer')&&Boolean(description.sdp)&&description.sdp.length<=20_000&&
    (description.sdp.match(/^m=audio /gm)??[]).length===1&&!/^m=(?!audio )/m.test(description.sdp);
}
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const secret=()=>randomBytes(32).toString('base64url');
/** Ephemeral signalling only. Never stores audio, transcripts or patient names.
 * Single-process development only; a restart ends every pairing. */
export class CompanionSessions {
  private pairs=new Map<string,Pair>();
  constructor(private now=()=>Date.now()){}
  private prune(){for(const [id,p] of this.pairs)if(p.expires<=this.now()||(p.phoneHash&&Math.min(p.last.desktop,p.last.phone)<this.now()-20_000))this.pairs.delete(id);}
  create(owner:string,patientId:string,visitId:string,identityHash:string){
    this.prune();
    if([...this.pairs.values()].some(p=>p.owner===owner))throw new PairingError(409,'Close the existing phone pairing first.');
    if(this.pairs.size>=1000)throw new PairingError(503,'Pairing is temporarily unavailable.');
    const invite=secret(),participant=secret(),now=this.now();
    const p:Pair={id:randomUUID(),owner,patientId,visitId,identityHash,inviteHash:hash(invite),desktopHash:hash(participant),phoneHash:null,code:String(randomInt(100000,1000000)),expires:now+120_000,approved:false,last:{desktop:now,phone:now},offer:null,answer:null,revision:0};
    this.pairs.set(p.id,p);return {id:p.id,invite,participant,code:p.code,expiresAt:new Date(p.expires).toISOString()};
  }
  join(owner:string,invite:string){
    this.prune();const p=[...this.pairs.values()].find(p=>p.owner===owner&&p.inviteHash===hash(invite));
    if(!p||p.phoneHash)throw new PairingError(404,'Pairing is expired, already used, or unavailable to this account.');
    const participant=secret();p.phoneHash=hash(participant);p.inviteHash='';p.last.phone=this.now();
    return {id:p.id,participant,code:p.code,patientId:p.patientId,visitId:p.visitId,expiresAt:new Date(p.expires).toISOString()};
  }
  get(owner:string,id:string,role:Role,participant:string){
    // Every caller reaches the pair through here, and the role keys p.last on
    // the way back, so a value outside the two known roles is refused here even
    // if a caller's TypeScript type was looser than it claimed.
    if(role!=='desktop'&&role!=='phone')throw new PairingError(400,'Invalid pairing role.');
    this.prune();const p=this.pairs.get(id);
    if(!p||p.owner!==owner||hash(participant)!==(role==='desktop'?p.desktopHash:p.phoneHash))throw new PairingError(404,'Pairing ended or is unavailable. Pair again explicitly.');
    return p;
  }
  approve(owner:string,id:string,participant:string,code:string){
    const p=this.get(owner,id,'desktop',participant);
    if(!p.phoneHash||code!==p.code)throw new PairingError(409,'Check the same pairing code on both devices.');
    if(!p.approved){p.approved=true;p.expires=this.now()+90*60_000;}
    return {approved:true};
  }
  exchange(owner:string,id:string,role:Role,participant:string,description:Description|null){
    const p=this.get(owner,id,role,participant);p.last[role==='phone'?'phone':'desktop']=this.now();
    if(description){
      if(!p.approved)throw new PairingError(409,'Confirm both devices before sending audio.');
      if(!validDescription(role,description))throw new PairingError(400,'Only one audio stream is permitted.');
      if(role==='phone'&&!p.offer)throw new PairingError(409,'No desktop offer is available.');
      const key=role==='desktop'?'offer':'answer';
      if(p[key]&&JSON.stringify(p[key])!==JSON.stringify(description))throw new PairingError(409,'Changed signalling requires a new pairing.');
      p[key]=description;
    }
    return {approved:p.approved,phoneJoined:!!p.phoneHash,description:role==='desktop'?p.answer:p.offer,revision:p.revision,expiresAt:new Date(p.expires).toISOString()};
  }
  /** ICE restart on the same encounter: replaces one side of the negotiation
   * without creating a second pair or a second audio track. */
  renegotiate(owner:string,id:string,role:Role,participant:string,description:Description){
    const p=this.get(owner,id,role,participant);p.last[role==='phone'?'phone':'desktop']=this.now();
    if(!p.approved)throw new PairingError(409,'Confirm both devices before reconnecting audio.');
    if(!validDescription(role,description))throw new PairingError(400,'Only one audio stream is permitted.');
    if(role==='desktop'){p.offer=description;p.answer=null;}
    else {if(!p.offer)throw new PairingError(409,'No desktop offer is available.');p.answer=description;}
    p.revision++;
    return {approved:p.approved,phoneJoined:!!p.phoneHash,description:role==='desktop'?p.answer:p.offer,revision:p.revision,expiresAt:new Date(p.expires).toISOString()};
  }
  close(owner:string,id:string,role:Role,participant:string){
    if(!this.pairs.has(id))return {closed:true};
    this.get(owner,id,role,participant);this.pairs.delete(id);return {closed:true};
  }
}
