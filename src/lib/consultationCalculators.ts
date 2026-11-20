import {parseCalendarDate} from './calendarDate';

export const consultationEquations={
  bmi:{label:'Adult body mass index (BMI)',source:'CDC · BMI formula',url:'https://www.cdc.gov/growth-chart-training/hcp/using-bmi/calculating-bmi.html',
    caution:'Adult measurement only. BMI alone does not determine a diagnosis or individual health risk.'},
  bsa:{label:'Body surface area (Mosteller)',source:'Mosteller · original publication (1987)',url:'https://pubmed.ncbi.nlm.nih.gov/3657876/',
    caution:'A body surface area estimate only. No medicine dose is calculated.'},
  egfr:{label:'Adult eGFR (2021 CKD-EPI creatinine)',source:'NIDDK · 2021 CKD-EPI equation',url:'https://www.niddk.nih.gov/research-funding/research-programs/kidney-clinical-research-epidemiology/laboratory/glomerular-filtration-rate-equations/adults',
    caution:'Adults with stable serum creatinine only. Do not use for acute changes or pregnancy, or as a stand-alone diagnosis or dosing decision.'},
} as const;
export type ConsultEquation=keyof typeof consultationEquations;
export type ConsultInputs={height:string;weight:string;system:'metric'|'imperial';age:string;sex:''|'female'|'male';creatinine:string;crUnit:'µmol/L'|'mg/dL';date:string;stable:boolean};
export const emptyConsultInputs=():ConsultInputs=>({height:'',weight:'',system:'metric',age:'',sex:'',creatinine:'',crUnit:'µmol/L',date:'',stable:false});
const number=(s:string)=>/^\d+(?:\.\d+)?$/.test(s)?Number(s):NaN;
export const bmiValue=(weight:number,height:number,metric:boolean)=>metric?weight/(height/100)**2:703*weight/height**2;
export function egfr2021(mgDl:number,age:number,sex:'female'|'male'){
  const female=sex==='female',ratio=mgDl/(female?0.7:0.9);
  return 142*Math.min(ratio,1)**(female?-0.241:-0.302)*Math.max(ratio,1)**-1.2*0.9938**age*(female?1.012:1);
}
export type Calculation={value:string;note:string};
export function calculateConsultation(kind:ConsultEquation,v:ConsultInputs,today:string):Calculation|null{
  if(!/^\d{4}-\d\d-\d\d$/.test(v.date)||!parseCalendarDate(v.date)||v.date>today)return null;
  let value:string,inputs:string;
  if(kind==='egfr'){
    const age=number(v.age),cr=number(v.creatinine),mg=v.crUnit==='µmol/L'?cr/88.4:cr;
    if(!v.stable || !['female','male'].includes(v.sex)||!Number.isInteger(age)||age<18||age>120||!(mg>0&&mg<=40))return null;
    value=egfr2021(mg,age,v.sex as 'female'|'male').toFixed(0)+' mL/min/1.73 m²';
    inputs='age '+age+' years; equation sex '+v.sex+'; serum creatinine '+cr+' '+v.crUnit;
  }else{
    const height=number(v.height),weight=number(v.weight),metric=v.system==='metric';
    const cm=metric?height:height*2.54,kg=metric?weight:weight*0.45359237;
    if(!(cm>=50&&cm<=275&&kg>=10&&kg<=650))return null;
    value=kind==='bmi'?bmiValue(weight,height,metric).toFixed(1)+' kg/m²':Math.sqrt(cm*kg/3600).toFixed(2)+' m²';
    inputs='height '+height+(metric?' cm':' in')+'; weight '+weight+(metric?' kg':' lb');
  }
  return {value,note:consultationEquations[kind].label+': '+value+'. Manually entered measurements ('+v.date+'): '+inputs+'.'};
}
