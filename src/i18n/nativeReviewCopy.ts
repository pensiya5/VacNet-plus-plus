import type { Locale } from './messages';

export const watchToUnlock = [
  'Чтобы выбрать вердикт «Неясно» или «Читы не замечены», досмотрите ролик до конца.',
  'Watch the clip to the end to select Unclear or No cheating observed.',
] as const;

type NativeLabelEntry = Record<Locale, string> & { readonly aliases?: readonly string[] };

export const nativeLabels: readonly NativeLabelEntry[] = [
  {
    en: 'Cheating', ru: 'Читы используются', es: 'Usando trampas', de: 'Cheats aktiv',
    'pt-BR': 'Usando trapaça', 'zh-CN': '使用作弊',
  },
  {
    en: 'are used', ru: 'используются', es: 'se usan', de: 'werden benutzt',
    'pt-BR': 'são usados', 'zh-CN': '正在使用',
  },
  {
    en: 'Cheats', ru: 'Читы', es: 'Trampas', de: 'Cheats',
    'pt-BR': 'Trapaças', 'zh-CN': '作弊',
  },
  {
    en: 'Unclear', ru: 'Неясно', es: 'Dudoso', de: 'Unklar',
    'pt-BR': 'Incerto', 'zh-CN': '不确定',
  },
  {
    en: 'No cheating observed', ru: 'Читы не замечены', es: 'No se observan trampas', de: 'Keine Cheats beobachtet',
    'pt-BR': 'Nenhuma trapaça observada', 'zh-CN': '未发现作弊',
  },
  {
    en: 'not observed', ru: 'не замечены', es: 'no observadas', de: 'nicht beobachtet',
    'pt-BR': 'não observadas', 'zh-CN': '未发现',
  },
  {
    en: 'Invite', ru: 'Пригласить', es: 'Invitar', de: 'Einladen',
    'pt-BR': 'Convidar', 'zh-CN': '邀请',
    aliases: ['Пригласить участников', 'Invite participants', 'Invite Participants'],
  },
  {
    en: 'Logout', ru: 'Выйти', es: 'Cerrar sesión', de: 'Abmelden',
    'pt-BR': 'Sair', 'zh-CN': '退出登录',
  },
  {
    en: 'clips labeled', ru: 'роликов промаркировано', es: 'clips evaluados', de: 'Clips bewertet',
    'pt-BR': 'clipes avaliados', 'zh-CN': '个片段已标注',
    aliases: ['— clips labeled', '— роликов промаркировано', '— clips evaluados', '— Clips bewertet', '— clipes avaliados', '— 个片段已标注'],
  },
  {
    en: 'Confirm', ru: 'Подтвердить', es: 'Confirmar', de: 'Bestätigen',
    'pt-BR': 'Confirmar', 'zh-CN': '确认',
  },
  {
    en: 'Submit verdict', ru: 'Отправить вердикт', es: 'Enviar veredicto', de: 'Urteil absenden',
    'pt-BR': 'Enviar veredito', 'zh-CN': '提交裁决',
  },
  {
    en: 'Cancel', ru: 'Отмена', es: 'Cancelar', de: 'Abbrechen',
    'pt-BR': 'Cancelar', 'zh-CN': '取消',
  },
  {
    en: 'Clip Details', ru: 'Детали клипа', es: 'Detalles del clip', de: 'Clip-Details',
    'pt-BR': 'Detalhes do clipe', 'zh-CN': '片段详情',
  },
  {
    en: 'Play', ru: 'Воспроизвести', es: 'Reproducir', de: 'Abspielen',
    'pt-BR': 'Reproduzir', 'zh-CN': '播放',
  },
  {
    en: 'Send feedback', ru: 'Отправить отзыв', es: 'Enviar comentarios', de: 'Feedback senden',
    'pt-BR': 'Enviar feedback', 'zh-CN': '发送反馈', aliases: ['Submit Feedback'],
  },
  {
    en: 'Log in', ru: 'Войти', es: 'Iniciar sesión', de: 'Anmelden',
    'pt-BR': 'Entrar', 'zh-CN': '登录', aliases: ['Login', 'Log In'],
  },
  {
    en: 'Copy invite link', ru: 'Скопировать ссылку-приглашение', es: 'Copiar enlace de invitación',
    de: 'Einladungslink kopieren', 'pt-BR': 'Copiar link de convite', 'zh-CN': '复制邀请链接',
    aliases: ['Copy Invite Link'],
  },
  {
    en: 'Done', ru: 'Готово', es: 'Listo', de: 'Fertig', 'pt-BR': 'Concluir', 'zh-CN': '完成',
  },
  {
    en: 'You have reached the Counter-Strike 2', ru: 'Вы открыли портал Counter-Strike 2',
    es: 'Has llegado al portal de Counter-Strike 2', de: 'Du bist auf dem Counter-Strike-2-Portal',
    'pt-BR': 'Você acessou o portal do Counter-Strike 2', 'zh-CN': '你已进入 Counter-Strike 2',
  },
  {
    en: 'labeling portal. If you have been invited to participate, please log in.',
    ru: 'для проверки записей. Если вы получили приглашение, войдите в аккаунт.',
    es: 'para revisar clips. Si recibiste una invitación, inicia sesión.',
    de: 'zur Prüfung von Clips. Wenn du eingeladen wurdest, melde dich an.',
    'pt-BR': 'para analisar clipes. Se você recebeu um convite, faça login.',
    'zh-CN': '片段审核门户。如果你已收到邀请，请登录。',
  },
  {
    en: 'Share this single-use invite link with a trusted friend to grant access to the VACNet review portal.',
    ru: 'Отправьте эту одноразовую ссылку знакомому, которому доверяете, чтобы дать ему доступ к порталу VACNet.',
    es: 'Comparte este enlace de un solo uso con alguien de confianza para darle acceso al portal de revisión de VACNet.',
    de: 'Teile diesen einmalig nutzbaren Einladungslink mit einer Person, der du vertraust, um ihr Zugriff auf das VACNet-Prüfportal zu geben.',
    'pt-BR': 'Compartilhe este link de uso único com uma pessoa de confiança para conceder acesso ao portal de análise do VACNet.',
    'zh-CN': '将此一次性邀请链接分享给信任的朋友，即可授予其访问 VACNet 审核门户的权限。',
  },
  {
    en: 'Report a problem with the clip', ru: 'Сообщить о проблеме с роликом',
    es: 'Informar un problema con el clip', de: 'Problem mit dem Clip melden',
    'pt-BR': 'Relatar um problema com o clipe', 'zh-CN': '报告此片段的问题',
  },
  {
    en: 'Please watch the clip from the beginning.', ru: 'Пожалуйста, смотрите матч с начала.',
    es: 'Por favor, mira el clip desde el principio.', de: 'Bitte sieh dir den Clip von Anfang an an.',
    'pt-BR': 'Assista ao clipe desde o início.', 'zh-CN': '请从头观看片段。',
  },
  {
    en: 'Press play to start reviewing', ru: 'Нажмите на кнопку воспроизведения, чтобы начать просмотр',
    es: 'Pulsa reproducir para comenzar la revisión', de: 'Klicke auf Abspielen, um die Prüfung zu starten',
    'pt-BR': 'Pressione reproduzir para iniciar a análise', 'zh-CN': '点击播放按钮开始审查',
  },
  {
    en: 'This clip shows key moments of the match from the player’s point of view. Their use of cheats is unknown.',
    ru: 'В этом ролике показаны ключевые моменты матча от лица игрока. Использует ли он читы — неизвестно.',
    es: 'Este clip muestra momentos clave de la partida desde el punto de vista del jugador. Se desconoce si usa trampas.',
    de: 'Dieser Clip zeigt Schlüsselmomente des Spiels aus Sicht des Spielers. Ob Cheats verwendet werden, ist unbekannt.',
    'pt-BR': 'Este clipe mostra momentos-chave da partida na visão do jogador. O uso de trapaças é desconhecido.',
    'zh-CN': '此片段从该玩家的视角展示了比赛的关键时刻。尚不清楚其是否使用作弊软件。',
  },
  {
    en: 'Select Cheating once you have enough evidence beyond a reasonable doubt.',
    ru: 'Выберите вердикт «Читы используются», как только увидите достаточно доказательств того, что субъект вне всякого сомнения использует читы.',
    es: 'Elige Tramposo en cuanto tengas pruebas suficientes más allá de toda duda razonable.',
    de: 'Wähle Cheats aktiv, sobald genügend Beweise ohne begründete Zweifel vorliegen.',
    'pt-BR': 'Selecione Usando trapaça assim que tiver provas suficientes além de dúvida razoável.',
    'zh-CN': '一旦获得确凿无疑的证据，请选择“使用作弊”。',
  },
  {
    en: 'VACNet records when you choose Cheating to help train future models.',
    ru: 'Момент выбора вердикта «Читы используются» важен и фиксируется системой для тренировки будущих моделей VACNet.',
    es: 'VACNet registra cuándo eliges Tramposo para entrenar futuros modelos.',
    de: 'VACNet zeichnet auf, wann Cheats gewählt wurden, um künftige Modelle zu trainieren.',
    'pt-BR': 'O VACNet registra o momento em que você marca trapaça para treinar futuros modelos.',
    'zh-CN': 'VACNet 会记录您选择“作弊”的时间点，以帮助训练未来模型。',
  },
  {
    en: 'Select No cheating observed after watching the full clip if you found no convincing evidence. If you are unsure, select Unclear.',
    ru: 'Выберите вердикт «Читы не используются», если вы досмотрели ролик до конца и не заметили убедительных доказательств того, что субъект использует читы. Если сомневаетесь, выберите пункт «Неясно».',
    es: 'Elige No se observan trampas tras ver todo el clip si no hay pruebas convincentes. Si dudas, elige Dudoso.',
    de: 'Wähle Keine Cheats beobachtet nach dem vollständigen Ansehen ohne überzeugende Beweise, sonst Unklar.',
    'pt-BR': 'Selecione Nenhuma trapaça observada após assistir ao clipe inteiro se não houver provas. Se tiver dúvida, escolha Incerto.',
    'zh-CN': '如果完整观看后未发现令人信服的作弊证据，请选择“未发现作弊”；若不确定，请选择“不确定”。',
  },
  {
    en: 'Select Cheating as soon as you are sure beyond a reasonable doubt.',
    ru: 'Выберите вердикт «Читы используются», как только будете уверены в нём вне всякого сомнения.',
    es: 'Selecciona Tramposo en cuanto estés seguro sin duda razonable.',
    de: 'Wähle Cheats aktiv, sobald du dir absolut sicher bist.',
    'pt-BR': 'Selecione Usando trapaça assim que tiver certeza absoluta.',
    'zh-CN': '一旦确信无疑，请立即选择“使用作弊”。',
  },
  {
    en: 'VACNet records the moment you choose Cheating.',
    ru: 'Момент выбора вердикта «Читы используются» важен и фиксируется системой.',
    es: 'VACNet registra el momento en que eliges Tramposo.',
    de: 'VACNet speichert den Zeitpunkt deiner Cheating-Auswahl.',
    'pt-BR': 'O VACNet registra o momento em que você escolhe trapaça.',
    'zh-CN': 'VACNet 会记录您选择作弊的准确时刻。',
  },
  {
    en: 'If the clip contains no clear evidence of cheating, select No cheating observed.',
    ru: 'Не увидели в ролике явного использования читов? Выберите вердикт «Читы не замечены».',
    es: 'Si no ves pruebas claras de trampas, elige No se observan trampas.',
    de: 'Keine klaren Beweise gesehen? Wähle Keine Cheats beobachtet.',
    'pt-BR': 'Não viu evidência clara de trapaça? Escolha Nenhuma trapaça observada.',
    'zh-CN': '如果在片段中没有看到明显作弊证据，请选择“未发现作弊”。',
  },
  {
    en: 'Your verdict will not affect the player.', ru: 'Ваш вердикт не повлияет на игрока.',
    es: 'Tu veredicto no afectará al jugador.', de: 'Dein Urteil hat keine Auswirkung auf den Spieler.',
    'pt-BR': 'Seu veredito não afetará o jogador.', 'zh-CN': '您的裁决不会对玩家产生直接影响。',
  },
  {
    en: 'Players are highlighted.', ru: 'Игроки подсвечены.',
    es: 'Los jugadores están resaltados.', de: 'Spieler sind hervorgehoben.',
    'pt-BR': 'Os jogadores estão destacados.', 'zh-CN': '已开启玩家高亮。',
    aliases: ['Подсвечивание игроков включено.'],
  },
  {
    en: 'Verdicts do not affect the player. Accurate answers help train VACNet.',
    ru: 'Вердикт не влияет на игрока. Точные ответы помогают обучать VACNet.',
    es: 'El veredicto no afecta al jugador. Las respuestas precisas ayudan a entrenar VACNet.',
    de: 'Das Urteil hat keine Folgen für den Spieler. Genaue Antworten helfen beim Training von VACNet.',
    'pt-BR': 'O veredito não afeta o jogador. Respostas precisas ajudam a treinar o VACNet.',
    'zh-CN': '裁决不会影响玩家。准确的回答有助于训练 VACNet。',
    aliases: ['Ваш вердикт не повлияет на игрока. Точные вердикты используются для обучения будущих моделей VACNet.'],
  },
  {
    en: 'If unsure, choose “Unclear”.', ru: 'Если сомневаетесь, выберите «Неясно».',
    es: 'Si tienes dudas, elige «Dudoso».', de: 'Wähle bei Zweifeln „Unklar“.',
    'pt-BR': 'Se tiver dúvidas, escolha “Incerto”.', 'zh-CN': '如有疑问，请选择“不确定”。',
    aliases: ['Вполне нормально и ожидаемо выбирать вердикт «Неясно». Выбирайте другой вердикт, только если уверены в нём.'],
  },
  {
    en: 'Clips do not show typical gameplay.', ru: 'Клипы не отражают типичную игру.',
    es: 'Los clips no representan una partida típica.', de: 'Die Clips zeigen kein typisches Spielgeschehen.',
    'pt-BR': 'Os clipes não mostram uma partida típica.', 'zh-CN': '片段不代表典型的游戏过程。',
    aliases: ['Ролики не отражают типичный игровой процесс.'],
  },
  {
    en: 'Each verdict is equally useful for training future VACNet models.',
    ru: 'Каждый вердикт одинаково полезен для обучения будущих моделей VACNet.',
    es: 'Cada veredicto es igualmente útil para entrenar futuros modelos de VACNet.',
    de: 'Jedes Urteil ist gleichermaßen wertvoll für das Training künftiger VACNet-Modelle.',
    'pt-BR': 'Cada veredito é igualmente útil para treinar futuros modelos do VACNet.',
    'zh-CN': '每份裁决对训练未来的 VACNet 模型都同样重要。',
  },
  {
    en: 'Review your answers', ru: 'Проверьте свои ответы', es: 'Revisa tus respuestas',
    de: 'Überprüfe deine Antworten', 'pt-BR': 'Revise suas respostas', 'zh-CN': '检查您的回答',
  },
  {
    en: 'Submitting…', ru: 'Отправка...', es: 'Enviando…', de: 'Wird gesendet…', 'pt-BR': 'Enviando…', 'zh-CN': '正在提交…',
  },
  {
    en: 'Please wait…', ru: 'Пожалуйста, подождите...', es: 'Espera…', de: 'Bitte warten…', 'pt-BR': 'Aguarde…', 'zh-CN': '请稍候…',
  },
  {
    en: 'Watch the clip to the end to select Unclear or No cheating observed.',
    ru: 'Чтобы выбрать вердикт «Неясно» или «Читы не замечены», досмотрите ролик до конца.',
    es: 'Mira el clip hasta el final para seleccionar Dudoso o Sin trampas.',
    de: 'Sieh dir den Clip bis zum Ende an, um Unklar oder Kein Cheater zu wählen.',
    'pt-BR': 'Assista ao clipe até o fim para escolher Incerto ou Sem trapaça.',
    'zh-CN': '请观看至视频结束，再选择“不确定”或“未作弊”。',
  },
  {
    en: 'Is the Subject cheating', ru: 'Можно ли утверждать, что игрок использует читы', es: '¿El sujeto está haciendo trampas',
    de: 'Cheatet die Person', 'pt-BR': 'O jogador está trapaceando', 'zh-CN': '该玩家是否在作弊',
  },
  {
    en: 'Aim assist', ru: 'Автонаведение', es: 'Asistencia de puntería', de: 'Zielhilfe',
    'pt-BR': 'Assistência de mira', 'zh-CN': '自瞄辅助', aliases: ['Помощь в прицеливании'],
  },
  {
    en: 'Wall hack', ru: 'Просмотр сквозь стены', es: 'Wallhack', de: 'Wallhack',
    'pt-BR': 'Wallhack', 'zh-CN': '透视外挂', aliases: ['Видит сквозь стены'],
  },
  {
    en: 'Auto bunny hop', ru: 'Автораспрыжка', es: 'Auto bunny hop', de: 'Auto-Bunnyhop',
    'pt-BR': 'Auto bunny hop', 'zh-CN': '自动连跳', aliases: ['Автопрыжок'],
  },
  {
    en: 'Bot player', ru: 'Бот-игрок', es: 'Jugador bot', de: 'Bot-Spieler',
    'pt-BR': 'Jogador bot', 'zh-CN': '机器人玩家', aliases: ['Бот', 'Bot'],
  },
  { en: 'Yes', ru: 'Да', es: 'Sí', de: 'Ja', 'pt-BR': 'Sim', 'zh-CN': '是' },
  { en: 'No', ru: 'Нет', es: 'No', de: 'Nein', 'pt-BR': 'Não', 'zh-CN': '否' },
  {
    en: 'beyond a reasonable doubt', ru: 'без обоснованных сомнений', es: 'más allá de toda duda razonable',
    de: 'ohne begründete Zweifel', 'pt-BR': 'além de dúvida razoável', 'zh-CN': '确凿无疑',
  },
  {
    en: '? Answer', ru: '? Ответьте,', es: '? Responde', de: '? Antworte,', 'pt-BR': '? Responda', 'zh-CN': '？请作答',
  },
  {
    en: "as soon as you're sure", ru: 'как только будете уверены', es: 'en cuanto estés seguro',
    de: 'sobald du sicher bist', 'pt-BR': 'assim que tiver certeza', 'zh-CN': '一旦确认即可作答',
  },
];

export const DECISION_PREFIXES: Record<Locale, string> = {
  ru: 'Я уверен(а), что субъект использует читы на отметке ',
  en: 'I’m sure the subject is cheating at ',
  es: 'Estoy seguro de que el sujeto hace trampas en ',
  de: 'Ich bin sicher, dass die Person cheatet bei ',
  'pt-BR': 'Tenho certeza de que o jogador está trapaceando em ',
  'zh-CN': '我确定该玩家在以下时间点作弊：',
};
export const DECISION_PREFIX_SOURCES = [
  ...Object.values(DECISION_PREFIXES),
  "I'm sure the subject is cheating at ",
];
