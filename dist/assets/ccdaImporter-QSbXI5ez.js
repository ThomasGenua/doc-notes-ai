function B(T){var d,N,y,p;try{const b=new DOMParser().parseFromString(T,"text/xml"),n="urn:hl7-org:v3",o={patient:{firstName:"",lastName:"",dob:"",gender:"",address:"",phone:""},problems:[],medications:[],allergies:[],immunizations:[],labResults:[]},c=b.getElementsByTagNameNS(n,"patient")[0];if(c){const m=c.getElementsByTagNameNS(n,"name")[0];if(m){const e=m.getElementsByTagNameNS(n,"given")[0],t=m.getElementsByTagNameNS(n,"family")[0];o.patient.firstName=(e==null?void 0:e.textContent)||"",o.patient.lastName=(t==null?void 0:t.textContent)||""}const r=c.getElementsByTagNameNS(n,"birthTime")[0];if(r){const e=r.getAttribute("value")||"";e.length>=8&&(o.patient.dob=`${e.substring(0,4)}-${e.substring(4,6)}-${e.substring(6,8)}`)}const i=c.getElementsByTagNameNS(n,"administrativeGenderCode")[0];i&&(o.patient.gender=i.getAttribute("displayName")||i.getAttribute("code")||"")}const f=b.getElementsByTagNameNS(n,"section");for(let m=0;m<f.length;m++){const r=f[m],i=((N=(d=r.getElementsByTagNameNS(n,"title")[0])==null?void 0:d.textContent)==null?void 0:N.toLowerCase())||"";if(i.includes("problem")||i.includes("condition")){const e=r.getElementsByTagNameNS(n,"entry");for(let t=0;t<e.length;t++){const a=e[t].getElementsByTagNameNS(n,"value")[0];a&&o.problems.push({name:a.getAttribute("displayName")||a.textContent||"",code:a.getAttribute("code")||"",status:"active",onsetDate:""})}}if(i.includes("medication")){const e=r.getElementsByTagNameNS(n,"entry");for(let t=0;t<e.length;t++){const a=e[t].getElementsByTagNameNS(n,"manufacturedMaterial")[0],s=a==null?void 0:a.getElementsByTagNameNS(n,"code")[0];s&&o.medications.push({name:s.getAttribute("displayName")||s.textContent||"",dosage:"",frequency:"",status:"active"})}}if(i.includes("allerg")){const e=r.getElementsByTagNameNS(n,"entry");for(let t=0;t<e.length;t++){const a=e[t].getElementsByTagNameNS(n,"code")[0];a&&o.allergies.push({substance:a.getAttribute("displayName")||"",reaction:"",severity:""})}}if(i.includes("immuniz")){const e=r.getElementsByTagNameNS(n,"entry");for(let t=0;t<e.length;t++){const a=e[t].getElementsByTagNameNS(n,"code")[0],s=e[t].getElementsByTagNameNS(n,"effectiveTime")[0];o.immunizations.push({vaccine:(a==null?void 0:a.getAttribute("displayName"))||"",date:((y=s==null?void 0:s.getAttribute("value"))==null?void 0:y.substring(0,10))||"",manufacturer:""})}}if(i.includes("result")||i.includes("lab")){const e=r.getElementsByTagNameNS(n,"entry");for(let t=0;t<e.length;t++){const a=e[t].getElementsByTagNameNS(n,"observation");for(let s=0;s<a.length;s++){const g=a[s].getElementsByTagNameNS(n,"code")[0],l=a[s].getElementsByTagNameNS(n,"value")[0],u=a[s].getElementsByTagNameNS(n,"referenceRange")[0];o.labResults.push({testName:(g==null?void 0:g.getAttribute("displayName"))||"",value:(l==null?void 0:l.getAttribute("value"))||(l==null?void 0:l.textContent)||"",unit:(l==null?void 0:l.getAttribute("unit"))||"",date:"",referenceRange:((p=u==null?void 0:u.textContent)==null?void 0:p.trim())||""})}}}}return o}catch{return null}}const E=`<?xml version="1.0" encoding="UTF-8"?>
<ClinicalDocument xmlns="urn:hl7-org:v3">
  <recordTarget>
    <patientRole>
      <patient>
        <name><given>Jane</given><family>Smith</family></name>
        <administrativeGenderCode code="F" displayName="Female"/>
        <birthTime value="19900515"/>
      </patient>
    </patientRole>
  </recordTarget>
  <component><structuredBody>
    <component><section>
      <title>Problems</title>
      <entry><observation><value code="44054006" displayName="Type 2 Diabetes Mellitus"/></observation></entry>
      <entry><observation><value code="59621000" displayName="Essential Hypertension"/></observation></entry>
    </section></component>
    <component><section>
      <title>Medications</title>
      <entry><substanceAdministration><consumable><manufacturedProduct><manufacturedMaterial><code displayName="Metformin 500mg"/></manufacturedMaterial></manufacturedProduct></consumable></substanceAdministration></entry>
    </section></component>
    <component><section>
      <title>Allergies</title>
      <entry><act><entryRelationship><observation><code displayName="Penicillin"/></observation></entryRelationship></act></entry>
    </section></component>
  </structuredBody></component>
</ClinicalDocument>`;export{E as S,B as p};
