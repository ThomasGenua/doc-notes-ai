import{l as tt,n as et,r as g,s as R,j as t,B as j,m as z}from"./index-DlID2s-x.js";import{C as w,a as N,b as at,c as st}from"./card-BB5gx_Sd.js";import{I as nt}from"./input-CLF-RRIe.js";import{L as it}from"./label-BkH4ECEX.js";import{B as ot}from"./badge-AvqiwehY.js";import{C as E}from"./checkbox-DZetK4Gi.js";import{S as rt}from"./scroll-area-BDk0KkKd.js";import{T as dt,a as lt,b as F,c as f,d as ct,e as b}from"./table-BmNpo9wm.js";import{F as U}from"./file-text-pd8ZMKIA.js";import{D as pt}from"./download-BUiMr0xK.js";import{P as L}from"./printer-DGbIsnOQ.js";import{U as mt}from"./users-Bew0q0Kh.js";import{D as B}from"./dollar-sign-Brd2RAO3.js";import{F as xt}from"./filter-72jF5WcG.js";import{M as ut}from"./mail-BSz5lRTt.js";import{f as C}from"./format--ipBl_DR.js";import{a as ht}from"./addDays-DHkFqmBr.js";import"./index-fxm35Vs3.js";import"./check-6_5ZPTs3.js";import"./index-De5EitvY.js";import"./index-BdQq_4o_.js";import"./en-US-ClfMaaVW.js";import"./differenceInCalendarDays-B76U3p4t.js";import"./getTimezoneOffsetInMilliseconds-RDSslj3t.js";function gt(){const a=Date.now().toString(36).toUpperCase(),i=Math.random().toString(36).substring(2,6).toUpperCase();return`STMT-${a}-${i}`}function ft(a){return a.reduce((i,n)=>({totalCharges:i.totalCharges+n.chargedAmount,totalInsurancePaid:i.totalInsurancePaid+n.insurancePaid,totalAdjustments:i.totalAdjustments+n.adjustments,totalPatientResponsibility:i.totalPatientResponsibility+n.patientResponsibility}),{totalCharges:0,totalInsurancePaid:0,totalAdjustments:0,totalPatientResponsibility:0})}function r(a){return new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(a)}function bt(a){const i=ft(a.lines);return`
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>Patient Statement - ${a.patient.name}</title>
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
        <div class="practice-name">${a.practice.name}</div>
        <div>${a.practice.address}</div>
        <div>Phone: ${a.practice.phone}</div>
        ${a.practice.taxId?`<div>Tax ID: ${a.practice.taxId}</div>`:""}
        ${a.practice.npi?`<div>NPI: ${a.practice.npi}</div>`:""}
      </div>
      <div class="statement-info">
        <div class="statement-title">PATIENT STATEMENT</div>
        <div><strong>Statement #:</strong> ${a.statementNumber}</div>
        <div><strong>Statement Date:</strong> ${a.statementDate}</div>
        <div><strong>Due Date:</strong> ${a.dueDate}</div>
      </div>
    </div>
    
    <div class="billing-section">
      <div class="billing-box">
        <h3>Bill To</h3>
        <p><strong>${a.patient.name}</strong></p>
        ${a.patient.address?`<p>${a.patient.address}</p>`:""}
        ${a.patient.phone?`<p>Phone: ${a.patient.phone}</p>`:""}
      </div>
      <div class="billing-box">
        <h3>Account Information</h3>
        <p><strong>Account #:</strong> ${a.patient.accountNumber}</p>
        <p><strong>Previous Balance:</strong> ${r(a.previousBalance)}</p>
        <p><strong>Payments Received:</strong> ${r(a.paymentsReceived)}</p>
      </div>
    </div>
    
    <div class="summary-box">
      <div class="summary-title">Account Summary</div>
      <div class="summary-row">
        <span>Previous Balance:</span>
        <span>${r(a.previousBalance)}</span>
      </div>
      <div class="summary-row">
        <span>Payments/Credits:</span>
        <span>-${r(a.paymentsReceived)}</span>
      </div>
      <div class="summary-row">
        <span>New Charges:</span>
        <span>${r(i.totalPatientResponsibility)}</span>
      </div>
      <div class="summary-row total">
        <span>Amount Due:</span>
        <span>${r(a.totalDue)}</span>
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
        ${a.lines.map(n=>`
          <tr>
            <td>${n.serviceDate}</td>
            <td>${n.description}</td>
            <td>${n.cptCode||"-"}</td>
            <td class="amount">${r(n.chargedAmount)}</td>
            <td class="amount">${r(n.insurancePaid)}</td>
            <td class="amount">${r(n.adjustments)}</td>
            <td class="amount">${r(n.patientResponsibility)}</td>
          </tr>
        `).join("")}
      </tbody>
      <tfoot>
        <tr>
          <td colspan="3"><strong>Totals</strong></td>
          <td class="amount">${r(i.totalCharges)}</td>
          <td class="amount">${r(i.totalInsurancePaid)}</td>
          <td class="amount">${r(i.totalAdjustments)}</td>
          <td class="amount">${r(i.totalPatientResponsibility)}</td>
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
        ${a.paymentInstructions?`<p style="margin-top: 15px;">${a.paymentInstructions}</p>`:""}
        <p style="margin-top: 15px; color: #64748b;">
          Questions about your bill? Contact our billing department at ${a.practice.phone}
        </p>
      </div>
      
      <div class="payment-stub">
        <h3>✂ Payment Stub</h3>
        <div class="account">
          <div><strong>Account #:</strong> ${a.patient.accountNumber}</div>
          <div>${a.patient.name}</div>
        </div>
        <div class="amount-due">${r(a.totalDue)}</div>
        <div style="text-align: center; font-size: 11px; color: #64748b;">
          Please return this stub with your payment
        </div>
      </div>
    </div>
    
    <div class="footer">
      <p>Thank you for choosing ${a.practice.name} for your healthcare needs.</p>
      <p>This statement reflects charges processed as of ${a.statementDate}. Insurance payments received after this date will be credited to your account.</p>
    </div>
  </div>
</body>
</html>
  `}function O(a){const i=bt(a),n=window.open("","_blank");n&&(n.document.write(i),n.document.close(),n.onload=()=>{n.print()})}function vt(a){const i=["Statement Number","Statement Date","Due Date","Patient Name","Account Number","Previous Balance","Payments Received","New Charges","Total Due"],n=a.map(l=>[l.statementNumber,l.statementDate,l.dueDate,l.patient.name,l.patient.accountNumber,l.previousBalance.toFixed(2),l.paymentsReceived.toFixed(2),l.newCharges.toFixed(2),l.totalDue.toFixed(2)]);return[i.join(","),...n.map(l=>l.map(P=>`"${P}"`).join(","))].join(`
`)}function Ht(){const{user:a}=tt(),{toast:i}=et(),[n,T]=g.useState([]),[l,P]=g.useState(!0),[p,S]=g.useState(new Set),[$,G]=g.useState("25"),[I,_]=g.useState(!1),[V,yt]=g.useState({name:"Medical Practice",address:"123 Medical Drive, Suite 100, City, ST 12345",phone:"(555) 123-4567",taxId:"12-3456789",npi:"1234567890"});g.useEffect(()=>{a&&(Y(),H())},[a]);const H=async()=>{},Y=async()=>{if(a){P(!0);try{const{data:e,error:o}=await R.from("claims").select("id, patient_id, patient_name, service_date, total_billed, total_paid, patient_responsibility, payer_name, claim_data").eq("physician_id",a.id).gt("patient_responsibility",0).in("status",["paid","partial","pending"]);if(o)throw o;const u=[...new Set((e||[]).map(s=>s.patient_id).filter(s=>!!s))];let m=new Map;if(u.length>0){const{data:s}=await R.from("patients").select("id, email, phone, address").in("id",u);m=new Map((s||[]).map(h=>[h.id,h]))}const d=new Map;e==null||e.forEach(s=>{var k,A;const h=s.patient_id||s.patient_name,y=d.get(h),x=s.patient_id?m.get(s.patient_id):null,M={id:s.id,serviceDate:s.service_date,totalBilled:s.total_billed,totalPaid:s.total_paid||0,patientResponsibility:s.patient_responsibility||0,payerName:s.payer_name||"Self-Pay",cptCodes:(A=(k=s.claim_data)==null?void 0:k.procedures)==null?void 0:A.map(Z=>Z.cptCode)};y?(y.totalBalance+=s.patient_responsibility||0,y.claimCount++,y.claims.push(M),new Date(s.service_date)<new Date(y.oldestServiceDate)&&(y.oldestServiceDate=s.service_date)):d.set(h,{patientId:s.patient_id||h,patientName:s.patient_name,email:(x==null?void 0:x.email)||void 0,phone:(x==null?void 0:x.phone)||void 0,address:(x==null?void 0:x.address)||void 0,totalBalance:s.patient_responsibility||0,oldestServiceDate:s.service_date,claimCount:1,claims:[M]})});const v=Array.from(d.values()).sort((s,h)=>h.totalBalance-s.totalBalance);T(v)}catch(e){console.error("Error fetching balances:",e),i({title:"Error",description:"Failed to load patient balances",variant:"destructive"})}finally{P(!1)}}},c=n.filter(e=>e.totalBalance>=(parseFloat($)||0)),q=e=>{const o=new Set(p);o.has(e)?o.delete(e):o.add(e),S(o)},Q=()=>{p.size===c.length?S(new Set):S(new Set(c.map(e=>e.patientId)))},D=e=>{const o=C(new Date,"MM/dd/yyyy"),u=C(ht(new Date,30),"MM/dd/yyyy"),m=e.claims.map(d=>{var v;return{serviceDate:C(new Date(d.serviceDate),"MM/dd/yyyy"),description:`Medical Services - ${d.payerName}`,cptCode:(v=d.cptCodes)==null?void 0:v[0],chargedAmount:d.totalBilled,insurancePaid:d.totalPaid,adjustments:d.totalBilled-d.totalPaid-d.patientResponsibility,patientResponsibility:d.patientResponsibility}});return{statementDate:o,statementNumber:gt(),dueDate:u,patient:{name:e.patientName,accountNumber:e.patientId.slice(0,8).toUpperCase(),address:e.address,phone:e.phone},practice:V,lines:m,previousBalance:0,paymentsReceived:0,newCharges:e.totalBalance,totalDue:e.totalBalance}},W=async()=>{const e=c.filter(o=>p.has(o.patientId));if(e.length===0){i({title:"No patients selected",description:"Please select patients to generate statements",variant:"destructive"});return}_(!0);for(const o of e){const u=D(o);O(u),await new Promise(m=>setTimeout(m,500))}_(!1),i({title:"Statements Generated",description:`Generated ${e.length} statement(s)`})},J=()=>{const e=c.filter(v=>p.size===0||p.has(v.patientId)).map(D),o=vt(e),u=new Blob([o],{type:"text/csv"}),m=URL.createObjectURL(u),d=document.createElement("a");d.href=m,d.download=`patient-statements-${C(new Date,"yyyy-MM-dd")}.csv`,d.click(),URL.revokeObjectURL(m),i({title:"Exported",description:"CSV downloaded successfully"})},K=c.filter(e=>p.has(e.patientId)).reduce((e,o)=>e+o.totalBalance,0),X=c.reduce((e,o)=>e+o.totalBalance,0);return t.jsxs("div",{className:"flex-1 p-4 md:p-6 space-y-6 overflow-auto",children:[t.jsxs("div",{className:"flex items-center justify-between",children:[t.jsxs("div",{children:[t.jsxs("h1",{className:"text-2xl font-bold text-foreground flex items-center gap-2",children:[t.jsx(U,{className:"w-6 h-6 text-primary"}),"Patient Billing Statements"]}),t.jsx("p",{className:"text-muted-foreground",children:"Generate and send billing statements to patients"})]}),t.jsxs("div",{className:"flex gap-2",children:[t.jsxs(j,{variant:"outline",onClick:J,children:[t.jsx(pt,{className:"w-4 h-4 mr-2"}),"Export CSV"]}),t.jsxs(j,{onClick:W,disabled:p.size===0||I,children:[I?t.jsx(z,{className:"w-4 h-4 mr-2 animate-spin"}):t.jsx(L,{className:"w-4 h-4 mr-2"}),"Print Selected (",p.size,")"]})]})]}),t.jsxs("div",{className:"grid grid-cols-2 md:grid-cols-4 gap-4",children:[t.jsx(w,{children:t.jsx(N,{className:"p-4",children:t.jsxs("div",{className:"flex items-center gap-2",children:[t.jsx(mt,{className:"w-5 h-5 text-muted-foreground"}),t.jsxs("div",{children:[t.jsx("p",{className:"text-2xl font-bold",children:c.length}),t.jsx("p",{className:"text-xs text-muted-foreground",children:"Patients with Balances"})]})]})})}),t.jsx(w,{children:t.jsx(N,{className:"p-4",children:t.jsxs("div",{className:"flex items-center gap-2",children:[t.jsx(B,{className:"w-5 h-5 text-primary"}),t.jsxs("div",{children:[t.jsx("p",{className:"text-2xl font-bold",children:r(X)}),t.jsx("p",{className:"text-xs text-muted-foreground",children:"Total Outstanding"})]})]})})}),t.jsx(w,{children:t.jsx(N,{className:"p-4",children:t.jsxs("div",{className:"flex items-center gap-2",children:[t.jsx(U,{className:"w-5 h-5 text-green-500"}),t.jsxs("div",{children:[t.jsx("p",{className:"text-2xl font-bold",children:p.size}),t.jsx("p",{className:"text-xs text-muted-foreground",children:"Selected"})]})]})})}),t.jsx(w,{children:t.jsx(N,{className:"p-4",children:t.jsxs("div",{className:"flex items-center gap-2",children:[t.jsx(B,{className:"w-5 h-5 text-green-500"}),t.jsxs("div",{children:[t.jsx("p",{className:"text-2xl font-bold",children:r(K)}),t.jsx("p",{className:"text-xs text-muted-foreground",children:"Selected Amount"})]})]})})})]}),t.jsx(w,{children:t.jsx(N,{className:"p-4",children:t.jsxs("div",{className:"flex items-end gap-4",children:[t.jsxs("div",{className:"space-y-2",children:[t.jsxs(it,{className:"flex items-center gap-2",children:[t.jsx(xt,{className:"w-4 h-4"}),"Minimum Balance"]}),t.jsxs("div",{className:"flex items-center gap-2",children:[t.jsx("span",{className:"text-muted-foreground",children:"$"}),t.jsx(nt,{type:"number",value:$,onChange:e=>G(e.target.value),className:"w-24",min:"0"})]})]}),t.jsxs(j,{variant:"outline",onClick:()=>S(new Set(c.map(e=>e.patientId))),children:["Select All (",c.length,")"]}),t.jsx(j,{variant:"ghost",onClick:()=>S(new Set),children:"Clear Selection"})]})})}),t.jsxs(w,{children:[t.jsx(at,{children:t.jsx(st,{children:"Patients with Outstanding Balances"})}),t.jsx(N,{children:l?t.jsx("div",{className:"flex items-center justify-center py-8",children:t.jsx(z,{className:"w-8 h-8 animate-spin text-muted-foreground"})}):c.length===0?t.jsxs("div",{className:"text-center py-8 text-muted-foreground",children:[t.jsx(B,{className:"w-12 h-12 mx-auto mb-4 opacity-50"}),t.jsxs("p",{children:["No patients with balances above $",$||"0"]})]}):t.jsx(rt,{className:"h-[500px]",children:t.jsxs(dt,{children:[t.jsx(lt,{children:t.jsxs(F,{children:[t.jsx(f,{className:"w-12",children:t.jsx(E,{checked:p.size===c.length&&c.length>0,onCheckedChange:Q})}),t.jsx(f,{children:"Patient"}),t.jsx(f,{children:"Contact"}),t.jsx(f,{children:"Claims"}),t.jsx(f,{children:"Oldest Service"}),t.jsx(f,{className:"text-right",children:"Balance Due"}),t.jsx(f,{children:"Actions"})]})}),t.jsx(ct,{children:c.map(e=>t.jsxs(F,{children:[t.jsx(b,{children:t.jsx(E,{checked:p.has(e.patientId),onCheckedChange:()=>q(e.patientId)})}),t.jsx(b,{className:"font-medium",children:e.patientName}),t.jsx(b,{children:t.jsxs("div",{className:"text-sm",children:[e.email&&t.jsx("div",{className:"text-muted-foreground",children:e.email}),e.phone&&t.jsx("div",{className:"text-muted-foreground",children:e.phone})]})}),t.jsx(b,{children:t.jsxs(ot,{variant:"secondary",children:[e.claimCount," claims"]})}),t.jsx(b,{children:C(new Date(e.oldestServiceDate),"MMM d, yyyy")}),t.jsx(b,{className:"text-right font-bold text-lg",children:r(e.totalBalance)}),t.jsx(b,{children:t.jsxs("div",{className:"flex gap-2",children:[t.jsx(j,{size:"sm",variant:"outline",onClick:()=>{const o=D(e);O(o)},children:t.jsx(L,{className:"w-4 h-4"})}),e.email&&t.jsx(j,{size:"sm",variant:"ghost",disabled:!0,title:"Email integration coming soon",children:t.jsx(ut,{className:"w-4 h-4"})})]})})]},e.patientId))})]})})})]})]})}export{Ht as PatientStatementsView};
