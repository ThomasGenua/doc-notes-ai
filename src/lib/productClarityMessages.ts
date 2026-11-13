// Static interface copy only. Order: French, Spanish, Brazilian Portuguese,
// Simplified Chinese, Japanese, Italian. Translations require native-speaker review.
export const PRODUCT_CLARITY_MESSAGES = {
  'Autosave keeps your working visit in GPTDoc. It does not sign or file a chart note.': [
    'L’enregistrement automatique conserve votre visite en cours dans GPTDoc. Il ne signe ni ne classe une note au dossier.',
    'El guardado automático conserva la consulta en curso en GPTDoc. No firma ni archiva una nota clínica.',
    'O salvamento automático mantém a consulta em andamento no GPTDoc. Não assina nem arquiva uma nota no prontuário.',
    '自动保存会在 GPTDoc 中保留当前就诊内容，不会签署或归档病历记录。',
    '自動保存は作業中の診察内容をGPTDocに保存します。診療記録への署名や電子カルテへの登録は行いません。',
    'Il salvataggio automatico conserva la visita in corso in GPTDoc. Non firma né archivia una nota clinica.',
  ],
  'Attach saves an unsigned note in GPTDoc. It does not sign it or file it in your EMR.': [
    'Joindre enregistre une note non signée dans GPTDoc. Cette action ne la signe pas et ne la classe pas dans votre DME.',
    'Adjuntar guarda una nota sin firmar en GPTDoc. No la firma ni la archiva en su historia clínica electrónica.',
    'Anexar salva uma nota não assinada no GPTDoc. Não a assina nem a arquiva no prontuário eletrônico.',
    '附加会在 GPTDoc 中保存一份未签署的记录，不会签署该记录或将其归档到电子病历。',
    '添付すると未署名のノートがGPTDocに保存されます。署名や電子カルテへの登録は行われません。',
    'Allega salva una nota non firmata in GPTDoc. Non la firma né la archivia nella cartella clinica elettronica.',
  ],
  'Save keeps an unsigned draft. Signing locks the note; it does not file it in your EMR.': [
    'Enregistrer conserve un brouillon non signé. La signature verrouille la note; elle ne la classe pas dans votre DME.',
    'Guardar conserva un borrador sin firmar. Firmar bloquea la nota; no la archiva en su historia clínica electrónica.',
    'Salvar mantém um rascunho não assinado. Assinar bloqueia a nota; não a arquiva no prontuário eletrônico.',
    '保存会保留未签署的草稿。签署会锁定记录，但不会将其归档到电子病历。',
    '保存すると未署名の下書きが保持されます。署名するとノートはロックされますが、電子カルテには登録されません。',
    'Salva conserva una bozza non firmata. La firma blocca la nota, ma non la archivia nella cartella clinica elettronica.',
  ],
  'Filing status is based on your confirmation, not an EMR receipt.': [
    'Le statut de classement repose sur votre confirmation, et non sur un accusé de réception du DME.',
    'El estado de archivo se basa en su confirmación, no en un acuse de recibo de la historia clínica electrónica.',
    'O status de arquivamento se baseia na sua confirmação, não em um recibo do prontuário eletrônico.',
    '归档状态基于您的确认，而非电子病历系统的回执。',
    '登録状況はあなたの確認に基づくもので、電子カルテからの受領通知ではありません。',
    'Lo stato di archiviazione si basa sulla tua conferma, non su una ricevuta della cartella clinica elettronica.',
  ],
} as const;
