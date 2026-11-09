// Fee schedule suggestions and the consent directive warning on the chart.
// Order: French, Spanish, Brazilian Portuguese, Simplified Chinese, Japanese, Italian.
// Implementation drafts, not native-speaker clinical sign-off.
export const BILLING_PRIVACY_MESSAGES = {
  'Suggested from your fee schedule: {code}.': ['Suggéré d’après votre barème : {code}.', 'Sugerido según su tarifario: {code}.', 'Sugerido a partir da sua tabela de honorários: {code}.', '根据您的收费表建议：{code}。', 'あなたの料金表からの候補: {code}。', 'Suggerito dal tuo tariffario: {code}.'],
  'Consent directive in force — check before sharing this record': [
    'Directive de consentement en vigueur — vérifiez avant de communiquer ce dossier',
    'Directiva de consentimiento vigente: compruebe antes de compartir este expediente',
    'Diretiva de consentimento em vigor — verifique antes de compartilhar este prontuário',
    '同意指令生效中——共享此记录前请先核查',
    '同意指示が有効です — この記録を共有する前に確認してください',
    'Direttiva di consenso in vigore: verifica prima di condividere questa cartella',
  ],
  'Withhold all of the record from other providers': ['Ne pas communiquer le dossier entier aux autres intervenants', 'No compartir todo el expediente con otros profesionales', 'Reter todo o prontuário de outros profissionais', '不向其他医疗提供者提供整份记录', '記録全体を他の医療提供者に開示しない', 'Non condividere l’intera cartella con altri professionisti'],
  'Withhold from named people or providers': ['Ne pas communiquer à certaines personnes ou certains intervenants', 'No compartir con personas o profesionales concretos', 'Reter de pessoas ou profissionais específicos', '不向指定人员或医疗提供者提供', '指定した人または医療提供者に開示しない', 'Non condividere con persone o professionisti indicati'],
  'Withhold specific records (e.g. a visit, a test, a diagnosis)': ['Ne pas communiquer certains éléments (p. ex. une visite, un examen, un diagnostic)', 'No compartir registros concretos (p. ej., una visita, una prueba, un diagnóstico)', 'Reter registros específicos (ex.: uma consulta, um exame, um diagnóstico)', '不提供特定记录（如某次就诊、检查或诊断）', '特定の記録を開示しない（例: 受診、検査、診断）', 'Non condividere documenti specifici (es. una visita, un esame, una diagnosi)'],
  'Withdraw consent to share for care (no implied consent)': ['Retrait du consentement à la communication pour les soins (pas de consentement implicite)', 'Retirada del consentimiento para compartir con fines asistenciales (sin consentimiento implícito)', 'Retirada do consentimento para compartilhar para cuidados (sem consentimento implícito)', '撤回为诊疗目的共享的同意（不适用默示同意）', '診療のための共有への同意を撤回（黙示の同意なし）', 'Revoca del consenso alla condivisione per la cura (nessun consenso implicito)'],
} as const;
