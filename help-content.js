/* help-content.js — контент довідки Mirvella.
 *
 * Це не UI-рядки в i18n-dict.js, а окремий довідник: розділи, картки, живі
 * демонстрації, кроки екскурсу й таблиця гарячих клавіш. Усе перекладено
 * одразу трьома мовами (uk/en/ru), тому help.js не залежить від автоперекладача
 * і може перемальовувати діалог при зміні мови.
 *
 * Демонстрації показують справжні скриншоти й вирізані панелі з help/.
 * Геометрія кнопок для кожної мови зберігається у help-spots.js.
 */
(function (global) {
    'use strict';

    // Порядок мов: українська, англійська, російська.
    const L = (uk, en, ru) => ({ uk, en, ru });

    // Часто вживані підписи кнопок.
    const TRY = L('Спробувати', 'Try it', 'Попробовать');
    const OPEN_CATALOG = L('Відкрити каталог', 'Open catalog', 'Открыть каталог');
    const SET_UP = L('Налаштувати', 'Set up', 'Настроить');
    const ADD_IMAGE = L('Додати зображення', 'Add image', 'Добавить изображение');
    const ADD_VIDEO = L('Додати відео', 'Add video', 'Добавить видео');
    const FIT = L('Показати все', 'Fit view', 'Показать всё');
    const TO_WORKSPACE = L('До робочого столу', 'To workspace', 'К рабочему столу');
    const GRAB_PEN = L('Узяти перо', 'Grab the pen', 'Взять кисть');
    const TURN_ON = L('Увімкнути', 'Turn on', 'Включить');

    const CONTENT = {
        meta: {
            brand: 'Mirvella',
            title: L('Довідка', 'Guide', 'Руководство'),
            subtitle: L(
                'Огляд дошки: інструменти, полотно, медіа та налаштування — з наочними демонстраціями.',
                'A tour of the board: tools, canvas, media and settings — with live demos.',
                'Обзор доски: инструменты, полотно, медиа и настройки — с наглядными демонстрациями.'
            ),
            subtitleManager: L(
                'Огляд програми: робочий стіл, дошка, медіа та налаштування — з наочними демонстраціями.',
                'A tour of the app: workspace, board, media and settings — with live demos.',
                'Обзор программы: рабочий стол, доска, медиа и настройки — с наглядными демонстрациями.'
            ),
            progress: L('Вивчено', 'Learned', 'Изучено'),
            tour: L('Огляд дошки', 'Board tour', 'Обзор доски'),
            tourManager: L('Огляд програми', 'App tour', 'Обзор программы'),
            steps: L('{n} кроків', '{n} steps', '{n} шагов'),
            close: L('Закрити', 'Close', 'Закрыть'),
            about: L('Про програму', 'About', 'О программе'),
            try: TRY,
            learn: L('Позначити як вивчене', 'Mark as learned', 'Отметить как изученное'),
            learned: L('Вивчено', 'Learned', 'Изучено'),
            tip: L('Порада', 'Tip', 'Совет'),
            allDone: L(
                'Усі розділи опрацьовано. Тепер ви знаєте, як працювати з дошкою!',
                'All chapters completed. You know the board!',
                'Все разделы пройдены. Теперь вы знаете, как работать с доской!'
            ),
            tourDone: L('Огляд завершено', 'Tour complete', 'Экскурс завершён'),
            back: L('Повернутися до довідки', 'Back to the guide', 'Вернуться к руководству'),
            enlarge: L('Збільшити', 'Enlarge', 'Увеличить'),
            motionPause: L('Зупинити анімації', 'Pause animations', 'Остановить анимации'),
            motionPlay: L('Продовжити анімації', 'Resume animations', 'Продолжить анимации'),
            enlargeHint: L(
                'Натисніть демонстрацію, щоб переглянути її на весь екран.',
                'Click a demo to inspect it full screen.',
                'Нажмите на демонстрацию, чтобы рассмотреть её на весь экран.'
            ),
            lightboxClose: L(
                'Esc або клік поза вікном — закрити',
                'Esc or click outside to close',
                'Esc или клик вне окна — закрыть'
            ),
            skip: L('Пропустити', 'Skip', 'Пропустить'),
            next: L('Далі', 'Next', 'Далее'),
            prev: L('Назад', 'Back', 'Назад'),
            finish: L('Готово', 'Done', 'Готово'),
            firstRun: L(
                'Вперше тут? Відкрийте довідку — F1',
                'First time here? Open the guide — F1',
                'Впервые здесь? Откройте руководство — F1'
            ),
            firstRunOpen: L('Відкрити', 'Open', 'Открыть'),
            keysCurrent: L('Ваші комбінації', 'Your shortcuts', 'Ваши сочетания клавиш'),
            keysHint: L(
                'Це комбінації, які діють у вас зараз. Можна переназначити дії інструментів, фігур і швидких налаштувань — по два слоти на кожну дію; системні дії не змінюються.',
                'These are the shortcuts that work for you right now. Tool, shape and quick-setting actions can be remapped — two slots per action; built-in actions are fixed.',
                'Это сочетания клавиш, которые работают у вас сейчас. Переназначить можно действия инструментов, фигур и настроек — для каждого действия доступно два варианта; системные действия не меняются.'
            ),
            keysLegend: L(
                'Позначки: «стандарт» — комбінація за замовчуванням, «ваша» — змінена, «не призначено» — порожній слот.',
                'Badges: “default” — the factory combination, “yours” — changed, “not assigned” — an empty slot.',
                'Пометки: «стандарт» — сочетание по умолчанию, «ваше» — изменённое, «не назначено» — вариант отсутствует.'
            ),
            keysRemap: L('які можна переназначити', 'remappable', 'можно переназначить'),
            keysFixed: L('фіксовані', 'fixed', 'нельзя изменить'),
            keysOr: L('або', 'or', 'или'),
            keysColumnKeys: L('Клавіші', 'Keys', 'Клавиши'),
            keysColumnAction: L('Дія', 'Action', 'Действие'),
            keysDefault: L('стандарт', 'default', 'стандарт'),
            keysCustom: L('ваша', 'yours', 'ваша'),
            keysNone: L('не призначено', 'not assigned', 'не назначено'),
            keysStylus: L(
                'У слоти можна призначити й кнопки стилуса — «Кнопка стилуса» та «Гумка на кінчику стилуса».',
                'Slots also accept stylus buttons — “Pen button” and “Pen eraser”.',
                'Для сочетаний клавиш можна вибрати й кнопки стилуса — «Кнопка стилуса» та «Ластик на конце стилуса».'
            ),
            keysPenButton: L('Кнопка стилуса', 'Pen button', 'Кнопка стилуса'),
            keysPenEraser: L('Гумка на кінчику стилуса', 'Pen eraser', 'Ластик на конце стилуса'),
            customize: L('Змінити клавіші', 'Change shortcuts', 'Изменить клавиши'),
            empty: L('У цьому розділі поки немає карток.', 'No cards in this chapter yet.', 'В этом разделе пока нет карточек.')
        },

        sections: [
            {
                id: 'start',
                icon: 'spark',
                title: L('Старт', 'Start', 'Старт'),
                note: L(
                    'Перші кроки за 30 секунд',
                    'The first steps in 30 seconds',
                    'Первые шаги за 30 секунд'
                ),
                topics: [
                    {
                        id: 'create',
                        demo: 'board-plus',
                        title: L('Створіть дошку', 'Create a board', 'Создайте доску'),
                        text: L(
                            'На робочому столі натисніть «+ Нова дошка», дайте назву й виберіть формат: нескінченне полотно або сторінки A5/A4/A3.',
                            'On the workspace click “+ New board”, name it and choose a format: endless canvas or A5/A4/A3 pages.',
                            'На рабочем столе нажмите «+ Новая доска», дайте название и выберите формат: бесконечное полотно или страницы A5/A4/A3.'
                        ),
                        action: { type: 'open-manager' },
                        actionLabel: TO_WORKSPACE
                    },
                    {
                        id: 'tool',
                        demo: 'tool-pick',
                        title: L('Виберіть інструмент', 'Pick a tool', 'Выберите инструмент'),
                        text: L(
                            'Ліва панель — усі інструменти. Наведіть курсор на будь-який елемент дошки чи робочого столу — за 0,6 с з’явиться підказка з назвою й гарячою клавішею. Пензель — B, текст — T, виділення — V.',
                            'The left rail holds every tool. Hover over any board or workspace control — a tooltip with its name and hotkey appears after 0.6 s. Brush — B, text — T, select — V.',
                            'Левая панель — все инструменты. Наведите курсор на любой элемент доски или рабочего стола — через 0,6 с появится подсказка с названием и горячей клавишей. Кисть — B, текст — T, выделение — V.'
                        ),
                        action: { type: 'tool', value: 'pen' },
                        actionLabel: GRAB_PEN
                    },
                    {
                        id: 'write',
                        demo: 'pen',
                        title: L('Пишіть і малюйте', 'Write and draw', 'Пишите и рисуйте'),
                        text: L(
                            'Малюйте мишею, стилусом або пальцем — усі три працюють однаково. Стилус передає силу натискання: чим сильніше натискаєте, тим товстіша лінія.',
                            'Draw with a mouse, stylus or finger — all three work the same way. A stylus adds pressure: the harder you press, the thicker the line.',
                            'Рисуйте мышью, стилусом или пальцем — все три работают одинаково. Стилус добавляет нажим: чем сильнее нажимаете, тем толще линия.'
                        ),
                        action: { type: 'tool', value: 'pen' },
                        actionLabel: TRY
                    },
                    {
                        id: 'present',
                        demo: 'present',
                        title: L('Покажіть класу', 'Show the class', 'Покажите классу'),
                        text: L(
                            'Режим презентації прибирає все зайве й лишає тільки дошку. Увімкніть кнопкою «Презентація» або Shift+F, вихід — Esc.',
                            'Presentation mode hides everything except the board. Turn it on with “Presentation” or Shift+F; exit with Esc.',
                            'Режим презентации убирает всё лишнее и оставляет только доску. Включите кнопкой «Презентация» или Shift+F, выход — Esc.'
                        ),
                        action: { type: 'presentation' },
                        actionLabel: TURN_ON
                    }
                ]
            },

            {
                id: 'tools',
                icon: 'pen',
                title: L('Інструменти', 'Tools', 'Инструменты'),
                note: L(
                    'Малювання, фігури, текст і виділення',
                    'Writing, shapes, text and selection',
                    'Рисование, фигуры, текст и выделение'
                ),
                topics: [
                    {
                        id: 'pen',
                        demo: 'pen',
                        keys: ['B'],
                        shortcut: 'tool:pen',
                        title: L('Перо та пензлі', 'Pen and brushes', 'Перо и кисти'),
                        text: L(
                            'Чотири типи: мазок, олівець, маркер і м’який пензель; Shift+B перемикає тип. Колір, товщина й стиль штриха — на панелі зверху; X міняє кольори місцями, [ і ] — товщину; ваш другий колір зберігається в дошці, а при вході на дошку основний береться з теми. У суцільного штриха товщина залежить від натиску пера (а без пера — від швидкості руху): повільна лінія товща, швидка — тонша.',
                            'Four types: paint, pencil, marker and soft brush; Shift+B cycles the type. Colour, width and stroke style live in the top bar; X swaps colours, [ and ] change width; your secondary colour is kept in the board — on opening a board the primary colour follows the theme. Solid strokes vary in width with pen pressure — or, without a stylus, with drawing speed: slow lines are thicker, fast ones thinner.',
                            'Четыре типа: мазок, карандаш, маркер и мягкая кисть; Shift+B переключает тип. Цвет, толщина и стиль штриха — на панели сверху; X меняет цвета местами, [ и ] — толщину; ваш второй цвет хранится в доске: при входе на доску основной берётся из темы. У сплошного штриха толщина зависит от нажатия пера (а без пера — от скорости движения): медленная линия толще, быстрая — тоньше.'
                        ),
                        action: { type: 'tool', value: 'pen' },
                        actionLabel: TRY
                    },
                    {
                        id: 'eraser',
                        demo: 'eraser',
                        keys: ['E'],
                        shortcut: 'tool:eraser',
                        title: L('Гумка', 'Eraser', 'Ластик'),
                        text: L(
                            'Клік або протягування по об’єкту видаляє його повністю — штрих, фігуру, текст чи зображення. Скасувати можна клавішами Ctrl+Z.',
                            'Click or drag over an object to delete it entirely — a stroke, shape, text or image. Undo with Ctrl+Z.',
                            'Щелчок или протягивание по объекту удаляет его целиком — штрих, фигуру, текст или изображение. Отменить можно сочетанием Ctrl+Z.'
                        ),
                        action: { type: 'tool', value: 'eraser' },
                        actionLabel: TRY
                    },
                    {
                        id: 'shapes',
                        demo: 'shapes',
                        title: L('Фігури та емодзі', 'Shapes and emoji', 'Фигуры и эмодзи'),
                        text: L(
                            'Виберіть фігуру або емодзі, розмістіть на полотні та, утримуючи Shift, задайте фіксований розмір — об’єкт не рухатиметься за курсором. У каталозі — нові 2D-фігури (восьмикутник, хрест, серце, стрілка) та 3D-тіла, зокрема шестикутна призма й октаедр. Заливку, контур і стиль лінії налаштовують у верхній панелі; «Штрих» доступний лише для 2D-фігур. Подвійний клік по фігурі чи 3D-тілу додає текст усередину.',
                            'Pick a shape or emoji, place it on the canvas and hold Shift to keep a fixed size — the object no longer follows the cursor. The catalog includes new 2D shapes (octagon, cross, heart, arrow) and 3D solids such as the hexagonal prism and octahedron. Fill, outline and line style are set in the top bar; “Stroke” is available for 2D shapes only. Double-click a shape or solid to add text inside.',
                            'Выберите фигуру или эмодзи, разместите на полотне и, удерживая Shift, задайте фиксированный размер — объект не будет двигаться за курсором. В каталоге — новые 2D-фигуры (восьмиугольник, крест, сердце, стрелка) и 3D-тела, включая шестиугольную призму и октаэдр. Заливку, контур и стиль линии настраивают в верхней панели; «Штрих» доступен только для 2D-фигур. Двойной клик по фигуре или 3D-телу добавляет текст внутрь.'
                        ),
                        action: { type: 'click', value: '#shape-menu-toggle' },
                        actionLabel: OPEN_CATALOG
                    },
                    {
                        id: 'lines',
                        demo: 'line',
                        keys: ['L', 'P', 'J'],
                        shortcuts: ['tool:line', 'tool:polyline', 'tool:curve'],
                        title: L('Лінії та крива', 'Lines and curves', 'Линии и кривые'),
                        text: L(
                            'Лінія, полілінія та крива — одна кнопка з випадаючим меню і пам’яттю останнього інструмента. Лінію й полілінію проводять протягуванням, полілінію й криву ставлять кліками по вузлах (Enter або подвійний клік — готово, Esc — скасувати); крива завжди гладка.',
                            'Line, polyline and curve share one button with a flyout menu and memory of the last tool. Drag to draw a line or a polyline; place polylines and curves by clicking nodes (Enter or double-click to finish, Esc to cancel). Curves are always smooth.',
                            'Линия, ломаная и кривая — одна кнопка с выпадающим меню и памятью последнего инструмента. Линию и ломаную проводят протяжкой, ломаную и кривую ставят кликами по узлам (Enter или двойной клик — готово, Esc — отмена); кривая всегда гладкая.'
                        ),
                        action: { type: 'tool', value: 'curve' },
                        actionLabel: TRY
                    },
                    {
                        id: 'connector',
                        demo: 'connector',
                        keys: ['C'],
                        shortcut: 'tool:connector',
                        title: L('З’єднання', 'Connectors', 'Соединения'),
                        text: L(
                            'З’єднувач автоматично приєднується до найближчої точки контуру фігури або якоря: клік по тілі фігури створює з’єднання без точних цілей.',
                            'A connector automatically attaches to the nearest point on a shape outline or anchor: clicking a shape body creates the connection without precise targets.',
                            'Соединитель автоматически прикрепляется к ближайшей точке контура фигуры или якорю: клик по телу фигуры создаёт соединение без точных целей.'
                        ),
                        action: { type: 'tool', value: 'connector' },
                        actionLabel: TRY
                    },
                    {
                        id: 'text',
                        demo: 'text',
                        keys: ['T'],
                        shortcut: 'tool:text',
                        title: L('Текст', 'Text', 'Текст'),
                        text: L(
                            'Два стилі — рукописний і друкований. Блок може підлаштовуватися під текст або мати фіксовану ширину; є вирівнювання, інтервал, заливка, перенесення слів і шаблон «Зошит».',
                            'Two styles — handwriting and print. A block can grow with the text or keep a fixed width; alignment, spacing, fill, hyphenation and a “Notebook” preset are included.',
                            'Два стиля — рукописный и печатный. Блок может подстраиваться под текст или иметь фиксированную ширину; есть выравнивание, интервал, заливка, перенос и шаблон «Тетрадь».'
                        ),
                        action: { type: 'tool', value: 'text' },
                        actionLabel: TRY
                    },
                    {
                        id: 'laser',
                        demo: 'laser',
                        keys: ['K'],
                        shortcut: 'tool:laser',
                        title: L('Лазер', 'Laser', 'Лазер'),
                        text: L(
                            'Яскрава точка зі слідом, що згасає. Не залишає слідів на дошці — ідеально, щоб показати щось під час презентації.',
                            'A bright dot with a fading trail. It leaves no marks on the board — perfect for pointing at something during a presentation.',
                            'Яркая точка со следом, который постепенно гаснет. Не оставляет следов на доске — идеально, чтобы показать что-то во время презентации.'
                        ),
                        action: { type: 'tool', value: 'laser' },
                        actionLabel: TRY
                    },
                    {
                        id: 'select',
                        demo: 'select',
                        keys: ['V'],
                        shortcut: 'tool:select',
                        title: L('Виділення й порядок', 'Select and arrange', 'Выделение и порядок'),
                        text: L(
                            'Виділяйте об’єкти рамкою або ласо. Для кількох об’єктів з’являється одна спільна рамка з кутовими ручками масштабування й ручкою повороту. Переміщення з Alt прив’язується до країв, центрів і якорів інших об’єктів, Shift обмежує рух однією віссю, Ctrl+Alt дублює об’єкт під час переміщення. Також доступні групування (Ctrl+G), закріплення (Ctrl+L) і порядок у шарах.',
                            'A box or lasso selects objects. Two or more objects get one shared frame with corner resize handles and a rotation handle. Hold Alt while moving to snap to the edges, centres and anchors of other objects, Shift to lock movement to one axis, and Ctrl+Alt to duplicate while moving. Grouping (Ctrl+G), locking (Ctrl+L) and layer order are also available.',
                            'Рамка или лассо выделяет объекты. Для нескольких объектов появляется одна общая рамка с угловыми ручками масштабирования и ручкой поворота. При перемещении Alt привязывает к краям, центрам и якорям других объектов, Shift ограничивает движение одной осью, Ctrl+Alt дублирует объект во время перемещения. Также доступны группировка (Ctrl+G), закрепление (Ctrl+L) и порядок в слоях.'
                        ),
                        action: { type: 'tool', value: 'select' },
                        actionLabel: TRY
                    }
                ]
            },

            {
                id: 'canvas',
                icon: 'pages',
                title: L('Полотно', 'Canvas', 'Полотно'),
                note: L(
                    'Нескінченність, сторінки, сітка, тема й фон',
                    'Endless space, pages, grid, theme and background',
                    'Бесконечное полотно, страницы, сетка, тема и фон'
                ),
                topics: [
                    {
                        id: 'modes',
                        demo: 'modes',
                        title: L('Нескінченне полотно або документ', 'Endless canvas or document', 'Бесконечное полотно или документ'),
                        text: L(
                            'Нескінченне полотно не має меж — зручно для схем і мозкового штурму. У документному режимі дошка поділена на сторінки A5/A4/A3 із полями.',
                            'The endless canvas has no borders — great for diagrams and brainstorming. Document mode splits the board into A5/A4/A3 pages with margins.',
                            'Бесконечное полотно не имеет границ — удобно для схем и мозговых штурмов. В режиме документа доска разбита на страницы A5/A4/A3 с полями.'
                        ),
                        action: { type: 'click', value: '#board-settings-button' },
                        actionLabel: SET_UP
                    },
                    {
                        id: 'formats',
                        demo: 'format',
                        title: L('Формати й поля', 'Formats and margins', 'Форматы и поля'),
                        text: L(
                            'A5 — для карток, A4 — стандартний аркуш, A3 — для великих схем. Поле позначено однією червоною лінією, 25 мм ліворуч від краю.',
                            'A5 for cards, A4 for a standard sheet, A3 for large diagrams. Margins appear as a single red line 25 mm from the left.',
                            'A5 — для карточек, A4 — стандартный лист, A3 — для больших схем. Поле обозначено одной красной линией на расстоянии 25 мм от левого края.'
                        ),
                        action: { type: 'click', value: '#board-settings-button' },
                        actionLabel: SET_UP
                    },
                    {
                        id: 'grid',
                        demo: 'grid',
                        title: L('Сітка та лінійки', 'Grid and ruling', 'Сетка и разлиновка'),
                        text: L(
                            'Клітинчаста сітка, лінійки або косі лінії — як у зошиті. Сітка доступна на білому й чорному тлі; на кольорових і текстурних фонах вона недоступна.',
                            'Grid, ruling or slanted lines — like a notebook. The grid works on white and black canvas; it turns off on colours and textures.',
                            'Клетчатая сетка, разлиновка или косая линия — как в тетради. Сетка доступна на белом и чёрном фоне; на цветных и текстурных фонах она недоступна.'
                        ),
                        action: { type: 'click', value: '#board-settings-button' },
                        actionLabel: SET_UP
                    },
                    {
                        id: 'ui-theme',
                        demo: 'theme',
                        title: L('Тема інтерфейсу', 'Interface theme', 'Тема интерфейса'),
                        text: L(
                            'Кнопка «сонце / місяць» у правій панелі перемикає лише оформлення програми — панелі, меню й діалоги. Полотно від цього не змінюється: його тему й фон налаштовують окремо.',
                            'The sun/moon button on the right rail changes only the app chrome — panels, menus and dialogs. The canvas stays as it is: its theme and background are set separately.',
                            'Кнопка «солнце / луна» на правой панели переключает только оформление программы — панели, меню и диалоги. Полотно при этом не меняется: его тему и фон настраивают отдельно.'
                        )
                    },
                    {
                        id: 'canvas-theme',
                        demo: 'canvas-theme',
                        title: L('Тема полотна', 'Canvas theme', 'Тема полотна'),
                        text: L(
                            'У «Налаштуваннях дошки» виберіть світлу або темну тему полотна. Вона змінює колір штрихів, розмітку й тло навколо сторінок. Це окреме налаштування, не пов’язане з темою інтерфейсу.',
                            'In Board settings choose a light or dark canvas theme. It changes stroke, grid and page-surround colours — this is separate from the interface theme.',
                            'В «Настройках доски» выберите светлую или тёмную тему полотна. Она меняет цвет штрихов, вид разметки и фон вокруг страниц. Это отдельная настройка, не связанная с темой интерфейса.'
                        ),
                        action: { type: 'click', value: '#board-settings-button' },
                        actionLabel: SET_UP
                    },
                    {
                        id: 'canvas-background',
                        demo: 'canvas-background',
                        title: L('Фон полотна', 'Canvas background', 'Фон полотна'),
                        text: L(
                            'Там самою можна вибрати фон полотна: звичайний, суцільний колір або текстуру. На кольоровому та текстурному тлі розмітка вимикається, а об’єкти лишаються читабельними.',
                            'The same panel holds the canvas background: plain, a solid colour or a texture. On colours and textures the grid turns off while objects stay readable.',
                            'Там же можно выбрать фон полотна: обычный, однотонный цвет или текстуру. На цветном фоне и текстурах разметка отключается, а объекты остаются читабельными.'
                        ),
                        action: { type: 'click', value: '#board-settings-button' },
                        actionLabel: SET_UP
                    },
                    {
                        id: 'pages',
                        demo: 'pages',
                        title: L('Сторінки', 'Pages', 'Страницы'),
                        text: L(
                            'У документі сторінки додаються кнопкою «+», гортаються стрілками або PageUp/PageDown. Меню сторінок показує всі аркуші й поточний.',
                            'In a document, add pages with “+”, flip with the arrows or PageUp/PageDown. The page menu lists every sheet and the current one.',
                            'В документе страницы добавляются кнопкой «+», листаются стрелками или PageUp/PageDown. Меню страниц показывает все страницы и текущую.'
                        ),
                        action: { type: 'click', value: '#board-settings-button' },
                        actionLabel: SET_UP
                    },
                    {
                        id: 'zoom',
                        demo: 'zoom',
                        title: L('Масштаб і переміщення', 'Zoom and pan', 'Масштаб и перемещение'),
                        text: L(
                            'Колесо миші змінює масштаб, а середня кнопка або перетягування з натиснутим Space переміщують полотно. Кнопка «Показати сторінку або все» показує сторінку або одразу все.',
                            'Mouse wheel zooms; middle-button drag or Space + drag pans. The “Fit page or all” button fits the page or everything at once.',
                            'Колесо мыши меняет масштаб, а средняя кнопка или перетаскивание с нажатым Space перемещают полотно. Кнопка «Показать страницу или всё» показывает страницу или сразу всё.'
                        ),
                        action: { type: 'click', value: '#zoom-fit' },
                        actionLabel: FIT
                    }
                ]
            },

            {
                id: 'media',
                icon: 'media',
                title: L('Медіа й математика', 'Media & math', 'Медиа и математика'),
                note: L(
                    'Зображення, відео, графіки й експорт',
                    'Images, video, graphs and export',
                    'Изображения, видео, графики и экспорт'
                ),
                topics: [
                    {
                        id: 'images',
                        demo: 'image',
                        title: L('Зображення', 'Images', 'Изображения'),
                        text: L(
                            'Додайте файл кнопкою на панелі або вставте його з буфера обміну (Ctrl+V). Зображення можна масштабувати, повертати й писати поверх нього.',
                            'Add a file from the rail button or paste from the clipboard (Ctrl+V). Scale, rotate and write on top of the image.',
                            'Добавьте файл кнопкой на панели или вставьте его из буфера обмена (Ctrl+V). Изображение можно масштабировать, поворачивать и писать поверх него.'
                        ),
                        action: { type: 'click', value: '#image-tool' },
                        actionLabel: ADD_IMAGE
                    },
                    {
                        id: 'video',
                        demo: 'video',
                        title: L('Відео', 'Video', 'Видео'),
                        text: L(
                            'Вставте посилання YouTube або локальний файл — відео відтворюється прямо на дошці. Його можна переміщати й змінювати розмір, не виходячи з уроку.',
                            'Paste a YouTube link or a local file — video plays right on the board. Move and resize it without leaving the lesson.',
                            'Вставьте ссылку YouTube или локальный файл — видео воспроизводится прямо на доске. Его можно перемещать и менять размер, не выходя из урока.'
                        ),
                        action: { type: 'click', value: '#video-tool' },
                        actionLabel: ADD_VIDEO
                    },
                    {
                        id: 'graph',
                        demo: 'graph',
                        keys: ['G'],
                        shortcut: 'tool:graph',
                        title: L('Графіки функцій', 'Function graphs', 'Графики функций'),
                        text: L(
                            'Введіть формулу (можна LaTeX), налаштуйте масштаб і колір — графік з’явиться на полотні. Кнопка створює останній вибраний тип графіка; трикутник у кутку відкриває вибір між координатною площиною та одиничним колом. Панель символів допомагає вставляти дроби, корені та тригонометричні функції. Фон графіка можна залити кольором; вимкнена заливка позначається клітинкою й стоїть за замовчуванням.',
                            'Enter a formula (LaTeX works), set scale and colour — the graph appears on the canvas. The button creates the last used graph type; the corner triangle chooses between the coordinate plane and the unit circle. The symbol bar helps with fractions, roots and trigonometry. The graph background can be filled with a colour; a disabled fill is shown as a checkerboard and is the default.',
                            'Введите формулу (можно LaTeX), настройте масштаб и цвет — график появится на полотне. Кнопка создаёт последний выбранный тип графика; треугольник в углу открывает выбор между координатной плоскостью и единичной окружностью. Панель символов помогает вставлять дроби, корни и тригонометрические функции. Фон графика можно залить цветом; выключенная заливка обозначается клетчаткой и выбрана по умолчанию.'
                        ),
                        action: { type: 'click', value: '#graph-tool' },
                        actionLabel: TRY
                    },
                    {
                        id: 'circle',
                        demo: 'circle',
                        keys: ['U'],
                        shortcut: 'tool:unit-circle',
                        title: L('Одиничне коло', 'Unit circle', 'Единичная окружность'),
                        text: L(
                            'Перетягніть точку — кут і значення sin/cos оновлюються. Можна показати тангенс, котангенс, проєкції та точні значення.',
                            'Drag the point — the angle and sin/cos values update. Show tangent, cotangent, projections and exact values.',
                            'Перетащите точку — угол и значения sin/cos обновляются. Можно показать тангенс, котангенс, проекции и точные значения.'
                        ),
                        action: { type: 'tool', value: 'unitCircle' },
                        actionLabel: TRY
                    },
                    {
                        id: 'export',
                        demo: 'export',
                        title: L('Експорт і друк', 'Export and print', 'Экспорт и печать'),
                        text: L(
                            'Збережіть виділення, видиму область або сторінки у PNG чи PDF. Доступні відступ, масштаб і фон, а також друк — зручно для роздаткових матеріалів.',
                            'Save a selection, the visible area or pages as PNG or PDF. Margin, scale, background and printing are included — handy for handouts.',
                            'Сохраните выделение, видимую область или страницы в PNG или PDF. Можно задать отступ, масштаб и фон, а также распечатать результат — удобно для раздаточных материалов.'
                        ),
                        action: { type: 'click', value: '#export-button' },
                        actionLabel: TRY
                    }
                ]
            },

            {
                id: 'settings',
                icon: 'sliders',
                title: L('Налаштування', 'Settings', 'Настройки'),
                note: L(
                    'Масштаб, шари, знімки й клавіші',
                    'Scale, layers, snapshots and keys',
                    'Масштаб, слои, снимки и клавиши'
                ),
                topics: [
                    {
                        id: 'ui-scale',
                        demo: 'settings',
                        title: L('Масштаб інтерфейсу', 'Interface scale', 'Масштаб интерфейса'),
                        text: L(
                            'Виберіть масштаб 1–4 за діагоналлю монітора: від компактного для ноутбука до великого для телевізора чи проєктора. Налаштування спільне для дошки й робочого столу.',
                            'Choose 1–4 by monitor diagonal: compact for a laptop, large for a TV or projector. The setting is shared by the board and workspace.',
                            'Выберите 1–4 по диагонали монитора: от компактного для ноутбука до крупного для телевизора или проектора. Настройка общая для доски и рабочего стола.'
                        ),
                        action: { type: 'click', value: '#board-settings-button' },
                        actionLabel: SET_UP
                    },
                    {
                        id: 'layers',
                        demo: 'layers',
                        title: L('Шари', 'Layers', 'Слои'),
                        text: L(
                            'Розкладайте об’єкти по шарах: тло, рисунки та нотатки. Шар можна додати, перейменувати, приховати й видалити, не торкаючись інших.',
                            'Arrange objects across layers: backgrounds, drawings, notes. Add, rename, hide and delete a layer without touching the others.',
                            'Распределяйте объекты по слоям: фон, рисунки и заметки. Слой можно добавить, переименовать, скрыть и удалить, не затрагивая остальные.'
                        ),
                        action: { type: 'click', value: '#layers-button' },
                        actionLabel: TRY
                    },
                    {
                        id: 'history',
                        demo: 'history',
                        title: L('Знімки', 'Snapshots', 'Снимки'),
                        text: L(
                            'Автоматичні знімки дошки захищають від помилок: відкрийте «Знімки» в шапці й відновіть потрібний стан. Це не скасовує Ctrl+Z, а доповнює його.',
                            'Automatic board snapshots protect you from mistakes: open “Snapshots” in the header and restore a state. It complements Ctrl+Z rather than replacing it.',
                            'Автоматические снимки доски защищают от ошибок: откройте «Снимки» в шапке и восстановите нужное состояние. Это не заменяет Ctrl+Z, а дополняет его.'
                        ),
                        action: { type: 'click', value: '#history-button' },
                        actionLabel: TRY
                    },
                    {
                        id: 'shortcuts',
                        demo: 'keys',
                        title: L('Гарячі клавіші', 'Hotkeys', 'Горячие клавиши'),
                        text: L(
                            'Клавіші можна переназначити на власний розсуд. Відкрийте діалог кнопкою з клавіатурою на лівій панелі — кожна дія має два слоти.',
                            'Remap keys to your liking. Open the dialog from the keyboard button on the left rail — every action has two slots.',
                            'Клавиши можно переназначить на собственное усмотрение. Откройте диалог кнопкой с клавиатурой на левой панели — у каждого действия два слота.'
                        ),
                        action: { type: 'click', value: '#shortcut-settings-button' },
                        actionLabel: TRY
                    }
                ]
            },

            {
                id: 'workspace',
                icon: 'folder',
                managerOnly: true,
                title: L('Робочий стіл', 'Workspace', 'Рабочий стол'),
                note: L(
                    'Папки, пошук і синхронізація',
                    'Folders, search and sync',
                    'Папки, поиск и синхронизация'
                ),
                topics: [
                    {
                        id: 'folders',
                        demo: 'folders',
                        title: L('Папки', 'Folders', 'Папки'),
                        text: L(
                            'Ліва колонка групує дошки за папками. «Усі дошки» показує все одразу, а лічильник — скільки дощок у папці. Папки можна сортувати кнопкою в заголовку (вручну, за назвою, кількістю дощок чи датою) або змінювати вручну перетягуванням і пунктами «Перемістити вище / нижче».',
                            'The left column groups boards into folders. “All boards” shows everything, and the counter shows how many boards a folder holds. Sort folders from the header button (manual, by name, board count or date), or reorder them manually by dragging and with “Move up / Move down”.',
                            'Левая колонка группирует доски по папкам. «Все доски» показывает всё сразу, а счётчик — сколько досок в папке. Папки можно сортировать кнопкой в заголовке (вручную, по названию, числу досок или дате) либо менять вручную перетаскиванием и пунктами «Переместить выше / ниже».'
                        )
                    },
                    {
                        id: 'search',
                        demo: 'search',
                        title: L('Пошук і вибір', 'Search and selection', 'Поиск и выбор'),
                        text: L(
                            'Шукайте папки й дошки за назвою — результати групуються за секціями з лічильником. Прапорці дозволяють виділити кілька дощок і одразу дублювати або видалити їх. Усередині папки дошки можна сортувати кнопкою поруч із пошуком (вручну, за назвою, датами, відкриттям чи форматом).',
                            'Search folders and boards by name — results are grouped into sections with counters. Checkboxes let you select several boards and duplicate or delete them at once. Inside a folder, boards can be sorted with the button next to search (manual, by name, dates, last opened or format).',
                            'Ищите папки и доски по названию — результаты группируются по секциям со счётчиками. Флажки позволяют выделить несколько досок и сразу дублировать или удалить их. Внутри папки доски можно сортировать кнопкой рядом с поиском (вручную, по названию, датам, открытию или формату).'
                        ),
                        action: { type: 'click', value: '#board-search-input' },
                        actionLabel: TRY
                    },
                    {
                        id: 'sync',
                        demo: 'sync',
                        title: L('Синхронізація з папкою', 'Folder sync', 'Синхронизация с папкой'),
                        text: L(
                            'Підключіть папку Folders — дошки зберігатимуться як JSON і оновлюватимуться кожні 30 секунд. Це резервна копія й спосіб перенести роботу на інший комп’ютер.',
                            'Connect the Folders folder — boards are saved as JSON and refreshed every 30 seconds. It is a backup and a way to move work to another computer.',
                            'Подключите папку Folders — доски будут сохраняться как JSON и обновляться каждые 30 секунд. Это резервная копия и способ перенести работу на другой компьютер.'
                        ),
                        action: { type: 'click', value: '#backup-connect-btn' },
                        actionLabel: TRY
                    },
                    {
                        id: 'new-board',
                        demo: 'board-plus',
                        title: L('Нова дошка', 'New board', 'Новая доска'),
                        text: L(
                            'Картка «+» створює дошку в поточній папці. У діалозі виберіть назву, нескінченне полотно або документ і формат сторінки.',
                            'The “+” card creates a board in the current folder. In the dialog choose a name, endless canvas or document, and page format.',
                            'Карточка «+» создаёт доску в текущей папке. В диалоге выберите название, бесконечное полотно или документ и формат страницы.'
                        ),
                        action: { type: 'click', value: '.board-add-card' },
                        actionLabel: TRY
                    }
                ]
            },

            {
                id: 'keys',
                icon: 'keyboard',
                kind: 'keys',
                title: L('Клавіші', 'Keys', 'Клавиши'),
                note: L(
                    'Ваші комбінації та системні дії',
                    'Your shortcuts and built-in actions',
                    'Ваши комбинации и системные действия'
                ),
                topics: []
            }
        ],

        // action — ід дії з налаштувань клавіш (app.js). Так довідка читає
        // справжні комбінації користувача, а не лише стандартні.
        shortcuts: [
            {
                group: L('Інструменти', 'Tools', 'Инструменты'),
                items: [
                    { keys: ['V'], action: 'tool:select', label: L('Вибір', 'Select', 'Выделение') },
                    { keys: ['B'], action: 'tool:pen', label: L('Пензель', 'Pen', 'Кисть') },
                    { keys: ['K'], action: 'tool:laser', label: L('Лазер', 'Laser', 'Лазер') },
                    { keys: ['L'], action: 'tool:line', label: L('Лінія', 'Line', 'Линия') },
                    { keys: ['P'], action: 'tool:polyline', label: L('Полілінія', 'Polyline', 'Полилиния') },
                    { keys: ['C'], action: 'tool:connector', label: L('З’єднувач', 'Connector', 'Соединитель') },
                    { keys: ['E'], action: 'tool:eraser', label: L('Гумка', 'Eraser', 'Ластик') },
                    { keys: ['I'], action: 'tool:eyedropper', label: L('Піпетка', 'Eyedropper', 'Пипетка') },
                    { keys: ['T'], action: 'tool:text', label: L('Текст', 'Text', 'Текст') },
                    { keys: ['J'], action: 'tool:curve', label: L('Крива', 'Curve', 'Кривая') },
                    { keys: ['M'], action: 'tool:emoji', label: L('Емодзі', 'Emoji', 'Эмодзи') },
                    { keys: ['G'], action: 'tool:graph', label: L('Графік', 'Graph', 'График') },
                    { keys: ['U'], action: 'tool:unit-circle', label: L('Одиничне коло', 'Unit circle', 'Единичная окружность') }
                ]
            },
            {
                group: L('Швидкі налаштування', 'Quick settings', 'Быстрые настройки'),
                items: [
                    { keys: ['X'], action: 'setting:swap-colors', label: L('Поміняти кольори', 'Swap colours', 'Поменять цвета') },
                    { keys: ['F'], action: 'setting:toggle-fill', label: L('Заливка', 'Fill', 'Заливка') },
                    { keys: [']'], action: 'setting:width-up', label: L('Товщина — більше', 'Width — thicker', 'Толщина — больше') },
                    { keys: ['['], action: 'setting:width-down', label: L('Товщина — менше', 'Width — thinner', 'Толщина — меньше') },
                    { keys: ['Shift', 'S'], action: 'setting:cycle-line-style', label: L('Стиль штриха', 'Stroke style', 'Стиль штриха') },
                    { keys: ['Shift', 'B'], action: 'setting:cycle-brush', label: L('Тип пензля', 'Brush type', 'Тип кисти') },
                    { keys: ['Shift', ']'], action: 'setting:text-size-up', label: L('Розмір тексту — більший', 'Text size — larger', 'Размер текста — больше') },
                    { keys: ['Shift', '['], action: 'setting:text-size-down', label: L('Розмір тексту — менший', 'Text size — smaller', 'Размер текста — меньше') },
                    { keys: [], action: 'setting:toggle-fixed-shape-size', label: L('Зафіксувати розмір фігури', 'Lock shape size', 'Зафиксировать размер фигуры') }
                ]
            },
            {
                group: L('Редагування', 'Editing', 'Редактирование'),
                fixed: true,
                items: [
                    { keys: ['Ctrl', 'A'], label: L('Вибрати все', 'Select all', 'Выбрать всё') },
                    { keys: ['Ctrl', 'C'], label: L('Копіювати', 'Copy', 'Копировать') },
                    { keys: ['Ctrl', 'X'], label: L('Вирізати', 'Cut', 'Вырезать') },
                    { keys: ['Ctrl', 'V'], label: L('Вставити', 'Paste', 'Вставить') },
                    { keys: ['Ctrl', 'D'], label: L('Дублювати', 'Duplicate', 'Дублировать') },
                    { keys: ['Ctrl', 'Z'], label: L('Скасувати', 'Undo', 'Отменить') },
                    { keys: ['Ctrl', 'Y'], variants: [['Ctrl', 'Y'], ['Ctrl', 'Shift', 'Z']], label: L('Повторити', 'Redo', 'Повторить') },
                    { keys: ['Ctrl', 'G'], label: L('Згрупувати', 'Group', 'Сгруппировать') },
                    { keys: ['Ctrl', 'Shift', 'G'], label: L('Розгрупувати', 'Ungroup', 'Разгруппировать') },
                    { keys: ['Ctrl', 'L'], label: L('Закріпити / відкріпити', 'Lock / unlock', 'Закрепить / открепить') },
                    { keys: ['Delete'], variants: [['Delete'], ['Backspace']], label: L('Видалити', 'Delete', 'Удалить') }
                ]
            },
            {
                group: L('Полотно', 'Canvas', 'Полотно'),
                fixed: true,
                items: [
                    { keys: ['Колесо'], label: L('Масштаб', 'Zoom', 'Масштаб') },
                    { keys: ['Space', '+', 'Миша'], variants: [['Space', '+', 'Миша'], ['Натиск на колесо миші']], label: L('Переміщення', 'Pan', 'Перемещение') },
                    { keys: ['PageUp'], label: L('Попередня сторінка', 'Previous page', 'Предыдущая страница') },
                    { keys: ['PageDown'], label: L('Наступна сторінка', 'Next page', 'Следующая страница') },
                    { keys: ['Shift', 'F'], label: L('Презентація', 'Presentation', 'Презентация') },
                    { keys: ['Shift'], label: L('Обмеження руху по осі та кут 15° для ліній', 'Axis lock while moving and 15° angles for lines', 'Ограничение движения по оси и угол 15° для линий') },
                    { keys: ['Alt'], label: L('Прив’язка до геометрії та якорів об’єктів', 'Snap to object geometry and anchors', 'Привязка к геометрии и якорям объектов') },
                    { keys: ['Ctrl', 'Alt'], label: L('Дублювання під час переміщення', 'Duplicate while moving', 'Дублирование при перемещении') },
                    { keys: ['Esc'], label: L('Закрити відкрите або вийти з презентації', 'Close open UI or exit presentation', 'Закрыть открытое или выйти из презентации') }
                ]
            }
        ],

        tour: {
            board: [
                {
                    target: '#win-menu-btn',
                    placement: 'right',
                    title: L('Меню', 'Menu', 'Меню'),
                    text: L(
                        'Файл, експорт архіву, довідка й «Про програму».',
                        'File, archive export, guide and “About”.',
                        'Файл, экспорт архива, руководство и «О программе».'
                    )
                },
                {
                    target: '.tool-rail .rail-main',
                    placement: 'right',
                    title: L('Інструменти', 'Tools', 'Инструменты'),
                    text: L(
                        'Письмо, лінії, гумка й піпетка. Гарячі клавіші — у підказках.',
                        'Writing, lines, eraser and eyedropper. Hotkeys are in the tooltips.',
                        'Письмо, линии, ластик и пипетка. Горячие клавиши — в подсказках.'
                    )
                },
                {
                    target: '#line-menu-toggle',
                    placement: 'right',
                    title: L('Група ліній', 'Line group', 'Группа линий'),
                    text: L(
                        'Натиск на лінію вмикає пряму; трикутник у кутку відкриває полілінію та гладку криву.',
                        'Clicking the line activates a straight line; the corner triangle opens polyline and smooth curve.',
                        'Нажатие на линию включает прямую; треугольник в углу открывает ломаную и гладкую кривую.'
                    )
                },
                {
                    target: '#shape-menu-toggle',
                    placement: 'right',
                    title: L('Фігури та емодзі', 'Shapes and emoji', 'Фигуры и эмодзи'),
                    text: L(
                        'Каталог 2D і 3D-фігур та емодзі.',
                        'A catalog of 2D and 3D shapes and emoji.',
                        'Каталог 2D и 3D-фигур и эмодзи.'
                    )
                },
                {
                    target: '#text-tool',
                    placement: 'right',
                    title: L('Текст', 'Text', 'Текст'),
                    text: L(
                        'Рукописний або друкований текст із шаблоном зошита.',
                        'Handwritten or printed text with a notebook preset.',
                        'Рукописный или печатный текст с шаблоном тетради.'
                    )
                },
                {
                    target: '#video-tool',
                    placement: 'right',
                    title: L('Медіа', 'Media', 'Медиа'),
                    text: L(
                        'Зображення, відео й графіки — на одній панелі.',
                        'Images, video and graphs — on one rail.',
                        'Изображения, видео и графики — на одной панели.'
                    )
                },
                {
                    target: '#context-toolbar',
                    placement: 'bottom',
                    title: L('Налаштування інструмента', 'Tool settings', 'Настройки инструмента'),
                    text: L(
                        'Колір, товщина, стиль і заливка для вибраного інструмента.',
                        'Colour, width, style and fill for the selected tool.',
                        'Цвет, толщина, стиль и заливка для выбранного инструмента.'
                    )
                },
                {
                    target: '#board-mode-chip',
                    placement: 'top',
                    title: L('Полотно', 'Canvas', 'Полотно'),
                    text: L(
                        'Нескінченне полотно або сторінки документа.',
                        'Endless canvas or document pages.',
                        'Бесконечное полотно или страницы документа.'
                    )
                },
                {
                    target: '.zoom-controls',
                    placement: 'top',
                    title: L('Масштаб', 'Zoom', 'Масштаб'),
                    text: L(
                        'Збільшення, зменшення й показ сторінки або всього полотна.',
                        'Zoom in, zoom out and fit the page or the whole canvas.',
                        'Увеличение, уменьшение и показ страницы или всего полотна.'
                    )
                },
                {
                    target: '.utility-rail',
                    placement: 'left',
                    title: L('Права панель', 'Right rail', 'Правая панель'),
                    text: L(
                        'Експорт, шари, тема й налаштування дошки.',
                        'Export, layers, theme and board settings.',
                        'Экспорт, слои, тема и настройки доски.'
                    )
                },
                {
                    target: '.top-actions',
                    placement: 'bottom',
                    title: L('Швидкі дії', 'Quick actions', 'Быстрые действия'),
                    text: L(
                        'Скасувати, повторити, знімки та режим презентації.',
                        'Undo, redo, snapshots and presentation.',
                        'Отменить, повторить, снимки и режим презентации.'
                    )
                },
                {
                    target: '#shortcut-settings-button',
                    placement: 'right',
                    title: L('Клавіші', 'Keys', 'Клавиши'),
                    text: L(
                        'Налаштуйте гарячі клавіші на власний розсуд.',
                        'Remap hotkeys to your liking.',
                        'Переназначьте горячие клавиши по своему усмотрению.'
                    )
                },
                {
                    target: '.statusbar',
                    placement: 'top',
                    title: L('Статус', 'Status', 'Статус'),
                    text: L(
                        'Стан збереження, кількість об’єктів і мова інтерфейсу.',
                        'Save state, object count and interface language.',
                        'Статус сохранения, количество объектов и язык интерфейса.'
                    )
                }
            ],

            manager: [
                {
                    target: '#win-menu-btn',
                    placement: 'right',
                    title: L('Меню', 'Menu', 'Меню'),
                    text: L(
                        'Довідка, журнал, папка проєкту й «Про програму».',
                        'Guide, logs, project folder and “About”.',
                        'Руководство, журнал, папка проекта и «О программе».'
                    )
                },
                {
                    target: '.board-add-card',
                    fallback: '#boards-list',
                    placement: 'bottom',
                    title: L('Нова дошка', 'New board', 'Новая доска'),
                    text: L(
                        'Створіть дошку в поточній папці.',
                        'Create a board in the current folder.',
                        'Создайте доску в текущей папке.'
                    )
                },
                {
                    target: '.folder-nav',
                    placement: 'right',
                    title: L('Папки', 'Folders', 'Папки'),
                    text: L(
                        'Групуйте дошки за папками та сортуйте їх у заголовку.',
                        'Group boards into folders and sort them from the header.',
                        'Группируйте доски по папкам и сортируйте их в заголовке.'
                    )
                },
                {
                    target: '#board-search-input',
                    placement: 'bottom',
                    title: L('Пошук', 'Search', 'Поиск'),
                    text: L(
                        'Знайдіть папку або дошку за назвою.',
                        'Find a folder or board by name.',
                        'Найдите папку или доску по названию.'
                    )
                },
                {
                    target: '.backup-widget',
                    placement: 'bottom',
                    title: L('Синхронізація', 'Sync', 'Синхронизация'),
                    text: L(
                        'Резервна копія JSON у папці Folders.',
                        'A JSON backup in the Folders folder.',
                        'Резервная копия JSON в папке Folders.'
                    )
                },
                {
                    target: '#theme-toggle-button',
                    placement: 'bottom',
                    title: L('Тема', 'Theme', 'Тема'),
                    text: L(
                        'Світла або темна тема інтерфейсу.',
                        'Light or dark interface theme.',
                        'Светлая или тёмная тема интерфейса.'
                    )
                },
                {
                    target: '[data-lang-switcher]',
                    placement: 'bottom',
                    title: L('Мова', 'Language', 'Язык'),
                    text: L(
                        'Українська, англійська або російська.',
                        'Ukrainian, English or Russian.',
                        'Украинский, английский или русский.'
                    )
                }
            ]
        }
    };

    global.WB_HELP_CONTENT = CONTENT;
})(window);
