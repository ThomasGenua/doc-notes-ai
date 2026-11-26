import {useEffect,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import type {usePhoneMicrophone} from '@/hooks/usePhoneMicrophone';
import QRCode from 'qrcode';

export function PhoneMicrophone({phone,disabled,patientName}:{phone:ReturnType<typeof usePhoneMicrophone>;disabled:boolean;patientName:string}){
  const ui=useUiTranslation(),[qr,setQr]=useState('');
  const invite=phone.pair?.invite;
  useEffect(()=>{let active=true;setQr('');if(invite)void QRCode.toDataURL(`${location.origin}/companion#${invite}`,{width:220,errorCorrectionLevel:'M'}).then(data=>{if(active)setQr(data);}).catch(()=>undefined);return()=>{active=false;};},[invite]);
  return <details className="rounded border p-3 space-y-2"><summary>{ui('Use a phone microphone (development)')}</summary>
    <p>{ui('Same account; keep both screens open. A configured TURN relay carries the link off the local network. A short drop retries the same encounter and the phone encrypts audio while offline; pausing or locking ends pairing. Phone audio is not recorded until you start the scribe.')}</p>
    <Button variant="outline" disabled={disabled||phone.busy||phone.state!=='ended'} onClick={()=>void phone.start()}>{ui('Pair phone microphone')}</Button>
    {phone.selected&&<Button variant="outline" disabled={disabled} onClick={phone.chooseComputer}>{ui('Use computer microphone')}</Button>}
    {phone.pair&&phone.state!=='ended'&&<><p>{ui('Patient')}: {phone.pair.identity?`${phone.pair.identity.first_name} ${phone.pair.identity.last_name} · ${phone.pair.identity.date_of_birth??''}`:patientName} · {ui('Pairing code')}: <strong>{phone.pair.code}</strong></p>
      {qr&&<img width={220} height={220} src={qr} alt={ui('Scan with your signed-in phone')}/>}
      <p>{ui('Sign in on the phone first, then scan. Match the patient and code on both devices before confirming.')}</p>
      {phone.state==='joined'&&<Button onClick={()=>void phone.approve()}>{ui('Patient and code match — allow phone')}</Button>}
      <Button variant="outline" onClick={phone.stop}>{ui('Disconnect phone')}</Button>
    </>}
    {phone.selected&&<p role="status">{ui(phone.state==='connected'?'Phone microphone connected':phone.state==='reconnecting'?'Phone microphone reconnecting…':phone.state==='offline-queued'?'Phone link offline. Audio is encrypted on the phone until a confirmed handoff.':phone.state==='ended'?'Phone disconnected — computer microphone will not start automatically.':'Waiting for phone confirmation')}</p>}
    {phone.error&&<p role="alert" lang="en">{phone.error}</p>}
  </details>;
}
