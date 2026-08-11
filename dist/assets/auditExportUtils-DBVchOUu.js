import{l as N,r as p,s as v}from"./index-DIRCwPlT.js";import{f as m}from"./format-B8pquhd_.js";const b=t=>({id:t.id,auditLogId:t.audit_log_id,reviewerId:t.reviewer_id,status:t.status,note:t.note,reviewedAt:new Date(t.reviewed_at),createdAt:new Date(t.created_at),updatedAt:new Date(t.updated_at)});function S(t=[]){const{user:r}=N(),[c,i]=p.useState([]),[l,e]=p.useState(!1),a=p.useMemo(()=>Array.from(new Set(t)).sort(),[t.join("|")]),o=p.useCallback(async()=>{if(!r||a.length===0){i([]);return}e(!0);const{data:n,error:d}=await v.from("audit_log_reviews").select("*").in("audit_log_id",a).eq("reviewer_id",r.id).order("reviewed_at",{ascending:!1});d?(console.error("Error fetching audit reviews:",d),i([])):i((n||[]).map(b)),e(!1)},[a,r]);p.useEffect(()=>{o()},[o]);const w=p.useMemo(()=>c.reduce((n,d)=>(n[d.auditLogId]=d,n),{}),[c]),_=p.useCallback(async(n,d,u)=>{if(!r)return{error:new Error("Not signed in")};const f={audit_log_id:n,reviewer_id:r.id,status:d,note:(u==null?void 0:u.trim())||null,reviewed_at:new Date().toISOString()},{data:h,error:y}=await v.from("audit_log_reviews").upsert(f,{onConflict:"audit_log_id,reviewer_id"}).select("*").single();if(!y&&h){const $=b(h);i(A=>[$,...A.filter(L=>L.auditLogId!==n)])}return{error:y}},[r]),x=p.useCallback(async n=>{if(!r)return{error:new Error("Not signed in")};const{error:d}=await v.from("audit_log_reviews").delete().eq("audit_log_id",n).eq("reviewer_id",r.id);return d||i(u=>u.filter(f=>f.auditLogId!==n)),{error:d}},[r]);return{reviews:c,reviewsByLogId:w,loading:l,fetchReviews:o,saveReview:_,clearReview:x}}function g(t){if(t.action!=="export")return null;const r=t.newValues||{};return{templateLabel:typeof r.templateLabel=="string"?r.templateLabel:void 0,fileName:typeof r.fileName=="string"?r.fileName:void 0,source:typeof r.source=="string"?r.source.replace(/-/g," "):void 0}}function k(t,r="audit-log"){const c=["Timestamp","User / Physician ID","Action","Record Type","Record ID","Patient ID","Patient Name","Template Used","Exported Filename","Source Workflow"],i=t.map(e=>{const a=g(e);return[m(e.createdAt,"yyyy-MM-dd HH:mm:ss"),e.physicianId||"",e.action,e.tableName,e.recordId||"",e.patientId||"",e.patientName||"",(a==null?void 0:a.templateLabel)||"",(a==null?void 0:a.fileName)||"",(a==null?void 0:a.source)||""]}),l=[c.join(","),...i.map(e=>e.map(a=>`"${String(a).replace(/"/g,'""')}"`).join(","))].join(`
`);R(l,`${r}_${m(new Date,"yyyyMMdd_HHmm")}.csv`,"text/csv")}function C(t,r="Compliance Audit Summary"){const c=t.filter(a=>a.action==="export").length,i=t.map(a=>{const o=g(a);return`
      <tr>
        <td>${s(m(a.createdAt,"yyyy-MM-dd HH:mm"))}</td>
        <td>${s(a.action)}</td>
        <td>${s(a.patientName||"—")}</td>
        <td>${s(a.tableName)}</td>
        <td>${s((o==null?void 0:o.templateLabel)||"—")}</td>
        <td>${s((o==null?void 0:o.fileName)||"—")}</td>
        <td>${s((o==null?void 0:o.source)||"—")}</td>
      </tr>
    `}).join(""),l=`
    <!doctype html>
    <html>
      <head>
        <title>${s(r)}</title>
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
        <h1>${s(r)}</h1>
        <div class="meta">Generated ${s(m(new Date,"PPP p"))}</div>
        <div class="stats">
          <div class="stat"><strong>${t.length}</strong>Total Events</div>
          <div class="stat"><strong>${c}</strong>PDF Exports</div>
        </div>
        <table>
          <thead>
            <tr><th>Timestamp</th><th>Action</th><th>Patient</th><th>Record Type</th><th>Template</th><th>Filename</th><th>Source</th></tr>
          </thead>
          <tbody>${i||'<tr><td colspan="7">No audit events in this report.</td></tr>'}</tbody>
        </table>
      </body>
    </html>
  `,e=window.open("","_blank","noopener,noreferrer");e&&(e.document.write(l),e.document.close(),e.focus(),e.print())}function R(t,r,c){const i=new Blob([t],{type:c}),l=URL.createObjectURL(i),e=document.createElement("a");e.href=l,e.download=r,document.body.appendChild(e),e.click(),document.body.removeChild(e),URL.revokeObjectURL(l)}function s(t){return t.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#039;")}export{k as e,g,C as p,S as u};
