function e(e){try{let t=new DOMParser().parseFromString(e,`text/xml`),n=`urn:hl7-org:v3`,r={patient:{firstName:``,lastName:``,dob:``,gender:``,address:``,phone:``},problems:[],medications:[],allergies:[],immunizations:[],labResults:[]},i=t.getElementsByTagNameNS(n,`patient`)[0];if(i){let e=i.getElementsByTagNameNS(n,`name`)[0];if(e){let t=e.getElementsByTagNameNS(n,`given`)[0],i=e.getElementsByTagNameNS(n,`family`)[0];r.patient.firstName=t?.textContent||``,r.patient.lastName=i?.textContent||``}let t=i.getElementsByTagNameNS(n,`birthTime`)[0];if(t){let e=t.getAttribute(`value`)||``;e.length>=8&&(r.patient.dob=`${e.substring(0,4)}-${e.substring(4,6)}-${e.substring(6,8)}`)}let a=i.getElementsByTagNameNS(n,`administrativeGenderCode`)[0];a&&(r.patient.gender=a.getAttribute(`displayName`)||a.getAttribute(`code`)||``)}let a=t.getElementsByTagNameNS(n,`section`);for(let e=0;e<a.length;e++){let t=a[e],i=t.getElementsByTagNameNS(n,`title`)[0]?.textContent?.toLowerCase()||``;if(i.includes(`problem`)||i.includes(`condition`)){let e=t.getElementsByTagNameNS(n,`entry`);for(let t=0;t<e.length;t++){let i=e[t].getElementsByTagNameNS(n,`value`)[0];i&&r.problems.push({name:i.getAttribute(`displayName`)||i.textContent||``,code:i.getAttribute(`code`)||``,status:`active`,onsetDate:``})}}if(i.includes(`medication`)){let e=t.getElementsByTagNameNS(n,`entry`);for(let t=0;t<e.length;t++){let i=e[t].getElementsByTagNameNS(n,`manufacturedMaterial`)[0]?.getElementsByTagNameNS(n,`code`)[0];i&&r.medications.push({name:i.getAttribute(`displayName`)||i.textContent||``,dosage:``,frequency:``,status:`active`})}}if(i.includes(`allerg`)){let e=t.getElementsByTagNameNS(n,`entry`);for(let t=0;t<e.length;t++){let i=e[t].getElementsByTagNameNS(n,`code`)[0];i&&r.allergies.push({substance:i.getAttribute(`displayName`)||``,reaction:``,severity:``})}}if(i.includes(`immuniz`)){let e=t.getElementsByTagNameNS(n,`entry`);for(let t=0;t<e.length;t++){let i=e[t].getElementsByTagNameNS(n,`code`)[0],a=e[t].getElementsByTagNameNS(n,`effectiveTime`)[0];r.immunizations.push({vaccine:i?.getAttribute(`displayName`)||``,date:a?.getAttribute(`value`)?.substring(0,10)||``,manufacturer:``})}}if(i.includes(`result`)||i.includes(`lab`)){let e=t.getElementsByTagNameNS(n,`entry`);for(let t=0;t<e.length;t++){let i=e[t].getElementsByTagNameNS(n,`observation`);for(let e=0;e<i.length;e++){let t=i[e].getElementsByTagNameNS(n,`code`)[0],a=i[e].getElementsByTagNameNS(n,`value`)[0],o=i[e].getElementsByTagNameNS(n,`referenceRange`)[0];r.labResults.push({testName:t?.getAttribute(`displayName`)||``,value:a?.getAttribute(`value`)||a?.textContent||``,unit:a?.getAttribute(`unit`)||``,date:``,referenceRange:o?.textContent?.trim()||``})}}}}return r}catch{return null}}var t=`<?xml version="1.0" encoding="UTF-8"?>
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
</ClinicalDocument>`;export{e as n,t};