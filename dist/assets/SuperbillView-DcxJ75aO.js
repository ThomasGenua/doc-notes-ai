import{r as e}from"./rolldown-runtime-hePW80VL.js";import{n as t,t as n}from"./jsx-dev-runtime-CgNrijBU.js";import{t as r}from"./calendar-B3yXc7oC.js";import{a as i,i as a,n as o,r as s,t as c}from"./select-BR7TUBxT.js";import{t as l}from"./file-text-CDkaRMp2.js";import{t as u}from"./plus-ChLUh2RN.js";import{t as d}from"./printer-hzjezzUm.js";import{t as f}from"./receipt-DaHxuHlW.js";import{t as p}from"./search-DIpMz0nB.js";import{t as m}from"./trash-2-CxHpNeWt.js";import{G as h,i as g,l as _,s as v}from"./index-yZFSoqVK.js";import{a as y,i as b,n as x,t as S}from"./card-FpZ5pcHZ.js";import{t as C}from"./badge-BTICvqOM.js";import{t as w}from"./format-CiAVbdtN.js";import{t as ee}from"./calendar-BAWUX5d8.js";import{t as te}from"./scroll-area-CyHAL_CA.js";import{t as ne}from"./TableSkeleton-86sIloEF.js";import{t as T}from"./input-D1NlN5zS.js";import{t as E}from"./label-CmKK9sUa.js";import{t as D}from"./textarea-BFc3VwPs.js";import{n as re,r as ie,t as O}from"./popover-CizBr9oM.js";var k=e(t(),1);function A(e){let{patientName:t,patient:n,insurance:r,provider:i,serviceDate:a,diagnosisCodes:o,procedureCodes:s,totalCharges:c}=e,l=window.open(``,`_blank`);if(!l){alert(`Please allow popups to generate CMS-1500 forms`);return}let u=o.map((e,t)=>String.fromCharCode(65+t)),d=`
<!DOCTYPE html>
<html>
<head>
  <title>CMS-1500 Claim Form - ${t}</title>
  <style>
    * {
      margin: 0;
      padding: 0;
      box-sizing: border-box;
    }
    body {
      font-family: 'Courier New', monospace;
      font-size: 10px;
      padding: 15px;
      max-width: 8.5in;
      margin: 0 auto;
      background: #fff;
    }
    .cms-form {
      border: 2px solid #000;
      padding: 0;
    }
    .form-header {
      background: #000;
      color: #fff;
      text-align: center;
      padding: 8px;
      font-weight: bold;
      font-size: 14px;
      letter-spacing: 2px;
    }
    .form-row {
      display: flex;
      border-bottom: 1px solid #000;
    }
    .form-row:last-child {
      border-bottom: none;
    }
    .form-cell {
      border-right: 1px solid #000;
      padding: 4px 6px;
      min-height: 24px;
      display: flex;
      flex-direction: column;
    }
    .form-cell:last-child {
      border-right: none;
    }
    .cell-label {
      font-size: 7px;
      color: #666;
      text-transform: uppercase;
      margin-bottom: 2px;
    }
    .cell-value {
      font-size: 10px;
      font-weight: bold;
    }
    .section-header {
      background: #f0f0f0;
      font-weight: bold;
      padding: 6px;
      font-size: 9px;
      border-bottom: 1px solid #000;
      text-transform: uppercase;
    }
    .w-10 { flex: 0 0 10%; }
    .w-15 { flex: 0 0 15%; }
    .w-20 { flex: 0 0 20%; }
    .w-25 { flex: 0 0 25%; }
    .w-30 { flex: 0 0 30%; }
    .w-33 { flex: 0 0 33.33%; }
    .w-40 { flex: 0 0 40%; }
    .w-50 { flex: 0 0 50%; }
    .w-60 { flex: 0 0 60%; }
    .w-70 { flex: 0 0 70%; }
    .w-100 { flex: 0 0 100%; }
    .checkbox {
      display: inline-block;
      width: 12px;
      height: 12px;
      border: 1px solid #000;
      margin-right: 4px;
      text-align: center;
      line-height: 10px;
      font-size: 10px;
    }
    .checkbox.checked::after {
      content: "X";
    }
    .service-line {
      display: flex;
      border-bottom: 1px solid #ccc;
      font-size: 9px;
    }
    .service-line:last-child {
      border-bottom: none;
    }
    .service-cell {
      border-right: 1px solid #ccc;
      padding: 4px;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .service-cell:last-child {
      border-right: none;
    }
    .service-header {
      background: #e0e0e0;
      font-weight: bold;
    }
    .totals-row {
      display: flex;
      justify-content: flex-end;
      padding: 8px;
      border-top: 2px solid #000;
      font-weight: bold;
    }
    .diagnosis-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
      padding: 8px;
    }
    .diagnosis-item {
      border: 1px solid #ccc;
      padding: 4px;
      font-size: 9px;
    }
    .diagnosis-letter {
      font-weight: bold;
      color: #333;
    }
    .footer-note {
      padding: 8px;
      font-size: 8px;
      color: #666;
      text-align: center;
      border-top: 1px solid #ccc;
    }
    .signature-section {
      display: flex;
      padding: 10px;
      gap: 20px;
    }
    .signature-box {
      flex: 1;
      border: 1px solid #000;
      padding: 8px;
    }
    .signature-label {
      font-size: 7px;
      color: #666;
      text-transform: uppercase;
    }
    .signature-line {
      border-bottom: 1px solid #000;
      height: 30px;
      margin-top: 5px;
    }
    .no-print {
      margin-top: 20px;
      text-align: center;
    }
    @media print {
      body { padding: 0; }
      .no-print { display: none; }
    }
  </style>
</head>
<body>
  <div class="cms-form">
    <div class="form-header">HEALTH INSURANCE CLAIM FORM (CMS-1500)</div>
    
    <!-- Section 1: Insurance Information -->
    <div class="section-header">1. Insurance Information</div>
    <div class="form-row">
      <div class="form-cell w-25">
        <div class="cell-label">1. Insurance Type</div>
        <div class="cell-value">
          <span class="checkbox ${r?.planType===`Medicare`?`checked`:``}"></span>Medicare
          <span class="checkbox ${r?.planType===`Medicaid`?`checked`:``}"></span>Medicaid
          <span class="checkbox ${r?.planType===`HMO`||r?.planType===`PPO`?`checked`:``}"></span>Group
        </div>
      </div>
      <div class="form-cell w-25">
        <div class="cell-label">1a. Insured's I.D. Number</div>
        <div class="cell-value">${r?.memberId||``}</div>
      </div>
      <div class="form-cell w-25">
        <div class="cell-label">11. Insured's Policy Group</div>
        <div class="cell-value">${r?.groupNumber||``}</div>
      </div>
      <div class="form-cell w-25">
        <div class="cell-label">Insurance Plan Name</div>
        <div class="cell-value">${r?.payerName||``}</div>
      </div>
    </div>

    <!-- Section 2: Patient Information -->
    <div class="section-header">2. Patient Information</div>
    <div class="form-row">
      <div class="form-cell w-40">
        <div class="cell-label">2. Patient's Name (Last, First, Middle)</div>
        <div class="cell-value">${n?`${n.lastName}, ${n.firstName}`:t}</div>
      </div>
      <div class="form-cell w-20">
        <div class="cell-label">3. Patient's Birth Date</div>
        <div class="cell-value">${n?.dateOfBirth?w(n.dateOfBirth,`MM/dd/yyyy`):``}</div>
      </div>
      <div class="form-cell w-10">
        <div class="cell-label">Sex</div>
        <div class="cell-value">
          <span class="checkbox ${n?.gender?.toLowerCase()===`male`?`checked`:``}"></span>M
          <span class="checkbox ${n?.gender?.toLowerCase()===`female`?`checked`:``}"></span>F
        </div>
      </div>
      <div class="form-cell w-30">
        <div class="cell-label">5. Patient's Address</div>
        <div class="cell-value">${n?.address||``}</div>
      </div>
    </div>
    <div class="form-row">
      <div class="form-cell w-40">
        <div class="cell-label">4. Insured's Name (Last, First, Middle)</div>
        <div class="cell-value">${r?.subscriberName||(n?`${n.lastName}, ${n.firstName}`:t)}</div>
      </div>
      <div class="form-cell w-20">
        <div class="cell-label">Insured's Birth Date</div>
        <div class="cell-value">${r?.subscriberDob?w(r.subscriberDob,`MM/dd/yyyy`):``}</div>
      </div>
      <div class="form-cell w-20">
        <div class="cell-label">6. Patient Relationship</div>
        <div class="cell-value">
          <span class="checkbox ${!r?.relationshipToPatient||r?.relationshipToPatient===`self`?`checked`:``}"></span>Self
          <span class="checkbox ${r?.relationshipToPatient===`spouse`?`checked`:``}"></span>Spouse
          <span class="checkbox ${r?.relationshipToPatient===`child`?`checked`:``}"></span>Child
        </div>
      </div>
      <div class="form-cell w-20">
        <div class="cell-label">Telephone</div>
        <div class="cell-value">${n?.phone||``}</div>
      </div>
    </div>

    <!-- Section 21: Diagnosis Codes -->
    <div class="section-header">21. Diagnosis or Nature of Illness or Injury (ICD-10-CM)</div>
    <div class="diagnosis-grid">
      ${o.slice(0,12).map((e,t)=>`
        <div class="diagnosis-item">
          <span class="diagnosis-letter">${String.fromCharCode(65+t)}.</span>
          ${e.code} - ${e.description.substring(0,30)}${e.description.length>30?`...`:``}
        </div>
      `).join(``)}
      ${Array(Math.max(0,4-o.length)).fill(0).map((e,t)=>`
        <div class="diagnosis-item">
          <span class="diagnosis-letter">${String.fromCharCode(65+o.length+t)}.</span>
        </div>
      `).join(``)}
    </div>

    <!-- Section 24: Service Lines -->
    <div class="section-header">24. Procedures, Services, or Supplies</div>
    <div class="service-line service-header">
      <div class="service-cell" style="flex: 0 0 12%;">Date(s) of Service</div>
      <div class="service-cell" style="flex: 0 0 8%;">Place</div>
      <div class="service-cell" style="flex: 0 0 8%;">EMG</div>
      <div class="service-cell" style="flex: 0 0 15%;">CPT/HCPCS</div>
      <div class="service-cell" style="flex: 0 0 8%;">Modifier</div>
      <div class="service-cell" style="flex: 0 0 8%;">Dx Ptr</div>
      <div class="service-cell" style="flex: 0 0 13%;">$ Charges</div>
      <div class="service-cell" style="flex: 0 0 8%;">Days/Units</div>
      <div class="service-cell" style="flex: 0 0 20%;">Description</div>
    </div>
    ${s.map((e,t)=>`
      <div class="service-line">
        <div class="service-cell" style="flex: 0 0 12%;">${w(a,`MM/dd/yy`)}</div>
        <div class="service-cell" style="flex: 0 0 8%;">11</div>
        <div class="service-cell" style="flex: 0 0 8%;"></div>
        <div class="service-cell" style="flex: 0 0 15%; font-weight: bold;">${e.code}</div>
        <div class="service-cell" style="flex: 0 0 8%;"></div>
        <div class="service-cell" style="flex: 0 0 8%;">${u.slice(0,Math.min(4,o.length)).join(`,`)}</div>
        <div class="service-cell" style="flex: 0 0 13%; font-weight: bold;">$${e.fee.toFixed(2)}</div>
        <div class="service-cell" style="flex: 0 0 8%;">1</div>
        <div class="service-cell" style="flex: 0 0 20%; font-size: 8px;">${e.description.substring(0,25)}${e.description.length>25?`...`:``}</div>
      </div>
    `).join(``)}
    ${Array(Math.max(0,6-s.length)).fill(0).map(()=>`
      <div class="service-line">
        <div class="service-cell" style="flex: 0 0 12%;"></div>
        <div class="service-cell" style="flex: 0 0 8%;"></div>
        <div class="service-cell" style="flex: 0 0 8%;"></div>
        <div class="service-cell" style="flex: 0 0 15%;"></div>
        <div class="service-cell" style="flex: 0 0 8%;"></div>
        <div class="service-cell" style="flex: 0 0 8%;"></div>
        <div class="service-cell" style="flex: 0 0 13%;"></div>
        <div class="service-cell" style="flex: 0 0 8%;"></div>
        <div class="service-cell" style="flex: 0 0 20%;"></div>
      </div>
    `).join(``)}

    <!-- Totals -->
    <div class="totals-row">
      <div style="margin-right: 20px;">28. TOTAL CHARGE</div>
      <div style="font-size: 14px;">$ ${c.toFixed(2)}</div>
    </div>

    <!-- Provider Information -->
    <div class="section-header">Billing Provider Information</div>
    <div class="form-row">
      <div class="form-cell w-33">
        <div class="cell-label">33. Billing Provider Name & Address</div>
        <div class="cell-value">
          ${i?.practiceName||``}<br/>
          ${i?.name||``}<br/>
          ${i?.address||``}
        </div>
      </div>
      <div class="form-cell w-33">
        <div class="cell-label">33a. NPI</div>
        <div class="cell-value">${i?.npi||``}</div>
      </div>
      <div class="form-cell w-33">
        <div class="cell-label">25. Federal Tax I.D.</div>
        <div class="cell-value">${i?.taxId||``}</div>
      </div>
    </div>

    <!-- Signatures -->
    <div class="signature-section">
      <div class="signature-box">
        <div class="signature-label">12. Patient's or Authorized Person's Signature</div>
        <div class="signature-line"></div>
        <div style="font-size: 8px; margin-top: 4px;">I authorize payment of medical benefits to the undersigned physician</div>
      </div>
      <div class="signature-box">
        <div class="signature-label">31. Signature of Physician or Supplier</div>
        <div class="signature-line"></div>
        <div style="font-size: 8px; margin-top: 4px;">Date: ${w(new Date,`MM/dd/yyyy`)}</div>
      </div>
    </div>

    <div class="footer-note">
      <strong>NUCC Instruction Manual available at: www.nucc.org</strong><br/>
      Generated from GPTDoc EHR on ${w(new Date,`MMMM d, yyyy h:mm a`)}
    </div>
  </div>

  <div class="no-print">
    <button onclick="window.print()" style="
      background: #2d9c91;
      color: white;
      border: none;
      padding: 12px 24px;
      font-size: 16px;
      border-radius: 8px;
      cursor: pointer;
    ">Print CMS-1500</button>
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
  `;l.document.write(d),l.document.close()}var j=n(),M=`C:/Users/user/Documents/thomas/doc-notes-ai/src/components/medical/SuperbillView.tsx`,ae=[{code:`J06.9`,description:`Acute upper respiratory infection`},{code:`I10`,description:`Essential hypertension`},{code:`E11.9`,description:`Type 2 diabetes mellitus`},{code:`J18.9`,description:`Pneumonia, unspecified`},{code:`M54.5`,description:`Low back pain`},{code:`R05.9`,description:`Cough, unspecified`},{code:`K21.0`,description:`GERD with esophagitis`},{code:`F32.9`,description:`Major depressive disorder`}],oe=[{code:`99213`,description:`Office visit, est. patient, low complexity`,fee:95},{code:`99214`,description:`Office visit, est. patient, mod complexity`,fee:145},{code:`99215`,description:`Office visit, est. patient, high complexity`,fee:200},{code:`99203`,description:`Office visit, new patient, low complexity`,fee:130},{code:`99204`,description:`Office visit, new patient, mod complexity`,fee:195},{code:`99395`,description:`Preventive visit, 18-39 years`,fee:175},{code:`99396`,description:`Preventive visit, 40-64 years`,fee:185},{code:`99397`,description:`Preventive visit, 65+ years`,fee:195}];function N({patients:e}){let{user:t}=v(),{toast:n}=h(),[N,P]=(0,k.useState)([]),[F,I]=(0,k.useState)(!0),[se,L]=(0,k.useState)(!1),[R,z]=(0,k.useState)(``),[B,V]=(0,k.useState)(new Date),[H,U]=(0,k.useState)([]),[W,G]=(0,k.useState)([]),[K,q]=(0,k.useState)(``),[J,Y]=(0,k.useState)(``),[X,Z]=(0,k.useState)(``);(0,k.useEffect)(()=>{t&&Q()},[t]);let Q=async()=>{if(t){I(!0);try{let{data:e,error:n}=await _.from(`superbills`).select(`*`).eq(`physician_id`,t.id).order(`service_date`,{ascending:!1});if(n)throw n;e&&P(e.map(e=>({id:e.id,patientId:e.patient_id||void 0,patientName:e.patient_name,serviceDate:new Date(e.service_date),diagnosisCodes:e.diagnosis_codes||[],procedureCodes:e.procedure_codes||[],totalCharges:e.total_charges||0,status:e.status,notes:e.notes||void 0,createdAt:new Date(e.created_at)})))}catch(e){console.error(`Error fetching superbills:`,e)}finally{I(!1)}}},ce=async()=>{if(!t||!R){n({title:`Missing patient`,description:`Please select a patient`,variant:`destructive`});return}let r=e.find(e=>e.id===R);if(!r)return;let i=W.reduce((e,t)=>e+t.fee,0);try{let{error:e}=await _.from(`superbills`).insert([{physician_id:t.id,patient_id:R,patient_name:`${r.firstName} ${r.lastName}`,service_date:w(B,`yyyy-MM-dd`),diagnosis_codes:H,procedure_codes:W,total_charges:i,status:`draft`,notes:K}]);if(e)throw e;n({title:`Superbill created`}),$(),Q()}catch(e){console.error(`Error saving superbill:`,e),n({title:`Error`,description:`Failed to save superbill`,variant:`destructive`})}},$=()=>{L(!1),z(``),V(new Date),U([]),G([]),q(``)},le=e=>{H.find(t=>t.code===e.code)||U([...H,e]),Y(``)},ue=e=>{U(H.filter(t=>t.code!==e))},de=e=>{W.find(t=>t.code===e.code)||G([...W,e]),Z(``)},fe=e=>{G(W.filter(t=>t.code!==e))},pe=ae.filter(e=>e.code.toLowerCase().includes(J.toLowerCase())||e.description.toLowerCase().includes(J.toLowerCase())),me=oe.filter(e=>e.code.toLowerCase().includes(X.toLowerCase())||e.description.toLowerCase().includes(X.toLowerCase())),he=W.reduce((e,t)=>e+t.fee,0),ge=e=>{let t=`
      <h1>Superbill</h1>
      <p>Patient: ${e.patientName}</p>
      <p>Date of Service: ${w(e.serviceDate,`MMMM d, yyyy`)}</p>
      <h2>Diagnosis Codes</h2>
      <ul>${e.diagnosisCodes.map(e=>`<li>${e.code} - ${e.description}</li>`).join(``)}</ul>
      <h2>Procedure Codes</h2>
      <ul>${e.procedureCodes.map(e=>`<li>${e.code} - ${e.description} - $${e.fee}</li>`).join(``)}</ul>
      <p><strong>Total Charges: $${e.totalCharges.toFixed(2)}</strong></p>
    `,n=window.open(``,`_blank`);n&&(n.document.write(`<html><head><title>Superbill</title></head><body>${t}</body></html>`),n.document.close(),n.print())},_e=async t=>{let r,i;if(t.patientId){let n=e.find(e=>e.id===t.patientId);n&&(r={firstName:n.firstName,lastName:n.lastName,dateOfBirth:n.dateOfBirth,gender:n.gender,address:n.address,phone:n.phone});let{data:a}=await _.from(`patient_insurance`).select(`*`).eq(`patient_id`,t.patientId).eq(`is_primary`,!0).limit(1);if(a&&a.length>0){let e=a[0];i={payerName:e.payer_name,memberId:e.member_id,groupNumber:e.group_number||void 0,subscriberName:e.subscriber_name||void 0,subscriberDob:e.subscriber_dob?new Date(e.subscriber_dob):void 0,relationshipToPatient:e.relationship_to_patient||void 0,planType:e.plan_type||void 0}}}A({superbillId:t.id,patientName:t.patientName,patient:r,insurance:i,serviceDate:t.serviceDate,diagnosisCodes:t.diagnosisCodes,procedureCodes:t.procedureCodes,totalCharges:t.totalCharges,notes:t.notes}),n({title:`CMS-1500 Generated`,description:`Printable claim form opened in new window`})};return se?(0,j.jsxDEV)(`div`,{className:`flex-1 p-6 space-y-6 overflow-auto`,children:[(0,j.jsxDEV)(`div`,{className:`flex items-center justify-between`,children:[(0,j.jsxDEV)(`h1`,{className:`text-2xl font-bold text-foreground`,children:`New Superbill`},void 0,!1,{fileName:M,lineNumber:307,columnNumber:11},this),(0,j.jsxDEV)(g,{variant:`outline`,onClick:$,children:`Cancel`},void 0,!1,{fileName:M,lineNumber:308,columnNumber:11},this)]},void 0,!0,{fileName:M,lineNumber:306,columnNumber:9},this),(0,j.jsxDEV)(`div`,{className:`grid grid-cols-2 gap-6`,children:[(0,j.jsxDEV)(S,{children:[(0,j.jsxDEV)(b,{children:(0,j.jsxDEV)(y,{className:`text-lg`,children:`Visit Information`},void 0,!1,{fileName:M,lineNumber:314,columnNumber:15},this)},void 0,!1,{fileName:M,lineNumber:313,columnNumber:13},this),(0,j.jsxDEV)(x,{className:`space-y-4`,children:[(0,j.jsxDEV)(`div`,{className:`space-y-2`,children:[(0,j.jsxDEV)(E,{children:`Patient`},void 0,!1,{fileName:M,lineNumber:318,columnNumber:17},this),(0,j.jsxDEV)(c,{value:R,onValueChange:z,children:[(0,j.jsxDEV)(a,{children:(0,j.jsxDEV)(i,{placeholder:`Select patient`},void 0,!1,{fileName:M,lineNumber:321,columnNumber:21},this)},void 0,!1,{fileName:M,lineNumber:320,columnNumber:19},this),(0,j.jsxDEV)(o,{children:e.map(e=>(0,j.jsxDEV)(s,{value:e.id,children:[e.firstName,` `,e.lastName]},e.id,!0,{fileName:M,lineNumber:325,columnNumber:23},this))},void 0,!1,{fileName:M,lineNumber:323,columnNumber:19},this)]},void 0,!0,{fileName:M,lineNumber:319,columnNumber:17},this)]},void 0,!0,{fileName:M,lineNumber:317,columnNumber:15},this),(0,j.jsxDEV)(`div`,{className:`space-y-2`,children:[(0,j.jsxDEV)(E,{children:`Date of Service`},void 0,!1,{fileName:M,lineNumber:334,columnNumber:17},this),(0,j.jsxDEV)(O,{children:[(0,j.jsxDEV)(ie,{asChild:!0,children:(0,j.jsxDEV)(g,{variant:`outline`,className:`w-full justify-start`,children:[(0,j.jsxDEV)(r,{className:`w-4 h-4 mr-2`},void 0,!1,{fileName:M,lineNumber:338,columnNumber:23},this),w(B,`MMMM d, yyyy`)]},void 0,!0,{fileName:M,lineNumber:337,columnNumber:21},this)},void 0,!1,{fileName:M,lineNumber:336,columnNumber:19},this),(0,j.jsxDEV)(re,{className:`w-auto p-0`,children:(0,j.jsxDEV)(ee,{mode:`single`,selected:B,onSelect:e=>e&&V(e)},void 0,!1,{fileName:M,lineNumber:343,columnNumber:21},this)},void 0,!1,{fileName:M,lineNumber:342,columnNumber:19},this)]},void 0,!0,{fileName:M,lineNumber:335,columnNumber:17},this)]},void 0,!0,{fileName:M,lineNumber:333,columnNumber:15},this),(0,j.jsxDEV)(`div`,{className:`space-y-2`,children:[(0,j.jsxDEV)(E,{children:`Notes`},void 0,!1,{fileName:M,lineNumber:353,columnNumber:17},this),(0,j.jsxDEV)(D,{placeholder:`Additional notes...`,value:K,onChange:e=>q(e.target.value)},void 0,!1,{fileName:M,lineNumber:354,columnNumber:17},this)]},void 0,!0,{fileName:M,lineNumber:352,columnNumber:15},this)]},void 0,!0,{fileName:M,lineNumber:316,columnNumber:13},this)]},void 0,!0,{fileName:M,lineNumber:312,columnNumber:11},this),(0,j.jsxDEV)(`div`,{className:`space-y-6`,children:[(0,j.jsxDEV)(S,{children:[(0,j.jsxDEV)(b,{children:(0,j.jsxDEV)(y,{className:`text-lg`,children:`Diagnosis Codes (ICD-10)`},void 0,!1,{fileName:M,lineNumber:366,columnNumber:17},this)},void 0,!1,{fileName:M,lineNumber:365,columnNumber:15},this),(0,j.jsxDEV)(x,{className:`space-y-4`,children:[(0,j.jsxDEV)(`div`,{className:`relative`,children:[(0,j.jsxDEV)(p,{className:`absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground w-4 h-4`},void 0,!1,{fileName:M,lineNumber:370,columnNumber:19},this),(0,j.jsxDEV)(T,{placeholder:`Search diagnosis codes...`,value:J,onChange:e=>Y(e.target.value),className:`pl-10`},void 0,!1,{fileName:M,lineNumber:371,columnNumber:19},this)]},void 0,!0,{fileName:M,lineNumber:369,columnNumber:17},this),J&&(0,j.jsxDEV)(`div`,{className:`border rounded-lg max-h-32 overflow-auto`,children:pe.map(e=>(0,j.jsxDEV)(`button`,{className:`w-full text-left px-3 py-2 hover:bg-accent text-sm`,onClick:()=>le(e),children:[(0,j.jsxDEV)(`span`,{className:`font-medium`,children:e.code},void 0,!1,{fileName:M,lineNumber:387,columnNumber:25},this),` - `,e.description]},e.code,!0,{fileName:M,lineNumber:382,columnNumber:23},this))},void 0,!1,{fileName:M,lineNumber:380,columnNumber:19},this),(0,j.jsxDEV)(`div`,{className:`flex flex-wrap gap-2`,children:H.map(e=>(0,j.jsxDEV)(C,{variant:`secondary`,className:`gap-1`,children:[e.code,(0,j.jsxDEV)(`button`,{onClick:()=>ue(e.code),children:(0,j.jsxDEV)(m,{className:`w-3 h-3`},void 0,!1,{fileName:M,lineNumber:398,columnNumber:25},this)},void 0,!1,{fileName:M,lineNumber:397,columnNumber:23},this)]},e.code,!0,{fileName:M,lineNumber:395,columnNumber:21},this))},void 0,!1,{fileName:M,lineNumber:393,columnNumber:17},this)]},void 0,!0,{fileName:M,lineNumber:368,columnNumber:15},this)]},void 0,!0,{fileName:M,lineNumber:364,columnNumber:13},this),(0,j.jsxDEV)(S,{children:[(0,j.jsxDEV)(b,{children:(0,j.jsxDEV)(y,{className:`text-lg`,children:`Procedure Codes (CPT)`},void 0,!1,{fileName:M,lineNumber:408,columnNumber:17},this)},void 0,!1,{fileName:M,lineNumber:407,columnNumber:15},this),(0,j.jsxDEV)(x,{className:`space-y-4`,children:[(0,j.jsxDEV)(`div`,{className:`relative`,children:[(0,j.jsxDEV)(p,{className:`absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground w-4 h-4`},void 0,!1,{fileName:M,lineNumber:412,columnNumber:19},this),(0,j.jsxDEV)(T,{placeholder:`Search procedure codes...`,value:X,onChange:e=>Z(e.target.value),className:`pl-10`},void 0,!1,{fileName:M,lineNumber:413,columnNumber:19},this)]},void 0,!0,{fileName:M,lineNumber:411,columnNumber:17},this),X&&(0,j.jsxDEV)(`div`,{className:`border rounded-lg max-h-32 overflow-auto`,children:me.map(e=>(0,j.jsxDEV)(`button`,{className:`w-full text-left px-3 py-2 hover:bg-accent text-sm flex justify-between`,onClick:()=>de(e),children:[(0,j.jsxDEV)(`span`,{children:[(0,j.jsxDEV)(`span`,{className:`font-medium`,children:e.code},void 0,!1,{fileName:M,lineNumber:429,columnNumber:31},this),` - `,e.description]},void 0,!0,{fileName:M,lineNumber:429,columnNumber:25},this),(0,j.jsxDEV)(`span`,{className:`text-muted-foreground`,children:[`$`,e.fee]},void 0,!0,{fileName:M,lineNumber:430,columnNumber:25},this)]},e.code,!0,{fileName:M,lineNumber:424,columnNumber:23},this))},void 0,!1,{fileName:M,lineNumber:422,columnNumber:19},this),(0,j.jsxDEV)(`div`,{className:`space-y-2`,children:W.map(e=>(0,j.jsxDEV)(`div`,{className:`flex items-center justify-between p-2 bg-muted rounded-lg`,children:[(0,j.jsxDEV)(`span`,{className:`text-sm`,children:[(0,j.jsxDEV)(`span`,{className:`font-medium`,children:e.code},void 0,!1,{fileName:M,lineNumber:440,columnNumber:25},this),` - `,e.description]},void 0,!0,{fileName:M,lineNumber:439,columnNumber:23},this),(0,j.jsxDEV)(`div`,{className:`flex items-center gap-2`,children:[(0,j.jsxDEV)(`span`,{className:`font-medium`,children:[`$`,e.fee]},void 0,!0,{fileName:M,lineNumber:443,columnNumber:25},this),(0,j.jsxDEV)(`button`,{onClick:()=>fe(e.code),children:(0,j.jsxDEV)(m,{className:`w-4 h-4 text-destructive`},void 0,!1,{fileName:M,lineNumber:445,columnNumber:27},this)},void 0,!1,{fileName:M,lineNumber:444,columnNumber:25},this)]},void 0,!0,{fileName:M,lineNumber:442,columnNumber:23},this)]},e.code,!0,{fileName:M,lineNumber:438,columnNumber:21},this))},void 0,!1,{fileName:M,lineNumber:436,columnNumber:17},this),(0,j.jsxDEV)(`div`,{className:`pt-4 border-t flex justify-between items-center`,children:[(0,j.jsxDEV)(`span`,{className:`font-semibold`,children:`Total Charges:`},void 0,!1,{fileName:M,lineNumber:453,columnNumber:19},this),(0,j.jsxDEV)(`span`,{className:`text-xl font-bold`,children:[`$`,he.toFixed(2)]},void 0,!0,{fileName:M,lineNumber:454,columnNumber:19},this)]},void 0,!0,{fileName:M,lineNumber:452,columnNumber:17},this)]},void 0,!0,{fileName:M,lineNumber:410,columnNumber:15},this)]},void 0,!0,{fileName:M,lineNumber:406,columnNumber:13},this)]},void 0,!0,{fileName:M,lineNumber:363,columnNumber:11},this)]},void 0,!0,{fileName:M,lineNumber:311,columnNumber:9},this),(0,j.jsxDEV)(`div`,{className:`flex justify-end gap-2`,children:[(0,j.jsxDEV)(g,{variant:`outline`,onClick:$,children:`Cancel`},void 0,!1,{fileName:M,lineNumber:462,columnNumber:11},this),(0,j.jsxDEV)(g,{onClick:ce,children:`Save Superbill`},void 0,!1,{fileName:M,lineNumber:463,columnNumber:11},this)]},void 0,!0,{fileName:M,lineNumber:461,columnNumber:9},this)]},void 0,!0,{fileName:M,lineNumber:305,columnNumber:7},this):(0,j.jsxDEV)(`div`,{className:`flex-1 p-6 space-y-6 overflow-auto`,children:[(0,j.jsxDEV)(`div`,{className:`flex items-center justify-between`,children:[(0,j.jsxDEV)(`div`,{children:[(0,j.jsxDEV)(`h1`,{className:`text-2xl font-bold text-foreground flex items-center gap-2`,children:[(0,j.jsxDEV)(f,{className:`w-6 h-6 text-primary`},void 0,!1,{fileName:M,lineNumber:474,columnNumber:13},this),`Superbills`]},void 0,!0,{fileName:M,lineNumber:473,columnNumber:11},this),(0,j.jsxDEV)(`p`,{className:`text-muted-foreground mt-1`,children:`Generate and manage billing superbills`},void 0,!1,{fileName:M,lineNumber:477,columnNumber:11},this)]},void 0,!0,{fileName:M,lineNumber:472,columnNumber:9},this),(0,j.jsxDEV)(g,{onClick:()=>L(!0),children:[(0,j.jsxDEV)(u,{className:`w-4 h-4 mr-2`},void 0,!1,{fileName:M,lineNumber:482,columnNumber:11},this),`New Superbill`]},void 0,!0,{fileName:M,lineNumber:481,columnNumber:9},this)]},void 0,!0,{fileName:M,lineNumber:471,columnNumber:7},this),F?(0,j.jsxDEV)(ne,{rows:4},void 0,!1,{fileName:M,lineNumber:488,columnNumber:9},this):N.length===0?(0,j.jsxDEV)(S,{children:(0,j.jsxDEV)(x,{className:`flex flex-col items-center justify-center py-12`,children:[(0,j.jsxDEV)(f,{className:`w-12 h-12 text-muted-foreground mb-4`},void 0,!1,{fileName:M,lineNumber:492,columnNumber:13},this),(0,j.jsxDEV)(`h3`,{className:`font-semibold text-lg`,children:`No superbills yet`},void 0,!1,{fileName:M,lineNumber:493,columnNumber:13},this),(0,j.jsxDEV)(`p`,{className:`text-muted-foreground`,children:`Create your first superbill`},void 0,!1,{fileName:M,lineNumber:494,columnNumber:13},this),(0,j.jsxDEV)(g,{className:`mt-4`,onClick:()=>L(!0),children:[(0,j.jsxDEV)(u,{className:`w-4 h-4 mr-2`},void 0,!1,{fileName:M,lineNumber:496,columnNumber:15},this),`Create Superbill`]},void 0,!0,{fileName:M,lineNumber:495,columnNumber:13},this)]},void 0,!0,{fileName:M,lineNumber:491,columnNumber:11},this)},void 0,!1,{fileName:M,lineNumber:490,columnNumber:9},this):(0,j.jsxDEV)(te,{className:`h-[calc(100vh-200px)]`,children:(0,j.jsxDEV)(`div`,{className:`space-y-4`,children:N.map(e=>(0,j.jsxDEV)(S,{children:(0,j.jsxDEV)(x,{className:`p-4`,children:(0,j.jsxDEV)(`div`,{className:`flex items-start justify-between`,children:[(0,j.jsxDEV)(`div`,{className:`flex-1`,children:[(0,j.jsxDEV)(`div`,{className:`flex items-center gap-2 mb-1`,children:[(0,j.jsxDEV)(`h3`,{className:`font-semibold`,children:e.patientName},void 0,!1,{fileName:M,lineNumber:510,columnNumber:25},this),(0,j.jsxDEV)(C,{variant:e.status===`finalized`?`default`:`secondary`,children:e.status},void 0,!1,{fileName:M,lineNumber:511,columnNumber:25},this)]},void 0,!0,{fileName:M,lineNumber:509,columnNumber:23},this),(0,j.jsxDEV)(`p`,{className:`text-sm text-muted-foreground mb-2`,children:[`Service Date: `,w(e.serviceDate,`MMMM d, yyyy`)]},void 0,!0,{fileName:M,lineNumber:515,columnNumber:23},this),(0,j.jsxDEV)(`div`,{className:`flex flex-wrap gap-1 mb-2`,children:[e.diagnosisCodes.map(e=>(0,j.jsxDEV)(C,{variant:`outline`,className:`text-xs`,children:e.code},e.code,!1,{fileName:M,lineNumber:520,columnNumber:27},this)),e.procedureCodes.map(e=>(0,j.jsxDEV)(C,{variant:`secondary`,className:`text-xs`,children:e.code},e.code,!1,{fileName:M,lineNumber:525,columnNumber:27},this))]},void 0,!0,{fileName:M,lineNumber:518,columnNumber:23},this),(0,j.jsxDEV)(`p`,{className:`text-lg font-semibold`,children:[`Total: $`,e.totalCharges.toFixed(2)]},void 0,!0,{fileName:M,lineNumber:530,columnNumber:23},this)]},void 0,!0,{fileName:M,lineNumber:508,columnNumber:21},this),(0,j.jsxDEV)(`div`,{className:`flex items-center gap-1`,children:[(0,j.jsxDEV)(g,{variant:`ghost`,size:`icon`,onClick:()=>_e(e),title:`Generate CMS-1500`,children:(0,j.jsxDEV)(l,{className:`w-4 h-4`},void 0,!1,{fileName:M,lineNumber:541,columnNumber:25},this)},void 0,!1,{fileName:M,lineNumber:535,columnNumber:23},this),(0,j.jsxDEV)(g,{variant:`ghost`,size:`icon`,onClick:()=>ge(e),title:`Print Superbill`,children:(0,j.jsxDEV)(d,{className:`w-4 h-4`},void 0,!1,{fileName:M,lineNumber:544,columnNumber:25},this)},void 0,!1,{fileName:M,lineNumber:543,columnNumber:23},this)]},void 0,!0,{fileName:M,lineNumber:534,columnNumber:21},this)]},void 0,!0,{fileName:M,lineNumber:507,columnNumber:19},this)},void 0,!1,{fileName:M,lineNumber:506,columnNumber:17},this)},e.id,!1,{fileName:M,lineNumber:505,columnNumber:15},this))},void 0,!1,{fileName:M,lineNumber:503,columnNumber:11},this)},void 0,!1,{fileName:M,lineNumber:502,columnNumber:9},this)]},void 0,!0,{fileName:M,lineNumber:470,columnNumber:5},this)}export{N as SuperbillView};