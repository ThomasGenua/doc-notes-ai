import{r as e}from"./rolldown-runtime-hePW80VL.js";import{n as t,t as n}from"./jsx-dev-runtime-CgNrijBU.js";import{t as r}from"./dollar-sign-A8gu--83.js";import{t as i}from"./download-CJ-oFJc9.js";import{t as a}from"./file-text-CDkaRMp2.js";import{t as o}from"./filter-D3PGjDAh.js";import{t as s}from"./mail-BHBCzwZA.js";import{t as c}from"./printer-hzjezzUm.js";import{t as l}from"./users-R0ozQkjb.js";import{G as u,I as d,i as f,l as p,s as m}from"./index-D6vlSDzk.js";import{a as h,i as g,n as _,t as v}from"./card-FpZ5pcHZ.js";import{t as y}from"./badge-i9oeZN_T.js";import{a as b,i as x,n as S,o as C,r as w,t as T}from"./table-DSckf5hd.js";import{t as E}from"./addDays-CJfaplEx.js";import{t as D}from"./format-CiAVbdtN.js";import{t as O}from"./scroll-area-CyHAL_CA.js";import{t as k}from"./input-D1NlN5zS.js";import{t as A}from"./label-ChYKIFZ4.js";import{t as j}from"./checkbox-DXCUtGrx.js";var M=e(t(),1);function ee(){return`STMT-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).substring(2,6).toUpperCase()}`}function N(e){return e.reduce((e,t)=>({totalCharges:e.totalCharges+t.chargedAmount,totalInsurancePaid:e.totalInsurancePaid+t.insurancePaid,totalAdjustments:e.totalAdjustments+t.adjustments,totalPatientResponsibility:e.totalPatientResponsibility+t.patientResponsibility}),{totalCharges:0,totalInsurancePaid:0,totalAdjustments:0,totalPatientResponsibility:0})}function P(e){return new Intl.NumberFormat(`en-US`,{style:`currency`,currency:`USD`}).format(e)}function F(e){let t=N(e.lines);return`
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>Patient Statement - ${e.patient.name}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: Arial, sans-serif; font-size: 12px; line-height: 1.4; color: #333; }
    .container { max-width: 8.5in; margin: 0 auto; padding: 0.5in; }
    
    .header { display: flex; justify-content: space-between; margin-bottom: 30px; padding-bottom: 20px; border-bottom: 2px solid #2563eb; }
    .practice-info { text-align: left; }
    .practice-name { font-size: 20px; font-weight: bold; color: #2563eb; margin-bottom: 5px; }
    .statement-info { text-align: right; }
    .statement-title { font-size: 24px; font-weight: bold; color: #1e40af; margin-bottom: 10px; }
    
    .billing-section { display: flex; justify-content: space-between; margin-bottom: 30px; }
    .billing-box { background: #f8fafc; padding: 15px; border-radius: 8px; width: 48%; }
    .billing-box h3 { font-size: 11px; text-transform: uppercase; color: #64748b; margin-bottom: 8px; letter-spacing: 0.5px; }
    .billing-box p { margin-bottom: 3px; }
    
    .summary-box { background: #eff6ff; border: 2px solid #2563eb; border-radius: 8px; padding: 20px; margin-bottom: 30px; }
    .summary-title { font-size: 16px; font-weight: bold; color: #1e40af; margin-bottom: 15px; }
    .summary-row { display: flex; justify-content: space-between; padding: 8px 0; border-bottom: 1px solid #bfdbfe; }
    .summary-row:last-child { border-bottom: none; }
    .summary-row.total { font-size: 18px; font-weight: bold; color: #1e40af; background: #dbeafe; margin: 10px -20px -20px; padding: 15px 20px; border-radius: 0 0 6px 6px; }
    
    table { width: 100%; border-collapse: collapse; margin-bottom: 30px; }
    thead { background: #1e40af; color: white; }
    th { padding: 12px 8px; text-align: left; font-weight: 600; font-size: 11px; text-transform: uppercase; }
    th.amount { text-align: right; }
    td { padding: 10px 8px; border-bottom: 1px solid #e2e8f0; }
    td.amount { text-align: right; font-family: monospace; }
    tr:nth-child(even) { background: #f8fafc; }
    tfoot { background: #f1f5f9; font-weight: bold; }
    tfoot td { border-top: 2px solid #1e40af; }
    
    .payment-section { display: flex; gap: 30px; margin-top: 30px; padding-top: 20px; border-top: 2px solid #e2e8f0; }
    .payment-instructions { flex: 1; }
    .payment-instructions h3 { font-size: 14px; font-weight: bold; color: #1e40af; margin-bottom: 10px; }
    .payment-instructions ul { margin-left: 20px; }
    .payment-instructions li { margin-bottom: 5px; }
    
    .payment-stub { flex: 1; background: #f8fafc; border: 1px dashed #94a3b8; padding: 15px; border-radius: 8px; }
    .payment-stub h3 { font-size: 14px; font-weight: bold; margin-bottom: 10px; text-align: center; }
    .payment-stub .amount-due { font-size: 24px; font-weight: bold; color: #1e40af; text-align: center; margin: 15px 0; }
    .payment-stub .account { text-align: center; margin-bottom: 10px; }
    
    .footer { margin-top: 40px; text-align: center; color: #64748b; font-size: 10px; padding-top: 20px; border-top: 1px solid #e2e8f0; }
    
    @media print {
      body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .container { padding: 0; }
      .payment-stub { page-break-inside: avoid; }
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <div class="practice-info">
        <div class="practice-name">${e.practice.name}</div>
        <div>${e.practice.address}</div>
        <div>Phone: ${e.practice.phone}</div>
        ${e.practice.taxId?`<div>Tax ID: ${e.practice.taxId}</div>`:``}
        ${e.practice.npi?`<div>NPI: ${e.practice.npi}</div>`:``}
      </div>
      <div class="statement-info">
        <div class="statement-title">PATIENT STATEMENT</div>
        <div><strong>Statement #:</strong> ${e.statementNumber}</div>
        <div><strong>Statement Date:</strong> ${e.statementDate}</div>
        <div><strong>Due Date:</strong> ${e.dueDate}</div>
      </div>
    </div>
    
    <div class="billing-section">
      <div class="billing-box">
        <h3>Bill To</h3>
        <p><strong>${e.patient.name}</strong></p>
        ${e.patient.address?`<p>${e.patient.address}</p>`:``}
        ${e.patient.phone?`<p>Phone: ${e.patient.phone}</p>`:``}
      </div>
      <div class="billing-box">
        <h3>Account Information</h3>
        <p><strong>Account #:</strong> ${e.patient.accountNumber}</p>
        <p><strong>Previous Balance:</strong> ${P(e.previousBalance)}</p>
        <p><strong>Payments Received:</strong> ${P(e.paymentsReceived)}</p>
      </div>
    </div>
    
    <div class="summary-box">
      <div class="summary-title">Account Summary</div>
      <div class="summary-row">
        <span>Previous Balance:</span>
        <span>${P(e.previousBalance)}</span>
      </div>
      <div class="summary-row">
        <span>Payments/Credits:</span>
        <span>-${P(e.paymentsReceived)}</span>
      </div>
      <div class="summary-row">
        <span>New Charges:</span>
        <span>${P(t.totalPatientResponsibility)}</span>
      </div>
      <div class="summary-row total">
        <span>Amount Due:</span>
        <span>${P(e.totalDue)}</span>
      </div>
    </div>
    
    <table>
      <thead>
        <tr>
          <th>Date</th>
          <th>Description</th>
          <th>CPT</th>
          <th class="amount">Charges</th>
          <th class="amount">Insurance Paid</th>
          <th class="amount">Adjustments</th>
          <th class="amount">Your Balance</th>
        </tr>
      </thead>
      <tbody>
        ${e.lines.map(e=>`
          <tr>
            <td>${e.serviceDate}</td>
            <td>${e.description}</td>
            <td>${e.cptCode||`-`}</td>
            <td class="amount">${P(e.chargedAmount)}</td>
            <td class="amount">${P(e.insurancePaid)}</td>
            <td class="amount">${P(e.adjustments)}</td>
            <td class="amount">${P(e.patientResponsibility)}</td>
          </tr>
        `).join(``)}
      </tbody>
      <tfoot>
        <tr>
          <td colspan="3"><strong>Totals</strong></td>
          <td class="amount">${P(t.totalCharges)}</td>
          <td class="amount">${P(t.totalInsurancePaid)}</td>
          <td class="amount">${P(t.totalAdjustments)}</td>
          <td class="amount">${P(t.totalPatientResponsibility)}</td>
        </tr>
      </tfoot>
    </table>
    
    <div class="payment-section">
      <div class="payment-instructions">
        <h3>Payment Options</h3>
        <ul>
          <li>Pay online at our patient portal</li>
          <li>Mail check to address shown above</li>
          <li>Call our billing department to pay by phone</li>
          <li>Pay in person at your next visit</li>
        </ul>
        ${e.paymentInstructions?`<p style="margin-top: 15px;">${e.paymentInstructions}</p>`:``}
        <p style="margin-top: 15px; color: #64748b;">
          Questions about your bill? Contact our billing department at ${e.practice.phone}
        </p>
      </div>
      
      <div class="payment-stub">
        <h3>✂ Payment Stub</h3>
        <div class="account">
          <div><strong>Account #:</strong> ${e.patient.accountNumber}</div>
          <div>${e.patient.name}</div>
        </div>
        <div class="amount-due">${P(e.totalDue)}</div>
        <div style="text-align: center; font-size: 11px; color: #64748b;">
          Please return this stub with your payment
        </div>
      </div>
    </div>
    
    <div class="footer">
      <p>Thank you for choosing ${e.practice.name} for your healthcare needs.</p>
      <p>This statement reflects charges processed as of ${e.statementDate}. Insurance payments received after this date will be credited to your account.</p>
    </div>
  </div>
</body>
</html>
  `}function I(e){let t=F(e),n=window.open(``,`_blank`);n&&(n.document.write(t),n.document.close(),n.onload=()=>{n.print()})}function L(e){let t=[`Statement Number`,`Statement Date`,`Due Date`,`Patient Name`,`Account Number`,`Previous Balance`,`Payments Received`,`New Charges`,`Total Due`],n=e.map(e=>[e.statementNumber,e.statementDate,e.dueDate,e.patient.name,e.patient.accountNumber,e.previousBalance.toFixed(2),e.paymentsReceived.toFixed(2),e.newCharges.toFixed(2),e.totalDue.toFixed(2)]);return[t.join(`,`),...n.map(e=>e.map(e=>`"${e}"`).join(`,`))].join(`
`)}var R=n(),z=`C:/Users/user/Documents/thomas/doc-notes-ai/src/components/medical/PatientStatementsView.tsx`;function B(){let{user:e}=m(),{toast:t}=u(),[n,N]=(0,M.useState)([]),[F,B]=(0,M.useState)(!0),[V,H]=(0,M.useState)(new Set),[U,W]=(0,M.useState)(`25`),[G,K]=(0,M.useState)(!1),[q,te]=(0,M.useState)({name:`Medical Practice`,address:`123 Medical Drive, Suite 100, City, ST 12345`,phone:`(555) 123-4567`,taxId:`12-3456789`,npi:`1234567890`});(0,M.useEffect)(()=>{e&&(Y(),J())},[e]);let J=async()=>{},Y=async()=>{if(e){B(!0);try{let{data:t,error:n}=await p.from(`claims`).select(`id, patient_id, patient_name, service_date, total_billed, total_paid, patient_responsibility, payer_name, claim_data`).eq(`physician_id`,e.id).gt(`patient_responsibility`,0).in(`status`,[`paid`,`partial`,`pending`]);if(n)throw n;let r=[...new Set((t||[]).map(e=>e.patient_id).filter(e=>!!e))],i=new Map;if(r.length>0){let{data:e}=await p.from(`patients`).select(`id, email, phone, address`).in(`id`,r);i=new Map((e||[]).map(e=>[e.id,e]))}let a=new Map;t?.forEach(e=>{let t=e.patient_id||e.patient_name,n=a.get(t),r=e.patient_id?i.get(e.patient_id):null,o={id:e.id,serviceDate:e.service_date,totalBilled:e.total_billed,totalPaid:e.total_paid||0,patientResponsibility:e.patient_responsibility||0,payerName:e.payer_name||`Self-Pay`,cptCodes:e.claim_data?.procedures?.map(e=>e.cptCode)};n?(n.totalBalance+=e.patient_responsibility||0,n.claimCount++,n.claims.push(o),new Date(e.service_date)<new Date(n.oldestServiceDate)&&(n.oldestServiceDate=e.service_date)):a.set(t,{patientId:e.patient_id||t,patientName:e.patient_name,email:r?.email||void 0,phone:r?.phone||void 0,address:r?.address||void 0,totalBalance:e.patient_responsibility||0,oldestServiceDate:e.service_date,claimCount:1,claims:[o]})});let o=Array.from(a.values()).sort((e,t)=>t.totalBalance-e.totalBalance);N(o)}catch(e){console.error(`Error fetching balances:`,e),t({title:`Error`,description:`Failed to load patient balances`,variant:`destructive`})}finally{B(!1)}}},X=n.filter(e=>e.totalBalance>=(parseFloat(U)||0)),Z=e=>{let t=new Set(V);t.has(e)?t.delete(e):t.add(e),H(t)},Q=()=>{V.size===X.length?H(new Set):H(new Set(X.map(e=>e.patientId)))},$=e=>{let t=D(new Date,`MM/dd/yyyy`),n=D(E(new Date,30),`MM/dd/yyyy`),r=e.claims.map(e=>({serviceDate:D(new Date(e.serviceDate),`MM/dd/yyyy`),description:`Medical Services - ${e.payerName}`,cptCode:e.cptCodes?.[0],chargedAmount:e.totalBilled,insurancePaid:e.totalPaid,adjustments:e.totalBilled-e.totalPaid-e.patientResponsibility,patientResponsibility:e.patientResponsibility}));return{statementDate:t,statementNumber:ee(),dueDate:n,patient:{name:e.patientName,accountNumber:e.patientId.slice(0,8).toUpperCase(),address:e.address,phone:e.phone},practice:q,lines:r,previousBalance:0,paymentsReceived:0,newCharges:e.totalBalance,totalDue:e.totalBalance}},ne=async()=>{let e=X.filter(e=>V.has(e.patientId));if(e.length===0){t({title:`No patients selected`,description:`Please select patients to generate statements`,variant:`destructive`});return}K(!0);for(let t of e)I($(t)),await new Promise(e=>setTimeout(e,500));K(!1),t({title:`Statements Generated`,description:`Generated ${e.length} statement(s)`})},re=()=>{let e=L(X.filter(e=>V.size===0||V.has(e.patientId)).map($)),n=new Blob([e],{type:`text/csv`}),r=URL.createObjectURL(n),i=document.createElement(`a`);i.href=r,i.download=`patient-statements-${D(new Date,`yyyy-MM-dd`)}.csv`,i.click(),URL.revokeObjectURL(r),t({title:`Exported`,description:`CSV downloaded successfully`})},ie=X.filter(e=>V.has(e.patientId)).reduce((e,t)=>e+t.totalBalance,0),ae=X.reduce((e,t)=>e+t.totalBalance,0);return(0,R.jsxDEV)(`div`,{className:`flex-1 p-4 md:p-6 space-y-6 overflow-auto`,children:[(0,R.jsxDEV)(`div`,{className:`flex items-center justify-between`,children:[(0,R.jsxDEV)(`div`,{children:[(0,R.jsxDEV)(`h1`,{className:`text-2xl font-bold text-foreground flex items-center gap-2`,children:[(0,R.jsxDEV)(a,{className:`w-6 h-6 text-primary`},void 0,!1,{fileName:z,lineNumber:275,columnNumber:13},this),`Patient Billing Statements`]},void 0,!0,{fileName:z,lineNumber:274,columnNumber:11},this),(0,R.jsxDEV)(`p`,{className:`text-muted-foreground`,children:`Generate and send billing statements to patients`},void 0,!1,{fileName:z,lineNumber:278,columnNumber:11},this)]},void 0,!0,{fileName:z,lineNumber:273,columnNumber:9},this),(0,R.jsxDEV)(`div`,{className:`flex gap-2`,children:[(0,R.jsxDEV)(f,{variant:`outline`,onClick:re,children:[(0,R.jsxDEV)(i,{className:`w-4 h-4 mr-2`},void 0,!1,{fileName:z,lineNumber:282,columnNumber:13},this),`Export CSV`]},void 0,!0,{fileName:z,lineNumber:281,columnNumber:11},this),(0,R.jsxDEV)(f,{onClick:ne,disabled:V.size===0||G,children:[G?(0,R.jsxDEV)(d,{className:`w-4 h-4 mr-2 animate-spin`},void 0,!1,{fileName:z,lineNumber:287,columnNumber:15},this):(0,R.jsxDEV)(c,{className:`w-4 h-4 mr-2`},void 0,!1,{fileName:z,lineNumber:289,columnNumber:15},this),`Print Selected (`,V.size,`)`]},void 0,!0,{fileName:z,lineNumber:285,columnNumber:11},this)]},void 0,!0,{fileName:z,lineNumber:280,columnNumber:9},this)]},void 0,!0,{fileName:z,lineNumber:272,columnNumber:7},this),(0,R.jsxDEV)(`div`,{className:`grid grid-cols-2 md:grid-cols-4 gap-4`,children:[(0,R.jsxDEV)(v,{children:(0,R.jsxDEV)(_,{className:`p-4`,children:(0,R.jsxDEV)(`div`,{className:`flex items-center gap-2`,children:[(0,R.jsxDEV)(l,{className:`w-5 h-5 text-muted-foreground`},void 0,!1,{fileName:z,lineNumber:301,columnNumber:15},this),(0,R.jsxDEV)(`div`,{children:[(0,R.jsxDEV)(`p`,{className:`text-2xl font-bold`,children:X.length},void 0,!1,{fileName:z,lineNumber:303,columnNumber:17},this),(0,R.jsxDEV)(`p`,{className:`text-xs text-muted-foreground`,children:`Patients with Balances`},void 0,!1,{fileName:z,lineNumber:304,columnNumber:17},this)]},void 0,!0,{fileName:z,lineNumber:302,columnNumber:15},this)]},void 0,!0,{fileName:z,lineNumber:300,columnNumber:13},this)},void 0,!1,{fileName:z,lineNumber:299,columnNumber:11},this)},void 0,!1,{fileName:z,lineNumber:298,columnNumber:9},this),(0,R.jsxDEV)(v,{children:(0,R.jsxDEV)(_,{className:`p-4`,children:(0,R.jsxDEV)(`div`,{className:`flex items-center gap-2`,children:[(0,R.jsxDEV)(r,{className:`w-5 h-5 text-primary`},void 0,!1,{fileName:z,lineNumber:312,columnNumber:15},this),(0,R.jsxDEV)(`div`,{children:[(0,R.jsxDEV)(`p`,{className:`text-2xl font-bold`,children:P(ae)},void 0,!1,{fileName:z,lineNumber:314,columnNumber:17},this),(0,R.jsxDEV)(`p`,{className:`text-xs text-muted-foreground`,children:`Total Outstanding`},void 0,!1,{fileName:z,lineNumber:315,columnNumber:17},this)]},void 0,!0,{fileName:z,lineNumber:313,columnNumber:15},this)]},void 0,!0,{fileName:z,lineNumber:311,columnNumber:13},this)},void 0,!1,{fileName:z,lineNumber:310,columnNumber:11},this)},void 0,!1,{fileName:z,lineNumber:309,columnNumber:9},this),(0,R.jsxDEV)(v,{children:(0,R.jsxDEV)(_,{className:`p-4`,children:(0,R.jsxDEV)(`div`,{className:`flex items-center gap-2`,children:[(0,R.jsxDEV)(a,{className:`w-5 h-5 text-success`},void 0,!1,{fileName:z,lineNumber:323,columnNumber:15},this),(0,R.jsxDEV)(`div`,{children:[(0,R.jsxDEV)(`p`,{className:`text-2xl font-bold`,children:V.size},void 0,!1,{fileName:z,lineNumber:325,columnNumber:17},this),(0,R.jsxDEV)(`p`,{className:`text-xs text-muted-foreground`,children:`Selected`},void 0,!1,{fileName:z,lineNumber:326,columnNumber:17},this)]},void 0,!0,{fileName:z,lineNumber:324,columnNumber:15},this)]},void 0,!0,{fileName:z,lineNumber:322,columnNumber:13},this)},void 0,!1,{fileName:z,lineNumber:321,columnNumber:11},this)},void 0,!1,{fileName:z,lineNumber:320,columnNumber:9},this),(0,R.jsxDEV)(v,{children:(0,R.jsxDEV)(_,{className:`p-4`,children:(0,R.jsxDEV)(`div`,{className:`flex items-center gap-2`,children:[(0,R.jsxDEV)(r,{className:`w-5 h-5 text-success`},void 0,!1,{fileName:z,lineNumber:334,columnNumber:15},this),(0,R.jsxDEV)(`div`,{children:[(0,R.jsxDEV)(`p`,{className:`text-2xl font-bold`,children:P(ie)},void 0,!1,{fileName:z,lineNumber:336,columnNumber:17},this),(0,R.jsxDEV)(`p`,{className:`text-xs text-muted-foreground`,children:`Selected Amount`},void 0,!1,{fileName:z,lineNumber:337,columnNumber:17},this)]},void 0,!0,{fileName:z,lineNumber:335,columnNumber:15},this)]},void 0,!0,{fileName:z,lineNumber:333,columnNumber:13},this)},void 0,!1,{fileName:z,lineNumber:332,columnNumber:11},this)},void 0,!1,{fileName:z,lineNumber:331,columnNumber:9},this)]},void 0,!0,{fileName:z,lineNumber:297,columnNumber:7},this),(0,R.jsxDEV)(v,{children:(0,R.jsxDEV)(_,{className:`p-4`,children:(0,R.jsxDEV)(`div`,{className:`flex items-end gap-4`,children:[(0,R.jsxDEV)(`div`,{className:`space-y-2`,children:[(0,R.jsxDEV)(A,{className:`flex items-center gap-2`,children:[(0,R.jsxDEV)(o,{className:`w-4 h-4`},void 0,!1,{fileName:z,lineNumber:350,columnNumber:17},this),`Minimum Balance`]},void 0,!0,{fileName:z,lineNumber:349,columnNumber:15},this),(0,R.jsxDEV)(`div`,{className:`flex items-center gap-2`,children:[(0,R.jsxDEV)(`span`,{className:`text-muted-foreground`,children:`$`},void 0,!1,{fileName:z,lineNumber:354,columnNumber:17},this),(0,R.jsxDEV)(k,{type:`number`,value:U,onChange:e=>W(e.target.value),className:`w-24`,min:`0`},void 0,!1,{fileName:z,lineNumber:355,columnNumber:17},this)]},void 0,!0,{fileName:z,lineNumber:353,columnNumber:15},this)]},void 0,!0,{fileName:z,lineNumber:348,columnNumber:13},this),(0,R.jsxDEV)(f,{variant:`outline`,onClick:()=>H(new Set(X.map(e=>e.patientId))),children:[`Select All (`,X.length,`)`]},void 0,!0,{fileName:z,lineNumber:364,columnNumber:13},this),(0,R.jsxDEV)(f,{variant:`ghost`,onClick:()=>H(new Set),children:`Clear Selection`},void 0,!1,{fileName:z,lineNumber:367,columnNumber:13},this)]},void 0,!0,{fileName:z,lineNumber:347,columnNumber:11},this)},void 0,!1,{fileName:z,lineNumber:346,columnNumber:9},this)},void 0,!1,{fileName:z,lineNumber:345,columnNumber:7},this),(0,R.jsxDEV)(v,{children:[(0,R.jsxDEV)(g,{children:(0,R.jsxDEV)(h,{children:`Patients with Outstanding Balances`},void 0,!1,{fileName:z,lineNumber:377,columnNumber:11},this)},void 0,!1,{fileName:z,lineNumber:376,columnNumber:9},this),(0,R.jsxDEV)(_,{children:F?(0,R.jsxDEV)(`div`,{className:`flex items-center justify-center py-8`,children:(0,R.jsxDEV)(d,{className:`w-8 h-8 animate-spin text-muted-foreground`},void 0,!1,{fileName:z,lineNumber:382,columnNumber:15},this)},void 0,!1,{fileName:z,lineNumber:381,columnNumber:13},this):X.length===0?(0,R.jsxDEV)(`div`,{className:`text-center py-8 text-muted-foreground`,children:[(0,R.jsxDEV)(r,{className:`w-12 h-12 mx-auto mb-4 opacity-50`},void 0,!1,{fileName:z,lineNumber:386,columnNumber:15},this),(0,R.jsxDEV)(`p`,{children:[`No patients with balances above $`,U||`0`]},void 0,!0,{fileName:z,lineNumber:387,columnNumber:15},this)]},void 0,!0,{fileName:z,lineNumber:385,columnNumber:13},this):(0,R.jsxDEV)(O,{className:`h-[500px]`,children:(0,R.jsxDEV)(T,{children:[(0,R.jsxDEV)(b,{children:(0,R.jsxDEV)(C,{children:[(0,R.jsxDEV)(x,{className:`w-12`,children:(0,R.jsxDEV)(j,{checked:V.size===X.length&&X.length>0,onCheckedChange:Q},void 0,!1,{fileName:z,lineNumber:395,columnNumber:23},this)},void 0,!1,{fileName:z,lineNumber:394,columnNumber:21},this),(0,R.jsxDEV)(x,{children:`Patient`},void 0,!1,{fileName:z,lineNumber:400,columnNumber:21},this),(0,R.jsxDEV)(x,{children:`Contact`},void 0,!1,{fileName:z,lineNumber:401,columnNumber:21},this),(0,R.jsxDEV)(x,{children:`Claims`},void 0,!1,{fileName:z,lineNumber:402,columnNumber:21},this),(0,R.jsxDEV)(x,{children:`Oldest Service`},void 0,!1,{fileName:z,lineNumber:403,columnNumber:21},this),(0,R.jsxDEV)(x,{className:`text-right`,children:`Balance Due`},void 0,!1,{fileName:z,lineNumber:404,columnNumber:21},this),(0,R.jsxDEV)(x,{children:`Actions`},void 0,!1,{fileName:z,lineNumber:405,columnNumber:21},this)]},void 0,!0,{fileName:z,lineNumber:393,columnNumber:19},this)},void 0,!1,{fileName:z,lineNumber:392,columnNumber:17},this),(0,R.jsxDEV)(S,{children:X.map(e=>(0,R.jsxDEV)(C,{children:[(0,R.jsxDEV)(w,{children:(0,R.jsxDEV)(j,{checked:V.has(e.patientId),onCheckedChange:()=>Z(e.patientId)},void 0,!1,{fileName:z,lineNumber:412,columnNumber:25},this)},void 0,!1,{fileName:z,lineNumber:411,columnNumber:23},this),(0,R.jsxDEV)(w,{className:`font-medium`,children:e.patientName},void 0,!1,{fileName:z,lineNumber:417,columnNumber:23},this),(0,R.jsxDEV)(w,{children:(0,R.jsxDEV)(`div`,{className:`text-sm`,children:[e.email&&(0,R.jsxDEV)(`div`,{className:`text-muted-foreground`,children:e.email},void 0,!1,{fileName:z,lineNumber:420,columnNumber:45},this),e.phone&&(0,R.jsxDEV)(`div`,{className:`text-muted-foreground`,children:e.phone},void 0,!1,{fileName:z,lineNumber:421,columnNumber:45},this)]},void 0,!0,{fileName:z,lineNumber:419,columnNumber:25},this)},void 0,!1,{fileName:z,lineNumber:418,columnNumber:23},this),(0,R.jsxDEV)(w,{children:(0,R.jsxDEV)(y,{variant:`secondary`,children:[e.claimCount,` claims`]},void 0,!0,{fileName:z,lineNumber:425,columnNumber:25},this)},void 0,!1,{fileName:z,lineNumber:424,columnNumber:23},this),(0,R.jsxDEV)(w,{children:D(new Date(e.oldestServiceDate),`MMM d, yyyy`)},void 0,!1,{fileName:z,lineNumber:427,columnNumber:23},this),(0,R.jsxDEV)(w,{className:`text-right font-bold text-lg`,children:P(e.totalBalance)},void 0,!1,{fileName:z,lineNumber:428,columnNumber:23},this),(0,R.jsxDEV)(w,{children:(0,R.jsxDEV)(`div`,{className:`flex gap-2`,children:[(0,R.jsxDEV)(f,{size:`sm`,variant:`outline`,onClick:()=>{I($(e))},children:(0,R.jsxDEV)(c,{className:`w-4 h-4`},void 0,!1,{fileName:z,lineNumber:441,columnNumber:29},this)},void 0,!1,{fileName:z,lineNumber:433,columnNumber:27},this),e.email&&(0,R.jsxDEV)(f,{size:`sm`,variant:`ghost`,disabled:!0,title:`Email integration coming soon`,children:(0,R.jsxDEV)(s,{className:`w-4 h-4`},void 0,!1,{fileName:z,lineNumber:445,columnNumber:31},this)},void 0,!1,{fileName:z,lineNumber:444,columnNumber:29},this)]},void 0,!0,{fileName:z,lineNumber:432,columnNumber:25},this)},void 0,!1,{fileName:z,lineNumber:431,columnNumber:23},this)]},e.patientId,!0,{fileName:z,lineNumber:410,columnNumber:21},this))},void 0,!1,{fileName:z,lineNumber:408,columnNumber:17},this)]},void 0,!0,{fileName:z,lineNumber:391,columnNumber:15},this)},void 0,!1,{fileName:z,lineNumber:390,columnNumber:13},this)},void 0,!1,{fileName:z,lineNumber:379,columnNumber:9},this)]},void 0,!0,{fileName:z,lineNumber:375,columnNumber:7},this)]},void 0,!0,{fileName:z,lineNumber:271,columnNumber:5},this)}export{B as PatientStatementsView};