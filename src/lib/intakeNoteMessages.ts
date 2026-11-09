// Adding pre-visit intake answers to a typed note.
// Order: French, Spanish, Brazilian Portuguese, Simplified Chinese, Japanese, Italian.
// Implementation drafts, not native-speaker clinical sign-off.
export const INTAKE_NOTE_MESSAGES = {
  'Patient intake for this visit': ['Questionnaire du patient pour cette visite', 'Cuestionario del paciente para esta visita', 'Questionário do paciente para esta consulta', '本次就诊的患者问卷', 'この受診の患者問診票', 'Questionario del paziente per questa visita'],
  'Add the patient’s pre-visit answers to Subjective. They are labelled patient-reported, not confirmed findings.': [
    'Ajoutez les réponses du patient avant la visite à la section Subjectif. Elles sont indiquées comme déclarées par le patient, et non comme des constatations confirmées.',
    'Añada las respuestas previas a la visita del paciente a Subjetivo. Se marcan como referidas por el paciente, no como hallazgos confirmados.',
    'Adicione as respostas do paciente antes da consulta ao Subjetivo. Elas ficam marcadas como relatadas pelo paciente, não como achados confirmados.',
    '将患者就诊前的回答添加到主观资料部分。这些内容会标注为患者自述，而非已确认的检查结果。',
    '患者の受診前の回答を主観的情報に追加します。確認済みの所見ではなく、患者の申告として表示されます。',
    'Aggiungi le risposte del paziente prima della visita alla sezione Soggettivo. Sono indicate come riferite dal paziente, non come reperti confermati.',
  ],
  'Load patient intake': ['Charger le questionnaire du patient', 'Cargar el cuestionario del paciente', 'Carregar questionário do paciente', '加载患者问卷', '患者問診票を読み込む', 'Carica il questionario del paziente'],
  'No intake was submitted for this visit.': ['Aucun questionnaire n’a été soumis pour cette visite.', 'No se envió ningún cuestionario para esta visita.', 'Nenhum questionário foi enviado para esta consulta.', '本次就诊未提交问卷。', 'この受診の問診票は提出されていません。', 'Nessun questionario inviato per questa visita.'],
  'The patient intake could not be loaded. Try again.': ['Impossible de charger le questionnaire du patient. Réessayez.', 'No se pudo cargar el cuestionario del paciente. Inténtelo de nuevo.', 'Não foi possível carregar o questionário do paciente. Tente novamente.', '无法加载患者问卷，请重试。', '患者問診票を読み込めませんでした。もう一度お試しください。', 'Impossibile caricare il questionario del paziente. Riprova.'],
  'Add to Subjective': ['Ajouter au Subjectif', 'Añadir a Subjetivo', 'Adicionar ao Subjetivo', '添加到主观资料', '主観的情報に追加', 'Aggiungi a Soggettivo'],
  'Patient intake added': ['Questionnaire du patient ajouté', 'Cuestionario del paciente añadido', 'Questionário do paciente adicionado', '已添加患者问卷', '患者問診票を追加しました', 'Questionario del paziente aggiunto'],
  'Added to Subjective as patient-reported.': ['Ajouté au Subjectif comme déclaré par le patient.', 'Añadido a Subjetivo como referido por el paciente.', 'Adicionado ao Subjetivo como relatado pelo paciente.', '已作为患者自述添加到主观资料。', '患者の申告として主観的情報に追加しました。', 'Aggiunto a Soggettivo come riferito dal paziente.'],
} as const;
