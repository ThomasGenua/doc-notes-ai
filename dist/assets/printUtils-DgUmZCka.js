import{f as d}from"./format-B8pquhd_.js";function s(e,o="Lab Results"){const i=e.map(t=>`
    <tr>
      <td>${t.patientName}</td>
      <td>${t.testName}</td>
      <td>${t.testCategory||"-"}</td>
      <td style="${t.isAbnormal?"color: red; font-weight: bold;":""}">${t.value??"-"} ${t.unit||""}</td>
      <td>${t.referenceRange||"-"}</td>
      <td>${d(t.testDate,"MMM d, yyyy")}</td>
    </tr>
  `).join(""),n=`
    <h1>${o}</h1>
    <table>
      <thead>
        <tr>
          <th>Patient</th>
          <th>Test</th>
          <th>Category</th>
          <th>Value</th>
          <th>Reference</th>
          <th>Date</th>
        </tr>
      </thead>
      <tbody>
        ${i}
      </tbody>
    </table>
    <p style="margin-top: 20px; font-size: 10pt; color: #666;">
      Total: ${e.length} result(s) • Abnormal: ${e.filter(t=>t.isAbnormal).length}
    </p>
  `;r(o,n)}function r(e,o){const i=`
    <!DOCTYPE html>
    <html>
    <head>
      <title>${e}</title>
      <style>
        @page { size: letter; margin: 0.75in; }
        body { font-family: Arial, sans-serif; font-size: 11pt; line-height: 1.4; }
        table { width: 100%; border-collapse: collapse; margin: 15px 0; }
        th, td { border: 1px solid #ddd; padding: 8px; text-align: left; }
        th { background: #f5f5f5; font-weight: bold; }
        h1 { font-size: 18pt; margin-bottom: 20px; }
        h2 { font-size: 14pt; margin-top: 20px; }
        .print-date { color: #666; font-size: 10pt; }
        @media print { .no-print { display: none; } }
      </style>
    </head>
    <body>
      <p class="print-date">Printed on ${d(new Date,"MMMM d, yyyy h:mm a")}</p>
      ${o}
      <script class="no-print">window.print();<\/script>
    </body>
    </html>
  `,n=window.open("","_blank");n&&(n.document.write(i),n.document.close())}export{s as a,r as p};
