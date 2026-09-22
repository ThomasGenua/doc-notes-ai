import{t as e}from"./jspdf.es.min-C0Vk7LQ0.js";import{t}from"./format-CiAVbdtN.js";import{c as n,s as r}from"./clinicTime-BUyeKGPK.js";var i=[{id:`clinical-summary`,label:`Clinical Note Summary`,description:`Full clinical record with complaint, note body, assessment, plan, and attestation.`,audience:`Clinical`,isEmrExport:!0},{id:`soap-note`,label:`SOAP Note`,description:`Structured Subjective, Objective, Assessment, and Plan format.`,audience:`Clinical`,isEmrExport:!0},{id:`patient-summary`,label:`Patient-Friendly Summary`,description:`Plain-language visit recap for patients and caregivers.`,audience:`Patient`,isEmrExport:!1},{id:`after-visit-summary`,label:`After-Visit Summary`,description:`Patient-facing AVS with care plan, follow-up, and red flags.`,audience:`Patient`,isEmrExport:!1},{id:`referral-letter`,label:`Referral Letter`,description:`Concise handoff letter for another clinician or specialist.`,audience:`Clinical`,isEmrExport:!1},{id:`work-school-note`,label:`Work/School Note`,description:`Administrative excuse note without unnecessary clinical detail.`,audience:`Administrative`,isEmrExport:!1},{id:`medication-plan`,label:`Medication + Plan Summary`,description:`Focused medication and treatment plan summary.`,audience:`Patient`,isEmrExport:!1}],a=i.reduce((e,t)=>(e[t.id]=t.label,e),{});function o(e){return a[e]||`Clinical Document`}function s(e){return typeof e==`string`&&i.some(t=>t.id===e)}function c(e,t={}){let n=t.medications?.filter(Boolean)||[],i=e.followUpDate?r(e.followUpDate):`As directed by your care team`;return[`VISIT SUMMARY`,`You were seen for: ${e.chiefComplaint||`your visit`}.`,``,`WHAT WE DISCUSSED`,e.notes||`Your clinician reviewed your symptoms, exam findings, and care plan.`,``,`DIAGNOSIS / ASSESSMENT`,e.diagnosis||`Please refer to your clinician's assessment.`,``,`YOUR CARE PLAN`,e.treatmentPlan||`Follow the care plan discussed with your clinician.`,``,`MEDICATIONS`,n.length?n.map(e=>`• ${e}`).join(`
`):`Continue medications as directed. Contact the office before stopping prescribed medication.`,``,`FOLLOW-UP`,i,``,`WHEN TO SEEK CARE`,`Seek urgent care for worsening symptoms, chest pain, trouble breathing, fainting, severe pain, or any symptom that feels like an emergency.`,``,`QUESTIONS`,`Contact ${t.clinicName||`your clinic`} if you have questions about this summary or your treatment plan.`].join(`
`)}function l(i){let{note:a,physicianName:s=`Clinician`,clinicName:l=`GPTDoc Clinic`,format:d=`clinical-summary`,avsContent:f}=i,p=new e({unit:`pt`,format:`letter`}),m=p.internal.pageSize.getWidth(),h=p.internal.pageSize.getHeight(),g=m-96,_=o(d),v=118,y=(e=80)=>{v+e>h-70&&(p.addPage(),v=48)},b=(e,t,n,r={})=>{let i=r.fontSize??10,a=r.lineGap??15;p.setFont(`helvetica`,r.bold?`bold`:`normal`),p.setFontSize(i);let o=p.splitTextToSize(e||`—`,r.width??g-(t-48)),s=n;return o.forEach(e=>{s>h-72&&(p.addPage(),s=48),p.text(e,t,s),s+=a}),s},x=(e,t,n={})=>{!t&&t!==``||(y(84),p.setTextColor(45,156,145),p.setFont(`helvetica`,`bold`),p.setFontSize(10),p.text(e.toUpperCase(),48,v),v+=16,p.setDrawColor(224,231,236),p.line(48,v,m-48,v),v+=18,p.setTextColor(26,26,26),v=b(t||`—`,48,v,{fontSize:n.patientTone?11:10,lineGap:n.patientTone?17:15})+18)},S=(e,t,n,r)=>{p.setFont(`helvetica`,`bold`),p.setFontSize(8),p.setTextColor(95,103,112),p.text(e.toUpperCase(),n,r),p.setFont(`helvetica`,`normal`),p.setFontSize(10),p.setTextColor(26,26,26),p.text(t||`—`,n,r+15)};p.setFillColor(45,156,145),p.rect(0,0,m,82,`F`),p.setTextColor(255,255,255),p.setFont(`helvetica`,`bold`),p.setFontSize(18),p.text(_,48,38),p.setFont(`helvetica`,`normal`),p.setFontSize(10),p.text(l,48,58),p.text(`Generated ${t(new Date,`MMM d, yyyy h:mm a`)}`,m-48,58,{align:`right`}),p.setTextColor(26,26,26),p.setFont(`helvetica`,`bold`),p.setFontSize(16),p.text(a.patientName||`Unnamed Patient`,48,v),v+=28,S(`Chief complaint`,a.chiefComplaint||`Not specified`,48,v),S(`Visit date`,n(a.updatedAt||new Date),268,v),S(`Provider`,s,428,v),v+=48,p.setDrawColor(220,225,230),p.line(48,v,m-48,v),v+=26;let C=u(a.notes||``),w=f||c(a,{clinicName:l});d===`soap-note`?C?(x(`Subjective`,C.subjective),x(`Objective`,C.objective),x(`Assessment`,C.assessment||a.diagnosis),x(`Plan`,C.plan||a.treatmentPlan)):(x(`Subjective`,a.chiefComplaint),x(`Objective`,`See clinical note.`),x(`Assessment`,a.diagnosis||a.notes),x(`Plan`,a.treatmentPlan||`Plan not specified.`)):d===`patient-summary`?(x(`Your Visit`,`You were seen for ${a.chiefComplaint||`a clinical visit`}.`,{patientTone:!0}),x(`What Your Clinician Noted`,a.notes,{patientTone:!0}),x(`Assessment`,a.diagnosis||`Your clinician reviewed your symptoms and findings.`,{patientTone:!0}),x(`Next Steps`,a.treatmentPlan||`Follow the instructions provided by your care team.`,{patientTone:!0})):d===`after-visit-summary`?w.split(/\n\n+/).forEach(e=>{let[t,...n]=e.split(`
`);x(t,n.join(`
`)||t,{patientTone:!0})}):d===`referral-letter`?(x(`Referral Request`,`Please evaluate ${a.patientName} for ${a.chiefComplaint||`the concern described below`}.`),x(`Clinical Background`,a.notes),x(`Assessment`,a.diagnosis||`Assessment not specified.`),x(`Current Plan`,a.treatmentPlan||`Please advise regarding next steps.`),x(`Requested Follow-Up`,`Please send consultation findings and recommendations back to the referring provider.`)):d===`work-school-note`?(x(`Administrative Note`,`${a.patientName} was seen by ${l} on ${n(a.updatedAt||new Date)}.`),x(`Recommendation`,a.treatmentPlan||`Please excuse the patient as medically appropriate. Restrictions or return date should be determined by provider instructions.`),x(`Verification`,`This note verifies attendance for a medical visit and does not disclose unnecessary protected clinical details.`)):d===`medication-plan`?(x(`Reason for Plan`,a.chiefComplaint),x(`Medication / Treatment Plan`,a.treatmentPlan||a.notes),x(`Diagnosis / Assessment`,a.diagnosis||`See provider assessment.`),x(`Follow-Up`,a.followUpDate?r(a.followUpDate):`As directed by the provider.`)):(x(`Chief Complaint`,a.chiefComplaint),x(`Clinical Note`,a.notes),x(`Diagnosis`,a.diagnosis||`Not specified`),x(`Treatment Plan`,a.treatmentPlan||`Not specified`)),y(90),p.setDrawColor(180,190,198),p.line(48,v+28,268,v+28),p.setTextColor(95,103,112),p.setFont(`helvetica`,`normal`),p.setFontSize(9),p.text(`Electronically signed by ${s}`,48,v+44),p.text(t(new Date,`MMM d, yyyy`),348,v+44);let T=p.getNumberOfPages();for(let e=1;e<=T;e+=1)p.setPage(e),p.setDrawColor(220,225,230),p.line(48,h-42,m-48,h-42),p.setTextColor(120,120,120),p.setFont(`helvetica`,`normal`),p.setFontSize(8),p.text(`CONFIDENTIAL - Protected Health Information`,48,h-24),p.text(`Page ${e} of ${T}`,m-48,h-24,{align:`right`});let E=`${(a.patientName||`patient`).replace(/[^a-z0-9]+/gi,`_`).replace(/^_+|_+$/g,``)}_${d.replace(/-/g,`_`)}_${t(new Date,`yyyy-MM-dd`)}.pdf`;return p.save(E),{id:crypto.randomUUID(),patientName:a.patientName||`Unnamed Patient`,template:d,templateLabel:_,fileName:E,exportedAt:new Date().toISOString()}}function u(e){if(![`SUBJECTIVE`,`OBJECTIVE`,`ASSESSMENT`,`PLAN`].every(t=>RegExp(`${t}:`,`i`).test(e)))return null;let t=(t,n)=>{let r=RegExp(n?`${t}:\\s*([\\s\\S]*?)(?=${n}:)`:`${t}:\\s*([\\s\\S]*)`,`i`);return e.match(r)?.[1]?.trim()||`—`};return{subjective:t(`SUBJECTIVE`,`OBJECTIVE`),objective:t(`OBJECTIVE`,`ASSESSMENT`),assessment:t(`ASSESSMENT`,`PLAN`),plan:t(`PLAN`)}}function d(e){let{prescription:n,patient:i,physicianName:a,physicianEmail:o}=e,s=window.open(``,`_blank`);if(!s){alert(`Please allow popups to print prescriptions`);return}let c=`
<!DOCTYPE html>
<html>
<head>
  <title>Prescription - ${n.patientName}</title>
  <style>
    * {
      margin: 0;
      padding: 0;
      box-sizing: border-box;
    }
    body {
      font-family: 'Georgia', serif;
      padding: 40px;
      max-width: 800px;
      margin: 0 auto;
      color: #1a1a1a;
    }
    .header {
      border-bottom: 3px double #2d9c91;
      padding-bottom: 20px;
      margin-bottom: 30px;
    }
    .header h1 {
      font-size: 28px;
      color: #2d9c91;
      margin-bottom: 5px;
    }
    .header p {
      font-size: 14px;
      color: #666;
    }
    .rx-symbol {
      font-size: 48px;
      color: #2d9c91;
      font-weight: bold;
      margin: 20px 0;
    }
    .patient-info {
      background: #f8f9fa;
      padding: 15px;
      border-radius: 8px;
      margin-bottom: 25px;
    }
    .patient-info h2 {
      font-size: 16px;
      margin-bottom: 10px;
      color: #333;
    }
    .patient-info p {
      font-size: 14px;
      margin: 5px 0;
    }
    .medication {
      border: 2px solid #2d9c91;
      border-radius: 8px;
      padding: 25px;
      margin-bottom: 25px;
    }
    .medication h3 {
      font-size: 24px;
      color: #1a1a1a;
      margin-bottom: 15px;
      border-bottom: 1px solid #e0e0e0;
      padding-bottom: 10px;
    }
    .medication-detail {
      display: flex;
      margin: 10px 0;
    }
    .medication-detail label {
      font-weight: bold;
      width: 120px;
      color: #555;
    }
    .medication-detail span {
      flex: 1;
    }
    .instructions {
      background: #fff8e1;
      padding: 15px;
      border-radius: 8px;
      margin-top: 15px;
      border-left: 4px solid #ffc107;
    }
    .instructions h4 {
      font-size: 14px;
      margin-bottom: 8px;
      color: #856404;
    }
    .warnings {
      background: #ffebee;
      padding: 15px;
      border-radius: 8px;
      margin-top: 15px;
      border-left: 4px solid #f44336;
    }
    .warnings h4 {
      font-size: 14px;
      margin-bottom: 8px;
      color: #c62828;
    }
    .warnings ul {
      margin-left: 20px;
      font-size: 13px;
    }
    .signature {
      margin-top: 50px;
      padding-top: 20px;
      border-top: 1px solid #e0e0e0;
    }
    .signature-line {
      margin-top: 50px;
      border-bottom: 1px solid #333;
      width: 250px;
    }
    .signature p {
      font-size: 12px;
      color: #666;
      margin-top: 5px;
    }
    .footer {
      margin-top: 40px;
      padding-top: 20px;
      border-top: 1px solid #e0e0e0;
      font-size: 11px;
      color: #999;
      text-align: center;
    }
    @media print {
      body {
        padding: 20px;
      }
      .no-print {
        display: none;
      }
    }
  </style>
</head>
<body>
  <div class="header">
    <h1>Medical Prescription</h1>
    <p>${a}${o?` • ${o}`:``}</p>
    <p>Date: ${t(n.createdAt,`MMMM d, yyyy`)}</p>
  </div>

  <div class="rx-symbol">℞</div>

  <div class="patient-info">
    <h2>Patient Information</h2>
    <p><strong>Name:</strong> ${n.patientName}</p>
    ${i?`
      ${i.dateOfBirth?`<p><strong>DOB:</strong> ${r(i.dateOfBirth)}</p>`:``}
      ${i.phone?`<p><strong>Phone:</strong> ${i.phone}</p>`:``}
      ${i.allergies?.length?`<p><strong>Allergies:</strong> ${i.allergies.join(`, `)}</p>`:``}
    `:``}
  </div>

  <div class="medication">
    <h3>${n.medicationName}</h3>
    
    <div class="medication-detail">
      <label>Dosage:</label>
      <span>${n.dosage}</span>
    </div>
    
    <div class="medication-detail">
      <label>Frequency:</label>
      <span>${n.frequency}</span>
    </div>
    
    ${n.duration?`
    <div class="medication-detail">
      <label>Duration:</label>
      <span>${n.duration}</span>
    </div>
    `:``}
    
    ${n.quantity?`
    <div class="medication-detail">
      <label>Quantity:</label>
      <span>${n.quantity}</span>
    </div>
    `:``}
    
    <div class="medication-detail">
      <label>Refills:</label>
      <span>${n.refills}</span>
    </div>

    ${n.instructions?`
    <div class="instructions">
      <h4>Instructions:</h4>
      <p>${n.instructions}</p>
    </div>
    `:``}

    ${n.warnings?.length?`
    <div class="warnings">
      <h4>Warnings:</h4>
      <ul>
        ${n.warnings.map(e=>`<li>${e}</li>`).join(``)}
      </ul>
    </div>
    `:``}
  </div>

  <div class="signature">
    <div class="signature-line"></div>
    <p>Prescriber Signature</p>
    <p style="margin-top: 15px;">${a}</p>
  </div>

  <div class="footer">
    <p>This prescription is valid for 30 days from the date of issue unless otherwise specified.</p>
    <p>Generated by GPTDoc Clinical AI</p>
  </div>

  <div class="no-print" style="margin-top: 30px; text-align: center;">
    <button onclick="window.print()" style="
      background: #2d9c91;
      color: white;
      border: none;
      padding: 12px 24px;
      font-size: 16px;
      border-radius: 8px;
      cursor: pointer;
    ">Print Prescription</button>
    <button onclick="window.close()" style="
      background: #e0e0e0;
      color: #333;
      border: none;
      padding: 12px 24px;
      font-size: 16px;
      border-radius: 8px;
      cursor: pointer;
      margin-left: 10px;
    ">Close</button>
  </div>
</body>
</html>
  `;s.document.write(c),s.document.close()}function f(e){let{patient:n,notes:i,labResults:a,prescriptions:o,physicianName:s}=e,c=window.open(``,`_blank`);if(!c){alert(`Please allow popups to print patient summary`);return}let l=n.dateOfBirth?Math.floor((new Date().getTime()-n.dateOfBirth.getTime())/315576e5):null,u=`
<!DOCTYPE html>
<html>
<head>
  <title>Patient Summary - ${n.firstName} ${n.lastName}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: 'Georgia', serif; padding: 40px; max-width: 900px; margin: 0 auto; color: #1a1a1a; font-size: 14px; }
    .header { border-bottom: 3px double #2d9c91; padding-bottom: 20px; margin-bottom: 30px; }
    .header h1 { font-size: 28px; color: #2d9c91; margin-bottom: 5px; }
    .header p { font-size: 12px; color: #666; }
    .section { margin-bottom: 25px; page-break-inside: avoid; }
    .section-title { font-size: 16px; color: #2d9c91; border-bottom: 2px solid #2d9c91; padding-bottom: 8px; margin-bottom: 15px; font-weight: bold; }
    .demographics { display: grid; grid-template-columns: repeat(3, 1fr); gap: 15px; background: #f8f9fa; padding: 20px; border-radius: 8px; }
    .demo-item { }
    .demo-item label { font-size: 11px; color: #666; text-transform: uppercase; display: block; margin-bottom: 3px; }
    .demo-item span { font-size: 14px; font-weight: 500; }
    .list-item { padding: 10px 15px; border-left: 3px solid #2d9c91; background: #f8f9fa; margin-bottom: 10px; }
    .allergy-list { display: flex; flex-wrap: wrap; gap: 8px; }
    .allergy-tag { background: #ffebee; color: #c62828; padding: 5px 12px; border-radius: 15px; font-size: 12px; }
    .med-tag { background: #e3f2fd; color: #1565c0; padding: 5px 12px; border-radius: 15px; font-size: 12px; }
    .note-card { background: #fff; border: 1px solid #e0e0e0; border-radius: 8px; padding: 15px; margin-bottom: 15px; }
    .note-header { display: flex; justify-content: space-between; margin-bottom: 10px; font-size: 12px; color: #666; }
    .note-content p { margin: 5px 0; }
    .note-content strong { color: #333; }
    .lab-table { width: 100%; border-collapse: collapse; }
    .lab-table th { background: #2d9c91; color: white; padding: 10px; text-align: left; font-size: 12px; }
    .lab-table td { padding: 10px; border-bottom: 1px solid #e0e0e0; font-size: 13px; }
    .lab-table tr:nth-child(even) { background: #f8f9fa; }
    .abnormal { color: #c62828; font-weight: bold; }
    .rx-card { background: #fff8e1; border-left: 4px solid #ffc107; padding: 12px; margin-bottom: 10px; }
    .rx-name { font-weight: bold; font-size: 15px; }
    .rx-details { font-size: 13px; color: #666; margin-top: 5px; }
    .footer { margin-top: 40px; padding-top: 20px; border-top: 1px solid #e0e0e0; font-size: 11px; color: #999; text-align: center; }
    .no-print { margin-top: 30px; text-align: center; }
    @media print { .no-print { display: none; } body { padding: 20px; } }
  </style>
</head>
<body>
  <div class="header">
    <h1>Patient Summary Report</h1>
    <p>Generated on ${t(new Date,`MMMM d, yyyy`)} by ${s}</p>
  </div>

  <div class="section">
    <h2 class="section-title">Demographics</h2>
    <div class="demographics">
      <div class="demo-item">
        <label>Full Name</label>
        <span>${n.firstName} ${n.lastName}</span>
      </div>
      <div class="demo-item">
        <label>Date of Birth</label>
        <span>${n.dateOfBirth?r(n.dateOfBirth):`N/A`}${l?` (${l} years)`:``}</span>
      </div>
      <div class="demo-item">
        <label>Gender</label>
        <span>${n.gender||`N/A`}</span>
      </div>
      <div class="demo-item">
        <label>Phone</label>
        <span>${n.phone||`N/A`}</span>
      </div>
      <div class="demo-item">
        <label>Email</label>
        <span>${n.email||`N/A`}</span>
      </div>
      <div class="demo-item">
        <label>Address</label>
        <span>${n.address||`N/A`}</span>
      </div>
    </div>
  </div>

  ${n.allergies.length>0?`
  <div class="section">
    <h2 class="section-title">Allergies</h2>
    <div class="allergy-list">
      ${n.allergies.map(e=>`<span class="allergy-tag">${e}</span>`).join(``)}
    </div>
  </div>
  `:``}

  ${n.medicalHistory.length>0?`
  <div class="section">
    <h2 class="section-title">Medical History</h2>
    ${n.medicalHistory.map(e=>`<div class="list-item">${e}</div>`).join(``)}
  </div>
  `:``}

  ${n.currentMedications.length>0?`
  <div class="section">
    <h2 class="section-title">Current Medications</h2>
    <div class="allergy-list">
      ${n.currentMedications.map(e=>`<span class="med-tag">${e}</span>`).join(``)}
    </div>
  </div>
  `:``}

  ${o.length>0?`
  <div class="section">
    <h2 class="section-title">Recent Prescriptions</h2>
    ${o.slice(0,10).map(e=>`
      <div class="rx-card">
        <div class="rx-name">${e.medicationName}</div>
        <div class="rx-details">${e.dosage} - ${e.frequency}${e.duration?` for ${e.duration}`:``}</div>
        <div class="rx-details">Prescribed: ${t(e.createdAt,`MMM d, yyyy`)}</div>
      </div>
    `).join(``)}
  </div>
  `:``}

  ${a.length>0?`
  <div class="section">
    <h2 class="section-title">Recent Lab Results</h2>
    <table class="lab-table">
      <thead>
        <tr>
          <th>Test</th>
          <th>Result</th>
          <th>Reference</th>
          <th>Date</th>
        </tr>
      </thead>
      <tbody>
        ${a.slice(0,15).map(e=>`
          <tr>
            <td>${e.testName}</td>
            <td class="${e.isAbnormal?`abnormal`:``}">${e.value??`N/A`}${e.unit?` ${e.unit}`:``}</td>
            <td>${e.referenceRange||`N/A`}</td>
            <td>${t(e.testDate,`MMM d, yyyy`)}</td>
          </tr>
        `).join(``)}
      </tbody>
    </table>
  </div>
  `:``}

  ${i.length>0?`
  <div class="section">
    <h2 class="section-title">Recent Clinical Notes</h2>
    ${i.slice(0,5).map(e=>`
      <div class="note-card">
        <div class="note-header">
          <span>${t(e.createdAt,`MMMM d, yyyy`)}</span>
        </div>
        <div class="note-content">
          ${e.chiefComplaint?`<p><strong>Chief Complaint:</strong> ${e.chiefComplaint}</p>`:``}
          ${e.diagnosis?`<p><strong>Diagnosis:</strong> ${e.diagnosis}</p>`:``}
          ${e.treatmentPlan?`<p><strong>Treatment Plan:</strong> ${e.treatmentPlan}</p>`:``}
        </div>
      </div>
    `).join(``)}
  </div>
  `:``}

  ${n.emergencyContactName?`
  <div class="section">
    <h2 class="section-title">Emergency Contact</h2>
    <div class="demographics" style="grid-template-columns: repeat(2, 1fr);">
      <div class="demo-item">
        <label>Name</label>
        <span>${n.emergencyContactName}</span>
      </div>
      <div class="demo-item">
        <label>Phone</label>
        <span>${n.emergencyContactPhone||`N/A`}</span>
      </div>
    </div>
  </div>
  `:``}

  <div class="footer">
    <p>This document is confidential and intended for medical use only.</p>
    <p>Generated by GPTDoc Clinical AI</p>
  </div>

  <div class="no-print">
    <button onclick="window.print()" style="background: #2d9c91; color: white; border: none; padding: 12px 24px; font-size: 16px; border-radius: 8px; cursor: pointer;">Print Summary</button>
    <button onclick="window.close()" style="background: #e0e0e0; color: #333; border: none; padding: 12px 24px; font-size: 16px; border-radius: 8px; cursor: pointer; margin-left: 10px;">Close</button>
  </div>
</body>
</html>
  `;c.document.write(u),c.document.close()}function p(e){let{patientName:n,immunizations:r,physicianName:i}=e,a=window.open(``,`_blank`);if(!a){alert(`Please allow popups to print immunization records`);return}let o=e=>t(e,`MMM d, yyyy`),s=e=>e?{"left-arm":`Left Arm`,"right-arm":`Right Arm`,"left-thigh":`Left Thigh`,"right-thigh":`Right Thigh`,other:`Other`}[e]||e:`N/A`,c=e=>e?{intramuscular:`IM`,subcutaneous:`SC`,intradermal:`ID`,oral:`Oral`,intranasal:`Intranasal`}[e]||e:`N/A`,l=r.map(e=>`
    <tr>
      <td>${e.vaccineName}</td>
      <td>${o(e.administeredDate)}</td>
      <td>${e.doseNumber}</td>
      <td>${e.manufacturer||`N/A`}</td>
      <td>${e.lotNumber||`N/A`}</td>
      <td>${s(e.site)}</td>
      <td>${c(e.route)}</td>
      <td>${e.nextDoseDue?o(e.nextDoseDue):`N/A`}</td>
    </tr>
  `).join(``),u=`
<!DOCTYPE html>
<html>
<head>
  <title>Immunization Record - ${n}</title>
  <style>
    * {
      margin: 0;
      padding: 0;
      box-sizing: border-box;
    }
    body {
      font-family: 'Arial', sans-serif;
      padding: 40px;
      max-width: 1000px;
      margin: 0 auto;
      color: #1a1a1a;
    }
    .header {
      border-bottom: 3px solid #2d9c91;
      padding-bottom: 20px;
      margin-bottom: 30px;
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
    }
    .title {
      font-size: 28px;
      font-weight: bold;
      color: #2d9c91;
      margin-bottom: 5px;
    }
    .subtitle {
      font-size: 14px;
      color: #666;
    }
    .patient-info {
      background: #f8f9fa;
      padding: 20px;
      border-radius: 8px;
      margin-bottom: 30px;
    }
    .patient-name {
      font-size: 20px;
      font-weight: bold;
      margin-bottom: 5px;
    }
    .print-date {
      font-size: 12px;
      color: #666;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 30px;
    }
    th {
      background: #2d9c91;
      color: white;
      padding: 12px 8px;
      text-align: left;
      font-size: 12px;
      text-transform: uppercase;
    }
    td {
      padding: 10px 8px;
      border-bottom: 1px solid #e0e0e0;
      font-size: 13px;
    }
    tr:hover {
      background: #f8f9fa;
    }
    .footer {
      margin-top: 40px;
      padding-top: 20px;
      border-top: 1px solid #e0e0e0;
      display: flex;
      justify-content: space-between;
    }
    .signature {
      border-top: 1px solid #333;
      padding-top: 5px;
      width: 250px;
      margin-top: 50px;
    }
    .no-print {
      margin-bottom: 20px;
    }
    @media print {
      .no-print { display: none; }
      body { padding: 20px; }
    }
  </style>
</head>
<body>
  <div class="no-print">
    <button onclick="window.print()" style="padding: 10px 20px; background: #2d9c91; color: white; border: none; border-radius: 4px; cursor: pointer; margin-right: 10px;">Print Record</button>
    <button onclick="window.close()" style="padding: 10px 20px; background: #666; color: white; border: none; border-radius: 4px; cursor: pointer;">Close</button>
  </div>

  <div class="header">
    <div>
      <div class="title">Immunization Record</div>
      <div class="subtitle">Official Vaccination History</div>
    </div>
    <div style="text-align: right;">
      <div style="font-weight: bold;">GPTDoc</div>
      <div style="font-size: 12px; color: #666;">Clinical AI Platform</div>
    </div>
  </div>

  <div class="patient-info">
    <div class="patient-name">${n}</div>
    <div class="print-date">Generated on ${t(new Date,`MMMM d, yyyy`)}</div>
  </div>

  <table>
    <thead>
      <tr>
        <th>Vaccine</th>
        <th>Date</th>
        <th>Dose #</th>
        <th>Manufacturer</th>
        <th>Lot #</th>
        <th>Site</th>
        <th>Route</th>
        <th>Next Dose</th>
      </tr>
    </thead>
    <tbody>
      ${l}
    </tbody>
  </table>

  <div class="footer">
    <div>
      <p style="font-size: 12px; color: #666;">This record contains ${r.length} immunization(s).</p>
    </div>
    <div>
      <div class="signature">${i}</div>
      <div style="font-size: 12px; color: #666;">Healthcare Provider</div>
    </div>
  </div>
</body>
</html>
  `;a.document.write(u),a.document.close()}export{d as a,f as i,l as n,s as o,p as r,i as t};