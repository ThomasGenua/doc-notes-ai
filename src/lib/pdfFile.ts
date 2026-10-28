export function downloadBase64(fileName: string, pdfBase64: string): void {
  const bytes = Uint8Array.from(atob(pdfBase64), char => char.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  // Keep the object alive while the browser hands the download to its manager.
  // Revoking in the click's own stack can race that handoff. A connected anchor
  // also works in browsers that ignore synthetic clicks on detached elements.
  link.hidden = true; document.body.appendChild(link);
  try { link.click(); }
  finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 30_000); }
}
