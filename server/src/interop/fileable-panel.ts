import {parseHL7} from './hl7.js';

// Only file the subset the chart schema can represent faithfully. Other original
// reports remain held for the clinic's reconciliation procedure.
export function fileablePanel(raw:string) {
  const segments=raw.split(/\r\n|\r|\n/).filter(Boolean).map(s=>s.split('|'));
  const of=(tag:string)=>segments.filter(s=>s[0]===tag);
  const parsed=parseHL7(raw), observations=of('OBX');
  return !!parsed&&/^ORU\^R01(?:$|\^)/.test(parsed.msh.messageType)&&of('MSH').length===1&&of('PID').length===1&&of('OBR').length===1&&
    // The single-person chart projection cannot reconcile repeating IDs or aliases.
    ![of('PID')[0]?.[3],of('PID')[0]?.[5]].some(field=>field?.includes('~'))&&
    segments.every(s=>['MSH','PID','PV1','ORC','OBR','OBX'].includes(s[0]??''))&&observations.length>0&&observations.length<=500&&
    (!parsed.obr.resultStatus||parsed.obr.resultStatus==='F')&&observations.every((o,i)=>o[2]==='NM'&&o[11]==='F'&&
      /^[-+]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(o[5]??'')&&Number.isFinite(Number(o[5]))&&
      ['N','H','L','HH','LL','A','AA'].includes(o[8]??'')&&!!parsed.obx[i]?.testName&&!!(parsed.obx[i]?.resultDate||parsed.obr.resultDate));
}
