import type {Express} from 'express';
import {z} from 'zod';
import {config,isProduction} from '../config.js';
import {authenticate,limiter} from '../middleware.js';
import {withActor} from '../db.js';
import {id,parse,patientIdentity,patientIdentityHash,confirmedPatientIdentity,WorkflowError} from '../clinical/connected/shared.js';
import {CompanionSessions,PairingError,companionEnabled,companionIceServers,companionRefusal} from './sessions.js';
const secret=z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const participant=z.object({id,role:z.enum(['desktop','phone']),participant:secret});
const sessions=new CompanionSessions();
export function companionRoutes(app:Express){
  const ice=()=>companionIceServers(config);
  const gate=()=>{
    const servers=ice(),turnConfigured=servers.length>0;
    return {enabled:companionEnabled(config.COMPANION_PAIRING_ENABLED,isProduction,turnConfigured),turnConfigured,
      refusal:companionRefusal(config.COMPANION_PAIRING_ENABLED,isProduction,turnConfigured),servers};
  };
  app.get('/companion/availability',authenticate,(_req,res)=>{
    const g=gate();
    res.json({enabled:g.enabled,developmentOnly:!isProduction,relay:g.enabled&&g.turnConfigured,iceServerCount:g.enabled?g.servers.length:0,iceServers:g.enabled?g.servers:[],reason:g.refusal});
  });
  app.post('/companion/:action',authenticate,limiter(90,60_000),async(req,res)=>{
    const g=gate();
    if(!g.enabled)return void res.status(503).json({error:g.refusal??'Phone pairing is disabled.'});
    try {
      const action=String(req.params.action),owner=req.actor.userId;
      if(action==='create'){
        const b=parse(z.object({patientId:id,visitId:id}).strict(),req.body);
        // Count only: TURN credentials and URLs must never reach the log.
        req.log.info({iceServerCount:g.servers.length},'companion ICE servers selected');
        const identity=await withActor(req.actor,tx=>patientIdentity(tx,req.actor,b.patientId));
        return void res.json({...sessions.create(owner,b.patientId,b.visitId,patientIdentityHash(identity)),identity,iceServers:g.servers});
      }
      if(action==='join'){
        const b=parse(z.object({invite:secret}).strict(),req.body),reply=sessions.join(owner,b.invite);
        let identity;
        const p=sessions.get(owner,reply.id,'phone',reply.participant);
        try{identity=await withActor(req.actor,tx=>confirmedPatientIdentity(tx,req.actor,reply.patientId,p.identityHash));}
        catch(e){sessions.close(owner,reply.id,'phone',reply.participant);throw e;}
        return void res.json({...reply,identity,iceServers:g.servers});
      }
      const b=parse(participant.extend({code:z.string().regex(/^\d{6}$/).optional(),description:z.object({type:z.enum(['offer','answer']),sdp:z.string().min(1).max(20_000)}).strict().nullable().optional()}).strict(),req.body);
      if(action==='close')return void res.json(sessions.close(owner,b.id,b.role,b.participant));
      const p=sessions.get(owner,b.id,b.role,b.participant);
      try{await withActor(req.actor,tx=>confirmedPatientIdentity(tx,req.actor,p.patientId,p.identityHash));}
      catch(e){sessions.close(owner,b.id,b.role,b.participant);throw e;}
      if(action==='approve'&&b.role==='desktop'&&b.code)return void res.json(sessions.approve(owner,b.id,b.participant,b.code));
      if(action==='exchange')return void res.json(sessions.exchange(owner,b.id,b.role,b.participant,b.description??null));
      if(action==='renegotiate'&&b.description)return void res.json(sessions.renegotiate(owner,b.id,b.role,b.participant,b.description));
      throw new PairingError(400,'Unknown pairing action.');
    }catch(e){if(e instanceof PairingError||e instanceof WorkflowError)return void res.status(e.status).json({error:e.message});throw e;}
  });
}
