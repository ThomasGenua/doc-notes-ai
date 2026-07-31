import{l as A,r as c,s as C,j as e,B as T,m as G,o as D}from"./index-DLBXDZJb.js";import{I as b}from"./input-DCFFsmeu.js";import{L as l}from"./label-Bre2STvj.js";import{T as h}from"./textarea-C0HZ4ijg.js";import{C as f,b as x,c as p,a as u}from"./card-C__ujQMt.js";import{S as y,a as j,b as g,c as N,d}from"./select-D0HsD83k.js";import{S as B}from"./sparkles-DSzwrRyD.js";import{F as L}from"./file-pen-line-CCOSSEHk.js";import{D as H}from"./download-CNqNeHqF.js";import{f as v}from"./format-CjogNULb.js";import"./index-BdQq_4o_.js";import"./index-Bym-RPqh.js";import"./Combination-C1nMuPqR.js";import"./index-nFSdIxF6.js";import"./chevron-down-DCXcyMoU.js";import"./check-QOVbqrem.js";import"./en-US-ClfMaaVW.js";import"./differenceInCalendarDays-Cf-cCyQd.js";import"./getTimezoneOffsetInMilliseconds-Co-vSyU1.js";const U=["Cardiology","Dermatology","Endocrinology","Gastroenterology","Neurology","Oncology","Ophthalmology","Orthopedics","Pulmonology","Psychiatry","Rheumatology","Urology","General Surgery","Other"];function oe(){const{user:n}=A(),[w,E]=c.useState([]),[R,S]=c.useState(!1),[o,$]=c.useState({fullName:"",specialty:"",licenseNumber:""}),[r,s]=c.useState({patientId:"",patientName:"",patientDOB:"",referToSpecialty:"",referToDoctor:"",reasonForReferral:"",clinicalHistory:"",currentMedications:"",relevantTests:"",urgency:"routine"}),[m,O]=c.useState("");c.useEffect(()=>{n&&(P(),_())},[n]);const P=async()=>{if(!n)return;const{data:t}=await C.from("patients").select("*").eq("physician_id",n.id).order("last_name");t&&E(t.map(a=>({id:a.id,firstName:a.first_name,lastName:a.last_name,dateOfBirth:a.date_of_birth?new Date(a.date_of_birth):void 0,gender:a.gender||void 0,phone:a.phone||void 0,email:a.email||void 0,address:a.address||void 0,allergies:a.allergies||[],medicalHistory:a.medical_history||[],currentMedications:a.current_medications||[],emergencyContactName:a.emergency_contact_name||void 0,emergencyContactPhone:a.emergency_contact_phone||void 0,createdAt:new Date(a.created_at),updatedAt:new Date(a.updated_at)})))},_=async()=>{if(!n)return;const{data:t}=await C.from("profiles").select("*").eq("user_id",n.id).single();t&&$({fullName:t.full_name||"",specialty:t.specialty||"",licenseNumber:t.license_number||""})},I=t=>{const a=w.find(i=>i.id===t);a&&s(i=>({...i,patientId:t,patientName:`${a.firstName} ${a.lastName}`,patientDOB:a.dateOfBirth?v(a.dateOfBirth,"MM/dd/yyyy"):"",currentMedications:a.currentMedications.join(", "),clinicalHistory:a.medicalHistory.join(". ")}))},F=async()=>{if(!r.patientName||!r.referToSpecialty||!r.reasonForReferral){D.error("Please fill in patient name, specialty, and reason for referral");return}S(!0);const a=`
REFERRAL LETTER

Date: ${v(new Date,"MMMM dd, yyyy")}

From:
Dr. ${o.fullName||"Physician"}
${o.specialty||"Medicine"}
${o.licenseNumber?`License: ${o.licenseNumber}`:""}

To:
${r.referToDoctor||`${r.referToSpecialty} Specialist`}
Department of ${r.referToSpecialty}

RE: ${r.patientName}
DOB: ${r.patientDOB||"Not specified"}

Dear Colleague,

I am writing to refer the above-named patient for ${r.referToSpecialty} evaluation and management.

REASON FOR REFERRAL:
${r.reasonForReferral}

CLINICAL HISTORY:
${r.clinicalHistory||"Please see attached records."}

CURRENT MEDICATIONS:
${r.currentMedications||"None documented"}

RELEVANT INVESTIGATIONS:
${r.relevantTests||"Results attached"}

URGENCY: ${r.urgency.toUpperCase()}

I would appreciate your expert opinion and recommendations for this patient's care. Please do not hesitate to contact me if you require any additional information.

Thank you for your assistance with this referral.

Sincerely,

Dr. ${o.fullName||"Physician"}
${o.specialty||""}
    `.trim();O(a),S(!1),D.success("Referral letter generated")},M=()=>{const t=new Blob([m],{type:"text/plain"}),a=URL.createObjectURL(t),i=document.createElement("a");i.href=a,i.download=`referral-${r.patientName.replace(/\s+/g,"-")}-${v(new Date,"yyyy-MM-dd")}.txt`,i.click(),URL.revokeObjectURL(a)};return e.jsxs("div",{className:"flex-1 flex flex-col p-6 overflow-hidden",children:[e.jsxs("div",{className:"mb-6",children:[e.jsx("h1",{className:"text-2xl font-bold text-foreground",children:"Referral Letter Generator"}),e.jsx("p",{className:"text-muted-foreground",children:"Create professional referral letters for specialists"})]}),e.jsxs("div",{className:"flex gap-6 flex-1 overflow-hidden",children:[e.jsxs("div",{className:"w-1/2 overflow-y-auto space-y-4",children:[e.jsxs(f,{children:[e.jsx(x,{className:"pb-3",children:e.jsx(p,{className:"text-lg",children:"Patient Information"})}),e.jsx(u,{className:"space-y-4",children:e.jsxs("div",{className:"grid grid-cols-2 gap-4",children:[e.jsxs("div",{className:"space-y-2",children:[e.jsx(l,{children:"Select Patient"}),e.jsxs(y,{onValueChange:I,children:[e.jsx(j,{children:e.jsx(g,{placeholder:"Choose patient..."})}),e.jsx(N,{children:w.map(t=>e.jsxs(d,{value:t.id,children:[t.firstName," ",t.lastName]},t.id))})]})]}),e.jsxs("div",{className:"space-y-2",children:[e.jsx(l,{children:"Or Enter Name"}),e.jsx(b,{placeholder:"Patient name",value:r.patientName,onChange:t=>s(a=>({...a,patientName:t.target.value}))})]})]})})]}),e.jsxs(f,{children:[e.jsx(x,{className:"pb-3",children:e.jsx(p,{className:"text-lg",children:"Referral Details"})}),e.jsxs(u,{className:"space-y-4",children:[e.jsxs("div",{className:"grid grid-cols-2 gap-4",children:[e.jsxs("div",{className:"space-y-2",children:[e.jsx(l,{children:"Refer to Specialty *"}),e.jsxs(y,{value:r.referToSpecialty,onValueChange:t=>s(a=>({...a,referToSpecialty:t})),children:[e.jsx(j,{children:e.jsx(g,{placeholder:"Select specialty"})}),e.jsx(N,{children:U.map(t=>e.jsx(d,{value:t,children:t},t))})]})]}),e.jsxs("div",{className:"space-y-2",children:[e.jsx(l,{children:"Specific Doctor (Optional)"}),e.jsx(b,{placeholder:"Dr. Smith",value:r.referToDoctor,onChange:t=>s(a=>({...a,referToDoctor:t.target.value}))})]})]}),e.jsxs("div",{className:"space-y-2",children:[e.jsx(l,{children:"Urgency"}),e.jsxs(y,{value:r.urgency,onValueChange:t=>s(a=>({...a,urgency:t})),children:[e.jsx(j,{children:e.jsx(g,{})}),e.jsxs(N,{children:[e.jsx(d,{value:"routine",children:"Routine"}),e.jsx(d,{value:"soon",children:"Soon (within 2 weeks)"}),e.jsx(d,{value:"urgent",children:"Urgent (within 48 hours)"})]})]})]}),e.jsxs("div",{className:"space-y-2",children:[e.jsx(l,{children:"Reason for Referral *"}),e.jsx(h,{placeholder:"Describe the primary reason for this referral...",value:r.reasonForReferral,onChange:t=>s(a=>({...a,reasonForReferral:t.target.value})),rows:3})]}),e.jsxs("div",{className:"space-y-2",children:[e.jsx(l,{children:"Clinical History"}),e.jsx(h,{placeholder:"Relevant clinical history...",value:r.clinicalHistory,onChange:t=>s(a=>({...a,clinicalHistory:t.target.value})),rows:3})]}),e.jsxs("div",{className:"space-y-2",children:[e.jsx(l,{children:"Relevant Tests/Results"}),e.jsx(h,{placeholder:"Any relevant test results or investigations...",value:r.relevantTests,onChange:t=>s(a=>({...a,relevantTests:t.target.value})),rows:2})]}),e.jsx(T,{variant:"medical",onClick:F,disabled:R,className:"w-full",children:R?e.jsxs(e.Fragment,{children:[e.jsx(G,{className:"w-4 h-4 mr-2 animate-spin"}),"Generating..."]}):e.jsxs(e.Fragment,{children:[e.jsx(B,{className:"w-4 h-4 mr-2"}),"Generate Letter"]})})]})]})]}),e.jsx("div",{className:"w-1/2 flex flex-col",children:e.jsxs(f,{className:"flex-1 flex flex-col",children:[e.jsxs(x,{className:"pb-3 flex-row items-center justify-between",children:[e.jsxs(p,{className:"text-lg flex items-center gap-2",children:[e.jsx(L,{className:"w-5 h-5 text-primary"}),"Letter Preview"]}),m&&e.jsxs(T,{variant:"outline",size:"sm",onClick:M,children:[e.jsx(H,{className:"w-4 h-4 mr-2"}),"Download"]})]}),e.jsx(u,{className:"flex-1 overflow-y-auto",children:m?e.jsx("pre",{className:"whitespace-pre-wrap text-sm font-sans text-foreground bg-muted/30 p-4 rounded-lg",children:m}):e.jsxs("div",{className:"h-full flex flex-col items-center justify-center text-muted-foreground",children:[e.jsx(L,{className:"w-16 h-16 mb-4 opacity-30"}),e.jsx("p",{className:"text-lg font-medium",children:"No Letter Generated"}),e.jsx("p",{className:"text-sm",children:'Fill in the form and click "Generate Letter"'})]})})]})})]})]})}export{oe as ReferralLetterView};
