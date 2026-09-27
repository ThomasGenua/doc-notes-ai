type Translations = readonly [string, string, string, string, string, string];
export const RECORDING_MESSAGES = {
  'No complete transcript was recovered. The source recording has been kept.': [
    'Aucune transcription complète n’a été récupérée. L’enregistrement source a été conservé.',
    'No se recuperó una transcripción completa. Se ha conservado la grabación original.',
    'Nenhuma transcrição completa foi recuperada. A gravação original foi mantida.',
    '未恢复完整转录。原始录音已保留。',
    '完全な文字起こしを復元できませんでした。元の録音は保持されています。',
    'Non è stata recuperata una trascrizione completa. La registrazione originale è stata conservata.',
  ],
  'Recovered text is not saved yet. Attach the note to save it. The source recording remains available within the recovery window.': [
    'Le texte récupéré n’est pas encore enregistré. Joignez la note pour l’enregistrer. L’enregistrement source reste disponible pendant la période de récupération.',
    'El texto recuperado aún no está guardado. Adjunta la nota para guardarlo. La grabación original sigue disponible durante el plazo de recuperación.',
    'O texto recuperado ainda não foi salvo. Anexe a nota para salvá-lo. A gravação original continua disponível durante o prazo de recuperação.',
    '恢复的文本尚未保存。请附加病历以保存。原始录音在恢复期限内仍可使用。',
    '復元したテキストはまだ保存されていません。記録を添付して保存してください。元の録音は復元可能期間内は利用できます。',
    'Il testo recuperato non è ancora salvato. Allega la nota per salvarlo. La registrazione originale resta disponibile durante il periodo di recupero.',
  ],
  'Record consent before sending this recording for recovery transcription.': [
    'Consignez le consentement avant d’envoyer cet enregistrement pour récupérer la transcription.',
    'Registra el consentimiento antes de enviar esta grabación para recuperar la transcripción.',
    'Registre o consentimento antes de enviar esta gravação para recuperar a transcrição.',
    '发送此录音以恢复转录前，请先记录患者同意。',
    '文字起こしの復元のためにこの録音を送信する前に、同意を記録してください。',
    'Registra il consenso prima di inviare questa registrazione per recuperarne la trascrizione.',
  ],
  'The note is saved, but recording cleanup is incomplete. Recovery entries may still be listed. Do not attach again.': [
    'La note est enregistrée, mais le nettoyage des enregistrements est incomplet. Des éléments à récupérer peuvent encore apparaître. Ne joignez pas de nouveau la note.',
    'La nota está guardada, pero la limpieza de las grabaciones no se ha completado. Pueden seguir apareciendo elementos de recuperación. No vuelvas a adjuntar la nota.',
    'A nota foi salva, mas a limpeza das gravações está incompleta. Itens de recuperação ainda podem aparecer. Não anexe a nota novamente.',
    '病历已保存，但录音清理尚未完成。恢复列表中可能仍有相关项目。请勿再次附加病历。',
    '記録は保存されましたが、録音の削除処理が完了していません。復元一覧に項目が残る場合があります。再度添付しないでください。',
    'La nota è salvata, ma la pulizia delle registrazioni è incompleta. Potrebbero ancora comparire elementi da recuperare. Non allegare di nuovo la nota.',
  ],
} satisfies Record<string, Translations>;
