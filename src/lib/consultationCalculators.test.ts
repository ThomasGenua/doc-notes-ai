import {expect,it} from 'vitest';
import {calculateConsultation,egfr2021,emptyConsultInputs} from './consultationCalculators';
const today='2026-11-20',base={...emptyConsultInputs(),date:today};
it('returns adult BMI and Mosteller BSA with units, measurement date and no implicit chart facts',()=>{
  const v={...base,height:'180',weight:'80'};
  expect(calculateConsultation('bmi',v,today)?.value).toBe('24.7 kg/m²');
  expect(calculateConsultation('bsa',v,today)?.value).toBe('2.00 m²');
  expect(calculateConsultation('bsa',{...base,system:'imperial',height:'70.8661',weight:'176.3698'},today)?.value).toBe('2.00 m²');
  expect(calculateConsultation('bmi',{...base,system:'imperial',height:'70',weight:'160'},today)?.value).toBe('23.0 kg/m²');
  expect(calculateConsultation('bsa',v,today)?.note).toContain('2026-11-20): height 180 cm; weight 80 kg');
});
it('matches sex-specific CKD-EPI 2021 branches and SI conversion without defaulting a missing sex',()=>{
  const v={...base,age:'60',sex:'male' as const,creatinine:'88.4',stable:true};
  expect(calculateConsultation('egfr',v,today)?.value).toBe('86 mL/min/1.73 m²');
  expect(calculateConsultation('egfr',{...v,crUnit:'mg/dL',creatinine:'1'},today)?.value).toBe('86 mL/min/1.73 m²');
  // Independently evaluated from NIDDK's sex-specific table for SCr above kappa.
  expect(egfr2021(1,60,'female')).toBeCloseTo(64.495000354,8);
  expect(egfr2021(1,60,'male')).toBeCloseTo(86.162620780,8);
  expect(calculateConsultation('egfr',{...v,sex:'female'},today)?.value).toBe('64 mL/min/1.73 m²');
  expect(egfr2021(0.4,60,'female')).toBeGreaterThan(egfr2021(0.7,60,'female'));
  expect(egfr2021(0.5,60,'male')).toBeGreaterThan(egfr2021(0.9,60,'male'));
  for(const p of [{sex:'' as const},{age:'17'},{age:'65.5'},{creatinine:'0'},{stable:false}]) expect(calculateConsultation('egfr',{...v,...p},today)).toBeNull();
});
it('refuses malformed, out-of-range, missing or future-dated inputs',()=>{
  for(const patch of [{weight:''},{weight:'-7'},{weight:'Infinity'},{height:'1.8'},{height:'170cm'},{date:''},{date:'2026-02-30'},{date:'2026-11-21'}])
    expect(calculateConsultation('bmi',{...base,height:'170',weight:'65',...patch},today)).toBeNull();
});
