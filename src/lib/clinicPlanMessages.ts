// The clinic plan: its card on the Subscription screen (ClinicPlanCard), the
// line about it after setup (PlanStep), and the seat warning when inviting a
// colleague (PracticeInvitations).
// Static interface copy only — never patient records, model output or form values.
// Order: French, Spanish, Brazilian Portuguese, Simplified Chinese, Japanese, Italian.
// Implementation drafts, not native-speaker sign-off; see docs/multilingual-interface.md.
type Row = readonly [string, string, string, string, string, string];
export const CLINIC_PLAN_MESSAGES = {
  'Clinic plan': ['Forfait clinique', 'Plan para clínicas', 'Plano para clínicas', '诊所方案', 'クリニックプラン', 'Piano per cliniche'],
  'Your notes are covered by the clinic plan of {clinic}.': [
    'Vos notes sont couvertes par le forfait clinique de {clinic}.',
    'Sus notas están cubiertas por el plan para clínicas de {clinic}.',
    'Suas notas são cobertas pelo plano para clínicas de {clinic}.',
    '您的病历由 {clinic} 的诊所方案覆盖。',
    'あなたのノートは {clinic} のクリニックプランでカバーされています。',
    'Le sue note sono coperte dal piano per cliniche di {clinic}.',
  ],
  'One bill for the clinic, a seat for each clinician. The practice owner buys it here; colleagues join through Clinic invitations on the dashboard. Staff do not take a seat.': [
    'Une seule facture pour la clinique, une place par clinicien. Le propriétaire du cabinet l’achète ici; les collègues se joignent par les invitations de clinique du tableau de bord. Le personnel n’occupe pas de place.',
    'Una sola factura para la clínica, un puesto por profesional. El propietario de la consulta lo compra aquí; los colegas se unen mediante las invitaciones de clínica del panel. El personal no ocupa puesto.',
    'Uma única fatura para a clínica, uma vaga por profissional. O proprietário do consultório compra aqui; os colegas entram pelos convites da clínica no painel. A equipe de apoio não ocupa vaga.',
    '诊所一份账单，每位临床医生一个席位。由诊所所有者在此购买；同事通过仪表板上的“诊所邀请”加入。工作人员不占席位。',
    'クリニックで請求は一つ、臨床医ごとに1席です。診療所のオーナーがここで購入し、同僚はダッシュボードのクリニック招待から参加します。スタッフは席を使いません。',
    'Un’unica fattura per la clinica, un posto per ogni clinico. Il titolare dello studio lo acquista qui; i colleghi si uniscono tramite gli inviti della clinica nella dashboard. Il personale non occupa posti.',
  ],
  'per clinician per month': ['par clinicien par mois', 'por profesional al mes', 'por profissional por mês', '每位临床医生每月', '臨床医1名あたり月額', 'per clinico al mese'],
  'Seats: {used} of {seats} in use': [
    'Places : {used} sur {seats} utilisées',
    'Puestos: {used} de {seats} en uso',
    'Vagas: {used} de {seats} em uso',
    '席位：已使用 {used}/{seats}',
    '席：{seats} 席中 {used} 席を使用中',
    'Posti: {used} su {seats} in uso',
  ],
  '{count} clinicians in this practice are not covered. They keep their own plan or free notes until seats are added.': [
    '{count} cliniciens de ce cabinet ne sont pas couverts. Ils gardent leur propre forfait ou leurs notes gratuites jusqu’à l’ajout de places.',
    '{count} profesionales de esta consulta no están cubiertos. Conservan su propio plan o sus notas gratuitas hasta que se añadan puestos.',
    '{count} profissionais deste consultório não estão cobertos. Eles mantêm o próprio plano ou as notas gratuitas até que vagas sejam adicionadas.',
    '本诊所有 {count} 位临床医生未被覆盖。在增加席位之前，他们沿用自己的方案或免费病历。',
    'この診療所の臨床医 {count} 名はカバーされていません。席が追加されるまで、各自のプランまたは無料ノートを使います。',
    '{count} clinici di questo studio non sono coperti. Mantengono il proprio piano o le note gratuite finché non si aggiungono posti.',
  ],
  'Manage clinic billing': ['Gérer la facturation de la clinique', 'Gestionar la facturación de la clínica', 'Gerenciar a cobrança da clínica', '管理诊所账单', 'クリニックの請求を管理', 'Gestisci la fatturazione della clinica'],
  'Only the practice owner can change seats or billing.': [
    'Seul le propriétaire du cabinet peut modifier les places ou la facturation.',
    'Solo el propietario de la consulta puede cambiar los puestos o la facturación.',
    'Somente o proprietário do consultório pode alterar as vagas ou a cobrança.',
    '只有诊所所有者可以更改席位或账单。',
    '席や請求を変更できるのは診療所のオーナーだけです。',
    'Solo il titolare dello studio può modificare i posti o la fatturazione.',
  ],
  '{count} clinicians in this practice now. Staff do not take a seat.': [
    '{count} cliniciens dans ce cabinet actuellement. Le personnel n’occupe pas de place.',
    '{count} profesionales en esta consulta ahora. El personal no ocupa puesto.',
    '{count} profissionais neste consultório agora. A equipe de apoio não ocupa vaga.',
    '本诊所目前有 {count} 位临床医生。工作人员不占席位。',
    '現在この診療所の臨床医は {count} 名です。スタッフは席を使いません。',
    '{count} clinici in questo studio ora. Il personale non occupa posti.',
  ],
  'Seats': ['Places', 'Puestos', 'Vagas', '席位', '席数', 'Posti'],
  'Buy clinic plan': ['Acheter le forfait clinique', 'Comprar el plan para clínicas', 'Comprar o plano para clínicas', '购买诊所方案', 'クリニックプランを購入', 'Acquista il piano per cliniche'],
  'Only the practice owner can buy the clinic plan.': [
    'Seul le propriétaire du cabinet peut acheter le forfait clinique.',
    'Solo el propietario de la consulta puede comprar el plan para clínicas.',
    'Somente o proprietário do consultório pode comprar o plano para clínicas.',
    '只有诊所所有者可以购买诊所方案。',
    'クリニックプランを購入できるのは診療所のオーナーだけです。',
    'Solo il titolare dello studio può acquistare il piano per cliniche.',
  ],
  'Working in a clinic? If it has a clinic plan, accept its invitation on the dashboard and your notes are covered. A clinic plan is {price} per clinician a month, bought by the practice owner on the Subscription screen.': [
    'Vous travaillez en clinique? Si elle a un forfait clinique, acceptez son invitation dans le tableau de bord et vos notes sont couvertes. Le forfait clinique coûte {price} par clinicien par mois; le propriétaire du cabinet l’achète à l’écran Abonnement.',
    '¿Trabaja en una clínica? Si tiene un plan para clínicas, acepte su invitación en el panel y sus notas quedan cubiertas. El plan para clínicas cuesta {price} por profesional al mes; lo compra el propietario de la consulta en la pantalla Suscripción.',
    'Trabalha em uma clínica? Se ela tiver um plano para clínicas, aceite o convite no painel e suas notas ficam cobertas. O plano para clínicas custa {price} por profissional por mês; o proprietário do consultório compra na tela Assinatura.',
    '在诊所工作？如果诊所有诊所方案，请在仪表板上接受邀请，您的病历即被覆盖。诊所方案为每位临床医生每月 {price}，由诊所所有者在“订阅”页面购买。',
    'クリニックで勤務していますか？クリニックプランがある場合は、ダッシュボードで招待を承諾するとノートがカバーされます。クリニックプランは臨床医1名あたり月額 {price} で、診療所のオーナーがサブスクリプション画面で購入します。',
    'Lavora in una clinica? Se ha un piano per cliniche, accetti l’invito nella dashboard e le sue note sono coperte. Il piano per cliniche costa {price} per clinico al mese e lo acquista il titolare dello studio nella schermata Abbonamento.',
  ],
  'A clinic invitation is waiting for you. Review it under Clinic invitations on the dashboard before you subscribe: if the clinic has a clinic plan, it covers your notes.': [
    'Une invitation de clinique vous attend. Examinez-la sous Invitations de clinique dans le tableau de bord avant de vous abonner : si la clinique a un forfait clinique, il couvre vos notes.',
    'Le espera una invitación de clínica. Revísela en Invitaciones de clínica del panel antes de suscribirse: si la clínica tiene un plan para clínicas, cubre sus notas.',
    'Um convite de clínica está esperando por você. Revise-o em Convites da clínica no painel antes de assinar: se a clínica tiver um plano para clínicas, ele cobre suas notas.',
    '有一份诊所邀请在等您。订阅前请在仪表板的“诊所邀请”中查看：如果该诊所有诊所方案，它将覆盖您的病历。',
    'クリニックからの招待が届いています。購読する前にダッシュボードのクリニック招待で確認してください。クリニックプランがあれば、あなたのノートもカバーされます。',
    'Un invito di una clinica la attende. Lo esamini in Inviti della clinica nella dashboard prima di abbonarsi: se la clinica ha un piano per cliniche, copre le sue note.',
  ],
  'Every seat on this clinic plan is in use. This colleague keeps their own plan or free notes until the owner adds a seat in Manage clinic billing.': [
    'Toutes les places de ce forfait clinique sont utilisées. Ce collègue garde son propre forfait ou ses notes gratuites jusqu’à ce que le propriétaire ajoute une place dans Gérer la facturation de la clinique.',
    'Todos los puestos de este plan para clínicas están en uso. Este colega conserva su propio plan o sus notas gratuitas hasta que el propietario añada un puesto en Gestionar la facturación de la clínica.',
    'Todas as vagas deste plano para clínicas estão em uso. Este colega mantém o próprio plano ou as notas gratuitas até que o proprietário adicione uma vaga em Gerenciar a cobrança da clínica.',
    '此诊所方案的所有席位均已使用。在所有者于“管理诊所账单”中增加席位之前，这位同事沿用自己的方案或免费病历。',
    'このクリニックプランの席はすべて使用中です。オーナーが「クリニックの請求を管理」で席を追加するまで、この同僚は自分のプランまたは無料ノートを使います。',
    'Tutti i posti di questo piano per cliniche sono in uso. Questo collega mantiene il proprio piano o le note gratuite finché il titolare non aggiunge un posto in Gestisci la fatturazione della clinica.',
  ],
} as const satisfies Record<string, Row>;
