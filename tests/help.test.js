/*
 * Руководство Kallisto: контент, переводы, демонстрации и точки входа.
 *
 * Тест не открывает Electron — он проверяет данные и проводку:
 *  - у каждого раздела, карточки и шага экскурса есть uk/en/ru;
 *  - id карточек уникальны, действия известны help.js;
 *  - каждая карточка ссылается на существующую живую демонстрацию;
 *  - настоящие панели и геометрия есть для обеих тем и трёх языков;
 *  - меню «⋮», нативное меню и словарь знают пункт «Руководство»;
 *  - обе страницы подключают help.css statically, а help-content.js/
 *    help-spots.js/help.js/about.js грузит лениво chrome.js.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

let passed = 0;
let failed = 0;

function test(name, fn) {
    try { fn(); passed++; console.log('  ✓ ' + name); }
    catch (error) { failed++; console.log('  ✗ ' + name + '\n      ' + error.message); }
}

// ---------- Контент ----------
const ctx = {};
ctx.window = ctx;
ctx.global = ctx;
vm.createContext(ctx);
new vm.Script(read('help-content.js'), { filename: 'help-content.js' }).runInContext(ctx);
const CONTENT = ctx.WB_HELP_CONTENT;

const LANGS = ['uk', 'en', 'ru'];
const ACTION_TYPES = new Set(['tool', 'click', 'presentation', 'open-manager', 'open-board']);

function isTranslated(value) {
    return value && typeof value === 'object' && LANGS.every((lang) => typeof value[lang] === 'string' && value[lang].trim());
}

test('контент: есть метаданные, разделы, клавиши и экскурс', () => {
    assert(CONTENT, 'WB_HELP_CONTENT опубликован');
    assert(isTranslated(CONTENT.meta.title), 'заголовок переведён');
    assert(Array.isArray(CONTENT.sections) && CONTENT.sections.length >= 6, 'разделов достаточно');
    assert(Array.isArray(CONTENT.shortcuts) && CONTENT.shortcuts.length >= 3, 'есть группы клавиш');
    assert(CONTENT.tour && CONTENT.tour.board.length >= 8, 'есть экскурс по доске');
    assert(CONTENT.tour.manager.length >= 5, 'есть экскурс по рабочему столу');
});

test('контент: все тексты переведены на uk/en/ru', () => {
    const missing = [];
    const check = (value, where) => {
        if (value === undefined || value === null) return;
        if (typeof value === 'object' && !Array.isArray(value) && value.uk !== undefined) {
            if (!isTranslated(value)) missing.push(where);
            return;
        }
        if (Array.isArray(value)) value.forEach((item, index) => check(item, where + '[' + index + ']'));
        else if (value && typeof value === 'object') {
            Object.keys(value).forEach((key) => check(value[key], where + '.' + key));
        }
    };
    check(CONTENT.meta, 'meta');
    CONTENT.sections.forEach((section, index) => {
        check(section.title, 'sections[' + index + '].title');
        check(section.note, 'sections[' + index + '].note');
        (section.topics || []).forEach((topic, topicIndex) => {
            const where = 'sections[' + index + '].topics[' + topicIndex + ']';
            check(topic.title, where + '.title');
            check(topic.text, where + '.text');
            check(topic.tip, where + '.tip');
            check(topic.actionLabel, where + '.actionLabel');
        });
    });
    CONTENT.shortcuts.forEach((group, index) => {
        check(group.group, 'shortcuts[' + index + '].group');
        group.items.forEach((item, itemIndex) => check(item.label, 'shortcuts[' + index + '].items[' + itemIndex + '].label'));
    });
    CONTENT.tour.board.concat(CONTENT.tour.manager).forEach((step, index) => {
        check(step.title, 'tour[' + index + '].title');
        check(step.text, 'tour[' + index + '].text');
    });
    assert.strictEqual(missing.length, 0, 'без перевода: ' + missing.join(', '));
});

test('контент: id карточек уникальны, действия и клавиши корректны', () => {
    const ids = new Set();
    const bad = [];
    CONTENT.sections.forEach((section) => {
        (section.topics || []).forEach((topic) => {
            if (ids.has(topic.id)) bad.push('повтор id ' + topic.id);
            ids.add(topic.id);
            if (!topic.demo) bad.push(topic.id + ': нет демонстрации');
            if (topic.action && !ACTION_TYPES.has(topic.action.type)) bad.push(topic.id + ': действие ' + topic.action.type);
            if (topic.action && topic.action.type === 'theme') bad.push(topic.id + ': переключатель темы дублирует кнопку в интерфейсе');
            if (topic.keys && !topic.keys.every((key) => typeof key === 'string' && key)) bad.push(topic.id + ': пустая клавиша');
        });
    });
    assert.strictEqual(bad.length, 0, bad.join('; '));
    assert(ids.size >= 25, 'карточек достаточно: ' + ids.size);
});

test('демонстрации: каждая карточка ссылается на существующую сцену', () => {
    const helpSrc = read('help.js');
    const start = helpSrc.indexOf('const DEMOS = {');
    const block = helpSrc.slice(start, helpSrc.indexOf('\n    };', start));
    const scenes = new Set([...block.matchAll(/^\s{8}'?([a-zA-Z-]+)'?:\s*\{/gm)].map((m) => m[1]));
    assert(scenes.size >= 20, 'сцен достаточно: ' + scenes.size);
    const missing = [];
    CONTENT.sections.forEach((section) => {
        (section.topics || []).forEach((topic) => {
            if (!scenes.has(topic.demo)) missing.push(topic.id + ' → ' + topic.demo);
        });
    });
    assert.strictEqual(missing.length, 0, 'нет сцены: ' + missing.join(', '));
});

test('демонстрации: скриншоты существуют для обеих тем и трёх языков', () => {
    for (const page of ['board', 'manager']) {
        for (const theme of ['dark', 'light']) {
            for (const lang of ['uk', 'en', 'ru']) {
                const file = path.join(ROOT, 'help', page + '-' + theme + '-' + lang + '.png');
                assert(fs.existsSync(file), 'нет файла help/' + page + '-' + theme + '-' + lang + '.png');
                assert(fs.statSync(file).size > 4000, 'слишком маленький скриншот: ' + file);
            }
        }
    }
});

test('демонстрации: настоящие панели и геометрия есть для всех языков', () => {
    const spotCtx = {};
    spotCtx.window = spotCtx;
    spotCtx.global = spotCtx;
    vm.createContext(spotCtx);
    new vm.Script(read('help-spots.js'), { filename: 'help-spots.js' }).runInContext(spotCtx);
    const geometry = spotCtx.WB_HELP_SPOTS;
    assert(geometry, 'WB_HELP_SPOTS опубликован');

    const panels = ['newboard', 'line', 'shapes', 'emoji', 'export', 'settings', 'shortcuts', 'layers', 'history',
        'settings-mode', 'settings-format', 'settings-grid'];
    const missing = [];
    const validRect = (rect) => rect && ['x', 'y', 'w', 'h'].every((key) => Number.isFinite(rect[key]) && rect[key] >= 0);

    for (const lang of LANGS) {
        const board = geometry.hotspots.board[lang];
        const manager = geometry.hotspots.manager[lang];
        assert(board && manager, 'нет геометрии для ' + lang);
        for (const key of ['pen', 'select', 'export', 'settings', 'zoom', 'work']) {
            if (!validRect(board[key])) missing.push(lang + ': board.' + key);
        }
        for (const key of ['addCard', 'search', 'backup', 'sidebar']) {
            if (!validRect(manager[key])) missing.push(lang + ': manager.' + key);
        }
        for (const panel of panels) {
            const entry = geometry.panels[panel] && geometry.panels[panel][lang];
            if (!entry || !validRect(entry.rect)) missing.push(lang + ': panel.' + panel);
            for (const theme of ['dark', 'light']) {
                const file = path.join(ROOT, 'help', 'ui-' + panel + '-' + theme + '-' + lang + '.png');
                if (!fs.existsSync(file)) missing.push('нет файла help/ui-' + panel + '-' + theme + '-' + lang + '.png');
                else if (fs.statSync(file).size < 1200) missing.push('слишком маленькая панель: ' + file);
            }
        }
    }
    assert.strictEqual(missing.length, 0, missing.join(', '));
});

test('демонстрации: движок берёт геометрию и панели из общих данных', () => {
    const src = read('help.js');
    assert(/WB_HELP_SPOTS/.test(src), 'используется сгенерированная геометрия');
    assert(/help-ui-panel/.test(src), 'настоящие панели выводятся картинками');
    assert(/demo-panel-frame/.test(src), 'рамка панели остаётся вектором');
    assert(!/demoPanel\(/.test(src), 'рисованных панелей больше нет');
});

test('демонстрации: увеличиваются на весь экран и возвращают в руководство', () => {
    const js = read('help.js');
    const css = read('help.css');
    assert(/data-help-zoom/.test(js), 'у демонстрации есть кнопка увеличения');
    assert(/openLightbox|help-lightbox/.test(js), 'открывается полноэкранный просмотр');
    assert(/cloneNode\s*\(\s*true\s*\)/.test(js), 'сцена клонируется без повторной съёмки');
    assert(/showReturn/.test(js) && /help-return/.test(js), 'после действия предлагается вернуться');
    assert(/function actionAvailable/.test(js), 'действия фильтруются по странице');
    assert(/help-keys-note/.test(js) && /help-shortcut-state/.test(js), 'комбинации помечены статусом');
    assert(/\.help-lightbox\s*\{/.test(css), 'стили полноэкранного просмотра');
    assert(/\.help-demo-zoom\s*\{/.test(css), 'кнопка увеличения стилизована');
    assert(/\.help-return\s*\{/.test(css), 'кнопка возврата стилизована');
});

test('клавиши: справка показывает текущие комбинации и их статус', () => {
    const js = read('help.js');
    const app = read('app.js');
    assert(/WBShortcuts/.test(js), 'справка читает снимок комбинаций приложения');
    assert(/whiteboard-tool-shortcuts/.test(js), 'есть запасной путь через localStorage');
    assert(/shortcutBindingsSnapshot/.test(app), 'приложение публикует снимок комбинаций');
    assert(/window\.WBShortcuts\s*=/.test(app), 'снимок доступен из окна');
    assert(/keysCustom/.test(js) && /keysNone/.test(js) && /keysFixed/.test(js), 'подписи статусов есть');
    assert(/help-shortcut-badge/.test(js) && /help-shortcut-badge/.test(read('help.css')), 'группы помечены');

    const actionIds = new Set();
    CONTENT.shortcuts.forEach((group) => {
        group.items.forEach((item) => { if (item.action) actionIds.add(item.action); });
    });

    const missing = [];
    CONTENT.shortcuts.forEach((group, index) => {
        if (group.fixed) return;
        group.items.forEach((item, itemIndex) => {
            if (!item.action) missing.push('shortcuts[' + index + '].items[' + itemIndex + ']');
        });
    });
    assert.strictEqual(missing.length, 0, 'нет action: ' + missing.join(', '));

    const fixedGroups = CONTENT.shortcuts.filter((group) => group.fixed);
    assert(fixedGroups.length >= 2, 'системные группы отделены');

    const badTopics = [];
    CONTENT.sections.forEach((section) => {
        (section.topics || []).forEach((topic) => {
            const ids = topic.shortcuts || (topic.shortcut ? [topic.shortcut] : []);
            ids.forEach((id) => {
                if (!actionIds.has(id)) badTopics.push(topic.id + ' → ' + id);
            });
        });
    });
    assert.strictEqual(badTopics.length, 0, 'неизвестная комбинация: ' + badTopics.join(', '));
});

test('клавиши: семантичная таблица не смешивает комбинации и альтернативы', () => {
    const css = read('help.css');
    const js = read('help.js');
    assert(/<table class="help-shortcut-table">/.test(js), 'є справжня таблиця');
    assert(/<thead><tr>/.test(js) && /<th scope="col">/.test(js), 'є заголовки колонок');
    assert(/<th scope="row" class="help-shortcut-action">/.test(js), 'дія є заголовком рядка');
    assert(/function combinationMarkup/.test(js) && /help-key-join/.test(js), 'між клавішами є явний «+»');
    assert(/\.help-keys--combo\s*\{[^}]*flex-wrap:\s*nowrap/.test(css), 'комбінація не переноситься всередині');
    assert(/\.help-keys kbd\s*\{[^}]*white-space:\s*nowrap/.test(css), 'плашка не рветься посреди фрази');
    assert(/\.help-shortcut-table\s*\{[^}]*table-layout:\s*fixed/.test(css), 'колонки таблиці стабільні');
    assert(/minmax\(320px/.test(css), 'колонки груп достатньо широкі');
    assert(/\.help-keys-variants\s*\{/.test(css), 'варіанти комбінації стоять стовпцем');
    assert(/help-keys-or/.test(js) && /keysOr/.test(js), 'між варіантами написано «або»');
});

test('довідка: полоси прокрутки використовують палітру теми', () => {
    const helpCss = read('help.css');
    const aboutCss = read('chrome.css');
    assert(/\.help-nav,\s*\.help-body\s*\{[^}]*scrollbar-color:\s*var\(--hp-scroll-thumb\)/.test(helpCss), 'стандартний колір ползунка задано');
    assert(/\.help-nav,\s*\.help-body\s*\{[^}]*scrollbar-width:\s*auto/.test(helpCss), 'ползунок не тонший за норму');
    assert(/@supports not \(scrollbar-color: auto\)/.test(helpCss), 'є fallback для старих Chromium');
    assert(/\.about-dialog\s*\{[^}]*scrollbar-color:/.test(aboutCss), 'діалог «Про програму» теж у темі');
    assert(/--hp-scroll-thumb:\s*var\(--hp-accent\)/.test(helpCss), 'ползунок має акцентний колір');
});

test('демонстрації: тема, гумка, текст і фігури показують реальну поведінку', () => {
    const js = read('help.js');
    const css = read('help.css');
    const topics = new Map();
    CONTENT.sections.forEach((section) => (section.topics || []).forEach((topic) => topics.set(topic.id, topic)));
    assert(topics.has('ui-theme') && topics.has('canvas-theme') && topics.has('canvas-background'),
        'тему інтерфейсу, тему полотна й фон розділено');
    assert.strictEqual(topics.get('eraser').title.uk, 'Гумка', 'українська назва — «Гумка»');
    assert(/\.help-cards\s*\{[^}]*align-items:\s*stretch/.test(css) && /\.help-card-body\s*\{[^}]*flex:\s*1/.test(css),
        'рамки карток однакові: однакова висота і текст одразу під сценою');
    assert(/\.help-learn\s*\{[^}]*width:\s*100%/.test(css) && !/const action = topic\.action/.test(js),
        'у картці лишається лише кнопка «позначити як вивчене»');
    assert(/demo-erase-cut/.test(js) && /demo-erase-mask/.test(js), 'гумка поступово стирає об’єкт');
    assert(/demo-graph-curve/.test(js) && /Math\.sin/.test(js) && /x \* x/.test(js),
        'криві графіка рахуються з реальних формул: синус і парабола');
    assert(/demo-graph-grid/.test(js) && /demo-graph-axis/.test(js) && /demo-graph-ticks/.test(js),
        'графік має справжню сітку, осі та числа');
    assert(/demo-text-reveal/.test(js) && /demo-text-caret/.test(js), 'текст друкується з курсором');
    assert(/demo-tool-click--shape/.test(js) && /demo-tool-click--emoji/.test(js), 'фігура й емодзі мають окремі сцени вибору');
    assert(/demo-shift-shape/.test(css), 'сцена фігури показує Shift під час створення');
    assert(/demo-emoji-art/.test(js) && /WBEmoji/.test(js), 'емодзі ставиться справжньою картинкою Apple');
    assert(/help-demo--theme-swap/.test(css) && /\.demo-theme-shot-light|\.help-shot--light\s*\{[^}]*animation:\s*demo-theme-shot-light/.test(css),
        'тема інтерфейсу змінюється справжніми знімками, а не малюнком');
    assert(/themeSwap:\s*true/.test(js), 'демо теми увімкнено в DEMOS');
    assert(/\.demo-media-sun\s*\{[^}]*fill:\s*var\(--hp-accent\)/.test(css), 'зображення не має помаранжевого об’єкта');
    assert(/\.demo-radius\s*\{[^}]*stroke:\s*var\(--hp-accent\)/.test(css), 'радіус одиничного кола не помаранжевий');
    assert(/\.demo-eraser\s*\{[^}]*fill:\s*var\(--demo-cursor-fill\)/.test(css), 'гумка має спільну палітру курсора');
});

test('анімації: їх можна зупинити, reduced-motion лишається статичним', () => {
    const js = read('help.js');
    const css = read('help.css');
    assert(/data-help-motion-toggle/.test(js), 'є кнопка паузи');
    assert(/function setMotionPaused/.test(js) && /pauseAnimations/.test(js), 'зупиняються і CSS-, і SVG-анімації');
    assert(/motionPause/.test(read('help-content.js')) && /motionPlay/.test(read('help-content.js')), 'підписи паузи перекладено');
    assert(/animation-play-state:\s*paused/.test(css), 'CSS-анімації мають стан паузи');
    assert(/prefers-reduced-motion:\s*reduce/.test(css), 'reduced-motion підтримано');
});

test('переводы: знімки, SmartScreen і помощь без російських кальк', () => {
    const dictCtx = {};
    dictCtx.window = dictCtx;
    dictCtx.global = dictCtx;
    vm.createContext(dictCtx);
    new vm.Script(read('i18n-dict.js')).runInContext(dictCtx);
    const dict = dictCtx.WB_I18N_DICT || {};

    assert.strictEqual(dict['Снимки'].uk, 'Знімки', 'Снимки → Знімки');
    assert.strictEqual(dict['Снимки доски'].uk, 'Знімки дошки', 'Снимки доски → Знімки дошки');
    assert.strictEqual(dict['Снимок восстановлен'].uk, 'Знімок відновлено', 'Снимок → Знімок');
    assert(/Попередження/.test(dict['Предупреждение SmartScreen'].uk), 'SmartScreen — попередження');
    assert(!/Подробнее|Выполнить|Блокировать/.test(dict['Если Windows показывает оранжевое предупреждение, нажмите «Подробнее» → «Выполнить в любом случае». Перед запуском установщика проверьте в свойствах файла: галочка «Блокировать» снята (правый клик по файлу → Свойства → Разблокировать).'].uk),
        'кнопки Windows переведены');
    assert(/переназначити/i.test(CONTENT.meta.keysHint.uk), 'сказано, что комбинации можно переназначить');
    assert(/системні дії не змінюються/i.test(CONTENT.meta.keysHint.uk), 'системные действия отмечены как неизменные');
    assert.strictEqual(CONTENT.meta.keysDefault.uk, 'стандарт', 'подпись стандартной комбинации');
    assert.strictEqual(CONTENT.meta.keysCustom.uk, 'ваша', 'подпись изменённой комбинации');
    assert.strictEqual(CONTENT.meta.keysNone.uk, 'не призначено', 'подпись неназначенного слота');
    assert.strictEqual(CONTENT.meta.keysFixed.uk, 'фіксовані', 'підпис системної групи');
    assert(/стилус/i.test(CONTENT.meta.keysStylus.uk), 'сказано про кнопки стилуса');
    assert.strictEqual(dict['Стара папер'].uk, 'Пергамент', 'текстура «Старая бумага» названа «Пергамент»');
    assert.strictEqual(dict['Перенос букв'].uk, 'Перенесення слів', 'перенесення слів названо правильно');
    const penTopic = CONTENT.sections
        .find(section => section.id === 'tools')
        .topics.find(topic => topic.id === 'pen');
    assert(/м’який пензель/.test(penTopic.text.uk), 'м’яка кисть перекладена як м’який пензель');
    assert.strictEqual(penTopic.tip, undefined, 'у картці пера немає зайвої поради');

    const bad = [];
    const walk = (value, where) => {
        if (!value) return;
        if (Array.isArray(value)) return value.forEach((item, index) => walk(item, where + '[' + index + ']'));
        if (typeof value === 'object') {
            if (typeof value.uk === 'string') {
                if (/[ыэёъЫЭЁЪ]/.test(value.uk) || /снимк|кист|папер|перенос слів|застереж/i.test(value.uk)) bad.push(where + ': ' + value.uk);
                return;
            }
            Object.keys(value).forEach((key) => walk(value[key], where + '.' + key));
        }
    };
    walk(CONTENT, 'content');
    Object.keys(dict).forEach((key) => {
        const entry = dict[key];
        if (entry && typeof entry === 'object' && typeof entry.uk === 'string') {
            if (/[ыэёъЫЭЁЪ]/.test(entry.uk) || /снимк|кист|папер|перенос слів|застереж/i.test(entry.uk)) bad.push('dict[' + key + ']: ' + entry.uk);
        }
    });
    assert.strictEqual(bad.length, 0, bad.join('; '));
});

test('экскурс: у шагов есть цель, подпись и допустимое размещение', () => {
    const allowed = new Set(['top', 'bottom', 'left', 'right']);
    const bad = [];
    CONTENT.tour.board.concat(CONTENT.tour.manager).forEach((step) => {
        if (!step.target) bad.push('без target');
        if (step.placement && !allowed.has(step.placement)) bad.push(step.target + ': ' + step.placement);
    });
    assert.strictEqual(bad.length, 0, bad.join('; '));
});

// ---------- Точки входа ----------
test('chrome.js: в меню «⋮» есть пункт «Руководство» и действие help', () => {
    const src = read('chrome.js');
    const start = src.indexOf('const MENU = [');
    const block = src.slice(start, src.indexOf('];', start));
    assert(/action:\s*'help'/.test(block), 'пункт меню есть');
    assert(/label:\s*'Руководство'/.test(block), 'подпись — ключ словаря');
    assert(/case 'help':/.test(src), 'действие help обрабатывается');
    assert(/WBHelp\.open/.test(src), 'открывается диалог руководства');
});

test('main.js: нативное меню и диспетчер знают руководство', () => {
    const src = read('electron/main.js');
    assert(/Guide:\s*'Руководство'/.test(src), 'русская подпись');
    assert(/Guide:\s*'Довідка'/.test(src), 'украинская подпись');
    assert(/Guide:\s*'Guide'/.test(src), 'английская подпись');
    assert(/label:\s*I\.Guide/.test(src), 'пункт нативного меню');
    assert(/case 'help':\s*return sendMenu\('help'\)/.test(src), 'действие уходит в renderer');
});

test('словарь: «Руководство» переведено на три языка', () => {
    const dictCtx = {};
    dictCtx.window = dictCtx;
    dictCtx.global = dictCtx;
    vm.createContext(dictCtx);
    new vm.Script(read('i18n-dict.js')).runInContext(dictCtx);
    const entry = (dictCtx.WB_I18N_DICT || {})['Руководство'];
    assert(entry, 'ключ есть');
    assert(entry.uk === 'Довідка' && entry.en === 'Guide' && entry.ru === 'Руководство', 'переводы точные');
});

test('страницы: help.css подключён на обеих; help/about-скрипты грузятся лениво из chrome.js', () => {
    const chromeSrc = read('chrome.js');
    for (const page of ['index.html', 'manager.html']) {
        const src = read(page);
        assert(/help\.css/.test(src), page + ': стили');
        // Скрипты руководства и «О программе» больше не статические теги —
        // их грузит chrome.js по требованию (ensureHelp/ensureAbout).
        assert(!/<script src="help-content\.js/.test(src), page + ': контент не статический');
        assert(!/<script src="help-spots\.js/.test(src), page + ': геометрия не статическая');
        assert(!/<script src="help\.js/.test(src), page + ': движок не статический');
        assert(!/<script src="about\.js"/.test(src), page + ': about не статический');
    }
    assert(/help-content\.js\?v=/.test(chromeSrc), 'chrome.js: контент грузится лениво');
    assert(/help-spots\.js\?v=/.test(chromeSrc), 'chrome.js: геометрия грузится лениво');
    assert(/help\.js\?v=/.test(chromeSrc), 'chrome.js: движок грузится лениво');
    assert(/about\.js/.test(chromeSrc), 'chrome.js: about грузится лениво');
});

test('упаковка: electron-builder берёт help/**/* в установщик', () => {
    const yml = read('electron-builder.yml');
    assert(/-\s*help\/\*\*\/\*/.test(yml), 'help-ассеты включены в files');
});

test('help.js: публичный API и защита от повторного диалога', () => {
    const src = read('help.js');
    assert(/(?:window|global)\.WBHelp\s*=\s*\{\s*open,\s*close,\s*startTour\s*\}/.test(src), 'WBHelp.open/close/startTour');
    assert(/event\.key === 'F1'/.test(src), 'F1 открывает руководство');
    assert(/wb:languagechange/.test(src), 'перерисовка при смене языка');
    assert(/kallisto-help-progress-v1/.test(src), 'прогресс хранится локально');
    assert(/prefers-reduced-motion/.test(read('help.css')), 'анимации уважают reduced motion');
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
process.exit(failed ? 1 : 0);
