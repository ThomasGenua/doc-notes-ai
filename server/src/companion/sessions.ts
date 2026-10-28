import {createHash,randomBytes,randomInt,randomUUID} from 'node:crypto';
export class PairingError extends Error {constructor(public status:number,message:string){super(message);}}
export const companionEnabled=(configured:boolean,production:boolean)=>configured&&!production;
type Role='desktop'|'phone';
type Description={type:'offer'|'answer';sdp:string};
interface Pair {id:string;owner:string;patientId:string;visitId:string;identityHash:string;inviteHash:string;desktopHash:string;phoneHash:string|null;code:string;expires:number;approved:boolean;last:Record<Role,number>;offer:Description|null;answer:Description|null}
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
    const p:Pair={id:randomUUID(),owner,patientId,visitId,identityHash,inviteHash:hash(invite),desktopHash:hash(participant),phoneHash:null,code:String(randomInt(100000,1000000)),expires:now+120_000,approved:false,last:{desktop:now,phone:now},offer:null,answer:null};
    this.pairs.set(p.id,p);return {id:p.id,invite,participant,code:p.code,expiresAt:new Date(p.expires).toISOString()};
  }
  join(owner:string,invite:string){
    this.prune();const p=[...this.pairs.values()].find(p=>p.owner===owner&&p.inviteHash===hash(invite));
    if(!p||p.phoneHash)throw new PairingError(404,'Pairing is expired, already used, or unavailable to this account.');
    const participant=secret();p.phoneHash=hash(participant);p.inviteHash='';p.last.phone=this.now();
    return {id:p.id,participant,code:p.code,patientId:p.patientId,visitId:p.visitId,expiresAt:new Date(p.expires).toISOString()};
  }
  get(owner:string,id:string,role:Role,participant:string){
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
    const p=this.get(owner,id,role,participant);p.last[role]=this.now();
    if(description){
      if(!p.approved)throw new PairingError(409,'Confirm both devices before sending audio.');
      if(description.type!==(role==='desktop'?'offer':'answer')||!description.sdp||description.sdp.length>20_000||
        (description.sdp.match(/^m=audio /gm)??[]).length!==1||/^m=(?!audio )/m.test(description.sdp))throw new PairingError(400,'Only one audio stream is permitted.');
      if(role==='phone'&&!p.offer)throw new PairingError(409,'No desktop offer is available.');
      const key=role==='desktop'?'offer':'answer';
      if(p[key]&&JSON.stringify(p[key])!==JSON.stringify(description))throw new PairingError(409,'Changed signalling requires a new pairing.');
      p[key]=description;
    }
    return {approved:p.approved,phoneJoined:!!p.phoneHash,description:role==='desktop'?p.answer:p.offer,expiresAt:new Date(p.expires).toISOString()};
  }
  close(owner:string,id:string,role:Role,participant:string){
    if(!this.pairs.has(id))return {closed:true};
    this.get(owner,id,role,participant);this.pairs.delete(id);return {closed:true};
  }
}
