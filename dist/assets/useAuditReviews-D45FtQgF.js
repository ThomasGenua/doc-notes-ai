import{r as e}from"./rolldown-runtime-hePW80VL.js";import{n as t}from"./jsx-dev-runtime-CgNrijBU.js";import{l as n,s as r}from"./index-yZFSoqVK.js";import{t as i}from"./format-CiAVbdtN.js";function a(e){if(e.action!==`export`)return null;let t=e.newValues||{};return{templateLabel:typeof t.templateLabel==`string`?t.templateLabel:void 0,fileName:typeof t.fileName==`string`?t.fileName:void 0,source:typeof t.source==`string`?t.source.replace(/-/g,` `):void 0}}function o(e,t=`audit-log`){let n=[`Timestamp`,`User / Physician ID`,`Action`,`Record Type`,`Record ID`,`Patient ID`,`Patient Name`,`Template Used`,`Exported Filename`,`Source Workflow`],r=e.map(e=>{let t=a(e);return[i(e.createdAt,`yyyy-MM-dd HH:mm:ss`),e.physicianId||``,e.action,e.tableName,e.recordId||``,e.patientId||``,e.patientName||``,t?.templateLabel||``,t?.fileName||``,t?.source||``]});c([n.join(`,`),...r.map(e=>e.map(e=>`"${String(e).replace(/"/g,`""`)}"`).join(`,`))].join(`
`),`${t}_${i(new Date,`yyyyMMdd_HHmm`)}.csv`,`text/csv`)}function s(e,t=`Compliance Audit Summary`){let n=e.filter(e=>e.action===`export`).length,r=e.map(e=>{let t=a(e);return`
      <tr>
        <td>${l(i(e.createdAt,`yyyy-MM-dd HH:mm`))}</td>
        <td>${l(e.action)}</td>
        <td>${l(e.patientName||`—`)}</td>
        <td>${l(e.tableName)}</td>
        <td>${l(t?.templateLabel||`—`)}</td>
        <td>${l(t?.fileName||`—`)}</td>
        <td>${l(t?.source||`—`)}</td>
      </tr>
    `}).join(``),o=`
    <!doctype html>
    <html>
      <head>
        <title>${l(t)}</title>
        <style>
          body { font-family: Arial, sans-serif; margin: 32px; color: #111827; }
          h1 { margin: 0 0 4px; font-size: 24px; }
          .meta { color: #4b5563; margin-bottom: 24px; }
          .stats { display: flex; gap: 16px; margin-bottom: 24px; }
          .stat { border: 1px solid #d1d5db; border-radius: 8px; padding: 12px 16px; }
          .stat strong { display: block; font-size: 22px; }
          table { width: 100%; border-collapse: collapse; font-size: 12px; }
          th, td { border: 1px solid #d1d5db; padding: 8px; text-align: left; vertical-align: top; }
          th { background: #f3f4f6; }
        </style>
      </head>
      <body>
        <h1>${l(t)}</h1>
        <div class="meta">Generated ${l(i(new Date,`PPP p`))}</div>
        <div class="stats">
          <div class="stat"><strong>${e.length}</strong>Total Events</div>
          <div class="stat"><strong>${n}</strong>PDF Exports</div>
        </div>
        <table>
          <thead>
            <tr><th>Timestamp</th><th>Action</th><th>Patient</th><th>Record Type</th><th>Template</th><th>Filename</th><th>Source</th></tr>
          </thead>
          <tbody>${r||`<tr><td colspan="7">No audit events in this report.</td></tr>`}</tbody>
        </table>
      </body>
    </html>
  `,s=window.open(``,`_blank`,`noopener,noreferrer`);s&&(s.document.write(o),s.document.close(),s.focus(),s.print())}function c(e,t,n){let r=new Blob([e],{type:n}),i=URL.createObjectURL(r),a=document.createElement(`a`);a.href=i,a.download=t,document.body.appendChild(a),a.click(),document.body.removeChild(a),URL.revokeObjectURL(i)}function l(e){return e.replace(/&/g,`&amp;`).replace(/</g,`&lt;`).replace(/>/g,`&gt;`).replace(/"/g,`&quot;`).replace(/'/g,`&#039;`)}var u=e(t(),1),d=e=>({id:e.id,auditLogId:e.audit_log_id,reviewerId:e.reviewer_id,status:e.status,note:e.note,reviewedAt:new Date(e.reviewed_at),createdAt:new Date(e.created_at),updatedAt:new Date(e.updated_at)});function f(e=[]){let{user:t}=r(),[i,a]=(0,u.useState)([]),[o,s]=(0,u.useState)(!1),c=(0,u.useMemo)(()=>Array.from(new Set(e)).sort(),[e.join(`|`)]),l=(0,u.useCallback)(async()=>{if(!t||c.length===0){a([]);return}s(!0);let{data:e,error:r}=await n.from(`audit_log_reviews`).select(`*`).in(`audit_log_id`,c).eq(`reviewer_id`,t.id).order(`reviewed_at`,{ascending:!1});r?(console.error(`Error fetching audit reviews:`,r),a([])):a((e||[]).map(d)),s(!1)},[c,t]);return(0,u.useEffect)(()=>{l()},[l]),{reviews:i,reviewsByLogId:(0,u.useMemo)(()=>i.reduce((e,t)=>(e[t.auditLogId]=t,e),{}),[i]),loading:o,fetchReviews:l,saveReview:(0,u.useCallback)(async(e,r,i)=>{if(!t)return{error:Error(`Not signed in`)};let o={audit_log_id:e,reviewer_id:t.id,status:r,note:i?.trim()||null,reviewed_at:new Date().toISOString()},{data:s,error:c}=await n.from(`audit_log_reviews`).upsert(o,{onConflict:`audit_log_id,reviewer_id`}).select(`*`).single();if(!c&&s){let t=d(s);a(n=>[t,...n.filter(t=>t.auditLogId!==e)])}return{error:c}},[t]),clearReview:(0,u.useCallback)(async e=>{if(!t)return{error:Error(`Not signed in`)};let{error:r}=await n.from(`audit_log_reviews`).delete().eq(`audit_log_id`,e).eq(`reviewer_id`,t.id);return r||a(t=>t.filter(t=>t.auditLogId!==e)),{error:r}},[t])}}export{s as i,o as n,a as r,f as t};