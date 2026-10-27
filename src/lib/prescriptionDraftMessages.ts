// Prescriptions drafted from a signed note's plan (PrescriptionDraftsCard).
// Static interface copy only — never patient records, model output or form values.
// Order: French, Spanish, Brazilian Portuguese, Simplified Chinese, Japanese, Italian.
// Implementation drafts, not native-speaker clinical sign-off; see docs/multilingual-interface.md.
type Row = readonly [string, string, string, string, string, string];
export const PRESCRIPTION_DRAFT_MESSAGES = {
  'Prescriptions in the plan': ['Ordonnances du plan', 'Recetas del plan', 'Prescrições do plano', '计划中的处方', '計画内の処方', 'Prescrizioni del piano'],
  'Drafted word for word from the signed plan. Check each one against the note and complete it in your prescribing system: nothing here checks doses or interactions.': [
    'Rédigées mot pour mot à partir du plan signé. Vérifiez chacune par rapport à la note et complétez-la dans votre système de prescription : rien ici ne vérifie les doses ni les interactions.',
    'Redactadas palabra por palabra a partir del plan firmado. Compruebe cada una con la nota y complétela en su sistema de prescripción: aquí no se comprueban dosis ni interacciones.',
    'Redigidas palavra por palavra a partir do plano assinado. Confira cada uma com a nota e complete-a no seu sistema de prescrição: nada aqui verifica doses ou interações.',
    '逐字取自已签署的计划。请逐条与病历核对，并在您的处方系统中补全：此处不检查剂量或相互作用。',
    '署名済みの計画から一字一句そのまま作成しています。各項目をノートと照合し、処方システムで完成させてください。ここでは用量や相互作用は確認しません。',
    'Redatte parola per parola dal piano firmato. Verifica ciascuna con la nota e completala nel tuo sistema di prescrizione: qui non si controllano dosi né interazioni.',
  ],
  // What the plan says to do with the drug
  'New prescription': ['Nouvelle ordonnance', 'Nueva receta', 'Nova prescrição', '新处方', '新規処方', 'Nuova prescrizione'],
  'Dose or drug change': ['Changement de dose ou de médicament', 'Cambio de dosis o de medicamento', 'Mudança de dose ou de medicamento', '剂量或药物更改', '用量または薬剤の変更', 'Modifica di dose o di farmaco'],
  'As listed in the plan': ['Tel qu’inscrit au plan', 'Tal como figura en el plan', 'Conforme consta no plano', '按计划所列', '計画の記載どおり', 'Come indicato nel piano'],
  'Copied as written: the sentence holds more than the fields can, such as a second dose step or a maximum dose.': [
    'Copiée telle qu’écrite : la phrase contient plus que les champs ne peuvent en contenir, comme une deuxième étape de dose ou une dose maximale.',
    'Se copia tal como está escrita: la frase contiene más de lo que caben en los campos, como un segundo paso de dosis o una dosis máxima.',
    'Copiada como está escrita: a frase contém mais do que os campos comportam, como uma segunda etapa de dose ou uma dose máxima.',
    '按原文复制：该句包含的内容超出字段所能容纳的范围，例如第二个剂量阶段或最大剂量。',
    '原文どおりにコピーします：2段階目の用量や最大用量など、項目に収まらない内容が文に含まれています。',
    'Copiata così come è scritta: la frase contiene più di quanto i campi possano contenere, come un secondo passaggio di dose o una dose massima.',
  ],
  'Not stated in the plan: {fields}': ['Non précisé dans le plan : {fields}', 'No indicado en el plan: {fields}', 'Não informado no plano: {fields}', '计划中未注明：{fields}', '計画に記載なし：{fields}', 'Non indicato nel piano: {fields}'],
  'directions': ['posologie', 'pauta', 'posologia', '用法', '用法', 'posologia'],
  'quantity or duration': ['quantité ou durée', 'cantidad o duración', 'quantidade ou duração', '数量或疗程', '数量または期間', 'quantità o durata'],
  'refills': ['renouvellements', 'repeticiones', 'renovações', '续配次数', 'リフィル回数', 'ripetizioni'],
  'Copy all': ['Tout copier', 'Copiar todo', 'Copiar tudo', '全部复制', 'すべてコピー', 'Copia tutto'],
  'Select the text in the note and copy it instead.': [
    'Sélectionnez plutôt le texte dans la note et copiez-le.',
    'Seleccione el texto en la nota y cópielo.',
    'Selecione o texto na nota e copie-o.',
    '请改为在病历中选中文本并复制。',
    '代わりにノートの文字を選択してコピーしてください。',
    'Seleziona invece il testo nella nota e copialo.',
  ],
  'This note has corrections, so no prescriptions are drafted from it. Write them from the corrected note.': [
    'Cette note comporte des corrections; aucune ordonnance n’en est donc rédigée. Rédigez-les à partir de la note corrigée.',
    'Esta nota tiene correcciones, así que no se redactan recetas a partir de ella. Redáctelas a partir de la nota corregida.',
    'Esta nota tem correções, então nenhuma prescrição é redigida a partir dela. Redija-as a partir da nota corrigida.',
    '此病历有更正，因此不会据此起草处方。请根据更正后的病历书写处方。',
    'このノートには訂正があるため、処方の下書きは作成しません。訂正後のノートから処方を作成してください。',
    'Questa nota contiene correzioni, quindi non si redigono prescrizioni a partire da essa. Scrivile dalla nota corretta.',
  ],
  'Prescription copied': ['Ordonnance copiée', 'Receta copiada', 'Prescrição copiada', '处方已复制', '処方をコピーしました', 'Prescrizione copiata'],
  '{count} prescriptions copied': ['{count} ordonnances copiées', '{count} recetas copiadas', '{count} prescrições copiadas', '已复制 {count} 条处方', '{count} 件の処方をコピーしました', '{count} prescrizioni copiate'],
  'Paste into your prescribing system and check every field.': [
    'Collez dans votre système de prescription et vérifiez chaque champ.',
    'Pegue en su sistema de prescripción y compruebe cada campo.',
    'Cole no seu sistema de prescrição e confira cada campo.',
    '粘贴到您的处方系统中，并核对每个字段。',
    '処方システムに貼り付け、すべての項目を確認してください。',
    'Incolla nel tuo sistema di prescrizione e verifica ogni campo.',
  ],
} satisfies Record<string, Row>;
