import type { Locale } from './i18n.ts';
import type { SectionId } from './sections.ts';

/** Опис одного кроку інтерактивного туру по інтерфейсу. */
export interface TourStep {
  id: string;
  selector: string;
  section?: SectionId;
  title: Record<Locale, string>;
  body: Record<Locale, string>;
}

/** Локалізована довідка для однієї вкладки застосунку. */
export interface LocalizedSectionHelp {
  title: string;
  summary: string;
  howTo: readonly string[];
  tips: readonly string[];
}

export const TOUR_STEPS: readonly TourStep[] = [
  {
    id: 'nav',
    selector: '[data-tour="nav"]',
    title: {
      uk: 'Бічна навігація',
      en: 'Navigation Rail',
    },
    body: {
      uk: 'Усі розділи симулятора зібрані ліворуч: Панель, вибори, Зал голосувань, Карта, Реєстр, Архів, Аналітика та Кампанія. Внизу — тема, звук, мова (UK/EN) та палітра команд.',
      en: 'All simulator sections live on the left rail: Dashboard, elections, Voting Hall, Map, Registry, Archive, Analytics, and Campaign. Controls for theme, sound, language (UK/EN), and the command palette sit at the bottom.',
    },
  },
  {
    id: 'dashboard',
    selector: '[data-tour="nav-dashboard"]',
    section: 'dashboard',
    title: {
      uk: 'Панель — паспорт країни',
      en: 'Dashboard — Country Passport',
    },
    body: {
      uk: 'Головний огляд світу: карта, ключові цифри держави, склад партій, поточний режим та останні події.',
      en: 'Overview of your world: live map, key demographic figures, party roster, current regime, and recent events.',
    },
  },
  {
    id: 'elections',
    selector: '[data-tour="nav-chamber"]',
    section: 'chamber',
    title: {
      uk: 'Палата, Сенат і Глава держави',
      en: 'Chamber, Senate & Head of State',
    },
    body: {
      uk: 'Проводьте вибори з покадровою «Виборчою ніччю», прогнозом Монте-Карло та Передвиборчим штабом (Режим Бога).',
      en: 'Run elections with step-by-step Election Night counting, Monte Carlo forecasts, and Campaign HQ overrides (God Mode).',
    },
  },
  {
    id: 'votes',
    selector: '[data-tour="nav-votes"]',
    section: 'votes',
    title: {
      uk: 'Зал голосувань',
      en: 'Voting Hall',
    },
    body: {
      uk: 'Формуйте коаліцію та уряд, виносьте на голосування закони, референдуми, укази, вотуми недовіри й імпічмент.',
      en: 'Form coalitions and governments, then vote on bills, referendums, decrees, no-confidence motions, and impeachment.',
    },
  },
  {
    id: 'map',
    selector: '[data-tour="nav-map"]',
    section: 'map',
    title: {
      uk: 'Інтерактивна карта',
      en: 'Interactive Map',
    },
    body: {
      uk: 'Перемикайте шари (лідер, відрив, явка, зміна), режим картограми з плиток і порівнюйте результати різних виборів.',
      en: 'Switch between layers (leader, margin, turnout, swing), toggle the tile cartogram, and inspect archived elections.',
    },
  },
  {
    id: 'registry',
    selector: '[data-tour="nav-registry"]',
    section: 'registry',
    title: {
      uk: 'Реєстр, редактор карти та .zenscenario',
      en: 'Registry, Map Editor & .zenscenario',
    },
    body: {
      uk: 'Створюйте й змінюйте партії, політиків, регіони й стосунки. У вкладці «Редактор карти» можна малювати регіони поверх PNG-підкладки, а в «Сценарії» — змінити назву країни й експортувати .zenscenario.',
      en: 'Edit parties, politicians, regions, and relations. Use Map Editor to trace regions over a PNG underlay, and Scenarios to rename the country or export/import .zenscenario files.',
    },
  },
  {
    id: 'archive',
    selector: '[data-tour="nav-archive"]',
    section: 'archive',
    title: {
      uk: 'Архів і протоколи ЦВК',
      en: 'Archive & Official Protocols',
    },
    body: {
      uk: 'Єдиний журнал подій із фільтрами, пошуком і закріпленням записів. Будь-які вибори чи голосування можна відкрити як офіційний протокол і зберегти в PDF.',
      en: 'Unified event log with filters, search, and pinning. Open any election or vote as an official protocol ready to print or save as PDF.',
    },
  },
  {
    id: 'analytics',
    selector: '[data-tour="nav-analytics"]',
    section: 'analytics',
    title: {
      uk: 'Аналітика та тренди',
      en: 'Analytics & Trends',
    },
    body: {
      uk: 'Слідкуйте за динамікою партій, регіональними свопами, волатильністю та життєвим циклом урядів. Графіки й таблиці експортуються у SVG та CSV.',
      en: 'Track party trends, regional swings, volatility, and government lifecycles. Export charts as SVG and tables as CSV.',
    },
  },
  {
    id: 'status',
    selector: '[data-tour="status"]',
    title: {
      uk: 'Undo/Redo та резервні копії',
      en: 'Undo/Redo & Backups',
    },
    body: {
      uk: 'У нижній панелі завжди показано назву країни, режим, ігрову дату, кнопки «Скасувати» / «Повторити» (Ctrl+Z) та діалог «Копії та перевірка» для резервних копій і цілісності БД.',
      en: 'The status bar shows the active country, regime, world date, Undo/Redo buttons (Ctrl+Z), and Backups & Check for snapshots and database integrity.',
    },
  },
  {
    id: 'help',
    selector: '[data-tour="help-btn"]',
    title: {
      uk: 'Довідка (F1) та палітра команд (Ctrl+K)',
      en: 'Help (F1) & Command Palette (Ctrl+K)',
    },
    body: {
      uk: 'Натисніть цю кнопку або F1 на будь-якій вкладці, щоб отримати інструкцію саме для неї. Через Ctrl+K відкривається швидкий пошук по всіх командах і розділах.',
      en: 'Click this button or press F1 on any tab for tailored guidance. Press Ctrl+K anytime for instant command palette search.',
    },
  },
];

export const SECTION_HELP: Record<SectionId, Record<Locale, LocalizedSectionHelp>> = {
  dashboard: {
    uk: {
      title: 'Панель',
      summary: 'Зведений паспорт активного світу: карта, ключові цифри, склад партій, режим держави та останні події.',
      howTo: [
        'Оцініть поточний баланс сил на напівколі палати та базовій карті.',
        'Перевірте стан режиму (демократія / авторитаризм) і рівень безпеки держави.',
        'Переходьте до виборів, карти або реєстру через бічне меню чи палітру Ctrl+K.',
      ],
      tips: [
        'Кожен розділ можна відкрити миттєво комбінацією Alt+1…9 або Alt+0 (Кампанія).',
        'У нижній панелі клік по даті світу одразу відкриває календар кампанії.',
      ],
    },
    en: {
      title: 'Dashboard',
      summary: 'Executive overview of the active world: map, key stats, party lineup, regime status, and recent events.',
      howTo: [
        'Review the current seat balance in the hemicycle and baseline map.',
        'Check the political regime and security state of the country.',
        'Jump to elections, map, or registry using the sidebar or Ctrl+K.',
      ],
      tips: [
        'Switch sections instantly with Alt+1…9 or Alt+0 (Campaign).',
        'Clicking the world date in the status bar opens the campaign calendar.',
      ],
    },
  },
  chamber: {
    uk: {
      title: 'Палата (парламентські вибори)',
      summary: 'Симуляція виборів до нижньої палати з покадровим підрахунком «Виборча ніч», прогнозом Монте-Карло та Передвиборчим штабом.',
      howTo: [
        'Задайте або згенеруйте сід та перевірте виборчу систему й поріг.',
        'За потреби відкрийте Передвиборчий штаб (Режим Бога) для баффів, дебаффів або ручних зсувів по регіонах.',
        'Запустіть вибори, простежте за підрахунком у «Виборчій ночі» та збережіть результат в архів.',
      ],
      tips: [
        'Прогноз Монте-Карло працює у Web Worker і проганяє тисячу виборів менше ніж за секунду.',
        'Усі налаштування Режиму Бога зберігаються разом із виборами, щоб протокол можна було відтворити.',
      ],
    },
    en: {
      title: 'Chamber (Parliamentary Elections)',
      summary: 'Run lower-house elections with live Election Night counting, Monte Carlo forecasts, and Campaign HQ overrides.',
      howTo: [
        'Pick or randomize a seed and verify the electoral system and threshold.',
        'Optionally open Campaign HQ (God Mode) to apply buffs, debuffs, or regional shifts.',
        'Run the election, watch Election Night unfold, and commit the result to the archive.',
      ],
      tips: [
        'Monte Carlo forecasts run inside a Web Worker and simulate 1,000 elections in under a second.',
        'God Mode snapshots are saved with each election for exact reproducibility.',
      ],
    },
  },
  senate: {
    uk: {
      title: 'Сенат',
      summary: 'Вибори до верхньої палати з рівним представництвом регіонів на тій самій моделі електорату.',
      howTo: [
        'Оберіть сід і параметри розподілу місць від кожного регіону.',
        'За потреби налаштуйте модифікатори в Передвиборчому штабі.',
        'Проведіть голосування та збережіть склад Сенату в архів для участі в законодавчому процесі.',
      ],
      tips: [
        'Сенат використовує незалежний потік випадковості від Палати навіть за однакового сіда.',
        'У протоколі позначаються регіони, де мандати сенаторів поділили різні партії.',
      ],
    },
    en: {
      title: 'Senate',
      summary: 'Upper-house elections with equal regional representation powered by the same electorate model.',
      howTo: [
        'Choose a seed and seat allocation settings per region.',
        'Optionally adjust modifiers inside Campaign HQ.',
        'Run the election and commit the Senate composition for legislative voting.',
      ],
      tips: [
        'Senate simulations use an independent RNG stream from the Chamber even with the same seed.',
        'Split regions where different parties win Senate seats are highlighted in the protocol.',
      ],
    },
  },
  head: {
    uk: {
      title: 'Вибори глави держави',
      summary: 'Багатотурові президентські (або інші виборні) вибори з рейтингом кандидатів та модифікаторами кампанії.',
      howTo: [
        'Перевірте список кандидатів (за замовчуванням — лідери активних партій).',
        'Налаштуйте базовий рейтинг кандидатів або застосуйте модифікатори Режиму Бога.',
        'Запустіть вибори, перегляньте результати першого та другого турів і збережіть переможця.',
      ],
      tips: [
        'Назву посади (Президент, Король, Канцлер тощо) можна змінити в Реєстрі → Сценарії.',
        'Збережений переможець автоматично бере участь у підписанні або ветуванні законів.',
      ],
    },
    en: {
      title: 'Head of State Election',
      summary: 'Multi-round executive elections with candidate ratings and Campaign HQ modifiers.',
      howTo: [
        'Verify the candidate lineup (defaults to active party leaders).',
        'Tune candidate ratings or apply God Mode modifiers if desired.',
        'Run the election, inspect round-by-round results, and commit the winner.',
      ],
      tips: [
        'Customize the title (President, King, Chancellor, etc.) in Registry → Scenarios.',
        'The committed winner signs or vetoes legislation in the Voting Hall.',
      ],
    },
  },
  votes: {
    uk: {
      title: 'Зал голосувань',
      summary: 'Формування коаліції та розгляд законів, референдумів, указів, вотумів недовіри й імпічменту.',
      howTo: [
        'Якщо уряд ще не сформовано, оберіть партії коаліції (потрібна проста більшість місць).',
        'Складіть законопроєкт, оберіть категорію та ініціатора (коаліція або опозиція).',
        'Проведіть голосування по етапах (Палата, Сенат, підпис/вето) — результат і наслідки збережуться однією дією.',
      ],
      tips: [
        'У Режимі Бога можна перекрити голосування фракції («За», «Проти» або власний відсоток).',
        'Помилкове голосування чи його наслідки (навіть зміну режиму) повністю відкочує Ctrl+Z.',
      ],
    },
    en: {
      title: 'Voting Hall',
      summary: 'Coalition formation plus voting on bills, referendums, decrees, no-confidence motions, and impeachment.',
      howTo: [
        'If no government is active yet, assemble a majority coalition from elected parties.',
        'Compose a bill, choose its category, and pick the initiator (coalition or opposition).',
        'Step through Chamber, Senate, and signature/veto — verdicts and consequences save atomically.',
      ],
      tips: [
        'Use God Mode overrides to force a faction For, Against, or a custom support percentage.',
        'Press Ctrl+Z to cleanly roll back an entire vote along with all its state consequences.',
      ],
    },
  },
  map: {
    uk: {
      title: 'Карта',
      summary: 'Аналіз географії результатів: шари даних, картограма з рівних плиток та історія виборів по регіонах.',
      howTo: [
        'Оберіть джерело даних: базова популярність, передпоказ або будь-які збережені вибори.',
        'Перемикайте шари: Лідер, Відрив, Явка та Зміна (порівняння з попередніми виборами того ж виду).',
        'Перемкніть проєкцію на картограму, щоб малі густонаселені регіони було видно так само чітко, як великі.',
      ],
      tips: [
        'Колесо миші масштабує карту в точку курсора, а перетягування рухає огляд.',
        'Регіони без контуру не відображаються на мапі — додайте їх у Реєстрі → Редактор карти.',
      ],
    },
    en: {
      title: 'Map',
      summary: 'Spatial analysis of results with data layers, equal-tile cartogram, and regional election history.',
      howTo: [
        'Select a data source: baseline popularity, preview, or any archived election.',
        'Switch between Leader, Margin, Turnout, and Swing layers.',
        'Toggle the tile cartogram to inspect small high-population regions without geographic distortion.',
      ],
      tips: [
        'Scroll wheel zooms toward the cursor; drag to pan across the map.',
        'Regions missing SVG geometry can be traced or assigned in Registry → Map Editor.',
      ],
    },
  },
  registry: {
    uk: {
      title: 'Реєстр і редактор карти',
      summary: 'Керування всіма даними країни: партії, політики, регіони, стосунки, інтерактивний SVG-трейсер карти та сценарії .zenscenario.',
      howTo: [
        'У вкладках «Партії», «Політики», «Регіони» та «Стосунки» додавайте й редагуйте записи (портрети, прапори, рейтинги).',
        'У «Редакторі карти» завантажте PNG-підкладку, обведіть області «Пером» або «Пензлем» чи правте вузли у «Правці вершин».',
        'У вкладці «Сценарії» змініть назву країни та правила світу, або експортуйте/імпортуйте самодостатній файл .zenscenario.',
      ],
      tips: [
        'Утримуйте Shift у редакторі карти, щоб тимчасово вимкнути магніт (Snapping), а Space — для панорамування.',
        'У режимі «Правка вершин» Alt+клік або подвійний клік видаляє вершину, а клік по «+» на ребрі — додає нову.',
        'PNG-підкладка зберігається в БД світу, але не роздуває експорт .zenscenario за замовчуванням.',
      ],
    },
    en: {
      title: 'Registry & Map Editor',
      summary: 'Manage everything in your world: parties, politicians, regions, relations, interactive SVG map tracer, and .zenscenario files.',
      howTo: [
        'Add or edit entries across Parties, Politicians, Regions, and Relations (including portraits, flags, and popularity).',
        'In Map Editor, load a PNG underlay and trace regions with Pen, Brush, or Edit Vertices tools.',
        'In Scenarios, rename your country, update base rules, or export/import self-contained .zenscenario files.',
      ],
      tips: [
        'Hold Shift while tracing to temporarily disable snapping, and hold Space to pan in any tool.',
        'In Edit Vertices mode, Alt+click or double-click removes a vertex; clicking a midpoint “+” inserts one.',
        'Saved PNG underlays persist inside the world file and are excluded from .zenscenario exports by default.',
      ],
    },
  },
  archive: {
    uk: {
      title: 'Архів і протоколи ЦВК',
      summary: 'Єдиний журнал подій світу та архів усіх виборів і голосувань із друком офіційних протоколів у PDF.',
      howTo: [
        'У «Єдиному журналі» фільтруйте події за типом, шукайте по тексту, закріплюйте важливі записи або публікуйте власні новини.',
        'У вкладках «Протоколи виборів» і «Протоколи голосувань» оберіть запис зі списку для детального перегляду.',
        'Натисніть «Друк / PDF», щоб зберегти оформлений протокол формату A4, або завантажте автономний HTML.',
      ],
      tips: [
        'Вибори, де діяли модифікатори Режиму Бога, мають спеціальну примітку у протоколі.',
        'Видалення протоколу чи очищення архіву спершу робить резервну копію та скасовується через Ctrl+Z.',
      ],
    },
    en: {
      title: 'Archive & Official Protocols',
      summary: 'Unified world event log and complete election/vote archive with printable PDF protocols.',
      howTo: [
        'Filter events by type, search text, pin important items, or add manual press publications in the Event Log.',
        'Select any election or vote in the protocol tabs to inspect full breakdowns.',
        'Click Print / PDF to save a formatted A4 protocol, or download the standalone HTML file.',
      ],
      tips: [
        'Elections held with God Mode overrides carry a clear disclosure banner inside their protocol.',
        'Deleting records or clearing an archive creates a backup first and supports Undo (Ctrl+Z).',
      ],
    },
  },
  analytics: {
    uk: {
      title: 'Аналітика та тренди',
      summary: 'Порівняння виборчих циклів: тренди партій, регіональні свопи, індекс волатильності Педерсена та життєвий цикл урядів.',
      howTo: [
        'У «Трендах партій» перемикайте Палату/Сенат і показник (частка % або мандати).',
        'У «Регіональному свопі» та «Порівнянні циклів» оберіть дві збережені кампанії для аналізу змін.',
        'Використовуйте кнопки SVG і CSV, щоб вивантажити графіки й таблиці для власних звітів.',
      ],
      tips: [
        'CSV зберігається з UTF-8 BOM, тому українські назви коректно відкриваються в Excel.',
        'У «Життєвому циклі урядів» показано тривалість, статус коаліції та кількість ухвалених законів.',
      ],
    },
    en: {
      title: 'Analytics & Trends',
      summary: 'Cross-cycle election analysis: party trends, regional swings, Pedersen volatility, and government lifecycles.',
      howTo: [
        'Toggle Chamber/Senate and Vote Share / Seats inside Party Trends.',
        'Pick any two stored elections in Regional Swing and Cycle Comparison to inspect deltas.',
        'Click SVG or CSV to export charts and tables for external analysis.',
      ],
      tips: [
        'CSV exports include a UTF-8 BOM so Cyrillic and international characters open cleanly in Excel.',
        'Government Lifecycles tracks duration, coalition status, and enacted laws per assembly.',
      ],
    },
  },
  campaign: {
    uk: {
      title: 'Кампанія і календар',
      summary: 'Ігрова дата світу, планування подій календаря, соціологічні опитування з трендами та випадкові події кампанії.',
      howTo: [
        'Керуйте ігровою датою кнопками +1 / +7 / +30 днів і додавайте дебати, опитування чи дату виборів.',
        'Запускайте опитування з обраною вибіркою й похибкою (±п. п.), щоб бачити динаміку рейтингів.',
        'Генеруйте події кампанії та вирішуйте: застосувати їхній ефект до рейтингів чи записати лише в журнал.',
      ],
      tips: [
        'Опитування вміють враховувати поточні модифікатори Передвиборчого штабу (Режим Бога).',
        'Усі зсуви рейтингів від подій кампанії автоматично нормалізуються до 100 % та підтримують Ctrl+Z.',
      ],
    },
    en: {
      title: 'Campaign & Calendar',
      summary: 'World date tracking, scheduled milestones, opinion polls with trend charts, and random campaign events.',
      howTo: [
        'Advance the world date by +1 / +7 / +30 days and schedule debates, polls, or election day.',
        'Run opinion polls with configurable sample size and margin of error to build a trend line.',
        'Draw random campaign events and choose to apply their rating shift or log them as news only.',
      ],
      tips: [
        'Opinion polls can optionally factor in current Campaign HQ (God Mode) modifiers.',
        'All campaign event popularity shifts auto-normalize to 100% and support Undo (Ctrl+Z).',
      ],
    },
  },
};
