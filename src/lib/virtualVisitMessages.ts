// Video and phone visits: BookAppointmentDialog, DailyScheduleView, DashboardView,
// PatientTimeline, PatientCommunicationLog, CaptureSourcePicker and VirtualVisitCard,
// and the paragraph virtualVisit.ts writes into the note in the note's language.
// Static interface copy only — never patient records, model output or form values.
// Order: French, Spanish, Brazilian Portuguese, Simplified Chinese, Japanese, Italian.
// Implementation drafts, not native-speaker clinical sign-off; see docs/multilingual-interface.md.
type Row = readonly [string, string, string, string, string, string];
export const VIRTUAL_VISIT_MESSAGES = {
  // Booking and the day's lists
  'Video visit': ['Consultation vidéo', 'Consulta por video', 'Consulta por vídeo', '视频问诊', 'ビデオ診療', 'Visita in video'],
  'Phone visit': ['Consultation téléphonique', 'Consulta telefónica', 'Consulta por telefone', '电话问诊', '電話診療', 'Visita telefonica'],
  'Video appointment': ['Rendez-vous vidéo', 'Cita por video', 'Agendamento por vídeo', '视频问诊预约', 'ビデオ診療の予約', 'Appuntamento in video'],
  'Phone appointment': ['Rendez-vous téléphonique', 'Cita telefónica', 'Agendamento por telefone', '电话问诊预约', '電話診療の予約', 'Appuntamento telefonico'],
  'Call link': ['Lien de l’appel', 'Enlace de la llamada', 'Link da chamada', '通话链接', '通話リンク', 'Link della chiamata'],
  'Paste the meeting link from your video platform. Join call opens it from today’s visits. This app does not send it to the patient.': [
    'Collez le lien de réunion de votre plateforme vidéo. « Rejoindre l’appel » l’ouvre depuis les consultations du jour. Cette application ne l’envoie pas au patient.',
    'Pegue el enlace de la reunión de su plataforma de video. «Unirse a la llamada» lo abre desde las consultas de hoy. Esta aplicación no se lo envía al paciente.',
    'Cole o link da reunião da sua plataforma de vídeo. “Entrar na chamada” o abre a partir das consultas de hoje. Este aplicativo não o envia ao paciente.',
    '粘贴您视频平台上的会议链接。“加入通话”会从今日就诊中打开它。本应用不会将其发送给患者。',
    'ビデオプラットフォームの会議リンクを貼り付けてください。「通話に参加」で今日の診療から開けます。このアプリは患者さんにリンクを送信しません。',
    'Incolla il link della riunione dalla tua piattaforma video. “Partecipa alla chiamata” lo apre dalle visite di oggi. Questa app non lo invia al paziente.',
  ],
  'That link is too long.': ['Ce lien est trop long.', 'Ese enlace es demasiado largo.', 'Esse link é longo demais.', '该链接过长。', 'リンクが長すぎます。', 'Il link è troppo lungo.'],
  'Paste the https link from your video platform.': [
    'Collez le lien https de votre plateforme vidéo.',
    'Pegue el enlace https de su plataforma de video.',
    'Cole o link https da sua plataforma de vídeo.',
    '请粘贴您视频平台上的 https 链接。',
    'ビデオプラットフォームの https リンクを貼り付けてください。',
    'Incolla il link https dalla tua piattaforma video.',
  ],
  // The visible text leads the accessible name, so it reads the same to everyone.
  'Join call': ['Rejoindre l’appel', 'Unirse a la llamada', 'Entrar na chamada', '加入通话', '通話に参加', 'Partecipa alla chiamata'],
  'Join call with {name}': ['Rejoindre l’appel avec {name}', 'Unirse a la llamada con {name}', 'Entrar na chamada com {name}', '加入通话（{name}）', '通話に参加（{name}）', 'Partecipa alla chiamata con {name}'],

  // The scribe's audio source
  'Microphone — in person, or a desk phone on speaker': [
    'Microphone — en personne, ou téléphone fixe sur haut-parleur',
    'Micrófono — presencial, o teléfono fijo en altavoz',
    'Microfone — presencial, ou telefone fixo no viva-voz',
    '麦克风 — 面诊，或开启免提的座机',
    'マイク — 対面、またはスピーカーにした固定電話',
    'Microfono — in presenza, o telefono fisso in vivavoce',
  ],
  'Microphone and call audio — a video or phone call on this computer': [
    'Microphone et audio de l’appel — un appel vidéo ou téléphonique sur cet ordinateur',
    'Micrófono y audio de la llamada — una videollamada o llamada telefónica en este equipo',
    'Microfone e áudio da chamada — uma chamada de vídeo ou telefone neste computador',
    '麦克风和通话音频 — 在这台电脑上进行的视频或电话通话',
    'マイクと通話音声 — このパソコンでのビデオ通話または電話',
    'Microfono e audio della chiamata — una videochiamata o telefonata su questo computer',
  ],
  'Phone visit. On a desk phone, put the call on speaker and use the microphone. For a call on this computer, choose microphone and call audio.': [
    'Consultation téléphonique. Avec un téléphone fixe, mettez l’appel sur haut-parleur et utilisez le microphone. Pour un appel sur cet ordinateur, choisissez microphone et audio de l’appel.',
    'Consulta telefónica. Con un teléfono fijo, ponga la llamada en altavoz y use el micrófono. Para una llamada en este equipo, elija micrófono y audio de la llamada.',
    'Consulta por telefone. Em um telefone fixo, coloque a chamada no viva-voz e use o microfone. Para uma chamada neste computador, escolha microfone e áudio da chamada.',
    '电话问诊。使用座机时，请开启免提并使用麦克风。在这台电脑上通话时，请选择麦克风和通话音频。',
    '電話診療です。固定電話の場合は通話をスピーカーにしてマイクを使用してください。このパソコンでの通話の場合は、マイクと通話音声を選択してください。',
    'Visita telefonica. Con un telefono fisso, metti la chiamata in vivavoce e usa il microfono. Per una chiamata su questo computer, scegli microfono e audio della chiamata.',
  ],

  // The card on an unsigned note
  'Virtual visit': ['Consultation virtuelle', 'Consulta virtual', 'Consulta virtual', '远程问诊', 'オンライン診療', 'Visita virtuale'],
  'Confirm what happened on this call. It goes at the top of the note exactly as entered here. Nothing is filled in automatically.': [
    'Confirmez ce qui s’est passé pendant cet appel. Le texte est placé en haut de la note tel que saisi ici. Rien n’est rempli automatiquement.',
    'Confirme lo que ocurrió en esta llamada. Se coloca al principio de la nota tal como se introduce aquí. No se completa nada automáticamente.',
    'Confirme o que aconteceu nesta chamada. O texto vai para o início da nota exatamente como foi inserido aqui. Nada é preenchido automaticamente.',
    '请确认本次通话的情况。内容将按此处输入的原样放在病历顶部。不会自动填写任何内容。',
    'この通話で行われたことを確認してください。ここで入力したとおりにノートの先頭に入ります。自動で入力される項目はありません。',
    'Conferma cosa è successo durante questa chiamata. Il testo va in cima alla nota esattamente come inserito qui. Nulla viene compilato automaticamente.',
  ],
  'Visit by': ['Consultation par', 'Consulta por', 'Consulta por', '问诊方式', '診療方法', 'Visita tramite'],
  'Video': ['Vidéo', 'Video', 'Vídeo', '视频', 'ビデオ', 'Video'],
  'Where the patient is': ['Où se trouve le patient', 'Dónde está el paciente', 'Onde o paciente está', '患者所在地点', '患者さんの所在地', 'Dove si trova il paziente'],
  'For example: home, Ottawa, Ontario': ['Par exemple : domicile, Ottawa (Ontario)', 'Por ejemplo: domicilio, Ottawa, Ontario', 'Por exemplo: casa, Ottawa, Ontário', '例如：家中，安大略省渥太华', '例：自宅、オンタリオ州オタワ', 'Ad esempio: casa, Ottawa, Ontario'],
  'The patient consented to a virtual visit.': [
    'Le patient a consenti à une consultation virtuelle.',
    'El paciente dio su consentimiento para una consulta virtual.',
    'O paciente consentiu com a consulta virtual.',
    '患者已同意远程问诊。',
    '患者さんはオンライン診療に同意しました。',
    'Il paziente ha acconsentito alla visita virtuale.',
  ],
  'I confirmed the patient’s identity.': ['J’ai confirmé l’identité du patient.', 'Confirmé la identidad del paciente.', 'Confirmei a identidade do paciente.', '我已确认患者身份。', '患者さんの本人確認を行いました。', 'Ho confermato l’identità del paziente.'],
  'Others present (optional)': ['Autres personnes présentes (facultatif)', 'Otras personas presentes (opcional)', 'Outras pessoas presentes (opcional)', '其他在场人员（可选）', '同席者（任意）', 'Altre persone presenti (facoltativo)'],
  'For example: daughter, with the patient’s agreement': ['Par exemple : sa fille, avec l’accord du patient', 'Por ejemplo: su hija, con el acuerdo del paciente', 'Por exemplo: a filha, com a concordância do paciente', '例如：女儿，经患者同意', '例：娘（患者さんの同意あり）', 'Ad esempio: la figlia, con il consenso del paziente'],
  'Call started (optional)': ['Début de l’appel (facultatif)', 'Inicio de la llamada (opcional)', 'Início da chamada (opcional)', '通话开始时间（可选）', '通話開始時刻（任意）', 'Inizio della chiamata (facoltativo)'],
  'Call ended (optional)': ['Fin de l’appel (facultatif)', 'Fin de la llamada (opcional)', 'Fim da chamada (opcional)', '通话结束时间（可选）', '通話終了時刻（任意）', 'Fine della chiamata (facoltativo)'],
  'Enter where the patient is, and confirm consent and identity, before adding this to the note.': [
    'Indiquez où se trouve le patient et confirmez le consentement et l’identité avant d’ajouter ceci à la note.',
    'Indique dónde está el paciente y confirme el consentimiento y la identidad antes de añadir esto a la nota.',
    'Informe onde o paciente está e confirme o consentimento e a identidade antes de adicionar isto à nota.',
    '添加到病历前，请填写患者所在地点，并确认同意和身份。',
    'ノートに追加する前に、患者さんの所在地を入力し、同意と本人確認を確認してください。',
    'Indica dove si trova il paziente e conferma consenso e identità prima di aggiungere questo alla nota.',
  ],
  'Added to the top of the note. Edit it there like the rest of the note.': [
    'Ajouté en haut de la note. Modifiez-le là comme le reste de la note.',
    'Se añadió al principio de la nota. Edítelo allí como el resto de la nota.',
    'Adicionado ao início da nota. Edite-o ali como o restante da nota.',
    '已添加到病历顶部。可在那里像病历其他部分一样编辑。',
    'ノートの先頭に追加しました。ノートの他の部分と同様にそこで編集できます。',
    'Aggiunto in cima alla nota. Modificalo lì come il resto della nota.',
  ],

  // The paragraph in the note, written in the note's language
  'Virtual visit (video).': ['Consultation virtuelle (vidéo).', 'Consulta virtual (video).', 'Consulta virtual (vídeo).', '远程问诊（视频）。', 'オンライン診療（ビデオ）。', 'Visita virtuale (video).'],
  'Virtual visit (phone).': ['Consultation virtuelle (téléphone).', 'Consulta virtual (teléfono).', 'Consulta virtual (telefone).', '远程问诊（电话）。', 'オンライン診療（電話）。', 'Visita virtuale (telefono).'],
  'Patient location: {location}.': ['Lieu où se trouve le patient : {location}.', 'Ubicación del paciente: {location}.', 'Local do paciente: {location}.', '患者所在地点：{location}。', '患者さんの所在地：{location}。', 'Luogo in cui si trova il paziente: {location}.'],
  'Consent to a virtual visit obtained. Patient identity confirmed.': [
    'Consentement à la consultation virtuelle obtenu. Identité du patient confirmée.',
    'Se obtuvo el consentimiento para la consulta virtual. Identidad del paciente confirmada.',
    'Consentimento para a consulta virtual obtido. Identidade do paciente confirmada.',
    '已获得远程问诊同意。已确认患者身份。',
    'オンライン診療への同意を取得済み。患者さんの本人確認済み。',
    'Ottenuto il consenso alla visita virtuale. Identità del paziente confermata.',
  ],
  'Others present: {others}.': ['Autres personnes présentes : {others}.', 'Otras personas presentes: {others}.', 'Outras pessoas presentes: {others}.', '其他在场人员：{others}。', '同席者：{others}。', 'Altre persone presenti: {others}.'],
  'Call: {start}–{end}.': ['Appel : {start}–{end}.', 'Llamada: {start}–{end}.', 'Chamada: {start}–{end}.', '通话：{start}–{end}。', '通話：{start}～{end}。', 'Chiamata: {start}–{end}.'],
  'Call started at {start}.': ['Appel commencé à {start}.', 'Llamada iniciada a las {start}.', 'Chamada iniciada às {start}.', '通话开始于 {start}。', '通話開始：{start}。', 'Chiamata iniziata alle {start}.'],
  'Call ended at {end}.': ['Appel terminé à {end}.', 'Llamada finalizada a las {end}.', 'Chamada encerrada às {end}.', '通话结束于 {end}。', '通話終了：{end}。', 'Chiamata terminata alle {end}.'],
} satisfies Record<string, Row>;
