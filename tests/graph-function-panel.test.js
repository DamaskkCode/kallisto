/*
 * Тесты плавающей панели функций графика (обычный `node tests/graph-function-panel.test.js`).
 *
 * Панель принадлежит ровно одному графу — выделенному. Раньше её
 * перерисовывал каждый нарисованный на холсте график, из-за чего строки
 * панели пересоздавались на каждом кадре: поле ввода теряло фокус, а
 * правка формулы «терялась».
 *
 * Функции извлекаются из реального app.js и выполняются в vm с лёгкой
 * заглушкой DOM, поэтому тест проверяет именно рабочий код.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

let passed = 0;
let failed = 0;

function test(name, fn) {
    try {
        fn();
        passed++;
        console.log('  ✓ ' + name);
    } catch (error) {
        failed++;
        console.log('  ✗ ' + name + '\n      ' + error.message);
    }
}

function assert(condition, message) {
    if (!condition) throw new Error(message || 'Условие не выполнено');
}

function assertClose(actual, expected, epsilon = 1e-10) {
    if (!Number.isFinite(actual) || Math.abs(actual - expected) > epsilon) {
        throw new Error('ожидалось ' + expected + ', получено ' + actual);
    }
}

function assertEqual(actual, expected) {
    if (actual !== expected) {
        throw new Error('ожидалось ' + JSON.stringify(expected) + ', получено ' + JSON.stringify(actual));
    }
}

const root = path.join(__dirname, '..');
// Переводы строк нормализуются, чтобы вырезание функций работало и в CRLF-файле.
const appSource = fs.readFileSync(path.join(root, 'app.js'), 'utf8').replace(/\r\n/g, '\n');

/** Вырезает верхнеуровневую функцию app.js целиком. */
function extractFunction(name) {
    const start = appSource.indexOf('function ' + name + '(');
    if (start < 0) throw new Error('Не найдена функция ' + name);
    const end = appSource.indexOf('\n}\n', start);
    if (end < 0) throw new Error('Не найден конец функции ' + name);
    return appSource.slice(start, end + 3);
}

/* --- Лёгкая заглушка DOM ----------------------------------------------- */

function matchesSelector(element, selector) {
    const trimmed = selector.trim();
    if (trimmed.startsWith('.')) {
        return String(element.className || '').split(/\s+/).includes(trimmed.slice(1));
    }
    if (trimmed.startsWith('#')) return element.id === trimmed.slice(1);
    return element.tagName === trimmed.toUpperCase();
}

function collectMatches(root, selector, result = []) {
    for (const child of root.children || []) {
        if (matchesSelector(child, selector)) result.push(child);
        collectMatches(child, selector, result);
    }
    return result;
}

function createElement(tagName) {
    return {
        tagName: String(tagName).toUpperCase(),
        style: {},
        dataset: {},
        children: [],
        parent: null,
        className: '',
        id: '',
        textContent: '',
        appendChild(child) {
            this.children.push(child);
            child.parent = this;
            return child;
        },
        replaceChildren(...children) {
            this.children = children;
            for (const child of children) child.parent = this;
        },
        querySelector(selector) {
            return collectMatches(this, selector)[0] || null;
        },
        querySelectorAll(selector) {
            return collectMatches(this, selector);
        },
        closest() {
            return null;
        },
        focus() {
            documentStub.activeElement = this;
        }
    };
}

const documentStub = {
    activeElement: null,
    createElement,
    elements: {},
    querySelector(selector) {
        return documentStub.elements[selector] || null;
    }
};

const panel = createElement('div');
const listContainer = createElement('div');
documentStub.elements['#function-panel'] = panel;
documentStub.elements['#function-list'] = listContainer;

/* --- Состояние доски --------------------------------------------------- */

const state = {
    tool: 'select',
    selected: null,
    selectedIds: new Set(),
    camera: { zoom: 1, x: 0, y: 0 },
    dragMode: null,
    polyline: null,
    layers: []
};

const sandbox = {
    console,
    Math,
    Set,
    performance: { now: () => Date.now() },
    state,
    document: documentStub,
    window: { customElements: { get: () => ({}), whenDefined: () => Promise.resolve() } },
    isZoomAnimating: false,
    ANIMATION_UI_THROTTLE_MS: 80,
    transientOverlayUpdateAllowed: true,
    lastGraphCardOverlayAt: 0,
    activeObjectIndex: null,
    allObjectEntries: () => state.layers.flatMap(layer =>
        layer.objects.map(object => ({ layer, object }))),
    mathLiveDefined: () => true,
    whenMathLiveReady: (callback) => callback(),
    requestRedraw: () => {},
    $: selector => documentStub.querySelector(selector)
};
sandbox.globalThis = sandbox;

const uiIconsSource = appSource.slice(
    appSource.indexOf('function uiIcon('),
    appSource.indexOf('\n};', appSource.indexOf('const UI_ICONS')) + 3
);

const context = vm.createContext(sandbox);
vm.runInContext([
    'let graphCardOverlayGraph = null;',
    'let graphCardOverlayOwnerId = null;',
    uiIconsSource,
    extractFunction('animationUiDue'),
    extractFunction('rebuildObjectIndex'),
    extractFunction('findObjectById'),
    extractFunction('findSelectedObject'),
    extractFunction('selectedGraph'),
    extractFunction('graphFunctionPanelOwner'),
    extractFunction('createGraphFunctionRow'),
    extractFunction('updateGraphCardOverlay'),
    'var graphExpressionOverlayMap = new Map();',
    extractFunction('updateGraphExpressionOverlayPositions')
].join('\n\n'), context);

/* --- Помощники --------------------------------------------------------- */

function makeGraph(id, functions) {
    return {
        id,
        type: 'graph',
        x: 0,
        y: 0,
        width: 400,
        height: 300,
        functions: functions || []
    };
}

function resetBoard(objects, selectedId, selectedIds) {
    state.layers = [{ id: 'layer-1', objects: objects || [] }];
    state.selected = selectedId ?? null;
    state.selectedIds = new Set(selectedIds || []);
    state.tool = 'select';
    state.dragMode = null;
    state.polyline = null;
    documentStub.activeElement = null;
    listContainer.replaceChildren();
    sandbox.graphCardOverlayGraph = null;
    sandbox.graphCardOverlayOwnerId = null;
    sandbox.activeObjectIndex = null;
}

function panelRows() {
    return listContainer.querySelectorAll('.function-row');
}

function rowFields() {
    return panelRows().map(row => row.querySelector('math-field'));
}

console.log('1) Владелец панели функций:');
test('панель показывает функции выделенного графика', () => {
    const a = makeGraph('graph-a', [{ expression: 'y = x^2', color: '#E11D48' }]);
    const b = makeGraph('graph-b', [{ expression: 'y = sin(x)', color: '#2563EB' }]);
    resetBoard([a, b], 'graph-a', ['graph-a']);
    context.updateGraphCardOverlay();
    assert(panel.style.display === 'flex', 'панель должна быть видимой');
    assert(panelRows().length === 1, 'ожидалась одна строка функции');
    assertEqual(rowFields()[0].value, 'y = x^2');
});
test('нарисованный чужой график не переписывает панель', () => {
    const a = makeGraph('graph-a', [{ expression: 'y = x^2', color: '#E11D48' }]);
    const b = makeGraph('graph-b', [{ expression: 'y = sin(x)', color: '#2563EB' }]);
    resetBoard([a, b], 'graph-a', ['graph-a']);
    context.updateGraphCardOverlay();
    const field = rowFields()[0];
    // Именно это делал drawGraphImpl для каждого нарисованного графика.
    context.updateGraphCardOverlay(b);
    assert(panel.style.display === 'flex', 'панель не должна прятаться из-за чужого графика');
    assert(rowFields()[0] === field, 'поле ввода должно остаться тем же элементом');
    assertEqual(rowFields()[0].value, 'y = x^2');
});
test('панель скрыта, если выделено несколько графиков без основного', () => {
    const a = makeGraph('graph-a', [{ expression: 'y = x^2' }]);
    const b = makeGraph('graph-b', [{ expression: 'y = sin(x)' }]);
    const rect = { id: 'rect-1', type: 'shape', shape: 'rect' };
    resetBoard([a, b, rect], 'rect-1', ['rect-1', 'graph-a', 'graph-b']);
    context.updateGraphCardOverlay();
    assert(panel.style.display === 'none', 'панель должна быть скрыта');
    assert(panelRows().length === 0, 'строк быть не должно');
});
test('панель показывает единственный выделенный график, даже если основной — не он', () => {
    const a = makeGraph('graph-a', [{ expression: 'y = x^2' }]);
    const rect = { id: 'rect-1', type: 'shape', shape: 'rect' };
    resetBoard([a, rect], 'rect-1', ['rect-1', 'graph-a']);
    context.updateGraphCardOverlay();
    assert(panel.style.display === 'flex', 'панель должна быть видимой');
    assertEqual(rowFields()[0].value, 'y = x^2');
});
test('панель скрыта, когда у графика нет функций', () => {
    const a = makeGraph('graph-a', []);
    resetBoard([a], 'graph-a', ['graph-a']);
    context.updateGraphCardOverlay();
    assert(panel.style.display === 'none', 'панель должна быть скрыта');
});
test('панель скрыта, когда активен не инструмент выделения', () => {
    const a = makeGraph('graph-a', [{ expression: 'y = x^2' }]);
    resetBoard([a], 'graph-a', ['graph-a']);
    state.tool = 'pen';
    context.updateGraphCardOverlay();
    assert(panel.style.display === 'none', 'панель должна быть скрыта');
});

console.log('\n2) Строки панели не пересоздаются на каждом кадре:');
test('повторная отрисовка сохраняет элементы строк', () => {
    const a = makeGraph('graph-a', [{ expression: 'y = x^2' }, { expression: 'y = sin(x)' }]);
    resetBoard([a], 'graph-a', ['graph-a']);
    context.updateGraphCardOverlay();
    const before = rowFields();
    context.updateGraphCardOverlay();
    const after = rowFields();
    assert(before.length === 2 && after.length === 2, 'ожидалось две строки');
    assert(before[0] === after[0] && before[1] === after[1], 'элементы полей должны сохраниться');
});
test('активное поле ввода не перезаписывается', () => {
    const a = makeGraph('graph-a', [{ expression: 'y = x^2' }, { expression: 'y = sin(x)' }]);
    resetBoard([a], 'graph-a', ['graph-a']);
    context.updateGraphCardOverlay();
    const fields = rowFields();
    documentStub.activeElement = fields[0];
    fields[0].value = 'y = -x^2';
    // Пользователь набирает: значение функции ещё не записано в модель.
    context.updateGraphCardOverlay();
    assertEqual(fields[0].value, 'y = -x^2');
    assert(fields[0] === rowFields()[0], 'активное поле не должно пересоздаваться');
});
test('неактивное поле синхронизируется с моделью', () => {
    const a = makeGraph('graph-a', [{ expression: 'y = x^2' }, { expression: 'y = sin(x)' }]);
    resetBoard([a], 'graph-a', ['graph-a']);
    context.updateGraphCardOverlay();
    const fields = rowFields();
    documentStub.activeElement = fields[0];
    a.functions[1].expression = 'y = cos(x)';
    context.updateGraphCardOverlay();
    assertEqual(rowFields()[1].value, 'y = cos(x)');
});
test('смена владельца пересоздаёт строки', () => {
    const a = makeGraph('graph-a', [{ expression: 'y = x^2' }]);
    const b = makeGraph('graph-b', [{ expression: 'y = sin(x)' }]);
    resetBoard([a, b], 'graph-a', ['graph-a']);
    context.updateGraphCardOverlay();
    const before = rowFields()[0];
    state.selected = 'graph-b';
    state.selectedIds = new Set(['graph-b']);
    context.updateGraphCardOverlay();
    const after = rowFields()[0];
    assert(before !== after, 'при смене графика строка должна пересоздаться');
    assertEqual(after.value, 'y = sin(x)');
});
test('изменение числа функций пересоздаёт строки', () => {
    const a = makeGraph('graph-a', [{ expression: 'y = x^2' }]);
    resetBoard([a], 'graph-a', ['graph-a']);
    context.updateGraphCardOverlay();
    assert(panelRows().length === 1, 'ожидалась одна строка');
    a.functions.push({ expression: 'y = sin(x)' });
    context.updateGraphCardOverlay();
    assert(panelRows().length === 2, 'ожидались две строки');
});
test('цвет индикатора строки берётся из функции', () => {
    const a = makeGraph('graph-a', [{ expression: 'y = x^2', color: '#10B981' }]);
    resetBoard([a], 'graph-a', ['graph-a']);
    context.updateGraphCardOverlay();
    const indicator = panelRows()[0].querySelector('.color-indicator');
    assertEqual(indicator.style.backgroundColor, '#10B981');
});
test('индекс строки и кнопка удаления заполнены', () => {
    const a = makeGraph('graph-a', [{ expression: 'y = x^2' }, { expression: 'y = sin(x)' }]);
    resetBoard([a], 'graph-a', ['graph-a']);
    context.updateGraphCardOverlay();
    const rows = panelRows();
    assertEqual(rows[0].querySelector('math-field').dataset.fnIndex, '0');
    assertEqual(rows[1].querySelector('math-field').dataset.fnIndex, '1');
    assertEqual(rows[1].querySelector('.close-btn').dataset.removeIndex, '1');
});

console.log('\n3) Source guards:');
test('панель функций не обновляется из drawGraphImpl с чужим графиком', () => {
    assert(!/drawGraphImpl[\s\S]{0,4000}updateGraphCardOverlay\(graph\)/.test(appSource),
        'drawGraphImpl не должен передавать нарисованный график в панель');
});
test('ввод формулы идёт в график-владелец панели', () => {
    assert(appSource.includes('const activeGraph = graphFunctionPanelOwner();'),
        'обработчик ввода должен использовать graphFunctionPanelOwner()');
});
test('панель принадлежит ровно одному графу', () => {
    assert(appSource.includes('function graphFunctionPanelOwner() {'),
        'нет функции-владельца панели');
});

console.log('\n4) Легенда графіка: позиція, поворот і масштаб:');
test('легенда обертається навколо центра графіка й лишає відступ 5 px за будь-якого зуму', () => {
    const graph = { id: 'graph-legend', type: 'graph', x: 100, y: 200, width: 300, height: 200, rotation: Math.PI / 4 };
    const overlay = { isConnected: true, style: {} };
    context.graphExpressionOverlayMap.set(graph.id, { graph, overlay });
    try {
        state.camera = { zoom: 2, x: 30, y: -40 };
        context.updateGraphExpressionOverlayPositions();
        // Розмір у світових px: (300 − 10/2) × (200 − 10/2) = 295 × 195.
        assertEqual(overlay.style.width, '295px');
        assertEqual(overlay.style.height, '195px');
        // Центр графіка (250,300) → екран (250·2+30, 300·2−40) = (530,560).
        assertEqual(overlay.style.left, `${530 - 295 / 2}px`);
        assertEqual(overlay.style.top, `${560 - 195 / 2}px`);
        assertEqual(overlay.style.transform, `rotate(${Math.PI / 4}rad) scale(2)`);
        assert(overlay.style.transformOrigin === undefined,
            'inline transform-origin не має перебивати center із CSS');
    } finally {
        context.graphExpressionOverlayMap.clear();
        state.camera = { zoom: 1, x: 0, y: 0 };
    }
});
test('source guard: легенда не фіксує transform-origin top left', () => {
    assert(!appSource.includes("overlay.style.transformOrigin = 'top left'"),
        'top left ламав обертання легенди навколо центра графіка');
    assert(appSource.includes('const width = Math.max(0, graphWidth - 10 / zoom);'),
        'розмір легенди має враховувати зум');
});

test('введення формули одразу скидає кеш графіка і перемальовує полотно', () => {
    const body = extractFunction('initFunctionPanelEvents');
    const inputStart = body.indexOf("panel.addEventListener('input'");
    const contextStart = body.indexOf("panel.addEventListener('contextmenu'");
    assert(inputStart >= 0 && contextStart > inputStart, 'не знайдено обробник введення формули');
    const inputHandler = body.slice(inputStart, contextStart);
    const invalidate = inputHandler.indexOf('invalidateGraphRenderCache(activeGraph)');
    const redraw = inputHandler.indexOf('redraw()');
    assert(invalidate >= 0, 'обробник введення не скидає кеш графіка');
    assert(redraw >= 0 && invalidate < redraw, 'кеш має скидатися до redraw()');
    const helper = extractFunction('invalidateGraphRenderCache');
    assert(helper.includes('queueStaticCacheDirty(getStaticCacheObjectBounds(graph))'),
        'invalidateGraphRenderCache має ставити графік у dirty-чергу статичного кеша');
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
if (failed > 0) process.exit(1);
