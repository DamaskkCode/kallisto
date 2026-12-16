/*
 * Единые подсказки интерфейса (rail-tooltip.js):
 *  - текст берётся из title / data-tip / aria-label и очищается от лишних пробелов;
 *  - подсказка размещается с той стороны, где есть место: справа, снизу, сверху
 *    или слева, а при нехватке места по всем сторонам — прижимается к границам окна;
 *  - у краёв окна подсказка идёт от края: низ → вверх, право → влево,
 *    лево → вправо; вдали от краёв — по-прежнему справа;
 *  - элементы панелей (верхний бар, контекстная панель инструментов, нижняя
 *    панель, левый и правый бары) получают сторону своей панели, даже если
 *    рядом ещё и край окна;
 *  - родной title снимается на время наведения и возвращается после ухода курсора.
 *
 * Проверки выполняют модуль в vm-контексте с имитацией DOM: ловим обработчики,
 * «наводим» курсор на элемент с нужным положением, прокручиваем таймер и
 * смотрим, куда и с какой стороной встала подсказка.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const tooltipPath = path.join(ROOT, 'rail-tooltip.js');
const tooltipSource = fs.readFileSync(tooltipPath, 'utf8');

const TIP_WIDTH = 150;
const TIP_HEIGHT = 30;
const VIEWPORT = { width: 1000, height: 800 };

let passed = 0;
let failed = 0;

function test(name, fn) {
    try { fn(); passed++; console.log('  ✓ ' + name); }
    catch (error) { failed++; console.log('  ✗ ' + name + '\n      ' + error.message); }
}

// ---------- Имитация DOM ----------

function makeMockElement(attrs, rect, barClass) {
    const store = Object.assign({}, attrs);
    const element = {
        nodeType: 1,
        isConnected: true,
        style: {},
        dataset: {},
        hidden: true,
        textContent: '',
        className: '',
        getAttribute: name => (store[name] === undefined ? null : store[name]),
        setAttribute: (name, value) => { store[name] = String(value); },
        removeAttribute: name => { delete store[name]; },
        hasAttribute: name => store[name] !== undefined,
        addEventListener: () => {},
        contains: node => node === element,
        getBoundingClientRect: () => rect || { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 },
        // Имитация Element.closest: элемент «принадлежит» одной панели
        // (barClass). Без неё closest возвращает null — элемент вне панелей.
        closest: selector => {
            if (!barClass) return null;
            return selector.split(',').some(part => part.trim() === barClass) ? element : null;
        }
    };
    element.parentElement = null;
    return element;
}

/**
 * Запускает rail-tooltip.js в изолированном контексте и возвращает управление:
 * fire(type, event) — вызовы обработчиков документа, flush() — срабатывание
 * отложенной подсказки, tip — элемент подсказки, labelFor/api — публичный API.
 */
function createTooltipRuntime() {
    const listeners = { document: {}, window: {} };
    const timers = [];
    const rootElement = makeMockElement({}, null);
    rootElement.nodeType = 1;
    let tipElement = null;

    const documentMock = {
        readyState: 'complete',
        documentElement: rootElement,
        body: {
            appendChild: element => { tipElement = element; }
        },
        createElement: () => makeMockElement({}, {
            left: 0, top: 0,
            right: TIP_WIDTH, bottom: TIP_HEIGHT,
            width: TIP_WIDTH, height: TIP_HEIGHT
        }),
        querySelector: () => null,
        addEventListener: (type, handler) => {
            (listeners.document[type] = listeners.document[type] || []).push(handler);
        }
    };

    const context = {
        innerWidth: VIEWPORT.width,
        innerHeight: VIEWPORT.height,
        document: documentMock,
        setTimeout: (fn, delay) => { timers.push({ fn, delay, cancelled: false }); return timers.length; },
        clearTimeout: id => { if (id && timers[id - 1]) timers[id - 1].cancelled = true; },
        addEventListener: (type, handler) => {
            (listeners.window[type] = listeners.window[type] || []).push(handler);
        }
    };
    context.window = context;
    vm.createContext(context);
    vm.runInContext(tooltipSource, context);

    return {
        api: context.window.WBRailTooltip,
        get tip() { return tipElement; },
        fire(type, event) {
            (listeners.document[type] || []).forEach(handler => handler(event));
        },
        flush() {
            const pending = timers.splice(0, timers.length).filter(item => !item.cancelled);
            pending.forEach(item => item.fn());
        },
        makeSource(attrs, rect, barClass) {
            const element = makeMockElement(attrs, rect, barClass);
            element.parentElement = rootElement;
            return element;
        }
    };
}

/** Наводит курсор на элемент с title и возвращает состояние подсказки. */
function hoverAndShow(runtime, attrs, rect, barClass) {
    const source = runtime.makeSource(attrs, rect, barClass);
    runtime.fire('mouseover', { target: source });
    runtime.flush();
    return { source, tip: runtime.tip };
}

console.log('\n1) Источник текста подсказки:');

test('приоритет: title важнее data-tip и aria-label', () => {
    const runtime = createTooltipRuntime();
    const element = runtime.makeSource({
        title: '  Тайтл   с пробелами ',
        'data-tip': 'Дататип',
        'aria-label': 'Ариабел'
    }, null);
    assert.strictEqual(runtime.api.labelFor(element), 'Тайтл с пробелами');
});

test('без title подсказка берётся из data-tip, затем из aria-label', () => {
    const runtime = createTooltipRuntime();
    const withDataTip = runtime.makeSource({ 'data-tip': 'Подсказка поля' }, null);
    assert.strictEqual(runtime.api.labelFor(withDataTip), 'Подсказка поля');
    const withAria = runtime.makeSource({ 'aria-label': '  Кисть  ' }, null);
    assert.strictEqual(runtime.api.labelFor(withAria), 'Кисть');
    const empty = runtime.makeSource({}, null);
    assert.strictEqual(runtime.api.labelFor(empty), '');
});

test('наведение показывает подсказку и снимает родной title', () => {
    const runtime = createTooltipRuntime();
    const { source, tip } = hoverAndShow(runtime, { title: 'Меню' }, {
        left: 100, top: 100, right: 140, bottom: 130, width: 40, height: 30
    });
    assert.ok(tip, 'элемент подсказки не создан');
    assert.strictEqual(tip.hidden, false, 'подсказка не показана');
    assert.strictEqual(tip.textContent, 'Меню');
    assert.strictEqual(source.getAttribute('title'), null, 'родной title не снят на время наведения');
});

test('уход курсора прячет подсказку и возвращает title', () => {
    const runtime = createTooltipRuntime();
    const { source, tip } = hoverAndShow(runtime, { title: 'Меню' }, {
        left: 100, top: 100, right: 140, bottom: 130, width: 40, height: 30
    });
    runtime.fire('mouseout', { target: source, relatedTarget: null });
    assert.strictEqual(tip.hidden, true, 'подсказка не спряталась');
    assert.strictEqual(source.getAttribute('title'), 'Меню', 'title не восстановлен');
});

console.log('\n2) Размещение подсказки по сторонам света:');

test('есть место справа — подсказка встаёт справа', () => {
    const runtime = createTooltipRuntime();
    const { tip } = hoverAndShow(runtime, { title: 'Подсказка' }, {
        left: 100, top: 100, right: 140, bottom: 130, width: 40, height: 30
    });
    assert.strictEqual(tip.dataset.placement, 'right');
    assert.strictEqual(tip.style.left, '150px'); // box.right + GAP
    assert.strictEqual(tip.style.top, '100px');  // по центру элемента
});

test('справа нет места — подсказка уходит вниз', () => {
    const runtime = createTooltipRuntime();
    const { tip } = hoverAndShow(runtime, { title: 'Подсказка' }, {
        left: 820, top: 100, right: 900, bottom: 130, width: 80, height: 30
    });
    assert.strictEqual(tip.dataset.placement, 'bottom');
    assert.ok(parseInt(tip.style.top, 10) >= 140, 'подсказка ниже элемента: ' + tip.style.top);
    assert.ok(parseInt(tip.style.left, 10) >= 8, 'подсказка в пределах окна: ' + tip.style.left);
});

test('у нижнего края — подсказка уходит вверх', () => {
    const runtime = createTooltipRuntime();
    const { tip } = hoverAndShow(runtime, { title: 'Подсказка' }, {
        left: 840, top: 740, right: 920, bottom: 770, width: 80, height: 30
    });
    assert.strictEqual(tip.dataset.placement, 'top');
    assert.ok(parseInt(tip.style.top, 10) + TIP_HEIGHT <= 740, 'подсказка выше элемента: ' + tip.style.top);
});

test('у правого края во всю высоту — подсказка уходит влево', () => {
    const runtime = createTooltipRuntime();
    const { tip } = hoverAndShow(runtime, { title: 'Подсказка' }, {
        left: 830, top: 5, right: 990, bottom: 795, width: 160, height: 790
    });
    assert.strictEqual(tip.dataset.placement, 'left');
    assert.ok(parseInt(tip.style.left, 10) + TIP_WIDTH <= 830, 'подсказка левее элемента: ' + tip.style.left);
});

test('места нет нигде — подсказка прижимается к границам окна', () => {
    const runtime = createTooltipRuntime();
    const { tip } = hoverAndShow(runtime, { title: 'Подсказка' }, {
        left: 0, top: 0, right: VIEWPORT.width, bottom: VIEWPORT.height,
        width: VIEWPORT.width, height: VIEWPORT.height
    });
    assert.ok(['right', 'bottom', 'top', 'left'].includes(tip.dataset.placement),
        'сторона не выбрана: ' + tip.dataset.placement);
    const left = parseInt(tip.style.left, 10);
    const top = parseInt(tip.style.top, 10);
    assert.ok(left >= 8 && left <= VIEWPORT.width - TIP_WIDTH - 8, 'left вне окна: ' + left);
    assert.ok(top >= 8 && top <= VIEWPORT.height - TIP_HEIGHT - 8, 'top вне окна: ' + top);
});

test('при равных возможностях приоритет остаётся за привычным местом справа', () => {
    const runtime = createTooltipRuntime();
    // Элемент в середине экрана: справа, снизу и сверху место есть.
    const { tip } = hoverAndShow(runtime, { title: 'Подсказка' }, {
        left: 480, top: 385, right: 520, bottom: 415, width: 40, height: 30
    });
    assert.strictEqual(tip.dataset.placement, 'right');
});

console.log('\n2b) Подсказка идёт от ближайшего края окна:');

test('элемент верхнего бара получает подсказку снизу, а не справа', () => {
    const runtime = createTooltipRuntime();
    // Кнопка в полосе сверху окна (y≈14): место справа есть, но подсказка
    // всё равно должна уйти вниз — иначе она перекрывает соседние кнопки бара.
    const { tip } = hoverAndShow(runtime, { title: 'Отменить' }, {
        left: 300, top: 14, right: 400, bottom: 44, width: 100, height: 30
    });
    assert.strictEqual(tip.dataset.placement, 'bottom');
    assert.ok(parseInt(tip.style.top, 10) >= 54, 'подсказка ниже элемента: ' + tip.style.top);
});

test('элемент нижнего бара получает подсказку сверху', () => {
    const runtime = createTooltipRuntime();
    const { tip } = hoverAndShow(runtime, { title: 'Масштаб' }, {
        left: 460, top: 756, right: 540, bottom: 786, width: 80, height: 30
    });
    assert.strictEqual(tip.dataset.placement, 'top');
    assert.ok(parseInt(tip.style.top, 10) + TIP_HEIGHT <= 756, 'подсказка выше элемента');
});

test('элемент правого бара получает подсказку слева', () => {
    const runtime = createTooltipRuntime();
    // Кнопка utility-бара: у правого края окна, место справа почти есть нет.
    const { tip } = hoverAndShow(runtime, { title: 'Слои' }, {
        left: 962, top: 400, right: 992, bottom: 430, width: 30, height: 30
    });
    assert.strictEqual(tip.dataset.placement, 'left');
    assert.ok(parseInt(tip.style.left, 10) + TIP_WIDTH <= 962, 'подсказка левее элемента');
});

test('элемент левого бара получает подсказку справа', () => {
    const runtime = createTooltipRuntime();
    const { tip } = hoverAndShow(runtime, { title: 'Кисть' }, {
        left: 8, top: 400, right: 48, bottom: 440, width: 40, height: 40
    });
    assert.strictEqual(tip.dataset.placement, 'right');
    assert.ok(parseInt(tip.style.left, 10) >= 58, 'подсказка правее элемента');
});

test('элемент у верхнего левого угла уходит вниз (верх приоритетнее левого)', () => {
    const runtime = createTooltipRuntime();
    // «Назад к доскам»: близко к обоим краям, но верхний край ближе.
    const { tip } = hoverAndShow(runtime, { title: 'Назад' }, {
        left: 18, top: 12, right: 158, bottom: 46, width: 140, height: 34
    });
    assert.strictEqual(tip.dataset.placement, 'bottom');
});

test('элемент вдали от краёв сохраняет сторону справа', () => {
    const runtime = createTooltipRuntime();
    const { tip } = hoverAndShow(runtime, { title: 'Карточка' }, {
        left: 400, top: 300, right: 600, bottom: 340, width: 200, height: 40
    });
    assert.strictEqual(tip.dataset.placement, 'right');
});

console.log('\n2c) Сторона задаётся панелью, а не краем окна:');

test('кнопка верхнего бара у левого края экрана уходит вниз', () => {
    const runtime = createTooltipRuntime();
    // Реальная геометрия доски: верхняя шапка начинается под рамкой окна,
    // кнопка «Назад к доскам» в 18 px от левого края и в 51 px от верха.
    // Ближайший край — левый, но кнопка принадлежит верхнему бару, поэтому
    // подсказка идёт вниз и не перекрывает соседние элементы шапки.
    const { tip } = hoverAndShow(runtime, { title: 'Назад' }, {
        left: 18, top: 51.5, right: 164, bottom: 85.5, width: 146, height: 34
    }, '.topbar');
    assert.strictEqual(tip.dataset.placement, 'bottom');
    assert.ok(parseInt(tip.style.top, 10) >= 95, 'подсказка ниже элемента: ' + tip.style.top);
});

test('кнопка правого бара у нижнего края экрана уходит влево', () => {
    const runtime = createTooltipRuntime();
    // Геометрия подсказывает «вверх» (нижний край ближе правого), но кнопка
    // принадлежит правому бару → подсказка слева.
    const { tip } = hoverAndShow(runtime, { title: 'Слои' }, {
        left: 962, top: 770, right: 992, bottom: 800, width: 30, height: 30
    }, '.utility-rail');
    assert.strictEqual(tip.dataset.placement, 'left');
    assert.ok(parseInt(tip.style.left, 10) + TIP_WIDTH <= 962, 'подсказка левее элемента');
});

test('кнопка левого бара у нижнего края экрана уходит вправо', () => {
    const runtime = createTooltipRuntime();
    const { tip } = hoverAndShow(runtime, { title: 'Текст' }, {
        left: 8, top: 760, right: 48, bottom: 800, width: 40, height: 40
    }, '.tool-rail');
    assert.strictEqual(tip.dataset.placement, 'right');
    assert.ok(parseInt(tip.style.left, 10) >= 58, 'подсказка правее элемента');
});

test('кнопка контекстной панели инструментов уходит вниз', () => {
    const runtime = createTooltipRuntime();
    // Контекстная панель (палитра, толщина, штрих) — вторая строка сверху:
    // она ниже верхнего бара, поэтому кнопки не «прилипают» к верхнему краю
    // окна (по эвристике края подсказка встала бы справа), но панель задаёт
    // сторону сама — вниз, над холстом.
    const { tip } = hoverAndShow(runtime, { title: 'Выделение рамкой' }, {
        left: 300, top: 110, right: 380, bottom: 140, width: 80, height: 30
    }, '.context-toolbar');
    assert.strictEqual(tip.dataset.placement, 'bottom');
    assert.ok(parseInt(tip.style.top, 10) >= 150, 'подсказка ниже элемента: ' + tip.style.top);
});

test('кнопка нижней панели у правого края экрана уходит вверх', () => {
    const runtime = createTooltipRuntime();
    // Геометрия подсказывает «влево» (правый край ближе нижнего), но кнопка
    // принадлежит нижней панели → подсказка сверху.
    const { tip } = hoverAndShow(runtime, { title: 'Масштаб' }, {
        left: 900, top: 750, right: 990, bottom: 780, width: 90, height: 30
    }, '.canvas-controls');
    assert.strictEqual(tip.dataset.placement, 'top');
    assert.ok(parseInt(tip.style.top, 10) + TIP_HEIGHT <= 750, 'подсказка выше элемента');
});

console.log('\n3) Единый модуль для доски и менеджера:');

test('модуль подключён к доске и менеджеру', () => {
    assert.ok(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').includes('rail-tooltip.js'),
        'rail-tooltip.js не подключён к index.html');
    assert.ok(fs.readFileSync(path.join(ROOT, 'manager.html'), 'utf8').includes('rail-tooltip.js'),
        'rail-tooltip.js не подключён к manager.html');
});

test('стили подсказок есть в обеих темах и не перехватывают мышь', () => {
    const appCss = fs.readFileSync(path.join(ROOT, 'app.css'), 'utf8');
    const managerCss = fs.readFileSync(path.join(ROOT, 'manager.css'), 'utf8');
    for (const [name, css] of [['app.css', appCss], ['manager.css', managerCss]]) {
        const block = /\.rail-tooltip\s*\{[^}]*\}/.exec(css);
        assert.ok(block, 'нет правила .rail-tooltip в ' + name);
        assert.ok(/pointer-events:\s*none/.test(block[0]), name + ': подсказка перехватывает мышь');
        assert.ok(/max-width/.test(block[0]), name + ': нет ограничения ширины');
        assert.ok(/position:\s*fixed/.test(block[0]), name + ': подсказка не прижата к окну');
    }
    assert.ok(/:root\[data-theme="light"\]\s+\.rail-tooltip/.test(managerCss),
        'manager.css: нет отдельного правила светлой темы');
});

test('подсказка обслуживает title, data-tip и aria-label всех элементов', () => {
    assert.ok(/data-tip/.test(tooltipSource), 'модуль не читает data-tip');
    assert.ok(/aria-label/.test(tooltipSource), 'модуль не читает aria-label');
    assert.ok(/mouseover/.test(tooltipSource) && /mouseout/.test(tooltipSource),
        'модуль не следит за наведением');
    // Деlegation: один глобальный слушатель, а не подписка на каждую кнопку.
    const docListeners = (tooltipSource.match(/document\.addEventListener\('mouseover'/g) || []).length;
    assert.strictEqual(docListeners, 1, 'ожидался один делегированный слушатель mouseover');
});

console.log(passed + ' пройдено, ' + failed + ' не удалось');
process.exit(failed ? 1 : 0);
