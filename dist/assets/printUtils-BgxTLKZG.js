import{t as e}from"./format-CiAVbdtN.js";function t(t,r=`Lab Results`){n(r,`
    <h1>${r}</h1>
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
        ${t.map(t=>`
    <tr>
      <td>${t.patientName}</td>
      <td>${t.testName}</td>
      <td>${t.testCategory||`-`}</td>
      <td style="${t.isAbnormal?`color: red; font-weight: bold;`:``}">${t.value??`-`} ${t.unit||``}</td>
      <td>${t.referenceRange||`-`}</td>
      <td>${e(t.testDate,`MMM d, yyyy`)}</td>
    </tr>
  `).join(``)}
      </tbody>
    </table>
    <p style="margin-top: 20px; font-size: 10pt; color: #666;">
      Total: ${t.length} result(s) • Abnormal: ${t.filter(e=>e.isAbnormal).length}
    </p>
  `)}function n(t,n){let r=`
    <!DOCTYPE html>
    <html>
    <head>
      <title>${t}</title>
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
      <p class="print-date">Printed on ${e(new Date,`MMMM d, yyyy h:mm a`)}</p>
      ${n}
      <script class="no-print">window.print();<\/script>
    </body>
    </html>
  `,i=window.open(``,`_blank`);i&&(i.document.write(r),i.document.close())}export{t as n,n as t};