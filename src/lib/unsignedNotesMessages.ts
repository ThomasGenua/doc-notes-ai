// Dashboard reminder for notes left unsigned more than a day.
// Order: French, Spanish, Brazilian Portuguese, Simplified Chinese, Japanese, Italian.
// Implementation drafts, not native-speaker clinical sign-off.
export const UNSIGNED_NOTES_MESSAGES = {
  'Unsigned notes': ['Notes non signées', 'Notas sin firmar', 'Notas não assinadas', '未签署的记录', '未署名のノート', 'Note non firmate'],
  'Notes unsigned for more than a day': ['Notes non signées depuis plus d’un jour', 'Notas sin firmar desde hace más de un día', 'Notas não assinadas há mais de um dia', '超过一天未签署的记录', '1日以上未署名のノート', 'Note non firmate da più di un giorno'],
  'Unsigned notes could not be checked.': ['Impossible de vérifier les notes non signées.', 'No se pudieron revisar las notas sin firmar.', 'Não foi possível verificar as notas não assinadas.', '无法检查未签署的记录。', '未署名のノートを確認できませんでした。', 'Impossibile controllare le note non firmate.'],
  '{count} days unsigned': ['Non signée depuis {count} jours', 'Sin firmar desde hace {count} días', 'Não assinada há {count} dias', '已 {count} 天未签署', '{count}日間未署名', 'Non firmata da {count} giorni'],
  '{count} hours unsigned': ['Non signée depuis {count} heures', 'Sin firmar desde hace {count} horas', 'Não assinada há {count} horas', '已 {count} 小时未签署', '{count}時間未署名', 'Non firmata da {count} ore'],
  'Showing the oldest {count}.': ['Affichage des {count} plus anciennes.', 'Se muestran las {count} más antiguas.', 'Mostrando as {count} mais antigas.', '显示最早的 {count} 条。', '古い順に{count}件を表示しています。', 'Vengono mostrate le {count} più vecchie.'],
} as const;
