// The patient's insurance and coverage screen (PatientInsuranceView).
// Static interface copy only — never patient records, model output or form values.
// Order: French, Spanish, Brazilian Portuguese, Simplified Chinese, Japanese, Italian.
// Implementation drafts, not native-speaker clinical sign-off; see docs/multilingual-interface.md.
type Row = readonly [string, string, string, string, string, string];
export const INSURANCE_MESSAGES = {
  // --- Coverage list on the patient's chart --------------------------------
  'Insurance Information': ['Renseignements d’assurance', 'Información del seguro', 'Informações do seguro', '保险信息', '保険情報', 'Informazioni assicurative'],
  'Add Insurance': ['Ajouter une assurance', 'Añadir seguro', 'Adicionar seguro', '添加保险', '保険を追加', 'Aggiungi assicurazione'],
  'No Insurance on File': ['Aucune assurance au dossier', 'No hay seguro registrado', 'Nenhum seguro cadastrado', '暂无保险记录', '登録された保険はありません', 'Nessuna assicurazione registrata'],
  'Add patient insurance information for billing': ['Ajoutez les renseignements d’assurance du patient pour la facturation', 'Añade la información del seguro del paciente para la facturación', 'Adicione as informações do seguro do paciente para o faturamento', '添加患者的保险信息以便计费', '請求用に患者の保険情報を追加してください', 'Aggiungi le informazioni assicurative del paziente per la fatturazione'],
  // Also the primary-record badge in PatientMergeDialog: worded to fit both a plan and a record.
  'Primary': ['Principal', 'Principal', 'Principal', '主要', 'メイン', 'Principale'],
  'Member ID': ['Numéro de membre', 'Número de afiliado', 'Número da carteirinha', '会员编号', '被保険者番号', 'Codice assicurato'],
  'Group #': ['N° de groupe', 'N.º de grupo', 'Nº do grupo', '团体号', 'グループ番号', 'N. gruppo'],
  'Copay': ['Quote-part', 'Copago', 'Coparticipação', '共付额', '自己負担額', 'Compartecipazione'],
  'Deductible': ['Franchise', 'Deducible', 'Franquia', '免赔额', '免責額', 'Franchigia'],
  'Subscriber': ['Titulaire', 'Titular', 'Titular', '投保人', '契約者', 'Titolare'],
  'Effective Date': ['Date d’entrée en vigueur', 'Fecha de inicio de vigencia', 'Data de início da vigência', '生效日期', '適用開始日', 'Data di decorrenza'],
  // The subscriber's name with their relationship, as stored (lowercase) on the card.
  '{name} ({relationship})': ['{name} ({relationship})', '{name} ({relationship})', '{name} ({relationship})', '{name}（{relationship}）', '{name}（{relationship}）', '{name} ({relationship})'],
  'spouse': ['conjoint', 'cónyuge', 'cônjuge', '配偶', '配偶者', 'coniuge'],
  'child': ['enfant', 'hijo/a', 'filho(a)', '子女', '子', 'figlio/a'],
  'other': ['autre', 'otro', 'outro', '其他', 'その他', 'altro'],

  // --- Add / edit dialog ---------------------------------------------------
  'Edit Insurance': ['Modifier l’assurance', 'Editar seguro', 'Editar seguro', '编辑保险', '保険を編集', 'Modifica assicurazione'],
  'Update Insurance': ['Mettre à jour l’assurance', 'Actualizar seguro', 'Atualizar seguro', '更新保险', '保険を更新', 'Aggiorna assicurazione'],
  'Payer Name *': ['Nom de l’assureur *', 'Nombre de la aseguradora *', 'Nome da operadora *', '支付方名称 *', '保険者名 *', 'Nome dell’assicuratore *'],
  // Example values in placeholders: a payer's proper name and ID formats, not translated.
  'Blue Cross Blue Shield': ['Blue Cross Blue Shield', 'Blue Cross Blue Shield', 'Blue Cross Blue Shield', 'Blue Cross Blue Shield', 'Blue Cross Blue Shield', 'Blue Cross Blue Shield'],
  'XYZ123456789': ['XYZ123456789', 'XYZ123456789', 'XYZ123456789', 'XYZ123456789', 'XYZ123456789', 'XYZ123456789'],
  'GRP001': ['GRP001', 'GRP001', 'GRP001', 'GRP001', 'GRP001', 'GRP001'],
  'Plan Type': ['Type de régime', 'Tipo de plan', 'Tipo de plano', '计划类型', 'プラン種別', 'Tipo di piano'],
  'Member ID *': ['Numéro de membre *', 'Número de afiliado *', 'Número da carteirinha *', '会员编号 *', '被保険者番号 *', 'Codice assicurato *'],
  'Group Number': ['Numéro de groupe', 'Número de grupo', 'Número do grupo', '团体编号', 'グループ番号', 'Numero di gruppo'],
  'Payer ID': ['Identifiant de l’assureur', 'ID de la aseguradora', 'ID da operadora', '支付方 ID', '保険者番号', 'ID dell’assicuratore'],
  'Electronic payer ID': ['Identifiant électronique de l’assureur', 'ID electrónico de la aseguradora', 'ID eletrônico da operadora', '支付方电子 ID', '電子保険者ID', 'ID elettronico dell’assicuratore'],
  'Insurance Phone': ['Téléphone de l’assureur', 'Teléfono de la aseguradora', 'Telefone da operadora', '保险公司电话', '保険者の電話番号', 'Telefono dell’assicuratore'],
  'Subscriber Information': ['Renseignements sur le titulaire', 'Información del titular', 'Informações do titular', '投保人信息', '契約者情報', 'Informazioni sul titolare'],
  'Subscriber Name': ['Nom du titulaire', 'Nombre del titular', 'Nome do titular', '投保人姓名', '契約者名', 'Nome del titolare'],
  'Policy holder name': ['Nom du titulaire du contrat', 'Nombre del titular de la póliza', 'Nome do titular do plano', '保单持有人姓名', '契約者の氏名', 'Nome del titolare della polizza'],
  'Relationship to Patient': ['Lien avec le patient', 'Parentesco con el paciente', 'Parentesco com o paciente', '与患者的关系', '患者との続柄', 'Rapporto con il paziente'],
  'Self': ['Le patient lui-même', 'El propio paciente', 'O próprio paciente', '本人', '本人', 'Il paziente stesso'],
  'Spouse': ['Conjoint', 'Cónyuge', 'Cônjuge', '配偶', '配偶者', 'Coniuge'],
  'Child': ['Enfant', 'Hijo/a', 'Filho(a)', '子女', '子', 'Figlio/a'],
  'Subscriber DOB': ['Date de naissance du titulaire', 'Fecha de nacimiento del titular', 'Data de nascimento do titular', '投保人出生日期', '契約者の生年月日', 'Data di nascita del titolare'],
  'Coverage Details': ['Détails de la couverture', 'Detalles de la cobertura', 'Detalhes da cobertura', '保障详情', '保障内容', 'Dettagli della copertura'],
  'Termination Date': ['Date de fin de couverture', 'Fecha de fin de vigencia', 'Data de término da vigência', '终止日期', '適用終了日', 'Data di cessazione'],
  'Copay Amount ($)': ['Montant de la quote-part ($)', 'Importe del copago ($)', 'Valor da coparticipação ($)', '共付额（$）', '自己負担額（$）', 'Importo della compartecipazione ($)'],
  'Deductible Amount ($)': ['Montant de la franchise ($)', 'Importe del deducible ($)', 'Valor da franquia ($)', '免赔额（$）', '免責額（$）', 'Importo della franchigia ($)'],
  'Additional notes about this insurance...': ['Notes supplémentaires sur cette assurance…', 'Notas adicionales sobre este seguro…', 'Observações adicionais sobre este seguro…', '关于此保险的补充说明…', 'この保険に関する補足メモ…', 'Note aggiuntive su questa assicurazione…'],
  'Set as Primary Insurance': ['Définir comme assurance principale', 'Establecer como seguro principal', 'Definir como seguro principal', '设为主保险', '主保険に設定', 'Imposta come assicurazione principale'],

  // --- Toasts ----------------------------------------------------------------
  'Failed to load insurance information': ['Impossible de charger les renseignements d’assurance', 'No se pudo cargar la información del seguro', 'Não foi possível carregar as informações do seguro', '无法加载保险信息', '保険情報を読み込めませんでした', 'Impossibile caricare le informazioni assicurative'],
  'Payer name and Member ID are required': ['Le nom de l’assureur et le numéro de membre sont obligatoires', 'El nombre de la aseguradora y el número de afiliado son obligatorios', 'O nome da operadora e o número da carteirinha são obrigatórios', '支付方名称和会员编号为必填项', '保険者名と被保険者番号は必須です', 'Il nome dell’assicuratore e il codice assicurato sono obbligatori'],
  'Failed to update primary insurance': ['Impossible de mettre à jour l’assurance principale', 'No se pudo actualizar el seguro principal', 'Não foi possível atualizar o seguro principal', '无法更新主保险', '主保険を更新できませんでした', 'Impossibile aggiornare l’assicurazione principale'],
  'Failed to update insurance': ['Impossible de mettre à jour l’assurance', 'No se pudo actualizar el seguro', 'Não foi possível atualizar o seguro', '无法更新保险', '保険を更新できませんでした', 'Impossibile aggiornare l’assicurazione'],
  'Insurance Updated': ['Assurance mise à jour', 'Seguro actualizado', 'Seguro atualizado', '保险已更新', '保険を更新しました', 'Assicurazione aggiornata'],
  'Insurance information has been saved': ['Les renseignements d’assurance ont été enregistrés', 'Se guardó la información del seguro', 'As informações do seguro foram salvas', '保险信息已保存', '保険情報を保存しました', 'Le informazioni assicurative sono state salvate'],
  'Failed to add insurance': ['Impossible d’ajouter l’assurance', 'No se pudo añadir el seguro', 'Não foi possível adicionar o seguro', '无法添加保险', '保険を追加できませんでした', 'Impossibile aggiungere l’assicurazione'],
  'Insurance Added': ['Assurance ajoutée', 'Seguro añadido', 'Seguro adicionado', '保险已添加', '保険を追加しました', 'Assicurazione aggiunta'],
  'New insurance has been added': ['La nouvelle assurance a été ajoutée', 'Se añadió el nuevo seguro', 'O novo seguro foi adicionado', '已添加新保险', '新しい保険を追加しました', 'La nuova assicurazione è stata aggiunta'],
  'Failed to delete insurance': ['Impossible de supprimer l’assurance', 'No se pudo eliminar el seguro', 'Não foi possível excluir o seguro', '无法删除保险', '保険を削除できませんでした', 'Impossibile eliminare l’assicurazione'],
  'Insurance Deleted': ['Assurance supprimée', 'Seguro eliminado', 'Seguro excluído', '保险已删除', '保険を削除しました', 'Assicurazione eliminata'],
  'Insurance has been removed': ['L’assurance a été supprimée', 'Se eliminó el seguro', 'O seguro foi removido', '已移除该保险', '保険情報を削除しました', 'L’assicurazione è stata rimossa'],
} satisfies Record<string, Row>;
