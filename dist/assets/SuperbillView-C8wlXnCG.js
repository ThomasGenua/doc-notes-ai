import{l as le,n as ae,r as c,s as z,j as e,B as u}from"./index-DlID2s-x.js";import{C as N,b as O,c as L,a as C}from"./card-BB5gx_Sd.js";import{I as H}from"./input-CLF-RRIe.js";import{L as E}from"./label-BkH4ECEX.js";import{T as de}from"./textarea-Cb7QPhMQ.js";import{B as D}from"./badge-AvqiwehY.js";import{S as re}from"./scroll-area-BDk0KkKd.js";import{C as oe}from"./calendar-AX0Yeb1A.js";import{P as ce,a as ne,b as pe}from"./popover-C8STFDou.js";import{T as me}from"./TableSkeleton-BgAMmQAE.js";import{S as ve,a as xe,b as fe,c as he,d as ue}from"./select-CLqRR050.js";import{f as v}from"./format--ipBl_DR.js";import{C as ge}from"./calendar-BtgYCfxR.js";import{S as U}from"./search-ngNyJweK.js";import{T as V}from"./trash-2-lrRbMl2J.js";import{R as q}from"./receipt-D-GTLK9Q.js";import{P as J}from"./plus-CZmLls2k.js";import{F as be}from"./file-text-pd8ZMKIA.js";import{P as ye}from"./printer-DGbIsnOQ.js";import"./index-De5EitvY.js";import"./index-BdQq_4o_.js";import"./isSameDay-CeEannbO.js";import"./differenceInCalendarDays-B76U3p4t.js";import"./getTimezoneOffsetInMilliseconds-RDSslj3t.js";import"./subDays-C00e1WKD.js";import"./addDays-DHkFqmBr.js";import"./startOfMonth-DP7sDTEF.js";import"./endOfMonth-Cpq2atwU.js";import"./addMonths-C6bQxHxJ.js";import"./differenceInCalendarMonths-DJ1OnC5J.js";import"./isSameMonth-e3PkHDw4.js";import"./isBefore-BQaAJKPF.js";import"./isAfter-Cmv_YmFe.js";import"./addWeeks-Bq7xVwTs.js";import"./en-US-ClfMaaVW.js";import"./min-C8B2-QgA.js";import"./endOfWeek-DiEI6UUh.js";import"./addYears-PDja-AsW.js";import"./chevron-left-Bz9guHb8.js";import"./chevron-right-CnAEb2D1.js";import"./Combination-Bk9zw-eo.js";import"./index-fxm35Vs3.js";import"./chevron-down-B8wsl2UF.js";import"./check-6_5ZPTs3.js";function we(b){var j,h;const{patientName:n,patient:t,insurance:i,provider:d,serviceDate:k,diagnosisCodes:x,procedureCodes:S,totalCharges:y}=b,f=window.open("","_blank");if(!f){alert("Please allow popups to generate CMS-1500 forms");return}const $=x.map((r,o)=>String.fromCharCode(65+o)),w=`
<!DOCTYPE html>
<html>
<head>
  <title>CMS-1500 Claim Form - ${n}</title>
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
          <span class="checkbox ${(i==null?void 0:i.planType)==="Medicare"?"checked":""}"></span>Medicare
          <span class="checkbox ${(i==null?void 0:i.planType)==="Medicaid"?"checked":""}"></span>Medicaid
          <span class="checkbox ${(i==null?void 0:i.planType)==="HMO"||(i==null?void 0:i.planType)==="PPO"?"checked":""}"></span>Group
        </div>
      </div>
      <div class="form-cell w-25">
        <div class="cell-label">1a. Insured's I.D. Number</div>
        <div class="cell-value">${(i==null?void 0:i.memberId)||""}</div>
      </div>
      <div class="form-cell w-25">
        <div class="cell-label">11. Insured's Policy Group</div>
        <div class="cell-value">${(i==null?void 0:i.groupNumber)||""}</div>
      </div>
      <div class="form-cell w-25">
        <div class="cell-label">Insurance Plan Name</div>
        <div class="cell-value">${(i==null?void 0:i.payerName)||""}</div>
      </div>
    </div>

    <!-- Section 2: Patient Information -->
    <div class="section-header">2. Patient Information</div>
    <div class="form-row">
      <div class="form-cell w-40">
        <div class="cell-label">2. Patient's Name (Last, First, Middle)</div>
        <div class="cell-value">${t?`${t.lastName}, ${t.firstName}`:n}</div>
      </div>
      <div class="form-cell w-20">
        <div class="cell-label">3. Patient's Birth Date</div>
        <div class="cell-value">${t!=null&&t.dateOfBirth?v(t.dateOfBirth,"MM/dd/yyyy"):""}</div>
      </div>
      <div class="form-cell w-10">
        <div class="cell-label">Sex</div>
        <div class="cell-value">
          <span class="checkbox ${((j=t==null?void 0:t.gender)==null?void 0:j.toLowerCase())==="male"?"checked":""}"></span>M
          <span class="checkbox ${((h=t==null?void 0:t.gender)==null?void 0:h.toLowerCase())==="female"?"checked":""}"></span>F
        </div>
      </div>
      <div class="form-cell w-30">
        <div class="cell-label">5. Patient's Address</div>
        <div class="cell-value">${(t==null?void 0:t.address)||""}</div>
      </div>
    </div>
    <div class="form-row">
      <div class="form-cell w-40">
        <div class="cell-label">4. Insured's Name (Last, First, Middle)</div>
        <div class="cell-value">${(i==null?void 0:i.subscriberName)||(t?`${t.lastName}, ${t.firstName}`:n)}</div>
      </div>
      <div class="form-cell w-20">
        <div class="cell-label">Insured's Birth Date</div>
        <div class="cell-value">${i!=null&&i.subscriberDob?v(i.subscriberDob,"MM/dd/yyyy"):""}</div>
      </div>
      <div class="form-cell w-20">
        <div class="cell-label">6. Patient Relationship</div>
        <div class="cell-value">
          <span class="checkbox ${!(i!=null&&i.relationshipToPatient)||(i==null?void 0:i.relationshipToPatient)==="self"?"checked":""}"></span>Self
          <span class="checkbox ${(i==null?void 0:i.relationshipToPatient)==="spouse"?"checked":""}"></span>Spouse
          <span class="checkbox ${(i==null?void 0:i.relationshipToPatient)==="child"?"checked":""}"></span>Child
        </div>
      </div>
      <div class="form-cell w-20">
        <div class="cell-label">Telephone</div>
        <div class="cell-value">${(t==null?void 0:t.phone)||""}</div>
      </div>
    </div>

    <!-- Section 21: Diagnosis Codes -->
    <div class="section-header">21. Diagnosis or Nature of Illness or Injury (ICD-10-CM)</div>
    <div class="diagnosis-grid">
      ${x.slice(0,12).map((r,o)=>`
        <div class="diagnosis-item">
          <span class="diagnosis-letter">${String.fromCharCode(65+o)}.</span>
          ${r.code} - ${r.description.substring(0,30)}${r.description.length>30?"...":""}
        </div>
      `).join("")}
      ${Array(Math.max(0,4-x.length)).fill(0).map((r,o)=>`
        <div class="diagnosis-item">
          <span class="diagnosis-letter">${String.fromCharCode(65+x.length+o)}.</span>
        </div>
      `).join("")}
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
    ${S.map((r,o)=>`
      <div class="service-line">
        <div class="service-cell" style="flex: 0 0 12%;">${v(k,"MM/dd/yy")}</div>
        <div class="service-cell" style="flex: 0 0 8%;">11</div>
        <div class="service-cell" style="flex: 0 0 8%;"></div>
        <div class="service-cell" style="flex: 0 0 15%; font-weight: bold;">${r.code}</div>
        <div class="service-cell" style="flex: 0 0 8%;"></div>
        <div class="service-cell" style="flex: 0 0 8%;">${$.slice(0,Math.min(4,x.length)).join(",")}</div>
        <div class="service-cell" style="flex: 0 0 13%; font-weight: bold;">$${r.fee.toFixed(2)}</div>
        <div class="service-cell" style="flex: 0 0 8%;">1</div>
        <div class="service-cell" style="flex: 0 0 20%; font-size: 8px;">${r.description.substring(0,25)}${r.description.length>25?"...":""}</div>
      </div>
    `).join("")}
    ${Array(Math.max(0,6-S.length)).fill(0).map(()=>`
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
    `).join("")}

    <!-- Totals -->
    <div class="totals-row">
      <div style="margin-right: 20px;">28. TOTAL CHARGE</div>
      <div style="font-size: 14px;">$ ${y.toFixed(2)}</div>
    </div>

    <!-- Provider Information -->
    <div class="section-header">Billing Provider Information</div>
    <div class="form-row">
      <div class="form-cell w-33">
        <div class="cell-label">33. Billing Provider Name & Address</div>
        <div class="cell-value">
          ${(d==null?void 0:d.practiceName)||""}<br/>
          ${(d==null?void 0:d.name)||""}<br/>
          ${(d==null?void 0:d.address)||""}
        </div>
      </div>
      <div class="form-cell w-33">
        <div class="cell-label">33a. NPI</div>
        <div class="cell-value">${(d==null?void 0:d.npi)||""}</div>
      </div>
      <div class="form-cell w-33">
        <div class="cell-label">25. Federal Tax I.D.</div>
        <div class="cell-value">${(d==null?void 0:d.taxId)||""}</div>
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
        <div style="font-size: 8px; margin-top: 4px;">Date: ${v(new Date,"MM/dd/yyyy")}</div>
      </div>
    </div>

    <div class="footer-note">
      <strong>NUCC Instruction Manual available at: www.nucc.org</strong><br/>
      Generated from MedAssist EHR on ${v(new Date,"MMMM d, yyyy h:mm a")}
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
  `;f.document.write(w),f.document.close()}const je=[{code:"J06.9",description:"Acute upper respiratory infection"},{code:"I10",description:"Essential hypertension"},{code:"E11.9",description:"Type 2 diabetes mellitus"},{code:"J18.9",description:"Pneumonia, unspecified"},{code:"M54.5",description:"Low back pain"},{code:"R05.9",description:"Cough, unspecified"},{code:"K21.0",description:"GERD with esophagitis"},{code:"F32.9",description:"Major depressive disorder"}],Ne=[{code:"99213",description:"Office visit, est. patient, low complexity",fee:95},{code:"99214",description:"Office visit, est. patient, mod complexity",fee:145},{code:"99215",description:"Office visit, est. patient, high complexity",fee:200},{code:"99203",description:"Office visit, new patient, low complexity",fee:130},{code:"99204",description:"Office visit, new patient, mod complexity",fee:195},{code:"99395",description:"Preventive visit, 18-39 years",fee:175},{code:"99396",description:"Preventive visit, 40-64 years",fee:185},{code:"99397",description:"Preventive visit, 65+ years",fee:195}];function xs({patients:b}){const{user:n}=le(),{toast:t}=ae(),[i,d]=c.useState([]),[k,x]=c.useState(!0),[S,y]=c.useState(!1),[f,$]=c.useState(""),[w,j]=c.useState(new Date),[h,r]=c.useState([]),[o,I]=c.useState([]),[F,A]=c.useState(""),[P,R]=c.useState(""),[M,B]=c.useState("");c.useEffect(()=>{n&&G()},[n]);const G=async()=>{if(n){x(!0);try{const{data:s,error:a}=await z.from("superbills").select("*").eq("physician_id",n.id).order("service_date",{ascending:!1});if(a)throw a;s&&d(s.map(l=>({id:l.id,patientId:l.patient_id||void 0,patientName:l.patient_name,serviceDate:new Date(l.service_date),diagnosisCodes:l.diagnosis_codes||[],procedureCodes:l.procedure_codes||[],totalCharges:l.total_charges||0,status:l.status,notes:l.notes||void 0,createdAt:new Date(l.created_at)})))}catch(s){console.error("Error fetching superbills:",s)}finally{x(!1)}}},W=async()=>{if(!n||!f){t({title:"Missing patient",description:"Please select a patient",variant:"destructive"});return}const s=b.find(l=>l.id===f);if(!s)return;const a=o.reduce((l,p)=>l+p.fee,0);try{const{error:l}=await z.from("superbills").insert([{physician_id:n.id,patient_id:f,patient_name:`${s.firstName} ${s.lastName}`,service_date:v(w,"yyyy-MM-dd"),diagnosis_codes:h,procedure_codes:o,total_charges:a,status:"draft",notes:F}]);if(l)throw l;t({title:"Superbill created"}),_(),G()}catch(l){console.error("Error saving superbill:",l),t({title:"Error",description:"Failed to save superbill",variant:"destructive"})}},_=()=>{y(!1),$(""),j(new Date),r([]),I([]),A("")},K=s=>{h.find(a=>a.code===s.code)||r([...h,s]),R("")},X=s=>{r(h.filter(a=>a.code!==s))},Y=s=>{o.find(a=>a.code===s.code)||I([...o,s]),B("")},Q=s=>{I(o.filter(a=>a.code!==s))},Z=je.filter(s=>s.code.toLowerCase().includes(P.toLowerCase())||s.description.toLowerCase().includes(P.toLowerCase())),ee=Ne.filter(s=>s.code.toLowerCase().includes(M.toLowerCase())||s.description.toLowerCase().includes(M.toLowerCase())),se=o.reduce((s,a)=>s+a.fee,0),ie=s=>{const a=`
      <h1>Superbill</h1>
      <p>Patient: ${s.patientName}</p>
      <p>Date of Service: ${v(s.serviceDate,"MMMM d, yyyy")}</p>
      <h2>Diagnosis Codes</h2>
      <ul>${s.diagnosisCodes.map(p=>`<li>${p.code} - ${p.description}</li>`).join("")}</ul>
      <h2>Procedure Codes</h2>
      <ul>${s.procedureCodes.map(p=>`<li>${p.code} - ${p.description} - $${p.fee}</li>`).join("")}</ul>
      <p><strong>Total Charges: $${s.totalCharges.toFixed(2)}</strong></p>
    `,l=window.open("","_blank");l&&(l.document.write(`<html><head><title>Superbill</title></head><body>${a}</body></html>`),l.document.close(),l.print())},te=async s=>{let a,l;if(s.patientId){const g=b.find(m=>m.id===s.patientId);g&&(a={firstName:g.firstName,lastName:g.lastName,dateOfBirth:g.dateOfBirth,gender:g.gender,address:g.address,phone:g.phone});const{data:T}=await z.from("patient_insurance").select("*").eq("patient_id",s.patientId).eq("is_primary",!0).limit(1);if(T&&T.length>0){const m=T[0];l={payerName:m.payer_name,memberId:m.member_id,groupNumber:m.group_number||void 0,subscriberName:m.subscriber_name||void 0,subscriberDob:m.subscriber_dob?new Date(m.subscriber_dob):void 0,relationshipToPatient:m.relationship_to_patient||void 0,planType:m.plan_type||void 0}}}const p={superbillId:s.id,patientName:s.patientName,patient:a,insurance:l,serviceDate:s.serviceDate,diagnosisCodes:s.diagnosisCodes,procedureCodes:s.procedureCodes,totalCharges:s.totalCharges,notes:s.notes};we(p),t({title:"CMS-1500 Generated",description:"Printable claim form opened in new window"})};return S?e.jsxs("div",{className:"flex-1 p-6 space-y-6 overflow-auto",children:[e.jsxs("div",{className:"flex items-center justify-between",children:[e.jsx("h1",{className:"text-2xl font-bold text-foreground",children:"New Superbill"}),e.jsx(u,{variant:"outline",onClick:_,children:"Cancel"})]}),e.jsxs("div",{className:"grid grid-cols-2 gap-6",children:[e.jsxs(N,{children:[e.jsx(O,{children:e.jsx(L,{className:"text-lg",children:"Visit Information"})}),e.jsxs(C,{className:"space-y-4",children:[e.jsxs("div",{className:"space-y-2",children:[e.jsx(E,{children:"Patient"}),e.jsxs(ve,{value:f,onValueChange:$,children:[e.jsx(xe,{children:e.jsx(fe,{placeholder:"Select patient"})}),e.jsx(he,{children:b.map(s=>e.jsxs(ue,{value:s.id,children:[s.firstName," ",s.lastName]},s.id))})]})]}),e.jsxs("div",{className:"space-y-2",children:[e.jsx(E,{children:"Date of Service"}),e.jsxs(ce,{children:[e.jsx(ne,{asChild:!0,children:e.jsxs(u,{variant:"outline",className:"w-full justify-start",children:[e.jsx(ge,{className:"w-4 h-4 mr-2"}),v(w,"MMMM d, yyyy")]})}),e.jsx(pe,{className:"w-auto p-0",children:e.jsx(oe,{mode:"single",selected:w,onSelect:s=>s&&j(s)})})]})]}),e.jsxs("div",{className:"space-y-2",children:[e.jsx(E,{children:"Notes"}),e.jsx(de,{placeholder:"Additional notes...",value:F,onChange:s=>A(s.target.value)})]})]})]}),e.jsxs("div",{className:"space-y-6",children:[e.jsxs(N,{children:[e.jsx(O,{children:e.jsx(L,{className:"text-lg",children:"Diagnosis Codes (ICD-10)"})}),e.jsxs(C,{className:"space-y-4",children:[e.jsxs("div",{className:"relative",children:[e.jsx(U,{className:"absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground w-4 h-4"}),e.jsx(H,{placeholder:"Search diagnosis codes...",value:P,onChange:s=>R(s.target.value),className:"pl-10"})]}),P&&e.jsx("div",{className:"border rounded-lg max-h-32 overflow-auto",children:Z.map(s=>e.jsxs("button",{className:"w-full text-left px-3 py-2 hover:bg-accent text-sm",onClick:()=>K(s),children:[e.jsx("span",{className:"font-medium",children:s.code})," - ",s.description]},s.code))}),e.jsx("div",{className:"flex flex-wrap gap-2",children:h.map(s=>e.jsxs(D,{variant:"secondary",className:"gap-1",children:[s.code,e.jsx("button",{onClick:()=>X(s.code),children:e.jsx(V,{className:"w-3 h-3"})})]},s.code))})]})]}),e.jsxs(N,{children:[e.jsx(O,{children:e.jsx(L,{className:"text-lg",children:"Procedure Codes (CPT)"})}),e.jsxs(C,{className:"space-y-4",children:[e.jsxs("div",{className:"relative",children:[e.jsx(U,{className:"absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground w-4 h-4"}),e.jsx(H,{placeholder:"Search procedure codes...",value:M,onChange:s=>B(s.target.value),className:"pl-10"})]}),M&&e.jsx("div",{className:"border rounded-lg max-h-32 overflow-auto",children:ee.map(s=>e.jsxs("button",{className:"w-full text-left px-3 py-2 hover:bg-accent text-sm flex justify-between",onClick:()=>Y(s),children:[e.jsxs("span",{children:[e.jsx("span",{className:"font-medium",children:s.code})," - ",s.description]}),e.jsxs("span",{className:"text-muted-foreground",children:["$",s.fee]})]},s.code))}),e.jsx("div",{className:"space-y-2",children:o.map(s=>e.jsxs("div",{className:"flex items-center justify-between p-2 bg-muted rounded-lg",children:[e.jsxs("span",{className:"text-sm",children:[e.jsx("span",{className:"font-medium",children:s.code})," - ",s.description]}),e.jsxs("div",{className:"flex items-center gap-2",children:[e.jsxs("span",{className:"font-medium",children:["$",s.fee]}),e.jsx("button",{onClick:()=>Q(s.code),children:e.jsx(V,{className:"w-4 h-4 text-destructive"})})]})]},s.code))}),e.jsxs("div",{className:"pt-4 border-t flex justify-between items-center",children:[e.jsx("span",{className:"font-semibold",children:"Total Charges:"}),e.jsxs("span",{className:"text-xl font-bold",children:["$",se.toFixed(2)]})]})]})]})]})]}),e.jsxs("div",{className:"flex justify-end gap-2",children:[e.jsx(u,{variant:"outline",onClick:_,children:"Cancel"}),e.jsx(u,{onClick:W,children:"Save Superbill"})]})]}):e.jsxs("div",{className:"flex-1 p-6 space-y-6 overflow-auto",children:[e.jsxs("div",{className:"flex items-center justify-between",children:[e.jsxs("div",{children:[e.jsxs("h1",{className:"text-2xl font-bold text-foreground flex items-center gap-2",children:[e.jsx(q,{className:"w-6 h-6 text-primary"}),"Superbills"]}),e.jsx("p",{className:"text-muted-foreground mt-1",children:"Generate and manage billing superbills"})]}),e.jsxs(u,{onClick:()=>y(!0),children:[e.jsx(J,{className:"w-4 h-4 mr-2"}),"New Superbill"]})]}),k?e.jsx(me,{rows:4}):i.length===0?e.jsx(N,{children:e.jsxs(C,{className:"flex flex-col items-center justify-center py-12",children:[e.jsx(q,{className:"w-12 h-12 text-muted-foreground mb-4"}),e.jsx("h3",{className:"font-semibold text-lg",children:"No superbills yet"}),e.jsx("p",{className:"text-muted-foreground",children:"Create your first superbill"}),e.jsxs(u,{className:"mt-4",onClick:()=>y(!0),children:[e.jsx(J,{className:"w-4 h-4 mr-2"}),"Create Superbill"]})]})}):e.jsx(re,{className:"h-[calc(100vh-200px)]",children:e.jsx("div",{className:"space-y-4",children:i.map(s=>e.jsx(N,{children:e.jsx(C,{className:"p-4",children:e.jsxs("div",{className:"flex items-start justify-between",children:[e.jsxs("div",{className:"flex-1",children:[e.jsxs("div",{className:"flex items-center gap-2 mb-1",children:[e.jsx("h3",{className:"font-semibold",children:s.patientName}),e.jsx(D,{variant:s.status==="finalized"?"default":"secondary",children:s.status})]}),e.jsxs("p",{className:"text-sm text-muted-foreground mb-2",children:["Service Date: ",v(s.serviceDate,"MMMM d, yyyy")]}),e.jsxs("div",{className:"flex flex-wrap gap-1 mb-2",children:[s.diagnosisCodes.map(a=>e.jsx(D,{variant:"outline",className:"text-xs",children:a.code},a.code)),s.procedureCodes.map(a=>e.jsx(D,{variant:"secondary",className:"text-xs",children:a.code},a.code))]}),e.jsxs("p",{className:"text-lg font-semibold",children:["Total: $",s.totalCharges.toFixed(2)]})]}),e.jsxs("div",{className:"flex items-center gap-1",children:[e.jsx(u,{variant:"ghost",size:"icon",onClick:()=>te(s),title:"Generate CMS-1500",children:e.jsx(be,{className:"w-4 h-4"})}),e.jsx(u,{variant:"ghost",size:"icon",onClick:()=>ie(s),title:"Print Superbill",children:e.jsx(ye,{className:"w-4 h-4"})})]})]})})},s.id))})})]})}export{xs as SuperbillView};
