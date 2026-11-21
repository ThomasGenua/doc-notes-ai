import {guidanceTopics} from './canadianGuidanceCatalog';

// Discovery metadata is deliberately separate from the immutable, release-hashed clinical content.
const scopes:Record<string,{scope:string;words:string[];population:string[]}> = {
  'sleep-adults-18-64':{scope:'General adult population, ages 18–64; not ages 65+ or an individualized sleep-disorder assessment.',words:['sleep','sleeping','rest','bedtime','slumber'],population:['adult','adults']},
  'sleep-toddlers-1-2':{scope:'Apparently healthy toddlers, ages 1–2, including naps; not infants or older children.',words:['sleep','sleeping','rest','bedtime','nap','naps','napping'],population:['toddler','toddlers']},
};
export function relatedGuidance(question:string){
  const words=new Set(question.toLowerCase().match(/[a-z]+/g)??[]);
  return guidanceTopics.flatMap(topic=>{
    const s=scopes[topic.id];if(topic.withdrawn||!s||!s.words.some(w=>words.has(w)))return [];
    return [{id:topic.id,question:topic.question,scope:s.scope,score:s.population.some(w=>words.has(w))?1:0}];
  }).sort((a,b)=>b.score-a.score).slice(0,3);
}
export const demandTopics:Record<string,string>={
  sleep:'Sleep duration', 'breast-screening':'Breast screening','colorectal-screening':'Colorectal screening','cervical-screening':'Cervical screening',
  'lung-screening':'Lung screening','fracture-prevention':'Fracture prevention','blood-pressure':'Blood pressure','diabetes-monitoring':'Diabetes monitoring',
  'kidney-monitoring':'Kidney monitoring',immunization:'Immunization','medication-coverage':'Medication coverage','other-prevention':'Other prevention topics',
};
