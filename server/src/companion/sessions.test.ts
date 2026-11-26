import {describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {CompanionSessions,companionEnabled,companionIceServers,companionRefusal} from './sessions.js';
const offer={type:'offer' as const,sdp:'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n'};
const answer={...offer,type:'answer' as const};
describe('ephemeral same-account companion signalling',()=>{
  it('requires TURN as well as the flag in production',()=>{
    assert.equal(companionEnabled(true,true,false),false);
    assert.equal(companionEnabled(true,true,true),true);
    assert.equal(companionEnabled(false,true,true),false);
    assert.equal(companionEnabled(true,false,false),true);
    assert.match(companionRefusal(true,true,false)??'',/TURN_URL/);
    assert.equal(companionRefusal(true,true,true),null);
  });
  it('builds one server from comma-separated TURN URLs and refuses partial config',()=>{
    const servers=companionIceServers({TURN_URL:'turn:turn.example.ca:3478?transport=udp, turns:turn.example.ca:5349',TURN_USERNAME:'synthetic',TURN_CREDENTIAL:'synthetic-secret'});
    assert.equal(servers.length,1);assert.deepEqual(servers[0]?.urls,['turn:turn.example.ca:3478?transport=udp','turns:turn.example.ca:5349']);
    assert.equal(servers[0]?.username,'synthetic');assert.deepEqual(companionIceServers({TURN_URL:'turn:turn.example.ca'}),[]);
  });
  function setup(){let now=100000;const store=new CompanionSessions(()=>now),desktop=store.create('owner','patient','visit','identity');return {store,desktop,tick:(ms:number)=>{now+=ms;}};}
  it('uses high entropy single-use invitations and independent participant credentials',()=>{const {store,desktop}=setup();assert.equal(desktop.invite.length,43);assert.throws(()=>store.join('other',desktop.invite),{status:404});const phone=store.join('owner',desktop.invite);assert.notEqual(phone.participant,desktop.participant);assert.throws(()=>store.join('owner',desktop.invite),{status:404});assert.throws(()=>store.exchange('owner',desktop.id,'desktop',phone.participant,null),{status:404});});
  it('requires explicit matching-code approval before signalling',()=>{const {store,desktop}=setup();const phone=store.join('owner',desktop.invite);assert.throws(()=>store.exchange('owner',desktop.id,'desktop',desktop.participant,offer),{status:409});assert.throws(()=>store.approve('owner',desktop.id,desktop.participant,'000000'),{status:409});store.approve('owner',desktop.id,desktop.participant,phone.code);assert.equal(store.exchange('owner',desktop.id,'phone',phone.participant,null).approved,true);});
  it('binds one immutable audio offer/answer and tolerates identical exchange retries',()=>{const {store,desktop}=setup();const phone=store.join('owner',desktop.invite);store.approve('owner',desktop.id,desktop.participant,phone.code);assert.throws(()=>store.exchange('owner',desktop.id,'phone',phone.participant,answer),{status:409});store.exchange('owner',desktop.id,'desktop',desktop.participant,offer);store.exchange('owner',desktop.id,'desktop',desktop.participant,offer);assert.deepEqual(store.exchange('owner',desktop.id,'phone',phone.participant,answer).description,offer);assert.deepEqual(store.exchange('owner',desktop.id,'desktop',desktop.participant,null).description,answer);assert.throws(()=>store.exchange('owner',desktop.id,'desktop',desktop.participant,{...offer,sdp:offer.sdp+'a=changed\r\n'}),{status:409});});
  it('renegotiates an ICE restart on the same pair without a second encounter',()=>{
    const {store,desktop}=setup();const phone=store.join('owner',desktop.invite);store.approve('owner',desktop.id,desktop.participant,phone.code);
    store.exchange('owner',desktop.id,'desktop',desktop.participant,offer);
    store.exchange('owner',desktop.id,'phone',phone.participant,answer);
    const restarted={...offer,sdp:offer.sdp+'a=ice-restart\r\n'};
    const d=store.renegotiate('owner',desktop.id,'desktop',desktop.participant,restarted);
    assert.equal(d.revision,1);assert.equal(d.description,null);
    const a=store.renegotiate('owner',desktop.id,'phone',phone.participant,{...answer,sdp:restarted.sdp});
    assert.equal(a.revision,2);assert.deepEqual(a.description,restarted);
    assert.equal(store.exchange('owner',desktop.id,'desktop',desktop.participant,restarted).revision,2);
  });
  it('refuses video, data channels, multiple streams, oversized signalling and wrong roles',()=>{const {store,desktop}=setup();const phone=store.join('owner',desktop.invite);store.approve('owner',desktop.id,desktop.participant,phone.code);for(const sdp of [offer.sdp+'m=video 9 UDP\r\n',offer.sdp+'m=application 9 UDP\r\n',offer.sdp+offer.sdp,'x'.repeat(20001)])assert.throws(()=>store.exchange('owner',desktop.id,'desktop',desktop.participant,{type:'offer',sdp}),{status:400});assert.throws(()=>store.exchange('owner',desktop.id,'desktop',desktop.participant,answer),{status:400});});
  it('expires invitations and fails closed if either device stops heartbeats',()=>{const a=setup();a.tick(120001);assert.throws(()=>a.store.join('owner',a.desktop.invite),{status:404});const b=setup();const phone=b.store.join('owner',b.desktop.invite);b.store.approve('owner',b.desktop.id,b.desktop.participant,phone.code);b.tick(21000);assert.throws(()=>b.store.exchange('owner',b.desktop.id,'phone',phone.participant,null),{status:404});});
  it('allows only one pairing per clinician and does not let another user close it',()=>{const {store,desktop}=setup();assert.throws(()=>store.create('owner','another','visit','identity'),{status:409});assert.throws(()=>store.close('other',desktop.id,'desktop',desktop.participant),{status:404});store.close('owner',desktop.id,'desktop',desktop.participant);assert.deepEqual(store.close('owner',desktop.id,'desktop',desktop.participant),{closed:true});assert.ok(store.create('owner','another','visit','identity').id);});
});
