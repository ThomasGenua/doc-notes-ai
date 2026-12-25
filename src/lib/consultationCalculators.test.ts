import {expect,it} from 'vitest';
import {
  calculateConsultation,
  cockcroftGault,
  consultationEquations,
  egfr2021,
  emptyConsultInputs,
  extractCalculatorSuggestions,
  framingham10YearPercent,
} from './consultationCalculators';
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
it('computes all 38 validated clinical calculators accurately with safety alerts',()=>{
  expect(Object.keys(consultationEquations)).toHaveLength(38);
  expect(cockcroftGault(1,60,72,'male')).toBeCloseTo(80,5);
  expect(calculateConsultation('crcl',{...base,age:'60',sex:'male',weight:'72',creatinine:'88.4'},today)?.value).toBe('80 mL/min');
  expect(calculateConsultation('map',{...base,sbp:'120',dbp:'80'},today)?.value).toBe('93 mmHg');
  // CHA2DS2-VASc: age75 supersedes age65
  expect(calculateConsultation('chads2vasc',{...base,checks:{htn:true,age75:true,age65:true}},today)?.value).toContain('3');
  expect(calculateConsultation('hasbled',{...base,checks:{htn:true,renal:true,drugs:true}},today)?.value).toContain('3');
  expect(calculateConsultation('wells_dvt',{...base,checks:{cancer:true,entire_leg:true,alt_dx:true}},today)?.value).toContain('0');
  expect(calculateConsultation('wells_pe',{...base,checks:{dvt_signs:true,hr100:true}},today)?.value).toContain('4.5');
  expect(calculateConsultation('perc',{...base,checks:{}},today)?.value).toContain('PERC negative');
  expect(calculateConsultation('centor',{...base,age:'10',checks:{exudate:true,fever:true,no_cough:true}},today)?.value).toContain('4');
  expect(calculateConsultation('curb65',{...base,checks:{confusion:true,rr30:true}},today)?.value).toContain('2');
  expect(calculateConsultation('heart',{...base,scores:{history:1,ecg:1,age:1,risk:1,troponin:0}},today)?.value).toContain('4');
  expect(calculateConsultation('child_pugh',{...base,scores:{bili:1,alb:2,inr:1,ascites:2,enceph:1}},today)?.value).toContain('Class B');
  const phq=calculateConsultation('phq9',{...base,scores:{q1:2,q2:2,q3:1,q4:1,q5:1,q6:1,q7:1,q8:0,q9:1}},today);
  expect(phq?.value).toContain('10');
  expect(phq?.alert).toContain('item 9');
  expect(calculateConsultation('gad7',{...base,scores:{g1:2,g2:2,g3:2,g4:1,g5:1,g6:1,g7:1}},today)?.value).toContain('10');
  expect(calculateConsultation('auditc',{...base,scores:{a1:2,a2:1,a3:1}},today)?.value).toContain('4');
  expect(framingham10YearPercent({age:55,sex:'male',totalCholMmol:5.5,hdlMmol:1.1,sbp:140,bpTreated:true,smoker:true,diabetes:false})).toBeGreaterThan(15);
  expect(calculateConsultation('framingham',{...base,age:'55',sex:'male',totalChol:'5.5',hdlChol:'1.1',sbp:'140',bpTreated:true,smoker:true},today)?.value).toContain('%');
  expect(calculateConsultation('meld_na',{...base,bilirubin:'34.2',inr:'1.5',creatinine:'132.6',sodium:'130'},today)?.value).toContain('MELD-Na');
  expect(calculateConsultation('corrected_ca',{...base,calcium:'2.00',albumin:'30'},today)?.value).toBe('2.20 mmol/L');
  expect(calculateConsultation('anion_gap',{...base,sodium:'140',chloride:'102',bicarbonate:'22',albumin:'28'},today)?.value).toBe('16.0 mmol/L (albumin-corrected 19.0 mmol/L)');
  expect(calculateConsultation('steroid_equiv',{...base,fromSteroid:'prednisone',toSteroid:'dexamethasone',steroidDoseMg:'40'},today)?.value).toBe('6.00 mg dexamethasone');
  // Wave 2 Canadian clinical calculators (23–30)
  expect(calculateConsultation('fib4',{...base,age:'55',ast:'45',alt:'36',platelets:'180'},today)?.value).toContain('2.29');
  expect(calculateConsultation('fib4',{...base,age:'70',ast:'30',alt:'36',platelets:'200'},today)?.value).toContain('Low fibrosis risk (<2.0)');
  expect(calculateConsultation('stopbang',{...base,checks:{snoring:true,tired:true,observed:true,pressure:true,bmi35:true}},today)?.value).toContain('High OSA risk');
  const osm=calculateConsultation('osmolality',{...base,sodium:'140',glucose:'5.5',urea:'5.0',measuredOsm:'310'},today);
  expect(osm?.value).toContain('290.5 mOsm/kg');
  expect(osm?.value).toContain('+19.5 mOsm/kg');
  expect(osm?.alert).toContain('Osmolar gap');
  const corrNa=calculateConsultation('corrected_na',{...base,sodium:'130',glucose:'28',glucUnit:'mmol/L'},today);
  expect(corrNa?.value).toContain('Katz 1.6');
  expect(corrNa?.value).toContain('Hillier 2.4');
  expect(calculateConsultation('corrected_na',{...base,sodium:'132',glucose:'4.5',glucUnit:'mmol/L'},today)).toBeNull();
  const winters=calculateConsultation('winters',{...base,bicarbonate:'12',measuredPaco2:'32'},today);
  expect(winters?.value).toContain('24.0–28.0 mmHg');
  expect(winters?.value).toContain('respiratory acidosis');
  expect(calculateConsultation('winters',{...base,bicarbonate:'28'},today)).toBeNull();
  const qsofa=calculateConsultation('qsofa',{...base,checks:{rr22:true,sbp100:true}},today);
  expect(qsofa?.value).toContain('High risk');
  expect(qsofa?.alert).toContain('qSOFA');
  const gcs=calculateConsultation('gcs',{...base,scores:{eye:2,verbal:2,motor:4}},today);
  expect(gcs?.value).toBe('8/15 (E2 V2 M4 · Severe (3–8))');
  expect(gcs?.alert).toContain('airway');
  expect(calculateConsultation('ldl_friedewald',{...base,totalChol:'5.2',hdlChol:'1.2',triglycerides:'2.2'},today)?.value).toBe('LDL-C 3.00 mmol/L · Non-HDL-C 4.00 mmol/L');
  const highTg=calculateConsultation('ldl_friedewald',{...base,totalChol:'6.4',hdlChol:'1.0',triglycerides:'5.2'},today);
  expect(highTg?.value).toContain('Non-HDL-C 5.40 mmol/L');
  expect(highTg?.alert).toContain('4.5 mmol/L');
  // Wave 3 Canadian clinical calculators (31–38)
  expect(calculateConsultation('a1c_eag',{...base,a1c:'7.0'},today)?.value).toBe('8.5 mmol/L (154 mg/dL)');
  expect(calculateConsultation('free_water_deficit',{...base,weight:'70',tbwFactor:'0.6',sodium:'154'},today)?.value).toBe('4.20 L free water deficit');
  expect(calculateConsultation('free_water_deficit',{...base,weight:'70',tbwFactor:'0.6',sodium:'138'},today)).toBeNull();
  const qtcHigh=calculateConsultation('qtc',{...base,qtMs:'460',hrBpm:'80'},today);
  expect(qtcHigh?.value).toContain('Fridericia 506 ms');
  expect(qtcHigh?.value).toContain('Bazett 531 ms');
  expect(qtcHigh?.alert).toContain('Torsades');
  expect(calculateConsultation('fena',{...base,sodium:'140',urineSodium:'15',creatinine:'180',urineCreatinineMmol:'10'},today)?.value).toContain('0.19%');
  expect(calculateConsultation('parkland',{...base,weight:'80',tbsaPct:'25'},today)?.value).toContain('8000 mL / 24 hr');
  const maddreyHigh=calculateConsultation('maddrey',{...base,patientPt:'20',controlPt:'12',bilirubin:'171'},today);
  expect(maddreyHigh?.value).toContain('46.8 (Severe (≥32))');
  expect(maddreyHigh?.alert).toContain('Maddrey DF ≥ 32');
  expect(calculateConsultation('rpi',{...base,reticPct:'3.0',hematocritPct:'30'},today)?.value).toBe('1.33 (Hypoproliferative (<2.0))');
  expect(calculateConsultation('epworth',{...base,scores:{e1:2,e2:2,e3:2,e4:2,e5:2,e6:1,e7:2,e8:1}},today)?.value).toContain('14 (Moderate excessive sleepiness');
});
it('extracts deterministic unconfirmed measurement suggestions from draft text',()=>{
  const hits=extractCalculatorSuggestions('62-year-old male. Weight: 82 kg, Height: 178 cm, BP 138/84, HR 78 bpm. Labs: Cr 96 µmol/L, Na 139, Cl 101, HCO3 24, Ca 2.15, albumin 32 g/L, glucose 11.4 mmol/L, urea 6.2 mmol/L, AST 42 U/L, ALT 38 U/L, platelets 210, TC 5.4 mmol/L, HDL 1.1 mmol/L, TG 2.0 mmol/L, HbA1c 7.4%.');
  const map=Object.fromEntries(hits.map(h=>[h.field,h.value]));
  expect(map.age).toBe('62');
  expect(map.weight).toBe('82');
  expect(map.height).toBe('178');
  expect(map.sbp).toBe('138');
  expect(map.dbp).toBe('84');
  expect(map.hrBpm).toBe('78');
  expect(map.creatinine).toBe('96');
  expect(map.sodium).toBe('139');
  expect(map.albumin).toBe('32');
  expect(map.glucose).toBe('11.4');
  expect(map.urea).toBe('6.2');
  expect(map.ast).toBe('42');
  expect(map.alt).toBe('38');
  expect(map.platelets).toBe('210');
  expect(map.totalChol).toBe('5.4');
  expect(map.hdlChol).toBe('1.1');
  expect(map.triglycerides).toBe('2.0');
  expect(map.a1c).toBe('7.4');
});
