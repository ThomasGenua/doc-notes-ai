// EmrHandoffCard: sending a signed note to the EMR helper browser extension (extension/).
// "Insert" is the helper's own button, which is in English in this version, so it stays as written.
// Static interface copy only — never patient records, model output or form values.
// Order: French, Spanish, Brazilian Portuguese, Simplified Chinese, Japanese, Italian.
// Implementation drafts, not native-speaker clinical sign-off; see docs/multilingual-interface.md.
type Row = readonly [string, string, string, string, string, string];
export const EMR_HELPER_MESSAGES = {
  'Send to EMR helper': ['Envoyer à l’assistant DME', 'Enviar al asistente de HCE', 'Enviar ao assistente do PEP', '发送到电子病历助手', '電子カルテ補助ツールに送る', 'Invia all’assistente per la cartella elettronica'],
  'Sent to the EMR helper': ['Envoyé à l’assistant DME', 'Enviado al asistente de HCE', 'Enviado ao assistente do PEP', '已发送到电子病历助手', '電子カルテ補助ツールに送りました', 'Inviato all’assistente per la cartella elettronica'],
  'Click a field in {profile}, then press Insert in the helper.': [
    'Cliquez dans un champ de {profile}, puis appuyez sur « Insert » dans l’assistant.',
    'Haga clic en un campo de {profile} y pulse «Insert» en el asistente.',
    'Clique em um campo do {profile} e pressione “Insert” no assistente.',
    '在 {profile} 中点击一个字段，然后在助手中按“Insert”。',
    '{profile} の入力欄をクリックし、補助ツールで「Insert」を押してください。',
    'Fai clic in un campo di {profile}, poi premi “Insert” nell’assistente.',
  ],
  'The EMR helper did not take the note': [
    'L’assistant DME n’a pas pris la note',
    'El asistente de HCE no recibió la nota',
    'O assistente do PEP não recebeu a nota',
    '电子病历助手未接收该病历',
    '電子カルテ補助ツールがノートを受け取りませんでした',
    'L’assistente per la cartella elettronica non ha ricevuto la nota',
  ],
  'Use Copy or Download instead.': ['Utilisez plutôt Copier ou Télécharger.', 'Use Copiar o Descargar en su lugar.', 'Use Copiar ou Baixar em vez disso.', '请改用复制或下载。', '代わりにコピーまたはダウンロードを使用してください。', 'Usa invece Copia o Scarica.'],
  'Sending to the EMR helper records an export attempt too. The helper types the note into the field you click in {profile} and forgets it after 15 minutes.': [
    'L’envoi à l’assistant DME enregistre aussi une tentative d’exportation. L’assistant saisit la note dans le champ où vous cliquez dans {profile} et l’oublie après 15 minutes.',
    'Enviar al asistente de HCE también registra un intento de exportación. El asistente escribe la nota en el campo donde usted hace clic en {profile} y la olvida a los 15 minutos.',
    'Enviar ao assistente do PEP também registra uma tentativa de exportação. O assistente digita a nota no campo em que você clica no {profile} e a esquece após 15 minutos.',
    '发送到电子病历助手也会记录一次导出尝试。助手会将病历输入到您在 {profile} 中点击的字段，并在 15 分钟后清除。',
    '電子カルテ補助ツールへの送信でも、エクスポートの試行が記録されます。補助ツールは {profile} でクリックした入力欄にノートを入力し、15分後に消去します。',
    'Anche l’invio all’assistente per la cartella elettronica registra un tentativo di esportazione. L’assistente scrive la nota nel campo su cui fai clic in {profile} e la dimentica dopo 15 minuti.',
  ],
} satisfies Record<string, Row>;
