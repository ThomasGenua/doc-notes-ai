import {apiPost, type Result} from './api/client';
import {createPcmCapture,pcmResampler} from './pcmCapture';
import type {CompanionOfflineQueue,QueueUsage} from './companion/offlineQueue';
import {companionBuildRefusal} from './companion/gate';
import {mayRetry,reconnectDelay} from './companion/reconnect';

export interface IceServer{urls:string|string[];username?:string;credential?:string}
export interface Pairing {id:string;participant:string;code:string;expiresAt:string;invite?:string;patientId?:string;visitId?:string;identity?:{first_name:string;last_name:string;date_of_birth:string|null};iceServers?:IceServer[]}
/** `connected` is the live state; the other names are explicit so a phone
 * screen never has to infer "did it drop?" from a missing word. */
export type CompanionState='waiting'|'joined'|'approved'|'sharing'|'reconnecting'|'offline-queued'|'connected'|'ended';
interface Exchange {approved:boolean;phoneJoined:boolean;description:RTCSessionDescriptionInit|null;revision?:number;expiresAt:string}
type Request=<T>(path:string,body:unknown)=>Promise<Result<T>>;
interface CaptureGraph{dispose:()=>void}
export interface OfflineHandoffResult{recordingId:string;uploaded:number;verified:true}

/** Audio-only, direct WebRTC. A production build must set
 * VITE_PHONE_COMPANION=1 and the server must supply TURN; development keeps the
 * same-account LAN prototype. The phone records nothing unless it is buffering
 * encrypted chunks while the media link is down. */
export class PhoneCompanion {
  private pair:Pairing|null=null;
  private peer:RTCPeerConnection|null=null;
  private media:MediaStream|null=null;
  private received:MediaStream|null=null;
  private local:RTCSessionDescriptionInit|null=null;
  private remoteSdp:string|null=null;
  private ended=false;
  private timer:ReturnType<typeof setTimeout>|null=null;
  private retryTimer:ReturnType<typeof setTimeout>|null=null;
  private watchdog:ReturnType<typeof setInterval>|null=null;
  private lastReply=Date.now();
  private approved=false;
  private opening=false;
  private trackAdded=false;
  private reconnectAttempt=0;
  private reconnecting=false;
  private retryingSignalling=false;
  private queue:CompanionOfflineQueue|null=null;
  private encounterId='';
  private onQueueUsage:((usage:QueueUsage)=>void)|null=null;
  private handoff:(()=>Promise<OfflineHandoffResult>)|null=null;
  private capture:CaptureGraph|null=null;
  private pcmTail:Int16Array[]=[];
  private pcmSamples=0;
  private chunkIndex=0;
  private queueChain:Promise<void>=Promise.resolve();
  private queueBlocked=false;
  private flushing=false;
  constructor(private role:'desktop'|'phone',private onState:(state:CompanionState)=>void,private onAudio:(stream:MediaStream|null)=>void,private onError:(message:string)=>void,private request:Request=apiPost){}
  get isEnded(){return this.ended;}
  private body(){if(!this.pair)throw Error('Pairing is not ready.');return {id:this.pair.id,role:this.role,participant:this.pair.participant};}
  private gate(){
    const refusal=companionBuildRefusal(import.meta.env.PROD,import.meta.env.VITE_PHONE_COMPANION);
    if(refusal)throw Error(refusal);
  }
  private async call<T>(action:string,body:unknown):Promise<T>{
    let timeout:ReturnType<typeof setTimeout>|undefined;
    try{
      const result=await Promise.race([this.request<T>(`/companion/${action}`,body),new Promise<never>((_,reject)=>{timeout=setTimeout(()=>reject(Error('Pairing connection timed out.')),8000);})]);
      if(this.ended)throw Error('Pairing ended.');
      if (result.error || !result.data) {
        const status = result.error?.status;
        // The other device can end the session while media is still flowing.
        // Stop capture on a definitive refusal. Network failures can reconnect.
        if (this.pair && (status === 401 || status === 403 || status === 404 || status === 410)) {
          this.pair = null; // No further requests with a revoked pairing.
          this.close();
        }
        throw Error(result.error?.message ?? 'Pairing response unavailable.');
      }
      this.lastReply=Date.now();return result.data;
    }finally{clearTimeout(timeout);}
  }
  async create(patientId:string,visitId:string){
    this.gate();this.pair=await this.call<Pairing>('create',{patientId,visitId});this.begin();return this.pair;
  }
  async join(invite:string){this.gate();this.pair=await this.call<Pairing>('join',{invite});this.begin();return this.pair;}
  /** Wires the encrypted queue and the existing upload/commit handoff. */
  setOfflineQueue(queue:CompanionOfflineQueue,encounterId:string,onUsage:(usage:QueueUsage)=>void,handoff:()=>Promise<OfflineHandoffResult>){
    this.queue=queue;this.encounterId=encounterId;this.onQueueUsage=onUsage;this.handoff=handoff;
  }
  private begin(){
    this.onState('waiting');this.lastReply=Date.now();
    document.addEventListener('visibilitychange',this.visibility);
    window.addEventListener('pagehide',this.end);
    window.addEventListener('gptdoc:desktop-lock',this.end);
    this.watchdog=setInterval(()=>{if(Date.now()-this.lastReply>12_000)this.beginReconnect(true);},1000);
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
      this.media=media;media.getAudioTracks()[0]!.onended=()=>this.beginReconnect(false);
      this.onState('sharing');
      await this.startPcmCapture(media);
    }catch{if(!this.ended)this.fail('Phone microphone is unavailable. Check permissions and pair again.');}
    finally{this.opening=false;}
  }
  private ensurePeer(){
    if(this.peer)return this.peer;
    const peer=new RTCPeerConnection({iceServers:(this.pair?.iceServers??[]) as RTCIceServer[]});this.peer=peer;
    peer.ontrack=event=>{
      if(this.ended||this.role!=='desktop'||event.track.kind!=='audio'){event.track.stop();return;}
      this.received=new MediaStream([event.track]);this.onAudio(this.received);
      event.track.onended=()=>this.beginReconnect(false);
    };
    peer.oniceconnectionstatechange=()=>this.iceChanged(peer);
    peer.onconnectionstatechange=()=>{
      if(this.ended)return;
      if(peer.connectionState==='connected')this.markLive();
      if(['disconnected','failed'].includes(peer.connectionState))this.beginReconnect(false);
    };
    return peer;
  }
  private iceChanged(peer:RTCPeerConnection){
    if(this.ended)return;
    if(peer.iceConnectionState==='connected'||peer.iceConnectionState==='completed')this.markLive();
    else if(peer.iceConnectionState==='disconnected'||peer.iceConnectionState==='failed')this.beginReconnect(false);
  }
  private markLive(){
    this.reconnectAttempt=0;this.reconnecting=false;this.retryingSignalling=false;
    this.onState('connected');
    void this.flushQueue();
  }
  private beginReconnect(signalling:boolean){
    if(this.ended)return;
    this.retryingSignalling=this.retryingSignalling||signalling;
    if(this.reconnecting)return;
    this.reconnecting=true;
    this.onState(this.queue?'offline-queued':'reconnecting');
    this.scheduleReconnect();
  }
  private scheduleReconnect(){
    if(this.ended||this.retryTimer)return;
    if(!mayRetry(this.reconnectAttempt)){
      this.onState(this.queue?'offline-queued':'reconnecting');
      this.onError('Phone audio could not reconnect after 5 attempts. Keep this page open and press Stop, then pair again explicitly.');
      return;
    }
    const delay=reconnectDelay(this.reconnectAttempt++);
    this.retryTimer=setTimeout(()=>{this.retryTimer=null;void this.attemptReconnect();},delay);
  }
  private async attemptReconnect(){
    if(this.ended)return;
    try{
      if(this.retryingSignalling||!this.peer||!this.media){this.retryingSignalling=false;await this.poll();return;}
      if(this.role==='desktop'){
        const peer=this.peer;
        const offer=await peer.createOffer({iceRestart:true});
        await peer.setLocalDescription(offer);await this.gather(peer);
        await this.call('renegotiate',{...this.body(),description:this.local});
      }
      // The phone waits for the desktop's restarted offer on the next poll.
      await this.poll();
      const peer=this.peer;
      if(!this.ended&&peer&&!['connected','completed'].includes(peer.iceConnectionState))this.scheduleReconnect();
    }catch{if(!this.ended)this.scheduleReconnect();}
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
        if(reply.description)await this.applyRemote(reply.description);
      }
      if(reply.approved&&this.role==='phone'&&reply.description&&this.media){
        const peer=this.ensurePeer();
        if(!peer.localDescription||this.remoteSdp!==reply.description.sdp)await this.applyRemote(reply.description);
      }
      if(!this.peer||['connected','completed'].includes(this.peer.iceConnectionState)){this.reconnecting=false;this.reconnectAttempt=0;this.retryingSignalling=false;}
      if(!this.ended)this.timer=setTimeout(()=>void this.poll(),2000);
    }catch{if(!this.ended)this.beginReconnect(true);}
  }
  private async applyRemote(description:RTCSessionDescriptionInit){
    const peer=this.ensurePeer();
    if(this.remoteSdp===description.sdp)return;
    if(this.ended)return;
    if(description.type==='answer'){
      if(peer.signalingState!=='have-local-offer')return;
      await peer.setRemoteDescription(description);this.remoteSdp=description.sdp;return;
    }
    if(this.role!=='phone')return;
    await peer.setRemoteDescription(description);this.remoteSdp=description.sdp;
    if(!this.trackAdded&&this.media){peer.addTrack(this.media.getAudioTracks()[0]!,this.media);this.trackAdded=true;}
    await peer.setLocalDescription(await peer.createAnswer());await this.gather(peer);
    await this.call('renegotiate',{...this.body(),description:this.local});
  }
  private async startPcmCapture(media:MediaStream){
    if(!this.queue)return;
    const AudioCtor=globalThis.AudioContext??(globalThis as unknown as {webkitAudioContext?:typeof AudioContext}).webkitAudioContext;
    if(!AudioCtor)return;
    try{
      const ctx=new AudioCtor(),source=ctx.createMediaStreamSource(media),convert=pcmResampler(ctx.sampleRate,16000);
      const graph=await createPcmCapture(ctx,block=>this.consume(convert(block)));
      const gain=ctx.createGain();gain.gain.value=0;graph.node.connect(gain);gain.connect(ctx.destination);
      this.capture={dispose:()=>{try{graph.dispose();source.disconnect();gain.disconnect();void ctx.close();}catch{/* already torn down */}}};
    }catch{this.onError('Offline buffering could not start on this browser. Live audio is unaffected; keep the page open.');}
  }
  private consume(samples:Int16Array){
    if(!samples.length||!this.queue||this.ended)return;
    this.pcmTail.push(samples);this.pcmSamples+=samples.length;
    while(this.pcmSamples>=16000){
      const chunk=new Int16Array(16000);let offset=0;
      while(offset<16000){const head=this.pcmTail[0]!;const take=Math.min(head.length,16000-offset);chunk.set(head.subarray(0,take),offset);offset+=take;
        if(take===head.length)this.pcmTail.shift();else this.pcmTail[0]=head.subarray(take);}
      this.pcmSamples-=16000;
      // Live audio is already reaching the desktop. Buffer only the stretch
      // the peer did not get, so reconnect never duplicates a chunk.
      if(!this.linkIsUp())this.buffer(chunk);
    }
  }
  private buffer(chunk:Int16Array){
    const queue=this.queue;if(!queue||this.queueBlocked||this.ended)return;
    const index=this.chunkIndex++;
    this.queueChain=this.queueChain.then(async()=>{
      const result=await queue.enqueue(this.encounterId,index,Math.max(1,Math.round(chunk.length/16)),chunk);
      this.onQueueUsage?.(result.usage);
      if(result.accepted===false){this.queueBlocked=true;this.onError(result.reason==='duration'?'Offline audio reached 30 minutes. Send to desktop review or stop; newer audio is not being buffered.':'Offline audio reached 200 MB. Send to desktop review or stop; newer audio is not being buffered.');}
    }).catch(()=>{this.onError('Offline audio could not be encrypted or saved. Live audio is unaffected.');});
  }
  private async flushQueue(){
    if(!this.queue||!this.handoff||this.flushing||this.ended)return;
    // Claimed before the first wait: a connection that flickers calls this
    // twice, and the second call would have uploaded the same chunks again.
    this.flushing=true;
    try{
      await this.queueChain;
      if(!(await this.queue.usage(this.encounterId)).chunkCount)return;
      await this.handoff();this.queueBlocked=false;
      // Read back, not assumed empty: the link may have dropped again meanwhile.
      this.onQueueUsage?.(await this.queue.usage(this.encounterId));
    }
    catch{this.onError('Queued audio is still encrypted on this phone. Keep the page open and send to desktop review again.');}
    finally{this.flushing=false;}
  }
  /** Uploads the encrypted queue through the existing recording commit route.
   * The page supplies the handoff because it holds the clinician and chart ids.
   *
   * Works after the pairing has ended too. Locking the phone ends it, and the
   * audio buffered until then is still here, readable for as long as this page
   * stays open and not after. */
  async sendToDesktopReview():Promise<OfflineHandoffResult>{
    const queue=this.queue;
    if(!this.handoff||!queue)throw Error('Offline handoff is not configured for this pairing.');
    if(this.flushing)throw Error('The handoff is already in progress.');
    this.flushing=true;
    // This is the end of the recording, so stop taking any more of it before
    // sending what there is.
    const wasCapturing=Boolean(this.capture);
    this.capture?.dispose();this.capture=null;this.bufferTail();
    try{
      await this.queueChain;
      const result=await this.handoff();
      const left=await queue.usage(this.encounterId);
      this.queueBlocked=false;this.onQueueUsage?.(left);
      if(!left.chunkCount){await queue.wipe();this.close();}
      return result;
    }catch(error){
      // Not sent, so the visit is not over: go on buffering what the desktop misses.
      if(wasCapturing&&!this.ended&&this.media)await this.startPcmCapture(this.media);
      throw error;
    }finally{this.flushing=false;}
  }
  /** The last part of a second, which was waiting for the rest of it. */
  private bufferTail(){
    if(!this.pcmSamples||this.linkIsUp())return;
    const tail=new Int16Array(this.pcmSamples);let offset=0;
    for(const part of this.pcmTail){tail.set(part,offset);offset+=part.length;}
    this.pcmTail=[];this.pcmSamples=0;
    this.buffer(tail);
  }
  private linkIsUp(){return !this.reconnecting&&!!this.peer&&['connected','completed'].includes(this.peer.iceConnectionState);}
  private fail(message:string){this.onError(message);this.close();}
  close(){
    if(this.ended)return;this.ended=true;clearTimeout(this.timer??undefined);clearTimeout(this.retryTimer??undefined);clearInterval(this.watchdog??undefined);this.timer=null;this.retryTimer=null;
    document.removeEventListener('visibilitychange',this.visibility);window.removeEventListener('pagehide',this.end);window.removeEventListener('gptdoc:desktop-lock',this.end);
    this.capture?.dispose();this.capture=null;
    if(this.peer){this.peer.onconnectionstatechange=null;this.peer.oniceconnectionstatechange=null;this.peer.ontrack=null;this.peer.close();}
    for(const s of [this.media,this.received])s?.getTracks().forEach(t=>{t.onended=null;t.stop();});
    this.media=null;this.received=null;this.onAudio(null);this.onState('ended');
    if(this.pair)void this.request('/companion/close',this.body()).catch(()=>undefined);
    this.local=null;this.remoteSdp=null;this.pcmTail=[];this.pcmSamples=0;
  }
}
