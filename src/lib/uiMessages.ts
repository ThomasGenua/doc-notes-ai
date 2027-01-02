import { CLINIC_CENTRE_MESSAGES } from './clinicCentreMessages';
import { OHIP_MESSAGES } from './ohipMessages';
import { US_PRACTICE_MESSAGES } from './usPracticeMessages';
import type { Language } from './uiLanguage';
import {EVERYDAY_WORKFLOW_MESSAGES} from './everydayWorkflowMessages';
import {BEDSIDE_VISIT_MESSAGES} from './bedsideVisitMessages';
import { CLINICAL_WORKFLOW_SAFETY_MESSAGES } from './clinicalWorkflowSafetyMessages';
import { APPOINTMENT_IMPORT_MESSAGES } from './appointmentImportMessages';
import { CONNECTED_WORKFLOW_MESSAGES } from './connectedWorkflowMessages';
import { CONTINUITY_MESSAGES } from './continuityMessages';
import { CLINIC_ACTION_MESSAGES } from './clinicActionMessages';
import { REMINDER_MESSAGES } from './reminderMessages';
import { RECORDING_MESSAGES } from './recordingMessages';
import { WORKFLOW_MESSAGES } from './workflowMessages';
import { AUTH_MESSAGES } from './authMessages';
import { CLINICAL_MESSAGES } from './clinicalMessages';
import { CONTINUATION_MESSAGES } from './continuationMessages';
import { REVIEW_MESSAGES } from './reviewMessages';
import { EMR_MESSAGES } from './emrMessages';
import { SETTINGS_MESSAGES } from './settingsMessages';
import { CLINIC_DAY_MESSAGES } from './clinicDayMessages';
import { COMMITMENT_MESSAGES } from './commitmentMessages';
import { VISIT_PACKET_MESSAGES } from './visitPacketMessages';
import { REVIEW_EFFORT_MESSAGES } from './reviewEffortMessages';
import { INSURANCE_MESSAGES } from './insuranceMessages';
import { FOLLOW_UP_DIALOG_MESSAGES } from './followUpDialogMessages';
import { PATIENT_RECORD_MESSAGES } from './patientRecordMessages';
import { ACCOUNT_SECURITY_MESSAGES } from './accountSecurityMessages';
import { AI_ASSIST_MESSAGES } from './aiAssistMessages';
import { REGIMEN_MESSAGES } from './regimenMessages';
import { REFILL_MESSAGES } from './refillMessages';
import { SCRIBE_PRODUCTIVITY_MESSAGES } from './scribeProductivityMessages';
import { SCRIBE_SHELL_MESSAGES } from './scribeShellMessages';
import { DAY_FIXES_MESSAGES } from './dayFixesMessages';
import { PROBLEM_REPORT_MESSAGES } from './problemReportMessages';
import { REFERRAL_LETTER_MESSAGES } from './referralLetterMessages';
import { WORK_NOTE_MESSAGES } from './workNoteMessages';
import { FIRST_RUN_MESSAGES } from './firstRunMessages';
import { CHART_WORKFLOW_MESSAGES } from './chartWorkflowMessages';
import { DOCUMENT_WORKFLOW_MESSAGES } from './documentWorkflowMessages';
import { DOCUMENT_TEXT_MESSAGES } from './documentTextMessages';
import { DOCUMENTATION_PREFERENCE_MESSAGES } from './documentationPreferenceMessages';
import { AUDIO_REVIEW_MESSAGES } from './audioReviewMessages';
import { CLINIC_PRODUCTIVITY_MESSAGES } from './clinicProductivityMessages';
import { DOCUMENT_DELIVERY_MESSAGES } from './documentDeliveryMessages';
import { DAILY_CLINIC_MESSAGES } from './dailyClinicMessages';
import { CLINIC_CONTINUITY_MESSAGES } from './clinicContinuityMessages';
import { CLINICAL_COMPLETION_MESSAGES } from './clinicalCompletionMessages';
import { PRACTICE_WORK_MESSAGES } from './practiceWorkMessages';
import { DECISION_CONSULT_MESSAGES } from './decisionConsultMessages';
import { VISIT_FINISH_MESSAGES } from './visitFinishMessages';
import { WORKBENCH_MESSAGES } from './workbenchMessages';
import { ENCOUNTER_DESK_MESSAGES } from './encounterDeskMessages';
import { CLINIC_SETUP_MESSAGES } from './clinicSetupMessages';
import { CAPTURE_REVIEW_MESSAGES } from './captureReviewMessages';
import { PRESCRIPTION_DRAFT_MESSAGES } from './prescriptionDraftMessages';
import { VIRTUAL_VISIT_MESSAGES } from './virtualVisitMessages';
import { PLAN_MESSAGES } from './planMessages';
import { CLINIC_PLAN_MESSAGES } from './clinicPlanMessages';
import { PORTAL_SCREENING_MESSAGES } from './portalScreeningMessages';
import { OFFICE_STAFF_MESSAGES } from './officeStaffMessages';
import { EMR_HELPER_MESSAGES } from './emrHelperMessages';
import { VISIT_DOCUMENT_MESSAGES } from './visitDocumentMessages';
import { DESKTOP_RELIABILITY_MESSAGES } from './desktopReliabilityMessages';
import {CONNECTED_VISIT_MESSAGES} from './connectedVisitMessages';
import {CLINICAL_ACTION_PACKAGE_MESSAGES} from './clinicalActionPackageMessages';
import {RESEARCH_LIBRARY_MESSAGES} from './researchLibraryMessages';
import { CLINICAL_EXCHANGE_MESSAGES } from './clinicalExchangeMessages';
import { CLINIC_PROGRAM_MESSAGES } from './clinicProgramMessages';
import { APPRAISAL_REVIEW_MESSAGES } from './appraisalReviewMessages';
import { MEDICATION_DIRECTION_MESSAGES } from './medicationDirectionMessages';
import { RESULT_CHECK_MESSAGES } from './resultCheckMessages';
import { CLINICAL_REVIEW_MESSAGES } from './clinicalReviewMessages';
import { FOLLOW_UP_INTELLIGENCE_MESSAGES } from './followUpIntelligenceMessages';
import { CLINIC_FOLLOWUP_MESSAGES } from './clinicFollowupReviewMessages';
import { WORKSPACE_REGION_MESSAGES } from './workspaceRegionMessages';
import {RESEARCH_HUB_MESSAGES} from './researchHubMessages';
import {CONSULTATION_TOOL_MESSAGES} from './consultationToolMessages';
import {CLINIC_FOLLOWTHROUGH_MESSAGES} from './clinicFollowthroughMessages';
import {VISIT_FOLLOWUP_MESSAGES} from './visitFollowupMessages';
import {SHORT_NOTICE_MESSAGES} from './shortNoticeMessages';
import {MANUAL_LAB_MESSAGES} from './manualLabMessages';
import {VISIT_CONTINUITY_MESSAGES} from './visitContinuityMessages';
import {CLINIC_WORKFLOW_MESSAGES} from './clinicWorkflowMessages';
import {CLINIC_TOOLS_MESSAGES} from './clinicToolsMessages';
import {RESEARCH_CANADIAN_MESSAGES} from './researchCanadianMessages';
import {ASK_GUIDANCE_MESSAGES} from './askGuidanceMessages';
import { RECOVERY_MESSAGES } from './recoveryMessages';
import { CLINIC_READINESS_MESSAGES } from './clinicReadinessMessages';
import { ANNUAL_EXAM_MESSAGES } from './annualExamMessages';
import { ECONSULT_MESSAGES } from './econsultMessages';
import { GROUP_VISIT_MESSAGES } from './groupVisitMessages';
import { NOTE_SPEED_MESSAGES } from './noteSpeedMessages';
import { UNSIGNED_NOTES_MESSAGES } from './unsignedNotesMessages';
import { VISIT_TEMPLATE_MESSAGES } from './visitTemplateMessages';
import { INTAKE_NOTE_MESSAGES } from './intakeNoteMessages';
import { PRE_CHART_MESSAGES } from './preChartMessages';
import { BILLING_PRIVACY_MESSAGES } from './billingPrivacyMessages';
import { PRODUCT_CLARITY_MESSAGES } from './productClarityMessages';
import { ORDER_REQUISITION_MESSAGES } from './orderRequisitionMessages';
import { VISIT_WORKFLOW_MESSAGES } from './visitWorkflowMessages';
import { CLINIC_OPERATIONS_MESSAGES } from './clinicOperationsMessages';
import { CLINIC_DELIVERY_MESSAGES } from './clinicDeliveryMessages';
import { CLINICAL_INTELLIGENCE_MESSAGES } from './clinicalIntelligenceMessages';
import { FOLLOW_THROUGH_MESSAGES } from './followThroughMessages';
import { PILOT_REVIEW_MESSAGES } from './pilotReviewMessages';
import { CLINIC_REVIEW_MESSAGES } from './clinicReviewMessages';
import { HEIDI_OPENEVIDENCE_MESSAGES } from './heidiOpenevidenceMessages';

// Static interface copy only. Never translate patient records, transcript turns,
// model output, or form values here. Order: French, Spanish, Brazilian Portuguese,
// Simplified Chinese, Japanese, Italian. Tuple typing prevents missing locales.
type Translations = readonly [string, string, string, string, string, string];
export const UI_MESSAGES = {
  ...EVERYDAY_WORKFLOW_MESSAGES,
  ...US_PRACTICE_MESSAGES,
  ...OHIP_MESSAGES,
  ...BEDSIDE_VISIT_MESSAGES,
  ...CLINICAL_WORKFLOW_SAFETY_MESSAGES,
  ...APPOINTMENT_IMPORT_MESSAGES,
  ...CLINIC_READINESS_MESSAGES,
  ...ANNUAL_EXAM_MESSAGES,
  ...ECONSULT_MESSAGES,
  ...GROUP_VISIT_MESSAGES,
  ...NOTE_SPEED_MESSAGES,
  ...UNSIGNED_NOTES_MESSAGES,
  ...VISIT_TEMPLATE_MESSAGES,
  ...INTAKE_NOTE_MESSAGES,
  ...PRE_CHART_MESSAGES,
  ...BILLING_PRIVACY_MESSAGES,
  ...PRODUCT_CLARITY_MESSAGES,
  ...ORDER_REQUISITION_MESSAGES,
  ...VISIT_WORKFLOW_MESSAGES,
  ...HEIDI_OPENEVIDENCE_MESSAGES,
  ...PILOT_REVIEW_MESSAGES,
  ...FOLLOW_THROUGH_MESSAGES,
  ...CLINIC_DELIVERY_MESSAGES,
  ...FOLLOW_UP_INTELLIGENCE_MESSAGES,
  ...CLINICAL_REVIEW_MESSAGES,
  ...RESULT_CHECK_MESSAGES,
  ...APPRAISAL_REVIEW_MESSAGES,
  ...MEDICATION_DIRECTION_MESSAGES,
  ...CLINIC_CENTRE_MESSAGES,
  ...CLINIC_FOLLOWUP_MESSAGES,
  ...CLINICAL_INTELLIGENCE_MESSAGES,
  ...CLINIC_REVIEW_MESSAGES,
  // Standard identifiers retain their spelling in every interface language.
  'PMID': ['PMID', 'PMID', 'PMID', 'PMID', 'PMID', 'PMID'],
  'SHA-256': ['SHA-256', 'SHA-256', 'SHA-256', 'SHA-256', 'SHA-256', 'SHA-256'],
  'These medication questions are sent in English. Review the wording before assigning.': [
    'Ces questions sur les médicaments sont envoyées en anglais. Vérifiez leur formulation avant de les attribuer.',
    'Estas preguntas sobre medicamentos se envían en inglés. Revise la redacción antes de asignarlas.',
    'Estas perguntas sobre medicamentos são enviadas em inglês. Revise o texto antes de atribuí-las.',
    '这些用药问题将以英语发送。分配前请核对措辞。',
    'これらの服薬に関する質問は英語で送信されます。割り当てる前に文面を確認してください。',
    'Queste domande sui farmaci vengono inviate in inglese. Controlla il testo prima di assegnarle.',
  ],
  'Consultations': ['Consultations', 'Consultas', 'Consultas', '诊疗', '診察', 'Consultazioni'],
  'Open note for {patient}': ['Ouvrir la note de {patient}', 'Abrir la nota de {patient}', 'Abrir a nota de {patient}', '打开 {patient} 的病历', '{patient} の診療記録を開く', 'Apri la nota di {patient}'],
  'Clinical AI treatment suggestions are disabled for this deployment. You can still edit and review your note.': [
    'Les suggestions de traitement par IA clinique sont désactivées pour cette installation. Vous pouvez toujours modifier et réviser votre note.',
    'Las sugerencias de tratamiento de la IA clínica están desactivadas en esta instalación. Puede seguir editando y revisando su nota.',
    'As sugestões de tratamento da IA clínica estão desativadas nesta instalação. Você ainda pode editar e revisar sua nota.',
    '此部署已禁用临床 AI 治疗建议。您仍可编辑和审核病历。',
    'この環境では臨床 AI による治療提案は無効です。診療記録の編集と確認は引き続き行えます。',
    'I suggerimenti terapeutici dell’IA clinica sono disattivati in questa installazione. Puoi comunque modificare e rivedere la nota.',
  ],
  'Clinical AI availability has not been confirmed. Treatment suggestions are unavailable.': [
    'La disponibilité de l’IA clinique n’a pas été confirmée. Les suggestions de traitement ne sont pas disponibles.',
    'No se ha confirmado la disponibilidad de la IA clínica. Las sugerencias de tratamiento no están disponibles.',
    'A disponibilidade da IA clínica não foi confirmada. As sugestões de tratamento estão indisponíveis.',
    '尚未确认临床 AI 是否可用。治疗建议暂不可用。',
    '臨床 AI の利用可否が確認されていません。治療提案は利用できません。',
    'La disponibilità dell’IA clinica non è stata confermata. I suggerimenti terapeutici non sono disponibili.',
  ],
  'Add a reviewed Assessment section to the note before requesting treatment suggestions. A chief complaint alone is not a diagnosis.': [
    'Ajoutez une section Évaluation révisée à la note avant de demander des suggestions de traitement. Le motif de consultation seul ne constitue pas un diagnostic.',
    'Añada una sección de Evaluación revisada a la nota antes de solicitar sugerencias de tratamiento. El motivo de consulta por sí solo no es un diagnóstico.',
    'Adicione uma seção de Avaliação revisada à nota antes de solicitar sugestões de tratamento. A queixa principal, por si só, não é um diagnóstico.',
    '请求治疗建议前，请在病历中添加经审核的评估部分。仅有主诉并不构成诊断。',
    '治療提案を求める前に、確認済みの評価欄を診療記録に追加してください。主訴だけでは診断にはなりません。',
    'Aggiungi alla nota una sezione Valutazione revisionata prima di richiedere suggerimenti terapeutici. Il solo motivo della visita non costituisce una diagnosi.',
  ],
  'Treatment suggestions could not be generated. Check that clinical AI and patient consent are enabled, then retry. Your note has not changed.': [
    'Impossible de générer les suggestions de traitement. Vérifiez que l’IA clinique est activée et que le consentement du patient est enregistré, puis réessayez. Votre note n’a pas été modifiée.',
    'No se pudieron generar las sugerencias de tratamiento. Compruebe que la IA clínica esté activada y que el consentimiento del paciente esté registrado, e inténtelo de nuevo. Su nota no ha cambiado.',
    'Não foi possível gerar as sugestões de tratamento. Verifique se a IA clínica está ativada e se o consentimento do paciente está registrado e tente novamente. Sua nota não foi alterada.',
    '无法生成治疗建议。请确认已启用临床 AI 并记录患者同意，然后重试。病历未发生更改。',
    '治療提案を生成できませんでした。臨床 AI が有効で、患者の同意が記録されていることを確認し、再試行してください。診療記録は変更されていません。',
    'Impossibile generare i suggerimenti terapeutici. Verifica che l’IA clinica sia attiva e che il consenso del paziente sia registrato, quindi riprova. La nota non è stata modificata.',
  ],
  ...CONNECTED_VISIT_MESSAGES,
  ...CLINICAL_ACTION_PACKAGE_MESSAGES,
  ...RESEARCH_LIBRARY_MESSAGES,
  ...RESEARCH_HUB_MESSAGES,
  ...CLINICAL_EXCHANGE_MESSAGES,
  ...CLINIC_OPERATIONS_MESSAGES,
  ...CLINIC_PROGRAM_MESSAGES,
  ...WORKSPACE_REGION_MESSAGES,
  ...CONSULTATION_TOOL_MESSAGES,
  ...CLINIC_FOLLOWTHROUGH_MESSAGES,
  ...VISIT_FOLLOWUP_MESSAGES,
  ...SHORT_NOTICE_MESSAGES,
  ...MANUAL_LAB_MESSAGES,
  ...VISIT_CONTINUITY_MESSAGES,
  ...CLINIC_WORKFLOW_MESSAGES,
  ...CLINIC_TOOLS_MESSAGES,
  ...RESEARCH_CANADIAN_MESSAGES,
  ...ASK_GUIDANCE_MESSAGES,
  ...RECOVERY_MESSAGES,
  ...ENCOUNTER_DESK_MESSAGES,
  ...CLINIC_SETUP_MESSAGES,
  ...CAPTURE_REVIEW_MESSAGES,
  ...PRESCRIPTION_DRAFT_MESSAGES,
  ...VIRTUAL_VISIT_MESSAGES,
  ...PLAN_MESSAGES,
  ...CLINIC_PLAN_MESSAGES,
  ...PORTAL_SCREENING_MESSAGES,
  ...OFFICE_STAFF_MESSAGES,
  ...EMR_HELPER_MESSAGES,
  ...VISIT_DOCUMENT_MESSAGES,
  ...DESKTOP_RELIABILITY_MESSAGES,
  ...WORKBENCH_MESSAGES,
  ...VISIT_FINISH_MESSAGES,
  ...DECISION_CONSULT_MESSAGES,
  ...PRACTICE_WORK_MESSAGES,
  ...CLINICAL_COMPLETION_MESSAGES,
  ...DOCUMENT_DELIVERY_MESSAGES,
  ...DAILY_CLINIC_MESSAGES,
  ...CLINIC_CONTINUITY_MESSAGES,
  ...CONTINUITY_MESSAGES,
  ...CLINIC_ACTION_MESSAGES,
  ...CONNECTED_WORKFLOW_MESSAGES,
  ...REMINDER_MESSAGES,
  ...RECORDING_MESSAGES,
  ...WORKFLOW_MESSAGES,
  ...AUTH_MESSAGES,
  ...CLINICAL_MESSAGES,
  ...CONTINUATION_MESSAGES,
  ...REVIEW_MESSAGES,
  ...EMR_MESSAGES,
  ...SETTINGS_MESSAGES,
  ...CLINIC_DAY_MESSAGES,
  ...COMMITMENT_MESSAGES,
  ...VISIT_PACKET_MESSAGES,
  ...REVIEW_EFFORT_MESSAGES,
  ...INSURANCE_MESSAGES,
  ...FOLLOW_UP_DIALOG_MESSAGES,
  ...PATIENT_RECORD_MESSAGES,
  ...ACCOUNT_SECURITY_MESSAGES,
  ...AI_ASSIST_MESSAGES,
  ...REGIMEN_MESSAGES,
  ...REFILL_MESSAGES,
  ...SCRIBE_PRODUCTIVITY_MESSAGES,
  ...SCRIBE_SHELL_MESSAGES,
  ...DAY_FIXES_MESSAGES,
  ...PROBLEM_REPORT_MESSAGES,
  ...REFERRAL_LETTER_MESSAGES,
  ...WORK_NOTE_MESSAGES,
  ...FIRST_RUN_MESSAGES,
  ...CHART_WORKFLOW_MESSAGES,
  ...DOCUMENT_WORKFLOW_MESSAGES,
  ...DOCUMENT_TEXT_MESSAGES,
  ...DOCUMENTATION_PREFERENCE_MESSAGES,
  ...AUDIO_REVIEW_MESSAGES,
  ...CLINIC_PRODUCTIVITY_MESSAGES,
  'Interface language': ['Langue de l’interface', 'Idioma de la interfaz', 'Idioma da interface', '界面语言', '表示言語', 'Lingua dell’interfaccia'],
  'Dashboard': ['Tableau de bord', 'Panel', 'Painel', '概览', 'ダッシュボード', 'Panoramica'],
  'Appointments': ['Rendez-vous', 'Citas', 'Agendamentos', '预约', '予約', 'Appuntamenti'],
  'Daily Schedule': ['Programme du jour', 'Agenda del día', 'Agenda do dia', '当日日程', '当日の予定', 'Agenda del giorno'],
  'Voice Notes': ['Notes vocales', 'Notas de voz', 'Notas de voz', '语音病历', '音声記録', 'Note vocali'],
  'Patient Notes': ['Notes des patients', 'Notas de pacientes', 'Notas dos pacientes', '患者病历', '患者の記録', 'Note dei pazienti'],
  'End of Day': ['Fin de journée', 'Cierre del día', 'Fechamento do dia', '日终检查', '一日の終了', 'Fine giornata'],
  'Patients': ['Patients', 'Pacientes', 'Pacientes', '患者', '患者一覧', 'Pazienti'],
  'Vitals': ['Signes vitaux', 'Signos vitales', 'Sinais vitais', '生命体征', 'バイタルサイン', 'Parametri vitali'],
  'Settings': ['Paramètres', 'Ajustes', 'Configurações', '设置', '設定', 'Impostazioni'],
  'Profile Settings': ['Paramètres du profil', 'Ajustes del perfil', 'Configurações do perfil', '个人资料设置', 'プロフィール設定', 'Impostazioni del profilo'],
  'Security': ['Sécurité', 'Seguridad', 'Segurança', '安全', 'セキュリティ', 'Sicurezza'],
  'New Note': ['Nouvelle note', 'Nueva nota', 'Nova nota', '新建病历', '新しい記録', 'Nuova nota'],
  'New Consultation': ['Nouvelle consultation', 'Nueva consulta', 'Nova consulta', '新建问诊', '新しい診察', 'Nuova visita'],
  'Main': ['Principal', 'Principal', 'Principal', '主要', 'メイン', 'Principale'],
  'Tools': ['Outils', 'Herramientas', 'Ferramentas', '工具', 'ツール', 'Strumenti'],
  'Sign out': ['Se déconnecter', 'Cerrar sesión', 'Sair', '退出登录', 'ログアウト', 'Esci'],
  'Open menu': ['Ouvrir le menu', 'Abrir menú', 'Abrir menu', '打开菜单', 'メニューを開く', 'Apri menu'],
  'Clinic menu': ['Menu du cabinet', 'Menú de la consulta', 'Menu da clínica', '诊所菜单', '診療所メニュー', 'Menu dello studio'],
  'Dashboard, notes, patients, settings, and the rest of the clinic.': ['Tableau de bord, notes, patients, paramètres et autres fonctions du cabinet.', 'Panel, notas, pacientes, ajustes y otras funciones de la consulta.', 'Painel, notas, pacientes, configurações e outras funções da clínica.', '概览、病历、患者、设置及其他诊所功能。', 'ダッシュボード、記録、患者、設定、その他の診療所機能。', 'Panoramica, note, pazienti, impostazioni e altre funzioni dello studio.'],
  'Toggle theme': ['Changer le thème', 'Cambiar tema', 'Alterar tema', '切换主题', 'テーマを切り替え', 'Cambia tema'],
  'Microphone': ['Microphone', 'Micrófono', 'Microfone', '麦克风', 'マイク', 'Microfono'],
  'System default microphone': ['Microphone par défaut du système', 'Micrófono predeterminado del sistema', 'Microfone padrão do sistema', '系统默认麦克风', 'システム既定のマイク', 'Microfono predefinito del sistema'],
  'Stop test': ['Arrêter le test', 'Detener prueba', 'Parar teste', '停止测试', 'テストを停止', 'Interrompi test'],
  'Test microphone': ['Tester le microphone', 'Probar micrófono', 'Testar microfone', '测试麦克风', 'マイクをテスト', 'Prova microfono'],
  'Microphone input level': ['Niveau du microphone', 'Nivel de entrada del micrófono', 'Nível de entrada do microfone', '麦克风输入音量', 'マイクの入力レベル', 'Livello di ingresso del microfono'],
  'The microphone saved for this workstation is no longer connected. The system default is selected instead — check it before recording.': ['Le microphone enregistré n’est plus connecté. Celui par défaut est sélectionné ; vérifiez-le avant d’enregistrer.', 'El micrófono guardado ya no está conectado. Se ha seleccionado el predeterminado; compruébalo antes de grabar.', 'O microfone salvo não está mais conectado. O padrão do sistema foi selecionado; confira antes de gravar.', '此工作站保存的麦克风已断开。现已选择系统默认麦克风，请在录音前检查。', '保存されたマイクが接続されていません。システム既定のマイクを選択したため、録音前に確認してください。', 'Il microfono salvato non è più collegato. È selezionato quello predefinito; controllalo prima di registrare.'],
  'No microphones are listed yet. Connect one, or run the test once to let the browser name the devices it has.': ['Aucun microphone n’est encore listé. Branchez-en un ou lancez un test pour que le navigateur identifie les appareils.', 'Aún no hay micrófonos en la lista. Conecta uno o ejecuta la prueba para que el navegador identifique los dispositivos.', 'Nenhum microfone listado. Conecte um ou execute o teste para o navegador identificar os dispositivos.', '尚未列出麦克风。请连接麦克风，或运行一次测试以便浏览器识别设备名称。', 'マイクがまだ一覧に表示されていません。接続するか、一度テストしてブラウザーに機器名の取得を許可してください。', 'Nessun microfono elencato. Collegane uno o esegui il test per consentire al browser di identificare i dispositivi.'],
  'No sound is reaching this microphone. Check it is not muted, and that the right one is selected.': ['Aucun son ne parvient au microphone. Vérifiez qu’il n’est pas coupé et que le bon appareil est sélectionné.', 'No llega sonido al micrófono. Comprueba que no esté silenciado y que sea el correcto.', 'Nenhum som chega ao microfone. Confira se não está silenciado e se o dispositivo correto foi selecionado.', '此麦克风未接收到声音。请检查是否静音，并确认已选择正确设备。', 'マイクに音が届いていません。ミュートされていないか、正しい機器かを確認してください。', 'Il microfono non riceve suono. Verifica che non sia disattivato e che sia selezionato quello corretto.'],
  'Speak normally — the bar should move.': ['Parlez normalement — la barre doit bouger.', 'Habla con normalidad: la barra debería moverse.', 'Fale normalmente: a barra deve se mover.', '请正常说话，音量条应随之变化。', '普段どおり話すとバーが動きます。', 'Parla normalmente: la barra dovrebbe muoversi.'],
  'This checks that audio reaches the browser. It is not a check of transcription accuracy.': ['Ce test vérifie que le son arrive au navigateur, pas la précision de la transcription.', 'Esto comprueba que el audio llega al navegador, no la precisión de la transcripción.', 'Isso verifica se o áudio chega ao navegador, não a precisão da transcrição.', '此测试仅检查浏览器是否收到音频，不检查转录准确度。', 'ブラウザーに音声が届くことを確認するテストです。文字起こしの精度を確認するものではありません。', 'Verifica che l’audio raggiunga il browser, non l’accuratezza della trascrizione.'],
  'Some screens remain in English. This changes interface text, not recordings, notes, region or timezone.': ['Certains écrans restent en anglais. Ce réglage change l’interface, pas les enregistrements, les notes, la région ou le fuseau horaire.', 'Algunas pantallas siguen en inglés. Esto cambia la interfaz, no las grabaciones, notas, región ni zona horaria.', 'Algumas telas continuam em inglês. Isso altera a interface, não as gravações, notas, região ou fuso horário.', '部分页面仍为英语。此设置只更改界面文字，不更改录音、病历、地区或时区。', '一部の画面は英語のままです。変更されるのは表示のみで、録音、記録、地域、タイムゾーンは変わりません。', 'Alcune schermate restano in inglese. Cambia solo l’interfaccia, non registrazioni, note, regione o fuso orario.'],
  'Return to workspace': ['Retour à l’espace de travail', 'Volver al espacio de trabajo', 'Voltar à área de trabalho', '返回工作区', 'ワークスペースに戻る', 'Torna all’area di lavoro'],
  'GPTDoc · Scribe setup': ['GPTDoc · Configuration du scribe', 'GPTDoc · Configuración del asistente de notas', 'GPTDoc · Configuração do assistente de notas', 'GPTDoc · 病历助手设置', 'GPTDoc · 記録アシスタントの設定', 'GPTDoc · Configurazione dell’assistente di note'],
  'Make the scribe yours': ['Personnalisez votre scribe', 'Personaliza tu asistente de notas', 'Personalize seu assistente de notas', '个性化您的病历助手', '記録アシスタントをカスタマイズ', 'Personalizza il tuo assistente di note'],
  'Set your identity and note style, then rehearse a visit. No sample patients will be added to your practice.': ['Configurez votre identité et le style des notes, puis simulez une visite. Aucun patient fictif ne sera ajouté à votre cabinet.', 'Configura tu identidad y estilo de notas, y practica una consulta. No se añadirán pacientes de ejemplo a tu consulta.', 'Configure sua identidade e o estilo das notas e pratique uma consulta. Nenhum paciente fictício será adicionado à clínica.', '设置您的身份和病历样式，然后练习一次就诊。不会向您的诊所添加示例患者。', '氏名と記録の形式を設定し、診察の流れを練習します。サンプル患者が診療所に追加されることはありません。', 'Imposta identità e stile delle note, poi prova una visita. Nessun paziente fittizio verrà aggiunto allo studio.'],
  'Your setup is already saved. Change your identity in Profile Settings, and templates or note style in the scribe settings.': ['Votre configuration est enregistrée. Modifiez votre identité dans le profil, et les modèles ou le style dans les paramètres du scribe.', 'La configuración ya está guardada. Cambia tu identidad en el perfil y las plantillas o el estilo en los ajustes del asistente.', 'Sua configuração já foi salva. Altere sua identidade no perfil e os modelos ou estilo nas configurações do assistente.', '您的设置已保存。请在个人资料设置中更改身份信息，在病历助手设置中更改模板或样式。', '設定は保存済みです。氏名などはプロフィール設定で、テンプレートや記録形式はアシスタント設定で変更できます。', 'La configurazione è già salvata. Modifica l’identità nel profilo e i modelli o lo stile nelle impostazioni dell’assistente.'],
  'Loading your existing settings…': ['Chargement de vos paramètres…', 'Cargando tus ajustes…', 'Carregando suas configurações…', '正在加载现有设置…', '既存の設定を読み込み中…', 'Caricamento delle impostazioni…'],
  'Retry loading settings': ['Réessayer le chargement', 'Volver a cargar los ajustes', 'Tentar carregar novamente', '重试加载设置', '設定の読み込みを再試行', 'Riprova a caricare le impostazioni'],
  'Your existing settings could not be loaded. Retry before making changes.': ['Impossible de charger vos paramètres. Réessayez avant de les modifier.', 'No se pudieron cargar tus ajustes. Reinténtalo antes de hacer cambios.', 'Não foi possível carregar suas configurações. Tente novamente antes de alterar.', '无法加载现有设置。请先重试，再进行更改。', '既存の設定を読み込めませんでした。変更する前に再試行してください。', 'Impossibile caricare le impostazioni. Riprova prima di modificarle.'],
  'Setup was not confirmed. Your entries are still here; retry is safe, even if the connection dropped after saving.': ['La sauvegarde n’est pas confirmée. Vos saisies sont conservées ; vous pouvez réessayer sans risque, même après une coupure de connexion.', 'No se confirmó el guardado. Tus datos siguen aquí; puedes reintentarlo sin duplicarlos, aunque la conexión se perdiera tras guardar.', 'O salvamento não foi confirmado. Seus dados continuam aqui; é seguro tentar novamente, mesmo se a conexão caiu após salvar.', '尚未确认设置已保存。您输入的内容仍在；即使保存后连接中断，也可以安全重试。', '保存を確認できませんでした。入力内容は保持されています。保存後に通信が途切れた場合も安全に再試行できます。', 'Il salvataggio non è confermato. I dati inseriti sono ancora qui; puoi riprovare in sicurezza anche se la connessione è caduta dopo il salvataggio.'],
  'Setup was not confirmed. Retry with the same entries; no duplicate practice will be created.': ['La sauvegarde n’est pas confirmée. Réessayez avec les mêmes saisies ; aucun cabinet en double ne sera créé.', 'No se confirmó el guardado. Reintenta con los mismos datos; no se creará una consulta duplicada.', 'O salvamento não foi confirmado. Tente novamente com os mesmos dados; a clínica não será duplicada.', '尚未确认设置已保存。请使用相同内容重试，不会创建重复诊所。', '保存を確認できませんでした。同じ内容で再試行しても診療所は重複作成されません。', 'Il salvataggio non è confermato. Riprova con gli stessi dati; non verrà creato uno studio duplicato.'],
  'Clinician and practice': ['Clinicien et cabinet', 'Profesional y consulta', 'Profissional e clínica', '医务人员与诊所', '医療者と診療所', 'Professionista e studio'],
  'Clinician name': ['Nom du clinicien', 'Nombre del profesional', 'Nome do profissional', '医务人员姓名', '医療者名', 'Nome del professionista'],
  'Specialty (optional)': ['Spécialité (facultatif)', 'Especialidad (opcional)', 'Especialidade (opcional)', '专科（可选）', '専門分野（任意）', 'Specializzazione (facoltativa)'],
  'License / registration (optional)': ['Permis / inscription (facultatif)', 'Licencia / colegiación (opcional)', 'Registro profissional (opcional)', '执照／注册号（可选）', '免許・登録番号（任意）', 'Licenza / iscrizione (facoltativa)'],
  'Account region: {region}. Clinic timezone: {timezone}.': ['Région du compte : {region}. Fuseau horaire du cabinet : {timezone}.', 'Región de la cuenta: {region}. Zona horaria de la consulta: {timezone}.', 'Região da conta: {region}. Fuso horário da clínica: {timezone}.', '账户地区：{region}。诊所时区：{timezone}。', 'アカウントの地域：{region}。診療所のタイムゾーン：{timezone}。', 'Regione dell’account: {region}. Fuso orario dello studio: {timezone}.'],
  'The clinic timezone is deployment-wide. Ask your administrator to change it if it is incorrect.': ['Le fuseau horaire est commun à toute l’installation. Demandez à votre administrateur de le corriger au besoin.', 'La zona horaria se aplica a toda la instalación. Pide al administrador que la cambie si es incorrecta.', 'O fuso horário vale para toda a instalação. Peça ao administrador para alterá-lo se estiver incorreto.', '诊所时区适用于整个部署。如有错误，请联系管理员更改。', 'タイムゾーンはシステム全体で共通です。誤っている場合は管理者に変更を依頼してください。', 'Il fuso orario vale per tutta l’installazione. Se non è corretto, chiedi all’amministratore di modificarlo.'],
  'Your existing practice membership will be kept.': ['Votre affiliation actuelle au cabinet sera conservée.', 'Se mantendrá tu afiliación a la consulta actual.', 'Seu vínculo com a clínica atual será mantido.', '将保留您现有的诊所成员资格。', '現在の診療所への所属は維持されます。', 'L’appartenenza allo studio attuale sarà mantenuta.'],
  'New practice name (optional)': ['Nom du nouveau cabinet (facultatif)', 'Nombre de la nueva consulta (opcional)', 'Nome da nova clínica (opcional)', '新诊所名称（可选）', '新しい診療所名（任意）', 'Nome del nuovo studio (facoltativo)'],
  'Leave blank if your clinic will invite you to an existing practice.': ['Laissez vide si votre clinique vous invitera à rejoindre un cabinet existant.', 'Déjalo en blanco si te invitarán a una consulta existente.', 'Deixe em branco se você será convidado para uma clínica existente.', '如果诊所将邀请您加入现有机构，请留空。', '既存の診療所への招待を受ける場合は空欄にしてください。', 'Lascia vuoto se riceverai un invito a uno studio esistente.'],
  'Practice NPI (optional)': ['NPI du cabinet (facultatif)', 'NPI de la consulta (opcional)', 'NPI da clínica (opcional)', '诊所 NPI（可选）', '診療所のNPI（任意）', 'NPI dello studio (facoltativo)'],
  'Default note style': ['Style de note par défaut', 'Estilo de nota predeterminado', 'Estilo padrão de nota', '默认病历样式', '既定の記録形式', 'Stile predefinito delle note'],
  'Built-in structure': ['Structure intégrée', 'Estructura integrada', 'Estrutura integrada', '内置结构', '標準構成', 'Struttura integrata'],
  'Length': ['Longueur', 'Extensión', 'Extensão', '长度', '長さ', 'Lunghezza'],
  'Format': ['Format', 'Formato', 'Formato', '格式', '形式', 'Formato'],
  'Mixed': ['Mixte', 'Mixto', 'Misto', '混合', '混合', 'Misto'],
  'Brief': ['Bref', 'Breve', 'Breve', '简短', '簡潔', 'Breve'],
  'Standard': ['Standard', 'Estándar', 'Padrão', '标准', '標準', 'Standard'],
  'Detailed': ['Détaillé', 'Detallado', 'Detalhado', '详细', '詳細', 'Dettagliato'],
  'Prose': ['Texte rédigé', 'Prosa', 'Texto corrido', '段落', '文章', 'Prosa'],
  'Bullets': ['Puces', 'Viñetas', 'Tópicos', '项目符号', '箇条書き', 'Elenchi puntati'],
  'Problem-oriented': ['Par problème', 'Por problemas', 'Por problemas', '按问题组织', '問題別', 'Per problemi'],
  'SOAP': ['SOAP', 'SOAP', 'SOAP', 'SOAP', 'SOAP', 'SOAP'],
  'Custom templates can be selected in the scribe. An already-selected template takes precedence over this built-in structure. Style never substitutes for source review.': ['Choisissez les modèles personnalisés dans le scribe. Un modèle déjà sélectionné prime sur cette structure. Le style ne remplace jamais la vérification de la source.', 'Puedes elegir plantillas personalizadas en el asistente. Una plantilla ya seleccionada tiene prioridad sobre esta estructura. El estilo nunca sustituye la revisión de la fuente.', 'Selecione modelos personalizados no assistente. Um modelo já selecionado tem prioridade sobre esta estrutura. O estilo nunca substitui a revisão da fonte.', '可在病历助手中选择自定义模板。已选模板优先于此内置结构。样式不能替代核对原始资料。', 'カスタムテンプレートは記録アシスタントで選択できます。選択済みテンプレートが標準構成より優先されます。形式の設定は原資料の確認の代わりにはなりません。', 'Puoi scegliere modelli personalizzati nell’assistente. Un modello già selezionato ha precedenza su questa struttura. Lo stile non sostituisce mai la verifica della fonte.'],
  'I have checked the clinic timezone. I understand that drafts need clinician review, signing is separate from export, and copying a note does not confirm it was filed in the EMR.': ['J’ai vérifié le fuseau horaire du cabinet. Je comprends que les brouillons doivent être révisés, que la signature est distincte de l’exportation et qu’une copie ne confirme pas le dépôt dans le DME.', 'He comprobado la zona horaria. Entiendo que los borradores requieren revisión clínica, que firmar no es exportar y que copiar una nota no confirma su archivo en la historia clínica electrónica.', 'Conferi o fuso horário. Entendo que rascunhos precisam de revisão clínica, que assinar é diferente de exportar e que copiar uma nota não confirma seu registro no prontuário eletrônico.', '我已核对诊所时区。我理解草稿需要医务人员审核，签署与导出是不同操作，复制病历不代表已存入电子病历系统。', '診療所のタイムゾーンを確認しました。下書きには医療者の確認が必要で、署名とエクスポートは別の操作であり、コピーだけでは電子カルテへの保存を確認できないことを理解しています。', 'Ho verificato il fuso orario. Comprendo che le bozze richiedono revisione clinica, che firma ed esportazione sono distinte e che copiare una nota non ne conferma l’archiviazione nella cartella elettronica.'],
  'Saving…': ['Enregistrement…', 'Guardando…', 'Salvando…', '正在保存…', '保存中…', 'Salvataggio…'],
  'Save setup': ['Enregistrer la configuration', 'Guardar configuración', 'Salvar configuração', '保存设置', '設定を保存', 'Salva configurazione'],
  'Skip setup for now': ['Configurer plus tard', 'Omitir por ahora', 'Pular por enquanto', '暂时跳过设置', '今は設定をスキップ', 'Salta per ora'],
  'Optional microphone check': ['Test du microphone facultatif', 'Prueba de micrófono opcional', 'Teste opcional do microfone', '麦克风检查（可选）', 'マイクの確認（任意）', 'Verifica facoltativa del microfono'],
  'A local level meter only — no recording is stored or uploaded. You may skip this and return later.': ['Un indicateur de niveau local uniquement — aucun enregistrement conservé ou envoyé. Vous pouvez revenir plus tard.', 'Solo mide el nivel local: no guarda ni sube grabaciones. Puedes omitirlo y volver más tarde.', 'Apenas um medidor local: nenhuma gravação é salva ou enviada. Você pode pular e voltar depois.', '仅显示本地音量，不保存或上传录音。您可以跳过并稍后返回。', 'ローカルの音量計のみを使用し、録音の保存やアップロードは行いません。後で確認することもできます。', 'Solo un misuratore locale: nessuna registrazione viene salvata o caricata. Puoi saltare e tornare più tardi.'],
  'Close microphone check': ['Fermer le test du microphone', 'Cerrar prueba de micrófono', 'Fechar teste do microfone', '关闭麦克风检查', 'マイクの確認を閉じる', 'Chiudi verifica microfono'],
  'Open microphone check': ['Ouvrir le test du microphone', 'Abrir prueba de micrófono', 'Abrir teste do microfone', '打开麦克风检查', 'マイクの確認を開く', 'Apri verifica microfono'],
  'Try one fictional visit': ['Simulez une visite fictive', 'Prueba una consulta ficticia', 'Experimente uma consulta fictícia', '练习一次虚构就诊', '架空の診察を練習', 'Prova una visita fittizia'],
  'Practice review, correction, signing and handoff. The tutorial never changes your clinical records or marks real work complete. Unsaved setup entries will be discarded when you leave this page.': ['Exercez-vous à réviser, corriger, signer et transmettre. Le tutoriel ne modifie aucun dossier réel et ne clôture aucun travail réel. Les saisies non enregistrées seront perdues en quittant cette page.', 'Practica revisión, corrección, firma y entrega. El tutorial no cambia historias clínicas ni completa trabajo real. Los ajustes sin guardar se perderán al salir de esta página.', 'Pratique revisão, correção, assinatura e transferência. O tutorial não altera prontuários nem conclui trabalho real. As configurações não salvas serão descartadas ao sair desta página.', '练习审核、修改、签署和交接。教程不会更改真实病历或完成真实工作。离开此页面将丢弃未保存的设置。', '確認、修正、署名、引き渡しを練習します。実際の診療記録や作業状態は変更されません。このページを離れると未保存の設定は破棄されます。', 'Esercitati con revisione, correzione, firma e consegna. Il tutorial non modifica cartelle né completa attività reali. Le impostazioni non salvate andranno perse lasciando questa pagina.'],
  'Practice an encounter': ['Simuler une consultation', 'Practicar una consulta', 'Praticar uma consulta', '练习就诊流程', '診察の流れを練習', 'Simula una visita'],
  'Sample visit': ['Visite fictive', 'Consulta de ejemplo', 'Consulta de exemplo', '示例就诊', 'サンプル診察', 'Visita di esempio'],
  'Inside the fictional sample visit': ['Extrait de la visite fictive', 'Un ejemplo de la consulta ficticia', 'Um trecho da consulta fictícia', '虚构示例就诊片段', '架空の診察の一場面', 'Un estratto della visita fittizia'],
  'Patient’s words': ['Paroles du patient', 'Palabras del paciente', 'Palavras do paciente', '患者原话', '患者の言葉', 'Parole del paziente'],
  'Original draft': ['Brouillon initial', 'Borrador original', 'Rascunho original', '原始草稿', '元の下書き', 'Bozza originale'],
  'Correction to review': ['Correction à vérifier', 'Corrección para revisar', 'Correção a revisar', '待审核的更正', '確認する修正案', 'Correzione da verificare'],
  'Compare the wording in the note': ['Comparez les deux versions de la note', 'Compara las dos versiones de la nota', 'Compare as duas versões da nota', '比较病历中的两种表述', '記録の表現を比較', 'Confronta le due versioni della nota'],
  'Review the full sample visit': ['Revoir la visite fictive complète', 'Revisar la consulta de ejemplo completa', 'Revisar a consulta de exemplo completa', '查看完整的示例就诊', 'サンプル診察の全体を確認', 'Rivedi l’intera visita di esempio'],
  'I checked the fictional name and date of birth. A real visit needs consent before recording.': ['J’ai vérifié le nom et la date de naissance fictifs. Pour une vraie visite, il faut obtenir le consentement avant d’enregistrer.', 'He comprobado el nombre y la fecha de nacimiento ficticios. Una consulta real requiere consentimiento antes de grabar.', 'Conferi o nome e a data de nascimento fictícios. Uma consulta real exige consentimento antes da gravação.', '我已核对虚构患者的姓名和出生日期。真实就诊录音前须获得同意。', '架空の患者の氏名と生年月日を確認しました。実際の診察では録音前に同意が必要です。', 'Ho verificato il nome e la data di nascita fittizi. Per una visita reale serve il consenso prima di registrare.'],
  'Back to homepage': ['Retour à l’accueil', 'Volver al inicio', 'Voltar à página inicial', '返回首页', 'ホームページに戻る', 'Torna alla pagina iniziale'],
  'Confirm the fictional patient': ['Confirmez le patient fictif', 'Confirma el paciente ficticio', 'Confirme o paciente fictício', '确认虚构患者', '架空の患者を確認', 'Conferma il paziente fittizio'],
  'Compare the draft with its source': ['Comparez le brouillon à sa source', 'Compara el borrador con su fuente', 'Compare o rascunho com a fonte', '将草稿与原始资料对照', '下書きと原資料を比較', 'Confronta la bozza con la fonte'],
  'Review before signing': ['Vérifiez avant de signer', 'Revisa antes de firmar', 'Revise antes de assinar', '签署前审核', '署名前の確認', 'Verifica prima di firmare'],
  'Export is not EMR filing': ['Exporter ne signifie pas déposer dans le DME', 'Exportar no es archivar en la historia clínica', 'Exportar não é registrar no prontuário', '导出不等于存入电子病历', 'エクスポートと電子カルテへの保存は別です', 'Esportare non significa archiviare nella cartella'],
  'Finish the practice day': ['Terminez la journée fictive', 'Termina la jornada de práctica', 'Conclua o dia de prática', '完成练习日', '練習の一日を終了', 'Concludi la giornata di prova'],
  'Practice mode · Fictional patient · Nothing saved to a chart': ['Mode exercice · Patient fictif · Aucun dossier modifié', 'Modo de práctica · Paciente ficticio · No se guarda nada en una historia clínica', 'Modo de prática · Paciente fictício · Nada salvo em prontuário', '练习模式 · 虚构患者 · 不存入病历', '練習モード · 架空の患者 · カルテには保存されません', 'Modalità prova · Paziente fittizio · Nulla salvato in cartella'],
  'No recording, AI calls, notifications, signatures or EMR transmission.': ['Aucun enregistrement, appel IA, notification, signature ou envoi au DME.', 'Sin grabaciones, llamadas a IA, notificaciones, firmas ni envíos a la historia clínica.', 'Sem gravações, chamadas de IA, notificações, assinaturas ou envio ao prontuário.', '不录音、不调用 AI、不发送通知、不签署、不传输到电子病历。', '録音、AI呼び出し、通知、署名、電子カルテへの送信は行いません。', 'Nessuna registrazione, chiamata IA, notifica, firma o trasmissione alla cartella.'],
  'Pause and return to workspace': ['Mettre en pause et revenir', 'Pausar y volver al espacio de trabajo', 'Pausar e voltar à área de trabalho', '暂停并返回工作区', '中断してワークスペースに戻る', 'Pausa e torna all’area di lavoro'],
  'Guided encounter · Step {step} of 5': ['Consultation guidée · Étape {step} sur 5', 'Consulta guiada · Paso {step} de 5', 'Consulta guiada · Etapa {step} de 5', '引导就诊 · 第 {step} 步，共 5 步', '診察ガイド · ステップ {step}/5', 'Visita guidata · Passaggio {step} di 5'],
  'Restart practice': ['Recommencer l’exercice', 'Reiniciar práctica', 'Reiniciar prática', '重新开始练习', '練習を最初からやり直す', 'Ricomincia la prova'],
  'Only tutorial progress is kept in this tab until you close it. It is not a clinician competency check or permission to sign real notes.': ['Seule la progression est conservée dans cet onglet jusqu’à sa fermeture. Ce n’est ni une évaluation de compétence ni une autorisation de signer de vraies notes.', 'Solo se conserva el progreso del tutorial en esta pestaña hasta cerrarla. No evalúa la competencia clínica ni autoriza a firmar notas reales.', 'Somente o progresso do tutorial fica nesta aba até ela ser fechada. Isso não avalia competência clínica nem autoriza assinar notas reais.', '仅在此标签页中保留教程进度，关闭后清除。这不是临床能力评估，也不授予签署真实病历的权限。', 'このタブを閉じるまで練習の進捗だけを保持します。臨床能力の評価や実際の記録への署名許可ではありません。', 'In questa scheda viene conservato solo il progresso fino alla chiusura. Non è una valutazione di competenza né un’autorizzazione a firmare note reali.'],
  'This browser cannot remember practice progress. You can continue, but reloading will restart the exercise.': ['Ce navigateur ne peut pas conserver la progression. Vous pouvez continuer, mais recharger recommencera l’exercice.', 'El navegador no puede guardar el progreso. Puedes continuar, pero al recargar se reiniciará el ejercicio.', 'O navegador não consegue guardar o progresso. Você pode continuar, mas recarregar reiniciará o exercício.', '此浏览器无法保存练习进度。您可以继续，但重新加载将从头开始。', 'このブラウザーでは進捗を保存できません。続行できますが、再読み込みすると最初からになります。', 'Il browser non può conservare i progressi. Puoi continuare, ma ricaricare riavvierà la prova.'],
  'Fictional': ['Fictif', 'Ficticio', 'Fictício', '虚构', '架空', 'Fittizio'],
  'Date of birth: {dob}. This is a fixed sample, not a patient search.': ['Date de naissance : {dob}. Exemple fixe, pas une recherche de patient.', 'Fecha de nacimiento: {dob}. Es un ejemplo fijo, no una búsqueda de pacientes.', 'Data de nascimento: {dob}. Este é um exemplo fixo, não uma busca de pacientes.', '出生日期：{dob}。这是固定示例，不是患者搜索。', '生年月日：{dob}。固定サンプルであり、患者検索ではありません。', 'Data di nascita: {dob}. È un esempio fisso, non una ricerca di pazienti.'],
  'I checked the sample name and date of birth.': ['J’ai vérifié le nom et la date de naissance de l’exemple.', 'He comprobado el nombre y la fecha de nacimiento del ejemplo.', 'Conferi o nome e a data de nascimento do exemplo.', '我已核对示例姓名和出生日期。', 'サンプルの氏名と生年月日を確認しました。', 'Ho verificato nome e data di nascita dell’esempio.'],
  'I understand that a real encounter requires the applicable consent workflow before recording. This exercise uses prewritten text and records no consent for a real patient.': ['Je comprends qu’une vraie consultation exige le consentement applicable avant l’enregistrement. Cet exercice utilise un texte préécrit et n’enregistre aucun consentement réel.', 'Entiendo que una consulta real requiere el consentimiento aplicable antes de grabar. Este ejercicio usa texto preescrito y no registra consentimiento de pacientes reales.', 'Entendo que uma consulta real exige o consentimento aplicável antes de gravar. Este exercício usa texto pronto e não registra consentimento de pacientes reais.', '我理解真实就诊在录音前需要完成适用的知情同意流程。本练习使用预写文本，不记录真实患者的同意。', '実際の診察では録音前に所定の同意手続きが必要です。この練習は作成済みの文章を使い、実際の患者の同意を記録しません。', 'Comprendo che una visita reale richiede il consenso applicabile prima di registrare. Questa prova usa testo già scritto e non registra consensi di pazienti reali.'],
  'Load sample transcript and draft': ['Charger la transcription et le brouillon', 'Cargar transcripción y borrador de ejemplo', 'Carregar transcrição e rascunho de exemplo', '加载示例转录和草稿', 'サンプルの文字起こしと下書きを読み込む', 'Carica trascrizione e bozza di esempio'],
  'Sample transcript': ['Transcription d’exemple', 'Transcripción de ejemplo', 'Transcrição de exemplo', '示例转录', 'サンプルの文字起こし', 'Trascrizione di esempio'],
  'Corrected practice draft': ['Brouillon fictif corrigé', 'Borrador de práctica corregido', 'Rascunho de prática corrigido', '已修改的练习草稿', '修正済みの練習用下書き', 'Bozza di prova corretta'],
  'Draft with an intentional error': ['Brouillon avec une erreur volontaire', 'Borrador con un error intencionado', 'Rascunho com um erro intencional', '包含故意错误的草稿', '意図的な誤りを含む下書き', 'Bozza con un errore intenzionale'],
  'The original English draft says “three months”; the source says “three weeks”. Review the correction before accepting it.': ['Le brouillon anglais original dit « three months » (trois mois) ; la source dit « three weeks » (trois semaines). Vérifiez avant d’accepter la correction.', 'El borrador original en inglés dice «three months» (tres meses); la fuente dice «three weeks» (tres semanas). Revisa la corrección antes de aceptarla.', 'O rascunho original em inglês diz “three months” (três meses); a fonte diz “three weeks” (três semanas). Revise a correção antes de aceitá-la.', '英文原始草稿写的是“three months”（三个月），原始资料写的是“three weeks”（三周）。接受修改前请先审核。', '元の英語の下書きは「three months」（3か月）、原資料は「three weeks」（3週間）です。修正を確認してから受け入れてください。', 'La bozza originale inglese dice “three months” (tre mesi); la fonte dice “three weeks” (tre settimane). Verifica la correzione prima di accettarla.'],
  'Review correction diff': ['Voir les modifications', 'Revisar diferencias', 'Revisar diferenças', '审核修改差异', '修正の差分を確認', 'Verifica le differenze'],
  'Undo correction': ['Annuler la correction', 'Deshacer corrección', 'Desfazer correção', '撤销修改', '修正を取り消す', 'Annulla correzione'],
  'Continue to signing review': ['Passer à la vérification avant signature', 'Continuar a la revisión de firma', 'Continuar para revisão de assinatura', '继续签署前审核', '署名前の確認へ進む', 'Continua alla verifica della firma'],
  'This fixed draft was not generated by an AI model. In real work, check all facts, missing information and speaker attribution — not just this one discrepancy.': ['Ce brouillon fixe n’a pas été généré par une IA. En pratique, vérifiez tous les faits, les omissions et l’attribution des paroles, pas seulement cette différence.', 'Este borrador fijo no fue generado por IA. En el trabajo real, comprueba todos los hechos, omisiones y atribuciones de hablantes, no solo esta discrepancia.', 'Este rascunho fixo não foi gerado por IA. No trabalho real, confira todos os fatos, omissões e atribuições de falas, não apenas esta divergência.', '此固定草稿不是由 AI 生成。真实工作中请核对所有事实、缺失信息和说话人归属，而不仅是这一处差异。', 'この固定の下書きはAIが生成したものではありません。実際の業務では、この違いだけでなく、すべての事実、情報の欠落、発言者を確認してください。', 'Questa bozza fissa non è stata generata dall’IA. Nel lavoro reale verifica fatti, omissioni e attribuzione delle voci, non solo questa discrepanza.'],
  'I reviewed the corrected practice note against the displayed source.': ['J’ai comparé la note fictive corrigée à la source affichée.', 'He revisado la nota corregida con la fuente mostrada.', 'Revisei a nota de prática corrigida com a fonte exibida.', '我已将修改后的练习病历与显示的原始资料核对。', '修正済みの練習用記録を表示された原資料と照合しました。', 'Ho verificato la nota di prova corretta con la fonte mostrata.'],
  'Simulate signing — practice only': ['Simuler la signature — exercice uniquement', 'Simular firma — solo práctica', 'Simular assinatura — apenas prática', '模拟签署 — 仅练习', '署名をシミュレーション — 練習のみ', 'Simula firma — solo prova'],
  'Undo correction and review again': ['Annuler et vérifier à nouveau', 'Deshacer y revisar de nuevo', 'Desfazer e revisar novamente', '撤销修改并重新审核', '修正を取り消して再確認', 'Annulla e verifica di nuovo'],
  'The practice note is simulated as signed. It still needs a verified handoff. The buttons below do not copy, download, transmit or file anything.': ['La note est signée de façon simulée. Sa remise reste à vérifier. Les boutons ci-dessous ne copient, ne téléchargent, n’envoient et ne déposent rien.', 'La firma de la nota es simulada. Aún necesita una entrega verificada. Los botones no copian, descargan, transmiten ni archivan nada.', 'A assinatura da nota é simulada. Ainda é preciso verificar a transferência. Os botões não copiam, baixam, transmitem nem registram nada.', '练习病历已模拟签署，仍需验证交接。以下按钮不会复制、下载、传输或归档任何内容。', '練習用記録の署名はシミュレーションです。引き渡しの確認がまだ必要です。以下のボタンはコピー、ダウンロード、送信、保存を行いません。', 'La firma della nota è simulata. La consegna deve ancora essere verificata. I pulsanti non copiano, scaricano, trasmettono né archiviano nulla.'],
  'Preview practice export': ['Aperçu de l’export fictif', 'Vista previa de exportación de práctica', 'Prévia da exportação de prática', '预览练习导出', '練習用エクスポートのプレビュー', 'Anteprima esportazione di prova'],
  'Simulate copy/export': ['Simuler copie/export', 'Simular copia/exportación', 'Simular cópia/exportação', '模拟复制／导出', 'コピー・エクスポートをシミュレーション', 'Simula copia/esportazione'],
  'Export simulated. Still not confirmed in the EMR.': ['Export simulé. Le dépôt dans le DME n’est toujours pas confirmé.', 'Exportación simulada. Aún no se ha confirmado en la historia clínica.', 'Exportação simulada. Ainda não confirmada no prontuário.', '已模拟导出，但仍未确认存入电子病历。', 'エクスポートをシミュレーションしました。電子カルテへの保存はまだ未確認です。', 'Esportazione simulata. L’archiviazione in cartella non è ancora confermata.'],
  'In real work, open the correct patient and encounter in your EMR, paste or import, save, then verify the filed note before confirming here.': ['En pratique, ouvrez le bon patient et la bonne visite dans le DME, collez ou importez, enregistrez, puis vérifiez la note déposée avant de confirmer ici.', 'En el trabajo real, abre el paciente y la consulta correctos en la historia clínica, pega o importa, guarda y verifica la nota archivada antes de confirmar aquí.', 'No trabalho real, abra o paciente e a consulta corretos no prontuário, cole ou importe, salve e verifique a nota registrada antes de confirmar aqui.', '真实工作中，请在电子病历中打开正确患者及就诊，粘贴或导入并保存，核实已归档的病历后再在此确认。', '実際の業務では電子カルテで正しい患者と診察を開き、貼り付けまたはインポートして保存し、保存された記録を確認してからここで確定してください。', 'Nel lavoro reale apri paziente e visita corretti nella cartella, incolla o importa, salva e verifica la nota archiviata prima di confermare qui.'],
  'I understand that filing must be verified in the destination EMR. Here, that verification is only simulated.': ['Je comprends que le dépôt doit être vérifié dans le DME destinataire. Ici, cette vérification est seulement simulée.', 'Entiendo que el archivo debe verificarse en la historia clínica de destino. Aquí esa verificación es solo simulada.', 'Entendo que o registro deve ser verificado no prontuário de destino. Aqui essa verificação é apenas simulada.', '我理解必须在目标电子病历系统中核实归档。此处仅模拟该验证。', '保存先の電子カルテで保存を確認する必要があることを理解しています。ここではその確認をシミュレーションするだけです。', 'Comprendo che l’archiviazione va verificata nella cartella di destinazione. Qui la verifica è solo simulata.'],
  'Simulate EMR filing confirmation': ['Simuler la confirmation du dépôt dans le DME', 'Simular confirmación de archivo', 'Simular confirmação de registro no prontuário', '模拟确认电子病历归档', '電子カルテへの保存確認をシミュレーション', 'Simula conferma di archiviazione in cartella'],
  'Practice complete': ['Exercice terminé', 'Práctica completada', 'Prática concluída', '练习完成', '練習完了', 'Prova completata'],
  'You checked identity and consent, corrected the source discrepancy, reviewed the diff, simulated signing, and distinguished export from confirmed EMR filing.': ['Vous avez vérifié identité et consentement, corrigé la différence, examiné les modifications, simulé la signature et distingué export et dépôt confirmé dans le DME.', 'Has comprobado identidad y consentimiento, corregido la discrepancia, revisado los cambios, simulado la firma y diferenciado exportación de archivo confirmado.', 'Você conferiu identidade e consentimento, corrigiu a divergência, revisou as diferenças, simulou a assinatura e distinguiu exportação de registro confirmado.', '您已核对身份和同意要求、修改原始资料差异、审核修改、模拟签署，并区分导出与确认归档。', '本人確認と同意の要件を確認し、原資料との相違を修正して差分を確認し、署名をシミュレーションして、エクスポートと保存確認の違いを学びました。', 'Hai verificato identità e consenso, corretto la discrepanza, esaminato le differenze, simulato la firma e distinto esportazione da archiviazione confermata.'],
  'No real encounter was created, signed or marked finished. Your real setup progress and pilot metrics are unchanged.': ['Aucune vraie visite n’a été créée, signée ou terminée. Votre configuration réelle et les indicateurs du pilote restent inchangés.', 'No se creó, firmó ni completó ninguna consulta real. La configuración real y las métricas del piloto no cambian.', 'Nenhuma consulta real foi criada, assinada ou concluída. Sua configuração real e as métricas do piloto não mudaram.', '未创建、签署或完成任何真实就诊。真实设置进度和试点指标均未改变。', '実際の診察の作成、署名、完了処理は行われていません。実際の設定状況とパイロットの指標は変わりません。', 'Nessuna visita reale è stata creata, firmata o completata. Configurazione reale e metriche del progetto pilota restano invariate.'],
  'Replay practice': ['Refaire l’exercice', 'Repetir práctica', 'Repetir prática', '再次练习', 'もう一度練習', 'Ripeti la prova'],
  'Practice finish-day status': ['État de fin de journée fictive', 'Estado del cierre de práctica', 'Status do fechamento da prática', '练习日终状态', '練習の日次完了状況', 'Stato di fine giornata di prova'],
  'No outstanding work in this fictional encounter.': ['Aucun travail en attente dans cette visite fictive.', 'No queda trabajo pendiente en esta consulta ficticia.', 'Nenhum trabalho pendente nesta consulta fictícia.', '此次虚构就诊没有待完成工作。', 'この架空の診察に未完了の作業はありません。', 'Nessuna attività in sospeso in questa visita fittizia.'],
  'Uses the same status rules as the real worklist, with fictional data only.': ['Les mêmes règles que la liste réelle, avec des données fictives uniquement.', 'Usa las mismas reglas que la lista real, solo con datos ficticios.', 'Usa as mesmas regras da lista real, apenas com dados fictícios.', '采用与真实工作列表相同的状态规则，仅使用虚构数据。', '実際の作業一覧と同じ状態ルールを、架空のデータだけに適用します。', 'Usa le stesse regole dell’elenco reale, solo con dati fittizi.'],
  'Practice correction diff · Fictional': ['Modifications de l’exercice · Fictif', 'Diferencias de práctica · Ficticio', 'Diferenças da prática · Fictício', '练习修改差异 · 虚构', '練習の修正差分 · 架空', 'Differenze di prova · Fittizio'],
  'Accept practice correction': ['Accepter la correction fictive', 'Aceptar corrección de práctica', 'Aceitar correção de prática', '接受练习修改', '練習の修正を受け入れる', 'Accetta correzione di prova'],
  'The fictional transcript and note stay in English so you can compare the original source.': ['La transcription et la note fictives restent en anglais pour permettre la comparaison avec la source originale.', 'La transcripción y la nota ficticias siguen en inglés para compararlas con la fuente original.', 'A transcrição e a nota fictícias continuam em inglês para comparação com a fonte original.', '虚构转录和病历保留为英语，以便对照原始资料。', '原資料と比較できるよう、架空の文字起こしと記録は英語のまま表示します。', 'Trascrizione e nota fittizie restano in inglese per il confronto con la fonte originale.'],
  'Speakers are inferred from the wording, not from the audio. Check attribution before relying on it.': ['Les locuteurs sont déduits du texte, pas de l’audio. Vérifiez l’attribution avant de vous y fier.', 'Los hablantes se infieren del texto, no del audio. Verifica la atribución antes de confiar en ella.', 'Os falantes são inferidos do texto, não do áudio. Confira a atribuição antes de confiar nela.', '说话人根据措辞推断，而非音频识别。使用前请核对归属。', '発言者は音声ではなく文章から推定されています。判断に用いる前に発言者を確認してください。', 'Le voci sono dedotte dal testo, non dall’audio. Verifica l’attribuzione prima di farvi affidamento.'],
  'Clinician': ['Clinicien', 'Profesional', 'Profissional', '医务人员', '医療者', 'Professionista'],
  'Patient': ['Patient', 'Paciente', 'Paciente', '患者', '患者', 'Paziente'],
  'Other': ['Autre', 'Otro', 'Outro', '其他', 'その他', 'Altro'],
  'lines changed': ['lignes modifiées', 'líneas modificadas', 'linhas alteradas', '行已更改', '行を変更', 'righe modificate'],
  'No changes.': ['Aucune modification.', 'Sin cambios.', 'Sem alterações.', '无更改。', '変更はありません。', 'Nessuna modifica.'],
  'Revert to previous': ['Revenir à la version précédente', 'Volver a la versión anterior', 'Voltar à versão anterior', '还原为上一版本', '前の状態に戻す', 'Ripristina la versione precedente'],
  'Keep regenerated': ['Garder la version régénérée', 'Conservar versión regenerada', 'Manter versão regenerada', '保留重新生成的版本', '再生成した内容を保持', 'Mantieni la versione rigenerata'],
  'Note not signed': ['Note non signée', 'Nota sin firmar', 'Nota não assinada', '病历未签署', '記録は未署名です', 'Nota non firmata'],
  'Not confirmed in the EMR': ['Non confirmé dans le DME', 'No confirmado en la historia clínica', 'Não confirmado no prontuário', '未确认存入电子病历', '電子カルテへの保存未確認', 'Non confermato in cartella'],
} as const satisfies Record<string, Translations>;

const LOCALE_INDEX: Record<Exclude<Language, 'en'>, number> = { fr: 0, es: 1, 'pt-BR': 2, 'zh-Hans': 3, ja: 4, it: 5 };
export type UiParams = Record<string, string | number>;
export function uiMessage(language: Language, source: string, params: UiParams = {}): string {
  // Indexed through a plain record: `keyof typeof UI_MESSAGES` is a union of every
  // catalog key, each with its own tuple type, and past ~2,300 entries TypeScript
  // refuses to build it (TS2590). The tuple shape is still checked where the
  // object is declared, by `satisfies` above.
  const row = Object.prototype.hasOwnProperty.call(UI_MESSAGES, source) ? (UI_MESSAGES as Record<string, Translations>)[source] : undefined;
  const message = language === 'en' || !row ? source : row[LOCALE_INDEX[language]];
  // A single pass: substituted values are never interpreted as more messages or HTML.
  return message.replace(/\{(\w+)\}/g, (match, key: string) => Object.prototype.hasOwnProperty.call(params, key) ? String(params[key]) : match);
}

/** A translator, as `useUiTranslation()` returns it. Lib helpers take one and default to `inEnglish`. */
export type Translate = (source: string, params?: UiParams) => string;
/** A translator for one language, for documents written in a language other than the screen's. */
export const translatorFor = (language: Language): Translate => (source, params) => uiMessage(language, source, params);
export const inEnglish: Translate = translatorFor('en');
