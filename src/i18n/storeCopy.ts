import type { Locale } from './messages';

// Saved 1.0.0 drafts and the original catalog include these descriptions.
export const legacyGoalDescriptions = ["Set a daily clip target in Statistics, track your streak and get halfway and completion notifications.","Задайте цель в статистике, поддерживайте серию дней и получайте уведомления на половине и при выполнении цели.","Fija una meta diaria en Estadísticas, sigue tu racha y recibe avisos a mitad de camino y al completarla.","Lege in der Statistik ein Tagesziel fest, verfolge deine Serie und erhalte Hinweise bei der Hälfte und beim Erreichen des Ziels.","Defina a meta diária em Estatísticas, acompanhe a sequência e receba avisos na metade e ao concluir.","在统计中设置每日目标，查看连续达标天数，并在完成一半和全部时收到通知。"];

const labels = {
  store: ["Store","Магазин","Tienda","Store","Loja","商店"],
  goal: ["Daily goal","Цель на день","Meta diaria","Tagesziel","Meta diária","每日目标"],
  clips: ["Clips per day","Клипов в день","Clips por día","Clips pro Tag","Clipes por dia","每日片段数"],
  streak: ["Day streak","Дней подряд","Días seguidos","Tage in Folge","Dias seguidos","连续天数"],
  done: ["Daily goal reached!","Цель на сегодня выполнена!","¡Meta diaria cumplida!","Tagesziel erreicht!","Meta diária alcançada!","已达成今日目标！"],
  half: ["Halfway to your goal","Половина цели пройдена","Mitad de la meta","Halbes Tagesziel erreicht","Metade da meta alcançada","已完成一半"],
  goalInfo: ["Set a daily clip target, track your streak and get notified at 50% and 100%.","Задайте число клипов на день, следите за серией дней и получайте уведомления на 50% и 100% цели.","Fija una meta diaria de clips, sigue tu racha y recibe avisos al llegar al 50 % y al 100 %.","Lege ein Tagesziel für Clips fest, verfolge deine Serie und erhalte Hinweise bei 50 % und 100 %.","Defina uma meta diária de clipes, acompanhe sua sequência e receba avisos ao atingir 50% e 100%.","设置每日片段目标，查看连续达标天数，并在完成 50% 和 100% 时收到通知。"],
  belowVerdict: ["Show progress below “Your verdict”","Показывать прогресс под панелью «Ваш вердикт»","Mostrar el progreso debajo de «Tu veredicto»","Fortschritt unter „Dein Urteil“ anzeigen","Mostrar progresso abaixo de “Seu veredito”","在“您的裁决”下方显示进度"],
  dailyInfo: ["Counts distinct tasks with a local verdict today. Bad clips are excluded.","Учитываются разные задания с ответом за сегодня. Жалобы на клип не считаются.","Cuenta tareas distintas con respuesta local hoy, excepto clips defectuosos.","Zählt verschiedene Aufgaben mit lokalem Urteil heute, ohne defekte Clips.","Conta tarefas distintas com veredito local hoje, exceto clipes ruins.","统计今天已在本地判定的不同任务，不计问题片段。"],
  connect: ["Load from link","Загрузить по ссылке","Cargar enlace","Link laden","Carregar por link","从链接加载"],
  offline: ["Built-in catalog","Встроенный каталог","Catálogo integrado","Integrierter Katalog","Catálogo integrado","内置目录"],
  connected: ["Connected","Подключено","Conectado","Verbunden","Conectado","已连接"],
  invalidStoreUrl: ["Unsupported catalog URL. Use the official GitHub catalog URL or a local server like http://127.0.0.1:47815/catalog.json.","Неподдерживаемая ссылка. Укажите официальный каталог GitHub или локальный сервер http://127.0.0.1:47815/catalog.json.","URL de catálogo no válida. Usa la URL oficial del catálogo en GitHub o un servidor local como http://127.0.0.1:47815/catalog.json.","Ungültige Katalog-URL. Verwende die offizielle GitHub-Katalog-URL oder einen lokalen Server wie http://127.0.0.1:47815/catalog.json.","URL de catálogo inválida. Use a URL oficial do catálogo no GitHub ou um servidor local como http://127.0.0.1:47815/catalog.json.","目录链接不受支持。请使用官方 GitHub 目录链接或本地服务器 http://127.0.0.1:47815/catalog.json。"],
  storeDisconnected: ["The extension did not respond. Reload the extension and refresh this tab.","Расширение не ответило. Перезагрузите расширение и обновите вкладку.","La extensión no respondió. Vuelve a cargar la extensión y actualiza esta pestaña.","Die Erweiterung antwortet nicht. Lade die Erweiterung und diesen Tab neu.","A extensão não respondeu. Recarregue a extensão e atualize esta aba.","扩展程序未响应。请重新加载扩展程序并刷新此标签页。"],
  catalogUnavailable: ["Could not read the catalog. Check the server or use the built-in catalog.","Не удалось получить каталог. Проверьте сервер или используйте встроенный каталог.","No se pudo leer el catálogo. Comprueba el servidor o usa el catálogo integrado.","Katalog konnte nicht geladen werden. Prüfe den Server oder nutze den integrierten Katalog.","Não foi possível ler o catálogo. Verifique o servidor ou use o catálogo integrado.","无法读取目录。请检查服务器或使用内置目录。"],
  invalidCatalog: ["The server returned an invalid catalog. Check the format of catalog.json.","Сервер ответил, но каталог не прошёл проверку. Проверьте формат catalog.json.","El catálogo recibido no es válido. Comprueba el formato de catalog.json.","Der empfangene Katalog ist ungültig. Prüfe das Format von catalog.json.","O catálogo recebido é inválido. Verifique o formato de catalog.json.","服务器返回的目录无效。请检查 catalog.json 的格式。"],
  packageUnavailable: ["Could not download the plugin. Check the server and reload the catalog.","Не удалось скачать плагин. Проверьте сервер и загрузите каталог заново.","No se pudo descargar el complemento. Comprueba el servidor y vuelve a cargar el catálogo.","Das Plugin konnte nicht geladen werden. Prüfe den Server und lade den Katalog neu.","Não foi possível baixar o plugin. Verifique o servidor e recarregue o catálogo.","无法下载插件。请检查服务器并重新加载目录。"],
  invalidPackage: ["Plugin verification failed. Update the extension and reload the catalog.","Плагин не прошёл проверку. Обновите расширение и загрузите каталог заново.","El complemento no pasó la verificación. Actualiza la extensión y vuelve a cargar el catálogo.","Plugin-Prüfung fehlgeschlagen. Aktualisiere die Erweiterung und lade den Katalog neu.","Falha na verificação do plugin. Atualize a extensão e recarregue o catálogo.","插件验证失败。请更新扩展程序并重新加载目录。"],
  link: ["Catalog URL","Ссылка на каталог","URL del catálogo","Katalog-URL","URL do catálogo","目录链接"],
  private: ["Load the official public plugin catalog from GitHub or enter a local catalog URL.","Загрузите публичный каталог плагинов с GitHub или укажите локальную ссылку на каталог.","Carga el catálogo público de complementos desde GitHub o indica una URL de catálogo local.","Lade den öffentlichen Plugin-Katalog von GitHub oder gib eine lokale Katalog-URL an.","Carregue o catálogo público de plugins do GitHub ou informe uma URL de catálogo local.","从 GitHub 加载公开插件目录，或输入本地目录链接。"],
  magnifier: ["Magnifier","Лупа","Lupa","Lupe","Lupa","放大镜"],
  magInfo: ["Hold the right mouse button over the video. Scroll to zoom from 2× to 8×.","Зажмите правую кнопку мыши на видео. Колесо меняет увеличение от 2× до 8×.","Mantén el botón derecho y usa la rueda para ampliar de 2× a 8×.","Rechte Maustaste im Video halten und per Mausrad von 2× bis 8× zoomen.","Segure o botão direito sobre o vídeo e use a roda para ampliar de 2× a 8×.","在视频上按住右键，滚轮调整 2× 至 8×。"],
  zoom: ["Magnification","Увеличение","Aumento","Vergrößerung","Ampliação","放大倍数"],
  size: ["Diameter (px)","Диаметр (пикс.)","Diámetro (px)","Durchmesser (px)","Diâmetro (px)","直径（像素）"],
  slow: ["Hold Slow Motion","Замедление по Shift","Cámara lenta con Shift","Zeitlupe mit Umschalt","Câmera lenta com Shift","按住 Shift 慢放"],
  slowInfo: ["Hold Shift to slow playback. Release to restore speed.","Удерживайте Shift для замедления. Отпустите для возврата к прежней скорости.","Mantén Shift para ralentizar y suelta para restaurar.","Umschalt für Zeitlupe halten, zum Fortsetzen loslassen.","Segure Shift para desacelerar e solte para restaurar a velocidade.","按住 Shift 慢放，松开恢复原速。"],
  rate: ["Slow speed","Скорость замедления","Velocidad lenta","Zeitlupentempo","Velocidade lenta","慢放速度"],
  mouse: ["Mouse Control","Управление мышью","Control del ratón","Maussteuerung","Controle do mouse","鼠标控制"],
  mouseInfo: ["Customize the wheel, Shift + wheel and middle click on video.","Настройте колесо, Shift с колесом и среднюю кнопку для работы с видео.","Personaliza la rueda, Shift y rueda y el clic central.","Mausrad, Umschalt mit Mausrad und Mittelklick anpassen.","Configure a roda, Shift com a roda e o clique do meio.","自定义滚轮、Shift 加滚轮和中键。"],
  step: ["Seek step (seconds)","Шаг перемотки (сек.)","Salto (segundos)","Sprung (Sekunden)","Salto (segundos)","跳转秒数"],
  hotkeys: ["Custom Hotkeys","Свои горячие клавиши","Atajos propios","Eigene Tastenkürzel","Atalhos personalizados","自定义快捷键"],
  hotInfo: ["Assign letter keys to player actions. Use the Latin key printed on the keyboard.","Назначьте действия плеера на клавиши с латинскими буквами.","Asigna letras latinas a las acciones del reproductor.","Playeraktionen auf Buchstabentasten legen.","Atribua letras latinas às ações do player.","使用拉丁字母键控制播放器。"],
  play: ["Play or pause","Пуск или пауза","Reproducir o pausar","Start oder Pause","Reproduzir ou pausar","播放或暂停"],
  back: ["Back 5 s","Назад на 5 с","Atrás 5 s","5 s zurück","Voltar 5 s","后退 5 秒"],
  forward: ["Forward 5 s","Вперёд на 5 с","Avanzar 5 s","5 s vor","Avançar 5 s","前进 5 秒"],
  event: ["Jump to event","К событию","Ir al evento","Zum Ereignis","Ir ao evento","跳到事件"],
  duplicate: ["Choose a different key for each action.","Выберите разные клавиши для действий.","Usa una tecla distinta para cada acción.","Für jede Aktion eine andere Taste wählen.","Escolha uma tecla diferente para cada ação.","请为每个操作选择不同按键。"],
  stream: ["Streamer Mode","Режим стримера","Modo streamer","Streaming-Modus","Modo streamer","直播模式"],
  streamInfo: ["Replace only your nickname with “Reviewer”.","Заменяет только ваш ник на «Проверяющий».","Sustituye solo tu apodo por «Revisor».","Ersetzt nur den Spitznamen durch „Prüfer“.","Substitui apenas seu apelido por “Avaliador”.","仅将昵称替换为“审查员”。"],
  wheel: ["Mouse wheel","Колесо мыши","Rueda del ratón","Mausrad","Roda do mouse","鼠标滚轮"],
  shiftWheel: ["Shift + wheel","Shift + колесо","Shift + rueda","Umschalt + Mausrad","Shift + roda","Shift + 滚轮"],
  middle: ["Middle click","Средняя кнопка","Clic central","Mittelklick","Clique do meio","中键"],
  invert: ["Reverse wheel direction","Инвертировать прокрутку","Invertir desplazamiento","Scrollrichtung umkehren","Inverter rolagem","反转滚动方向"],
  seek: ["Seek","Перемотка","Desplazar","Spulen","Avançar ou recuar","快进或后退"],
  speed: ["Speed","Скорость","Velocidad","Tempo","Velocidade","播放速度"],
  stepFrame: ["Frame by frame","По кадрам","Fotograma a fotograma","Einzelbilder","Quadro a quadro","逐帧"],
  off: ["Off","Выключено","Desactivado","Aus","Desativado","关闭"],
  fit: ["Image fit","Размещение","Ajuste de imagen","Bildanpassung","Ajuste da imagem","图片尺寸"],
  cover: ["Fill screen","Заполнить экран","Rellenar pantalla","Bildschirm füllen","Preencher tela","铺满屏幕"],
  contain: ["Fit whole image","Показать целиком","Mostrar completa","Ganzes Bild","Mostrar inteira","完整显示"],
  position: ["Vertical position (%)","Положение по вертикали (%)","Posición vertical (%)","Vertikale Position (%)","Posição vertical (%)","垂直位置 (%)"],
  background: ["Custom Background","Свой фон","Fondo personalizado","Eigener Hintergrund","Fundo personalizado","自定义背景"],
  bgInfo: ["Choose a local JPG, PNG or WebP up to 2 MB.","Выберите JPG, PNG или WebP с компьютера до 2 МБ.","Elige un JPG, PNG o WebP local de hasta 2 MB.","Lokales JPG, PNG oder WebP bis 2 MB auswählen.","Escolha JPG, PNG ou WebP local de até 2 MB.","选择不超过 2 MB 的本地 JPG、PNG 或 WebP。"],
  dim: ["Darkening (%)","Затемнение (%)","Oscurecimiento (%)","Abdunklung (%)","Escurecimento (%)","变暗 (%)"],
  file: ["Choose file","Выбрать файл","Elegir archivo","Datei wählen","Escolher arquivo","选择文件"],
  remove: ["Remove file","Убрать файл","Quitar archivo","Datei entfernen","Remover arquivo","移除文件"],
  invalid: ["Check the file format, size and free space.","Проверьте формат, размер файла и свободное место.","Comprueba el formato, tamaño y espacio disponible.","Dateiformat, Größe und freien Platz prüfen.","Verifique o formato, o tamanho e o espaço livre.","检查文件格式、大小和可用空间。"],
  player: ["Player","Плеер","Reproductor","Player","Player","播放器"],
  look: ["Appearance","Оформление","Aspecto","Darstellung","Aparência","外观"],
  all: ["All","Все","Todos","Alle","Todos","全部"],
} satisfies Record<string, [string, string, string, string, string, string]>;

const index: Record<Locale, number> = { en: 0, ru: 1, es: 2, de: 3, 'pt-BR': 4, 'zh-CN': 5 };

export function storeCopy(locale: Locale) {
  return Object.fromEntries(Object.entries(labels).map(([key, values]) => [key, values[index[locale]]])) as Record<keyof typeof labels, string>;
}

export function legacyGoalDescription(locale: Locale) {
  return legacyGoalDescriptions[index[locale]]!;
}
