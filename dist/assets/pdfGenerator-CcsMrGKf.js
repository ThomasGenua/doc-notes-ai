import{E as k}from"./jspdf.es.min-nO-ruAX7.js";import{f as m}from"./format--ipBl_DR.js";const R=[{id:"clinical-summary",label:"Clinical Note Summary",description:"Full clinical record with complaint, note body, assessment, plan, and attestation.",audience:"Clinical"},{id:"soap-note",label:"SOAP Note",description:"Structured Subjective, Objective, Assessment, and Plan format.",audience:"Clinical"},{id:"patient-summary",label:"Patient-Friendly Summary",description:"Plain-language visit recap for patients and caregivers.",audience:"Patient"},{id:"after-visit-summary",label:"After-Visit Summary",description:"Patient-facing AVS with care plan, follow-up, and red flags.",audience:"Patient"},{id:"referral-letter",label:"Referral Letter",description:"Concise handoff letter for another clinician or specialist.",audience:"Clinical"},{id:"work-school-note",label:"Work/School Note",description:"Administrative excuse note without unnecessary clinical detail.",audience:"Administrative"},{id:"medication-plan",label:"Medication + Plan Summary",description:"Focused medication and treatment plan summary.",audience:"Patient"}],F=R.reduce((o,e)=>(o[e.id]=e.label,o),{});function I(o){return F[o]||"Clinical Document"}function O(o,e={}){var a;const d=((a=e.medications)==null?void 0:a.filter(Boolean))||[],l=o.followUpDate?m(o.followUpDate,"MMM d, yyyy"):"As directed by your care team";return["VISIT SUMMARY",`You were seen for: ${o.chiefComplaint||"your visit"}.`,"","WHAT WE DISCUSSED",o.notes||"Your clinician reviewed your symptoms, exam findings, and care plan.","","DIAGNOSIS / ASSESSMENT",o.diagnosis||"Please refer to your clinician's assessment.","","YOUR CARE PLAN",o.treatmentPlan||"Follow the care plan discussed with your clinician.","","MEDICATIONS",d.length?d.map(g=>`• ${g}`).join(`
`):"Continue medications as directed. Contact the office before stopping prescribed medication.","","FOLLOW-UP",l,"","WHEN TO SEEK CARE","Seek urgent care for worsening symptoms, chest pain, trouble breathing, fainting, severe pain, or any symptom that feels like an emergency.","","QUESTIONS",`Contact ${e.clinicName||"your clinic"} if you have questions about this summary or your treatment plan.`].join(`
`)}function B(o){const{note:e,physicianName:d="Clinician",clinicName:l="MedAssist Clinic",format:a="clinical-summary",avsContent:g}=o,t=new k({unit:"pt",format:"letter"}),p=t.internal.pageSize.getWidth(),c=t.internal.pageSize.getHeight(),i=48,r=p-i*2,v=I(a);let s=118;const w=(f=80)=>{s+f>c-70&&(t.addPage(),s=i)},C=(f,b,u,x={})=>{const z=x.fontSize??10,T=x.lineGap??15;t.setFont("helvetica",x.bold?"bold":"normal"),t.setFontSize(z);const D=t.splitTextToSize(f||"—",x.width??r-(b-i));let y=u;return D.forEach(E=>{y>c-72&&(t.addPage(),y=i),t.text(E,b,y),y+=T}),y},n=(f,b,u={})=>{!b&&b!==""||(w(84),t.setTextColor(45,156,145),t.setFont("helvetica","bold"),t.setFontSize(10),t.text(f.toUpperCase(),i,s),s+=16,t.setDrawColor(224,231,236),t.line(i,s,p-i,s),s+=18,t.setTextColor(26,26,26),s=C(b||"—",i,s,{fontSize:u.patientTone?11:10,lineGap:u.patientTone?17:15})+18)},$=(f,b,u,x)=>{t.setFont("helvetica","bold"),t.setFontSize(8),t.setTextColor(95,103,112),t.text(f.toUpperCase(),u,x),t.setFont("helvetica","normal"),t.setFontSize(10),t.setTextColor(26,26,26),t.text(b||"—",u,x+15)};t.setFillColor(45,156,145),t.rect(0,0,p,82,"F"),t.setTextColor(255,255,255),t.setFont("helvetica","bold"),t.setFontSize(18),t.text(v,i,38),t.setFont("helvetica","normal"),t.setFontSize(10),t.text(l,i,58),t.text(`Generated ${m(new Date,"MMM d, yyyy h:mm a")}`,p-i,58,{align:"right"}),t.setTextColor(26,26,26),t.setFont("helvetica","bold"),t.setFontSize(16),t.text(e.patientName||"Unnamed Patient",i,s),s+=28,$("Chief complaint",e.chiefComplaint||"Not specified",i,s),$("Visit date",m(e.updatedAt||new Date,"MMM d, yyyy"),i+220,s),$("Provider",d,i+380,s),s+=48,t.setDrawColor(220,225,230),t.line(i,s,p-i,s),s+=26;const h=j(e.notes||""),M=g||O(e,{clinicName:l});a==="soap-note"?h?(n("Subjective",h.subjective),n("Objective",h.objective),n("Assessment",h.assessment||e.diagnosis),n("Plan",h.plan||e.treatmentPlan)):(n("Subjective",e.chiefComplaint),n("Objective","See clinical note."),n("Assessment",e.diagnosis||e.notes),n("Plan",e.treatmentPlan||"Plan not specified.")):a==="patient-summary"?(n("Your Visit",`You were seen for ${e.chiefComplaint||"a clinical visit"}.`,{patientTone:!0}),n("What Your Clinician Noted",e.notes,{patientTone:!0}),n("Assessment",e.diagnosis||"Your clinician reviewed your symptoms and findings.",{patientTone:!0}),n("Next Steps",e.treatmentPlan||"Follow the instructions provided by your care team.",{patientTone:!0})):a==="after-visit-summary"?M.split(/\n\n+/).forEach(f=>{const[b,...u]=f.split(`
`);n(b,u.join(`
`)||b,{patientTone:!0})}):a==="referral-letter"?(n("Referral Request",`Please evaluate ${e.patientName} for ${e.chiefComplaint||"the concern described below"}.`),n("Clinical Background",e.notes),n("Assessment",e.diagnosis||"Assessment not specified."),n("Current Plan",e.treatmentPlan||"Please advise regarding next steps."),n("Requested Follow-Up","Please send consultation findings and recommendations back to the referring provider.")):a==="work-school-note"?(n("Administrative Note",`${e.patientName} was seen by ${l} on ${m(e.updatedAt||new Date,"MMM d, yyyy")}.`),n("Recommendation",e.treatmentPlan||"Please excuse the patient as medically appropriate. Restrictions or return date should be determined by provider instructions."),n("Verification","This note verifies attendance for a medical visit and does not disclose unnecessary protected clinical details.")):a==="medication-plan"?(n("Reason for Plan",e.chiefComplaint),n("Medication / Treatment Plan",e.treatmentPlan||e.notes),n("Diagnosis / Assessment",e.diagnosis||"See provider assessment."),n("Follow-Up",e.followUpDate?m(e.followUpDate,"MMM d, yyyy"):"As directed by the provider.")):(n("Chief Complaint",e.chiefComplaint),n("Clinical Note",e.notes),n("Diagnosis",e.diagnosis||"Not specified"),n("Treatment Plan",e.treatmentPlan||"Not specified")),w(90),t.setDrawColor(180,190,198),t.line(i,s+28,i+220,s+28),t.setTextColor(95,103,112),t.setFont("helvetica","normal"),t.setFontSize(9),t.text(`Electronically signed by ${d}`,i,s+44),t.text(m(new Date,"MMM d, yyyy"),i+300,s+44);const P=t.getNumberOfPages();for(let f=1;f<=P;f+=1)t.setPage(f),t.setDrawColor(220,225,230),t.line(i,c-42,p-i,c-42),t.setTextColor(120,120,120),t.setFont("helvetica","normal"),t.setFontSize(8),t.text("CONFIDENTIAL - Protected Health Information",i,c-24),t.text(`Page ${f} of ${P}`,p-i,c-24,{align:"right"});const N=(e.patientName||"patient").replace(/[^a-z0-9]+/gi,"_").replace(/^_+|_+$/g,""),A=a.replace(/-/g,"_"),S=`${N}_${A}_${m(new Date,"yyyy-MM-dd")}.pdf`;return t.save(S),{id:crypto.randomUUID(),patientName:e.patientName||"Unnamed Patient",template:a,templateLabel:v,fileName:S,exportedAt:new Date().toISOString()}}function j(o){if(!["SUBJECTIVE","OBJECTIVE","ASSESSMENT","PLAN"].every(a=>new RegExp(`${a}:`,"i").test(o)))return null;const l=(a,g)=>{var p,c;const t=g?new RegExp(`${a}:\\s*([\\s\\S]*?)(?=${g}:)`,"i"):new RegExp(`${a}:\\s*([\\s\\S]*)`,"i");return((c=(p=o.match(t))==null?void 0:p[1])==null?void 0:c.trim())||"—"};return{subjective:l("SUBJECTIVE","OBJECTIVE"),objective:l("OBJECTIVE","ASSESSMENT"),assessment:l("ASSESSMENT","PLAN"),plan:l("PLAN")}}function V(o){var p,c;const{prescription:e,patient:d,physicianName:l,physicianEmail:a}=o,g=window.open("","_blank");if(!g){alert("Please allow popups to print prescriptions");return}const t=`
<!DOCTYPE html>
<html>
<head>
  <title>Prescription - ${e.patientName}</title>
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
    <p>${l}${a?` • ${a}`:""}</p>
    <p>Date: ${m(e.createdAt,"MMMM d, yyyy")}</p>
  </div>

  <div class="rx-symbol">℞</div>

  <div class="patient-info">
    <h2>Patient Information</h2>
    <p><strong>Name:</strong> ${e.patientName}</p>
    ${d?`
      ${d.dateOfBirth?`<p><strong>DOB:</strong> ${m(d.dateOfBirth,"MMMM d, yyyy")}</p>`:""}
      ${d.phone?`<p><strong>Phone:</strong> ${d.phone}</p>`:""}
      ${(p=d.allergies)!=null&&p.length?`<p><strong>Allergies:</strong> ${d.allergies.join(", ")}</p>`:""}
    `:""}
  </div>

  <div class="medication">
    <h3>${e.medicationName}</h3>
    
    <div class="medication-detail">
      <label>Dosage:</label>
      <span>${e.dosage}</span>
    </div>
    
    <div class="medication-detail">
      <label>Frequency:</label>
      <span>${e.frequency}</span>
    </div>
    
    ${e.duration?`
    <div class="medication-detail">
      <label>Duration:</label>
      <span>${e.duration}</span>
    </div>
    `:""}
    
    ${e.quantity?`
    <div class="medication-detail">
      <label>Quantity:</label>
      <span>${e.quantity}</span>
    </div>
    `:""}
    
    <div class="medication-detail">
      <label>Refills:</label>
      <span>${e.refills}</span>
    </div>

    ${e.instructions?`
    <div class="instructions">
      <h4>Instructions:</h4>
      <p>${e.instructions}</p>
    </div>
    `:""}

    ${(c=e.warnings)!=null&&c.length?`
    <div class="warnings">
      <h4>Warnings:</h4>
      <ul>
        ${e.warnings.map(i=>`<li>${i}</li>`).join("")}
      </ul>
    </div>
    `:""}
  </div>

  <div class="signature">
    <div class="signature-line"></div>
    <p>Prescriber Signature</p>
    <p style="margin-top: 15px;">${l}</p>
  </div>

  <div class="footer">
    <p>This prescription is valid for 30 days from the date of issue unless otherwise specified.</p>
    <p>Generated by MedAssist Clinical AI</p>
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
  `;g.document.write(t),g.document.close()}function W(o){const{patient:e,notes:d,labResults:l,prescriptions:a,physicianName:g}=o,t=window.open("","_blank");if(!t){alert("Please allow popups to print patient summary");return}const p=e.dateOfBirth?Math.floor((new Date().getTime()-e.dateOfBirth.getTime())/(365.25*24*60*60*1e3)):null,c=`
<!DOCTYPE html>
<html>
<head>
  <title>Patient Summary - ${e.firstName} ${e.lastName}</title>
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
    <p>Generated on ${m(new Date,"MMMM d, yyyy")} by ${g}</p>
  </div>

  <div class="section">
    <h2 class="section-title">Demographics</h2>
    <div class="demographics">
      <div class="demo-item">
        <label>Full Name</label>
        <span>${e.firstName} ${e.lastName}</span>
      </div>
      <div class="demo-item">
        <label>Date of Birth</label>
        <span>${e.dateOfBirth?m(e.dateOfBirth,"MMM d, yyyy"):"N/A"}${p?` (${p} years)`:""}</span>
      </div>
      <div class="demo-item">
        <label>Gender</label>
        <span>${e.gender||"N/A"}</span>
      </div>
      <div class="demo-item">
        <label>Phone</label>
        <span>${e.phone||"N/A"}</span>
      </div>
      <div class="demo-item">
        <label>Email</label>
        <span>${e.email||"N/A"}</span>
      </div>
      <div class="demo-item">
        <label>Address</label>
        <span>${e.address||"N/A"}</span>
      </div>
    </div>
  </div>

  ${e.allergies.length>0?`
  <div class="section">
    <h2 class="section-title">Allergies</h2>
    <div class="allergy-list">
      ${e.allergies.map(i=>`<span class="allergy-tag">${i}</span>`).join("")}
    </div>
  </div>
  `:""}

  ${e.medicalHistory.length>0?`
  <div class="section">
    <h2 class="section-title">Medical History</h2>
    ${e.medicalHistory.map(i=>`<div class="list-item">${i}</div>`).join("")}
  </div>
  `:""}

  ${e.currentMedications.length>0?`
  <div class="section">
    <h2 class="section-title">Current Medications</h2>
    <div class="allergy-list">
      ${e.currentMedications.map(i=>`<span class="med-tag">${i}</span>`).join("")}
    </div>
  </div>
  `:""}

  ${a.length>0?`
  <div class="section">
    <h2 class="section-title">Recent Prescriptions</h2>
    ${a.slice(0,10).map(i=>`
      <div class="rx-card">
        <div class="rx-name">${i.medicationName}</div>
        <div class="rx-details">${i.dosage} - ${i.frequency}${i.duration?` for ${i.duration}`:""}</div>
        <div class="rx-details">Prescribed: ${m(i.createdAt,"MMM d, yyyy")}</div>
      </div>
    `).join("")}
  </div>
  `:""}

  ${l.length>0?`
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
        ${l.slice(0,15).map(i=>`
          <tr>
            <td>${i.testName}</td>
            <td class="${i.isAbnormal?"abnormal":""}">${i.value??"N/A"}${i.unit?` ${i.unit}`:""}</td>
            <td>${i.referenceRange||"N/A"}</td>
            <td>${m(i.testDate,"MMM d, yyyy")}</td>
          </tr>
        `).join("")}
      </tbody>
    </table>
  </div>
  `:""}

  ${d.length>0?`
  <div class="section">
    <h2 class="section-title">Recent Clinical Notes</h2>
    ${d.slice(0,5).map(i=>`
      <div class="note-card">
        <div class="note-header">
          <span>${m(i.createdAt,"MMMM d, yyyy")}</span>
        </div>
        <div class="note-content">
          ${i.chiefComplaint?`<p><strong>Chief Complaint:</strong> ${i.chiefComplaint}</p>`:""}
          ${i.diagnosis?`<p><strong>Diagnosis:</strong> ${i.diagnosis}</p>`:""}
          ${i.treatmentPlan?`<p><strong>Treatment Plan:</strong> ${i.treatmentPlan}</p>`:""}
        </div>
      </div>
    `).join("")}
  </div>
  `:""}

  ${e.emergencyContactName?`
  <div class="section">
    <h2 class="section-title">Emergency Contact</h2>
    <div class="demographics" style="grid-template-columns: repeat(2, 1fr);">
      <div class="demo-item">
        <label>Name</label>
        <span>${e.emergencyContactName}</span>
      </div>
      <div class="demo-item">
        <label>Phone</label>
        <span>${e.emergencyContactPhone||"N/A"}</span>
      </div>
    </div>
  </div>
  `:""}

  <div class="footer">
    <p>This document is confidential and intended for medical use only.</p>
    <p>Generated by MedAssist Clinical AI</p>
  </div>

  <div class="no-print">
    <button onclick="window.print()" style="background: #2d9c91; color: white; border: none; padding: 12px 24px; font-size: 16px; border-radius: 8px; cursor: pointer;">Print Summary</button>
    <button onclick="window.close()" style="background: #e0e0e0; color: #333; border: none; padding: 12px 24px; font-size: 16px; border-radius: 8px; cursor: pointer; margin-left: 10px;">Close</button>
  </div>
</body>
</html>
  `;t.document.write(c),t.document.close()}function G(o){const{patientName:e,immunizations:d,physicianName:l}=o,a=window.open("","_blank");if(!a){alert("Please allow popups to print immunization records");return}const g=r=>m(r,"MMM d, yyyy"),t=r=>r?{"left-arm":"Left Arm","right-arm":"Right Arm","left-thigh":"Left Thigh","right-thigh":"Right Thigh",other:"Other"}[r]||r:"N/A",p=r=>r?{intramuscular:"IM",subcutaneous:"SC",intradermal:"ID",oral:"Oral",intranasal:"Intranasal"}[r]||r:"N/A",c=d.map(r=>`
    <tr>
      <td>${r.vaccineName}</td>
      <td>${g(r.administeredDate)}</td>
      <td>${r.doseNumber}</td>
      <td>${r.manufacturer||"N/A"}</td>
      <td>${r.lotNumber||"N/A"}</td>
      <td>${t(r.site)}</td>
      <td>${p(r.route)}</td>
      <td>${r.nextDoseDue?g(r.nextDoseDue):"N/A"}</td>
    </tr>
  `).join(""),i=`
<!DOCTYPE html>
<html>
<head>
  <title>Immunization Record - ${e}</title>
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
      <div style="font-weight: bold;">MedAssist</div>
      <div style="font-size: 12px; color: #666;">Clinical AI Platform</div>
    </div>
  </div>

  <div class="patient-info">
    <div class="patient-name">${e}</div>
    <div class="print-date">Generated on ${m(new Date,"MMMM d, yyyy")}</div>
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
      ${c}
    </tbody>
  </table>

  <div class="footer">
    <div>
      <p style="font-size: 12px; color: #666;">This record contains ${d.length} immunization(s).</p>
    </div>
    <div>
      <div class="signature">${l}</div>
      <div style="font-size: 12px; color: #666;">Healthcare Provider</div>
    </div>
  </div>
</body>
</html>
  `;a.document.write(i),a.document.close()}export{R as C,W as a,V as b,G as c,B as g};
