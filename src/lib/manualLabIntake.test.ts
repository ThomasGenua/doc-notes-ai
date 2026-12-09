import {describe, expect, it} from 'vitest';
import {previewManualLab, isHeldLabReceipt} from './manualLabIntake';
import {SAMPLE_HL7, SAMPLE_HL7_HRM_REPORT, SAMPLE_HL7_OLIS_BATCH} from '@/utils/hl7Parser';

describe('manual lab intake', () => {
  it.each(['\r','\n','\r\n'])('keeps observations under their own order for all standard line endings (%j)', separator => {
    const preview = previewManualLab(SAMPLE_HL7_OLIS_BATCH.trim().split(/\r\n|\r|\n/).join(separator));
    expect(preview.kind).toBe('lab');
    if (preview.kind === 'lab') expect(preview.groups.map(g=>g.obx.length)).toEqual([2,2,1]);
  });
  it('never applies a single patient label to a multi-patient message, never splits batch envelopes, and never queues documents', () => {
    expect(previewManualLab(SAMPLE_HL7+'\rPID|||another')).toMatchObject({kind:'lab',singlePatient:false,groups:[]});
    expect(previewManualLab(SAMPLE_HL7+'\n'+SAMPLE_HL7)).toEqual({kind:'envelope'});
    expect(previewManualLab('FHS|batch\n'+SAMPLE_HL7)).toEqual({kind:'envelope'});
    expect(previewManualLab(SAMPLE_HL7_HRM_REPORT)).toMatchObject({kind:'document'});
    expect(previewManualLab(SAMPLE_HL7.replace('ORU^R01','ADT^A01'))).toMatchObject({kind:'unsupported'});
    expect(previewManualLab('unreadable')).toEqual({kind:'envelope'});
    expect(previewManualLab('é'.repeat(500001))).toEqual({kind:'oversize'});
  });
  it('requires a persisted intake ID and the server acceptance for the exact control ID', () => {
    const valid={intakeId:'11111111-1111-4111-8111-111111111111',idempotent:false,duplicate:false,ack:'MSH|…\rMSA|AA|one|Accepted and held'};
    expect(isHeldLabReceipt(valid,'one')).toBe(true);
    for(const bad of [null,{}, {...valid,intakeId:''},{...valid,duplicate:null},{...valid,ack:'MSA|AA|two|Accepted'},{...valid,ack:'MSA|AE|one|Error'},{...valid,ack:valid.ack+'\rMSA|AA|two|Accepted'}])
      expect(isHeldLabReceipt(bad,'one')).toBe(false);
  });
});
