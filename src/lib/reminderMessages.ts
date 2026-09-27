type Translations = readonly [string, string, string, string, string, string];
export const REMINDER_MESSAGES = {
  'Follow-up reminders': ['Rappels de suivi', 'Recordatorios de seguimiento', 'Lembretes de acompanhamento', '随访提醒', 'フォローアップのリマインダー', 'Promemoria di follow-up'],
  'Acknowledging or snoozing changes this reminder only. It does not complete the task or change its due date.': [
    'Accuser réception ou reporter modifie uniquement ce rappel. La tâche reste ouverte et sa date d’échéance ne change pas.',
    'Confirmar o posponer solo cambia este recordatorio. No completa la tarea ni cambia su fecha de vencimiento.',
    'Confirmar ou adiar altera apenas este lembrete. Não conclui a tarefa nem muda o prazo.',
    '确认或稍后提醒仅影响此提醒，不会完成任务或更改截止日期。',
    '確認またはスヌーズはこの通知だけに適用されます。タスクの完了や期限の変更は行いません。',
    'Confermare o posticipare modifica solo questo promemoria. Non completa l’attività e non cambia la scadenza.',
  ],
  'Reminders could not be refreshed or saved. Check again; do not assume the queue is empty.': [
    'Impossible d’actualiser ou d’enregistrer les rappels. Réessayez ; ne supposez pas que la liste est vide.',
    'No se pudieron actualizar o guardar los recordatorios. Comprueba de nuevo; no asumas que la lista está vacía.',
    'Não foi possível atualizar ou salvar os lembretes. Confira novamente; não presuma que a lista está vazia.',
    '无法刷新或保存提醒。请重试，不要认为队列为空。',
    'リマインダーを更新または保存できませんでした。再確認してください。空の一覧とは限りません。',
    'Impossibile aggiornare o salvare i promemoria. Riprova; non presumere che l’elenco sia vuoto.',
  ],
  '{count} reminders need attention.': ['{count} rappels à examiner.', '{count} recordatorios requieren atención.', '{count} lembretes precisam de atenção.', '{count} 条提醒需要处理。', '{count} 件のリマインダーを確認してください。', '{count} promemoria richiedono attenzione.'],
  'Acknowledge for today': ['Vu pour aujourd’hui', 'Visto por hoy', 'Visto por hoje', '今日已查看', '本日は確認済みにする', 'Conferma lettura per oggi'],
  'Snooze until tomorrow': ['Reporter le rappel à demain', 'Posponer hasta mañana', 'Adiar até amanhã', '明天再提醒', '明日までスヌーズ', 'Posticipa a domani'],
  'Acknowledged': ['Vu', 'Visto', 'Visto', '已查看', '確認済み', 'Lettura confermata'],
  'Snoozed': ['Rappel reporté', 'Pospuesto', 'Adiado', '已推迟提醒', 'スヌーズ済み', 'Posticipato'],
  'A similar commitment is already listed. Check whether this is separate work; nothing has been merged or deselected.': [
    'Un engagement similaire figure déjà dans la liste. Vérifiez s’il s’agit d’un travail distinct ; rien n’a été fusionné ni désélectionné.',
    'Ya hay un compromiso similar en la lista. Comprueba si es un trabajo distinto; no se ha combinado ni deseleccionado nada.',
    'Já existe um compromisso semelhante na lista. Verifique se é um trabalho diferente; nada foi mesclado ou desmarcado.',
    '列表中已有类似事项。请确认是否为不同任务；未合并或取消选择任何内容。',
    '似た対応事項がすでにあります。別の作業か確認してください。統合や選択解除はしていません。',
    'Un impegno simile è già elencato. Verifica se è un’attività distinta; nulla è stato unito o deselezionato.',
  ],
} satisfies Record<string, Translations>;
