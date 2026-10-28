import {apiPost} from './api/client';
export interface Pairing {id:string;participant:string;code:string;expiresAt:string;invite?:string;patientId?:string;visitId?:string;identity?:{first_name:string;last_name:string;date_of_birth:string|null}}
export type CompanionState='waiting'|'joined'|'approved'|'sharing'|'connected'|'ended';
interface Exchange {approved:boolean;phoneJoined:boolean;description:RTCSessionDescriptionInit|null;expiresAt:string}
type Request=<T>(path:string,body:unknown)=>Promise<{data:T|null;error:{message:string}|null}>;

/** Audio-only, direct WebRTC. No relay, third-party STUN, playback or phone
 * recording. UI state and server heartbeats are independent of media state. */
export class PhoneCompanion {
  private pair:Pairing|null=null;
  private peer:RTCPeerConnection|null=null;
  private media:MediaStream|null=null;
  private received:MediaStream|null=null;
  private local:RTCSessionDescriptionInit|null=null;
  private ended=false;
  private timer:ReturnType<typeof setTimeout>|null=null;
  private watchdog:ReturnType<typeof setInterval>|null=null;
  private lastReply=Date.now();
  private approved=false;
  private opening=false;
  constructor(private role:'desktop'|'phone',private onState:(state:CompanionState)=>void,private onAudio:(stream:MediaStream|null)=>void,private onError:(message:string)=>void,private request:Request=apiPost){}
  private body(){if(!this.pair)throw Error('Pairing is not ready.');return {id:this.pair.id,role:this.role,participant:this.pair.participant};}
  private async call<T>(action:string,body:unknown):Promise<T>{
    let timeout:ReturnType<typeof setTimeout>|undefined;
    try{
      const result=await Promise.race([this.request<T>(`/companion/${action}`,body),new Promise<never>((_,reject)=>{timeout=setTimeout(()=>reject(Error('Pairing connection timed out.')),8000);})]);
      if(this.ended)throw Error('Pairing ended.');
      if(result.error||!result.data)throw Error(result.error?.message??'Pairing response unavailable.');
      this.lastReply=Date.now();return result.data;
    }finally{clearTimeout(timeout);}
  }
  async create(patientId:string,visitId:string){
    this.pair=await this.call<Pairing>('create',{patientId,visitId});this.begin();return this.pair;
  }
  async join(invite:string){this.pair=await this.call<Pairing>('join',{invite});this.begin();return this.pair;}
  private begin(){
    this.onState('waiting');this.lastReply=Date.now();
    document.addEventListener('visibilitychange',this.visibility);
    window.addEventListener('pagehide',this.end);
    window.addEventListener('gptdoc:desktop-lock',this.end);
    this.watchdog=setInterval(()=>{if(Date.now()-this.lastReply>12_000)this.fail('Phone connection was interrupted. Pair again explicitly.');},1000);
    void this.poll();
  }
  private visibility=()=>{if(document.hidden)this.close();};
  private end=()=>this.close();
  async approve(){if(this.role!=='desktop')return;await this.call('approve',{...this.body(),code:this.pair!.code});}
  /** Only called from the phone's explicit consented Share audio button. */
  async share(){
    if(this.role!=='phone'||!this.approved||this.media||this.opening||this.ended)return;
    this.opening=true;
    try{
      const media=await navigator.mediaDevices.getUserMedia({audio:true,video:false});
      if(this.ended){media.getTracks().forEach(t=>t.stop());return;}
      if(media.getAudioTracks().length!==1||media.getVideoTracks().length){media.getTracks().forEach(t=>t.stop());throw Error('One microphone stream is required.');}
      this.media=media;media.getAudioTracks()[0]!.onended=()=>this.fail('Phone microphone stopped.');
      this.onState('sharing');
    }catch{if(!this.ended)this.fail('Phone microphone is unavailable. Check permissions and pair again.');}
    finally{this.opening=false;}
  }
  private ensurePeer(){
    if(this.peer)return this.peer;
    const peer=new RTCPeerConnection({iceServers:[]});this.peer=peer;
    peer.ontrack=event=>{
      if(this.ended||this.role!=='desktop'||event.track.kind!=='audio'){event.track.stop();return;}
      this.received=new MediaStream([event.track]);this.onAudio(this.received);
      event.track.onended=()=>this.fail('Phone audio ended.');
    };
    peer.onconnectionstatechange=()=>{
      if(this.ended)return;
      if(peer.connectionState==='connected')this.onState('connected');
      if(['disconnected','failed','closed'].includes(peer.connectionState))this.fail('Phone audio connection ended. Pair again explicitly.');
    };
    return peer;
  }
  private async gather(peer:RTCPeerConnection){
    if(peer.iceGatheringState!=='complete')await new Promise<void>((resolve,reject)=>{
      const finish=(ok:boolean)=>{clearTimeout(timer);peer.removeEventListener('icegatheringstatechange',changed);if(ok)resolve();else reject(Error('Local network connection unavailable.'));};
      const changed=()=>{if(peer.iceGatheringState==='complete')finish(true);};
      const timer=setTimeout(()=>finish(false),5000);peer.addEventListener('icegatheringstatechange',changed);
    });
    if(this.ended)throw Error('Pairing ended.');
    if(!peer.localDescription)throw Error('Audio negotiation failed.');
    this.local={type:peer.localDescription.type,sdp:peer.localDescription.sdp};
  }
  private async poll(){
    if(this.ended)return;
    try{
      const reply=await this.call<Exchange>('exchange',{...this.body(),description:this.local});
      this.approved=reply.approved;
      if(!reply.approved)this.onState(reply.phoneJoined?'joined':'waiting');
      else if(!this.peer&&!this.media)this.onState('approved');
      if(reply.approved&&this.role==='desktop'){
        const peer=this.ensurePeer();
        if(!peer.localDescription){peer.addTransceiver('audio',{direction:'recvonly'});await peer.setLocalDescription(await peer.createOffer());await this.gather(peer);}
        if(reply.description&&!peer.remoteDescription)await peer.setRemoteDescription(reply.description);
      }
      if(reply.approved&&this.role==='phone'&&reply.description&&this.media){
        const peer=this.ensurePeer();
        if(!peer.localDescription){await peer.setRemoteDescription(reply.description);if(this.ended)return;peer.addTrack(this.media.getAudioTracks()[0]!,this.media);await peer.setLocalDescription(await peer.createAnswer());await this.gather(peer);}
      }
      if(!this.ended)this.timer=setTimeout(()=>void this.poll(),2000);
    }catch{if(!this.ended)this.fail('Phone pairing ended or could not be verified. Pair again explicitly.');}
  }
  private fail(message:string){this.onError(message);this.close();}
  close(){
    if(this.ended)return;this.ended=true;clearTimeout(this.timer??undefined);clearInterval(this.watchdog??undefined);
    document.removeEventListener('visibilitychange',this.visibility);window.removeEventListener('pagehide',this.end);window.removeEventListener('gptdoc:desktop-lock',this.end);
    if(this.peer){this.peer.onconnectionstatechange=null;this.peer.ontrack=null;this.peer.close();}
    for(const s of [this.media,this.received])s?.getTracks().forEach(t=>{t.onended=null;t.stop();});
    this.media=null;this.received=null;this.onAudio(null);this.onState('ended');
    if(this.pair)void this.request('/companion/close',this.body()).catch(()=>undefined);
    this.local=null;
  }
}
