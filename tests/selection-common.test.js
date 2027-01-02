/*
 * Общие параметры мультивыделения (этап 4 ТЗ, ред. 2, §7.4, R7 §3.7):
 * декларативный реестр SELECTION_COMMON_PARAMETERS, вычисление набора
 * применимых параметров, смешанные состояния и запись через
 * applyCommonParameter/applySelectionConnectorSwap.
 *
 * Функции извлекаются из настоящего app.js и выполняются в vm-песочнице.
 *
 * Контракт:
 *  - supports каждого параметра — по таблице §3.7.2 (пересечение по всем
 *    выделенным; блоки типа — только однородное семейство; circleCenter —
 *    только когда все выделенные shape с shape === 'circle');
 *  - selectionCommonParameters(objects) — пересечение applicability;
 *    < 2 объектов — пустой набор (угол и базовые параметры живут в
 *    отдельных сервисах);
 *  - readCommonParameterValue(param, objects) — {value, mixed}: mixed при
 *    различающихся значениях (цвет — канонический ключ, числа — допуск
 *    1e-6, заливка — {enabled, color}); locked участвуют в отображении;
 *  - applyCommonParameter(param, value, objects) — remember() один раз и
 *    только при реальном изменении; пишет только незаблокированным;
 *    state.* и toolSettings не трогаются (решение Q4); graph-адаптеры
 *    (functions[].color/strokeWidth, ucColor), text-заливка
 *    (textFillEnabled/textFillColor), клампы (размер 8–240, интервал
 *    0.6–3, эмодзи 16–400, рядки 1–3);
 *  - applySelectionConnectorSwap — from ↔ to, наконечники меняются
 *    местами, waypoints инвертируются и разворачиваются;
 *  - source guards: разметка #selection-common-group (data-selection-ui,
 *    data-param, пустые опции селекта), режим selection в updatePanels,
 *    style.display для скрытия, маршрутизация поповеров без state.*.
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

const ROOT = path.join(__dirname, '..');
const appSource = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const appCss = fs.readFileSync(path.join(ROOT, 'app.css'), 'utf8');
const i18nDict = fs.readFileSync(path.join(ROOT, 'i18n-dict.js'), 'utf8');

function extractFunction(name) {
    const start = appSource.indexOf('function ' + name + '(');
    if (start < 0) throw new Error('не найдена функция ' + name);
    const open = appSource.indexOf('{', start);
    let depth = 0;
    let quote = '';
    let index = open;
    for (; index < appSource.length; index++) {
        const ch = appSource[index];
        const next = appSource[index + 1];
        if (quote) {
            if (ch === '\\') { index++; continue; }
            if (ch === quote) quote = '';
            continue;
        }
        if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
        if (ch === '/' && next === '/') {
            while (index < appSource.length && appSource[index] !== '\n') index++;
            continue;
        }
        if (ch === '/' && next === '*') {
            index += 2;
            while (index < appSource.length && !(appSource[index] === '*' && appSource[index + 1] === '/')) index++;
            index++;
            continue;
        }
        if (ch === '{') depth++;
        else if (ch === '}') {
            depth--;
            if (depth === 0) return appSource.slice(start, index + 1);
        }
    }
    throw new Error('не найден конец функции ' + name);
}

function extractConst(name) {
    const match = appSource.match(new RegExp('const ' + name + '\\s*=\\s*([\\s\\S]*?);\\r?\\n'));
    if (!match) throw new Error('не найден const ' + name);
    return 'const ' + name + ' =' + match[1] + ';';
}

// ---------- Песочница ----------

const COMMON_FUNCTIONS = [
    'selectionColorKey', 'selectionColorEqual', 'selectionNumberEqual',
    'selectionBooleanEqual', 'selectionStringEqual',
    'selectionGraphColorValues', 'selectionGraphWidthValues',
    'selectionFillValue', 'selectionFillEqual', 'selectionNormalizeFillValue',
    'selectionWriteColor', 'selectionWriteFill', 'selectionWriteThickness',
    'findSelectionCommonDescriptor', 'selectionMultiObjects', 'selectionCommonModeActive',
    'selectionCommonParameters', 'readCommonParameterValue', 'applyCommonParameter',
    'applySelectionConnectorSwap', 'textAutoWidth', 'selectionAngleApplicable'
];
// Порядок важен: сначала функции, потом константы-стрелки, на которые
// ссылается реестр, и только затем сами реестры.
const COMMON_CONSTS = [
    'selectionIsText', 'selectionIsEmoji', 'selectionIsConnector',
    'selectionIsGraph', 'selectionIsUnitCircle',
    'SELECTION_LINE_TYPES', 'SELECTION_COMMON_PARAMETERS', 'SELECTION_BLOCK_PARAMETERS'
];

function makeState() {
    return {
        tool: 'select',
        selectedIds: new Set(),
        layers: [{ id: 'layer-1', visible: true, objects: [] }],
        camera: { zoom: 1 },
        groupViewRotation: 0,
        dragMode: null,
        toolSettings: {},
        stroke: '#000000',
        fill: '#000000',
        fillEnabled: false,
        width: 3,
        lineStyle: 'solid',
        textFillEnabled: false,
        textFill: '#ffffff',
        connectorStartCap: 'none',
        connectorEndCap: 'arrow',
        connectorRoute: 'smooth',
        connectorAnimated: false,
        connectorAnimationMode: 'marker',
        connectorAnimationMarker: 'arrow',
        connectorAnimationColor: null,
        showShapeCenter: false
    };
}

function loadCommon(extra) {
    const state = makeState();
    const calls = { remember: 0, updatePanels: 0, redraw: 0, scheduleBoardSave: 0, invalidate: 0 };
    const sandbox = Object.assign({
        console,
        Math, Number, Object, Array, JSON, Set, Map, Date, String, Boolean, RegExp,
        Infinity, NaN, isFinite, isNaN, parseFloat, parseInt,
        state,
        window: {},
        document: { activeElement: null },
        t: key => key,
        // Выборка настоящих selectedEntries: только выбранные объекты.
        selectedEntries: () => {
            const out = [];
            for (const layer of state.layers) {
                for (const object of layer.objects) {
                    if (state.selectedIds.has(object.id)) out.push({ id: object.id, object });
                }
            }
            return out;
        },
        // Побочные эффекты настоящего кода — счётчики вызовов.
        remember: () => { calls.remember++; },
        updatePanels: () => { calls.updatePanels++; },
        redraw: () => { calls.redraw++; },
        scheduleBoardSave: () => { calls.scheduleBoardSave++; },
        invalidateSelectionCacheRects: () => { calls.invalidate++; },
        // Настройки окружности с дефолтами (зеркало unitCircleSettings).
        unitCircleSettings: graph => {
            const source = graph && graph.unitCircle && typeof graph.unitCircle === 'object' ? graph.unitCircle : {};
            return {
                angle: Math.PI / 6,
                showTangent: source.showTangent === true,
                showCotangent: source.showCotangent === true,
                showAngle: source.showAngle !== false,
                showValues: source.showValues === true,
                showSin: source.showSin === true,
                showCos: source.showCos === true
            };
        }
    }, extra);
    sandbox.__calls = calls;
    sandbox.__state = state;
    const context = vm.createContext(sandbox);
    for (const name of COMMON_FUNCTIONS) {
        vm.runInContext(extractFunction(name), context);
    }
    for (const name of COMMON_CONSTS) {
        vm.runInContext(extractConst(name), context);
    }
    return context;
}

// ---------- Фикстуры ----------

function selectObjects(context, objects) {
    context.state.layers = [{ id: 'layer-1', visible: true, objects }];
    context.state.selectedIds = new Set(objects.map(object => object.id));
}

function makeLine(id, overrides) {
    return { id, type: 'line', color: '#111111', fillColor: '#111111', fill: false, width: 3, style: 'solid',
        points: [{ x: 0, y: 0 }, { x: 10, y: 10 }], rotation: 0, ...overrides };
}
function makeShape(id, overrides) {
    return { id, type: 'shape', shape: 'rectangle', points: [{ x: 0, y: 0 }, { x: 10, y: 10 }],
        color: '#111111', fillColor: '#111111', fill: false, width: 3, style: 'solid', rotation: 0, ...overrides };
}
function makeCircle(id, overrides) {
    return makeShape(id, { shape: 'circle', showCenter: false, ...overrides });
}
function makeSolid(id, overrides) {
    return { id, type: 'solid', solidVariant: 'cube', points: [{ x: 0, y: 0 }, { x: 10, y: 10 }],
        color: '#111111', fillColor: '#111111', fill: false, width: 3, rotation: 0, ...overrides };
}
function makeText(id, overrides) {
    return { id, type: 'text', text: 'abc', x: 0, y: 0, width: 240, height: 0, size: 32, color: '#111111',
        autoWidth: true, font: 'Arial', align: 'left', rotation: 0, handwriting: false, lineHeight: 1,
        snapLines: true, lineRows: 1, textFillColor: 'transparent', textFillEnabled: false,
        textCorners: 'sharp', hyphenate: false, ...overrides };
}
function makeEmoji(id, overrides) {
    return { id, type: 'emoji', emoji: '😀', x: 0, y: 0, width: 72, height: 72, rotation: 0, ...overrides };
}
function makeGraphPlane(id, overrides) {
    return { id, type: 'graph', mode: 'plane', expression: 'x^2',
        functions: [{ expression: 'x^2', color: '#E11D48', strokeWidth: 2 }],
        color: '#E11D48', unit: 32, rotation: 0, strokeWidth: 2,
        fillColor: 'transparent', fillEnabled: false, showExpression: true, ...overrides };
}
function makeGraphUnit(id, overrides) {
    return { id, type: 'graph', mode: 'unit-circle', expression: '', functions: [],
        color: '#E11D48', ucColor: '#E11D48', unit: 160, rotation: 0, strokeWidth: 2,
        fillColor: 'transparent', fillEnabled: false, showExpression: true,
        unitCircle: { angle: Math.PI / 6, showAngle: true, showTangent: false, showCotangent: false,
            showValues: false, showSin: false, showCos: false }, ...overrides };
}
function makeConnector(id, overrides) {
    return { id, type: 'connector', from: { x: 0, y: 0 }, to: { x: 10, y: 10 }, waypoints: [],
        route: 'smooth', color: '#111111', width: 3, style: 'solid',
        startCap: 'none', endCap: 'arrow', labelEnabled: false, label: '', labelSize: 14,
        labelColor: '#111111', labelBackground: '#ffffff', labelBorder: '#111111',
        animated: false, animationMode: 'marker', animationMarker: 'arrow', animationColor: null,
        animationSpeed: 90, animationDirection: 'forward', ...overrides };
}
function makeMedia(id, type, overrides) {
    return { id, type, x: 0, y: 0, width: 100, height: 100, rotation: 0, ...overrides };
}

// ---------- Applicability (§3.7.2) ----------

console.log('Применимость параметров по типам (§3.7.2):');

const SUPPORT_FIXTURES = [
    ['stroke', () => makeLine('f1', { type: 'stroke' })],
    ['curve', () => makeLine('f2', { type: 'curve' })],
    ['line', () => makeLine('f3')],
    ['polyline', () => makeLine('f4', { type: 'polyline' })],
    ['shape', () => makeShape('f5')],
    ['shape-circle', () => makeCircle('f6')],
    ['solid', () => makeSolid('f7')],
    ['text', () => makeText('f8')],
    ['emoji', () => makeEmoji('f9')],
    ['graph-plane', () => makeGraphPlane('f10')],
    ['graph-unit-circle', () => makeGraphUnit('f11')],
    ['connector', () => makeConnector('f12')],
    ['image', () => makeMedia('f13', 'image')],
    ['video', () => makeMedia('f14', 'video')]
];

// Ожидания из таблицы §3.7.2 (✓ — применим).
const SUPPORT_EXPECTED = {
    color: ['stroke', 'curve', 'line', 'polyline', 'shape', 'shape-circle', 'solid', 'text', 'graph-plane', 'graph-unit-circle', 'connector'],
    fill: ['shape', 'shape-circle', 'solid', 'text', 'graph-plane', 'graph-unit-circle'],
    thickness: ['stroke', 'curve', 'line', 'polyline', 'shape', 'shape-circle', 'solid', 'graph-plane', 'connector'],
    lineStyle: ['stroke', 'curve', 'line', 'polyline', 'shape', 'shape-circle', 'connector'],
    circleCenter: ['shape-circle'],
    textBlock: ['text'],
    emojiBlock: ['emoji'],
    connectorBlock: ['connector'],
    graphBlock: ['graph-plane', 'graph-unit-circle']
};

for (const [param, expectedTypes] of Object.entries(SUPPORT_EXPECTED)) {
    test(`${param}: supports по таблице §3.7.2`, () => {
        const ctx = loadCommon();
        for (const [typeName, make] of SUPPORT_FIXTURES) {
            const object = make();
            const expected = expectedTypes.includes(typeName);
            const actual = ctx.findSelectionCommonDescriptor(param).supportsObject(object);
            assert(Boolean(actual) === expected,
                `${typeName}: ожидалось ${expected}, получено ${Boolean(actual)}`);
        }
    });
}

test('line: заливка не входит в набор линейных типов (§3.7.2, примечание)', () => {
    const ctx = loadCommon();
    const stroke = makeLine('a', { type: 'stroke', closed: true, fill: true, fillColor: '#ff0000' });
    const line = makeLine('b');
    const params = ctx.selectionCommonParameters([stroke, line]);
    assert(!params.includes('fill'), 'fill не должен показываться для stroke/line');
    assert(params.includes('color') && params.includes('thickness') && params.includes('lineStyle'),
        'базовый набор линейных типов на месте');
});

test('secondaryColor не является общим параметром', () => {
    const ctx = loadCommon();
    assert(ctx.findSelectionCommonDescriptor('secondaryColor') === null, 'secondaryColor вне реестра');
    assert(ctx.findSelectionCommonDescriptor('color').readValues(makeShape('s')).length === 1,
        'у формы один канал цвета');
});

test('< 2 объектов: набор параметров пуст', () => {
    const ctx = loadCommon();
    assert(ctx.selectionCommonParameters([]).length === 0, 'пустое выделение');
    assert(ctx.selectionCommonParameters([makeShape('s')]).length === 0, 'одиночный объект');
    assert(ctx.selectionCommonParameters(null).length === 0, 'null');
});

test('selectionCommonModeActive: только select и 2+ объектов', () => {
    const ctx = loadCommon();
    ctx.state.tool = 'pen';
    selectObjects(ctx, [makeShape('a'), makeShape('b')]);
    assert(ctx.selectionCommonModeActive() === false, 'другой инструмент');
    ctx.state.tool = 'select';
    selectObjects(ctx, [makeShape('a')]);
    assert(ctx.selectionCommonModeActive() === false, 'одиночный объект');
    selectObjects(ctx, [makeShape('a'), makeShape('b')]);
    assert(ctx.selectionCommonModeActive() === true, 'мультивыделение');
});

// ---------- Матрица комбинаций (§3.7.5) ----------

console.log('\nМатрица комбинаций классов (§3.7.5):');

const CLASS_FIXTURES = {
    L: () => makeLine('m-l'),
    Sh: () => makeShape('m-sh'),
    So: () => makeSolid('m-so'),
    Tx: () => makeText('m-tx'),
    Em: () => makeEmoji('m-em'),
    Gp: () => makeGraphPlane('m-gp'),
    Gu: () => makeGraphUnit('m-gu'),
    Cn: () => makeConnector('m-cn'),
    IV: () => makeMedia('m-iv', 'image')
};
// Базовые наборы классов = строки таблицы §3.7.2 без угла (угол —
// отдельный сервис selectionAngleApplicable).
const CLASS_PARAMS = {
    L: ['color', 'thickness', 'lineStyle'],
    Sh: ['color', 'thickness', 'lineStyle', 'fill'],
    So: ['color', 'thickness', 'fill'],
    Tx: ['color', 'fill', 'textBlock'],
    Em: ['emojiBlock'],
    Gp: ['color', 'thickness', 'fill', 'graphBlock'],
    Gu: ['color', 'fill', 'graphBlock'],
    Cn: ['color', 'thickness', 'lineStyle', 'connectorBlock'],
    IV: []
};
const CLASS_NAMES = Object.keys(CLASS_FIXTURES);
const REGISTRY_ORDER = ['color', 'fill', 'thickness', 'lineStyle', 'circleCenter',
    'textBlock', 'emojiBlock', 'connectorBlock', 'graphBlock'];

function normalizeParamSet(list) {
    return REGISTRY_ORDER.filter(param => list.includes(param));
}

test('однородные пары: пересечение = набор класса', () => {
    const ctx = loadCommon();
    for (const className of CLASS_NAMES) {
        const first = CLASS_FIXTURES[className]();
        const second = CLASS_FIXTURES[className]();
        second.id = first.id + '-2';
        const params = ctx.selectionCommonParameters([first, second]);
        const expected = normalizeParamSet(CLASS_PARAMS[className]);
        assert(JSON.stringify(params) === JSON.stringify(expected),
            `${className}+${className}: ожидалось [${expected}], получено [${params}]`);
    }
});

test('парные комбинации: пересечение наборов классов', () => {
    const ctx = loadCommon();
    for (let i = 0; i < CLASS_NAMES.length; i++) {
        for (let j = i + 1; j < CLASS_NAMES.length; j++) {
            const a = CLASS_NAMES[i];
            const b = CLASS_NAMES[j];
            const first = CLASS_FIXTURES[a]();
            const second = CLASS_FIXTURES[b]();
            second.id = first.id + '-pair';
            const params = ctx.selectionCommonParameters([first, second]);
            const expected = normalizeParamSet(CLASS_PARAMS[a].filter(param => CLASS_PARAMS[b].includes(param)));
            assert(JSON.stringify(params) === JSON.stringify(expected),
                `${a}+${b}: ожидалось [${expected}], получено [${params}]`);
        }
    }
});

test('ключевые строки таблицы §3.7.5 (So+L+Cn, Sh+Tx+Em, Gp+Gu, L+Cn)', () => {
    const ctx = loadCommon();
    const so = makeSolid('x1');
    const line = makeLine('x2');
    const cn = makeConnector('x3');
    assert(JSON.stringify(ctx.selectionCommonParameters([so, line, cn])) === JSON.stringify(['color', 'thickness']),
        'So+L+Cn: цвет и толщина, штрих скрыт (у solid нет стиля), заливка скрыта');
    const sh = makeShape('x4');
    const tx = makeText('x5');
    const em = makeEmoji('x6');
    assert(ctx.selectionCommonParameters([sh, tx, em]).length === 0,
        'Sh+Tx+Em: только угол (вне реестра)');
    const gp = makeGraphPlane('x7');
    const gu = makeGraphUnit('x8');
    assert(JSON.stringify(ctx.selectionCommonParameters([gp, gu])) === JSON.stringify(['color', 'fill', 'graphBlock']),
        'Gp+Gu: цвет, заливка, блок графика; толщина скрыта');
    const cn2 = makeConnector('x9');
    assert(JSON.stringify(ctx.selectionCommonParameters([line, cn2])) === JSON.stringify(['color', 'thickness', 'lineStyle']),
        'L+Cn: цвет, толщина, штрих');
});

test('circleCenter: только когда все выделенные — круги', () => {
    const ctx = loadCommon();
    const twoCircles = ctx.selectionCommonParameters([makeCircle('c1'), makeCircle('c2')]);
    assert(twoCircles.includes('circleCenter'), 'два круга: Центр показывается');
    const circleRect = ctx.selectionCommonParameters([makeCircle('c3'), makeShape('r1')]);
    assert(!circleRect.includes('circleCenter'), 'круг+прямоугольник: Центр скрыт');
    const circleSolid = ctx.selectionCommonParameters([makeCircle('c4'), makeSolid('s1')]);
    assert(!circleSolid.includes('circleCenter'), 'круг+3D: Центр скрыт');
});

// ---------- Смешанные состояния (§3.7.3) ----------

console.log('\nСмешанные состояния (readCommonParameterValue):');

test('цвет: одинаковые → значение, разные → mixed; #FFF == #ffffff; transparent == none', () => {
    const ctx = loadCommon();
    const a = makeLine('a');
    const b = makeLine('b');
    let reading = ctx.readCommonParameterValue('color', [a, b]);
    assert(reading.mixed === false && reading.value === '#111111', 'одинаковые → значение');
    b.color = '#FFF';
    a.color = '#ffffff';
    reading = ctx.readCommonParameterValue('color', [a, b]);
    assert(reading.mixed === false, '#FFF и #ffffff — одно значение');
    b.color = 'transparent';
    a.color = 'none';
    reading = ctx.readCommonParameterValue('color', [a, b]);
    assert(reading.mixed === false, 'transparent и none — синонимы');
    b.color = '#ff0000';
    reading = ctx.readCommonParameterValue('color', [a, b]);
    assert(reading.mixed === true, 'разные цвета → mixed');
});

test('толщина: допуск 1e-6; график с разными толщинами функций → mixed', () => {
    const ctx = loadCommon();
    const a = makeLine('a');
    const b = makeLine('b');
    b.width = 3.0000001;
    assert(ctx.readCommonParameterValue('thickness', [a, b]).mixed === false, 'допуск 1e-6');
    b.width = 4;
    assert(ctx.readCommonParameterValue('thickness', [a, b]).mixed === true, '3 и 4 → mixed');
    const graph = makeGraphPlane('g');
    graph.functions = [{ color: '#ff0000', strokeWidth: 2 }, { color: '#ff0000', strokeWidth: 3 }];
    assert(ctx.readCommonParameterValue('thickness', [graph]).mixed === true,
        'разные толщины функций одного графика → mixed');
    assert(ctx.readCommonParameterValue('thickness', [makeGraphPlane('g2'), makeGraphPlane('g3')]).mixed === false,
        'одинаковые толщины функций → не mixed');
});

test('цвет графика: разные цвета функций → mixed; пустые функции → graph.color', () => {
    const ctx = loadCommon();
    const graph = makeGraphPlane('g');
    graph.functions = [{ color: '#ff0000' }, { color: '#00ff00' }];
    assert(ctx.readCommonParameterValue('color', [graph]).mixed === true, 'разные цвета функций → mixed');
    const empty = makeGraphPlane('g2');
    empty.functions = [];
    empty.color = '#0000ff';
    const reading = ctx.readCommonParameterValue('color', [empty]);
    assert(reading.mixed === false && reading.value === '#0000ff', 'пустые функции → graph.color');
});

test('заливка: {enabled, color}; text-fill эквивалентен fill фигур (Q5)', () => {
    const ctx = loadCommon();
    const shape = makeShape('s', { fill: true, fillColor: '#ff0000' });
    const text = makeText('t', { textFillEnabled: true, textFillColor: '#ff0000' });
    assert(ctx.readCommonParameterValue('fill', [shape, text]).mixed === false,
        'заливка фигуры и плашки текста — одно значение');
    text.textFillColor = '#00ff00';
    assert(ctx.readCommonParameterValue('fill', [shape, text]).mixed === true, 'разные цвета заливки → mixed');
    const off = makeShape('s2');
    assert(ctx.readCommonParameterValue('fill', [shape, off]).mixed === true, 'включено и выключено → mixed');
    const offText = makeText('t2');
    assert(ctx.readCommonParameterValue('fill', [off, offText]).mixed === false,
        'выключенная заливка фигуры и текста — одинаково');
});

test('штрих/checkbox/число/строка: mixed при различиях', () => {
    const ctx = loadCommon();
    const a = makeLine('a');
    const b = makeLine('b');
    b.style = 'dashed';
    assert(ctx.readCommonParameterValue('lineStyle', [a, b]).mixed === true, 'разные стили → mixed');
    const c1 = makeCircle('c1');
    const c2 = makeCircle('c2');
    c2.showCenter = true;
    assert(ctx.readCommonParameterValue('circleCenter', [c1, c2]).mixed === true, 'разные checkbox → mixed');
    const t1 = makeText('t1');
    const t2 = makeText('t2', { size: 40 });
    assert(ctx.readCommonParameterValue('text.size', [t1, t2]).mixed === true, 'разные кегли → mixed');
    const t3 = makeText('t3');
    const t4 = makeText('t4', { align: 'center' });
    assert(ctx.readCommonParameterValue('text.align', [t3, t4]).mixed === true, 'разное выравнивание → mixed');
});

test('locked участвует в отображении: значение остаётся смешанным после записи', () => {
    const ctx = loadCommon();
    const a = makeLine('a');
    const b = makeLine('b', { locked: true, color: '#00ff00' });
    selectObjects(ctx, [a, b]);
    const applied = ctx.applyCommonParameter('color', '#ff0000', [a, b]);
    assert(applied === true, 'запись выполнена');
    assert(a.color === '#ff0000' && b.color === '#00ff00', 'locked не изменён');
    const reading = ctx.readCommonParameterValue('color', ctx.selectionMultiObjects());
    assert(reading.mixed === true, 'после записи контрол остаётся смешанным');
});

// ---------- applyCommonParameter (§3.7.3, Q4) ----------

console.log('\nЗапись общих параметров (applyCommonParameter):');

test('цвет: пишет всем незаблокированным; remember один раз; state.* и toolSettings целы', () => {
    const ctx = loadCommon();
    const a = makeLine('a');
    const b = makeShape('b', { locked: true, color: '#00ff00' });
    const c = makeConnector('c');
    selectObjects(ctx, [a, b, c]);
    const stateBefore = JSON.stringify({
        stroke: ctx.state.stroke, fill: ctx.state.fill, fillEnabled: ctx.state.fillEnabled,
        width: ctx.state.width, lineStyle: ctx.state.lineStyle, toolSettings: ctx.state.toolSettings
    });
    const applied = ctx.applyCommonParameter('color', '#ff0000', [a, b, c]);
    assert(applied === true, 'запись выполнена');
    assert(a.color === '#ff0000' && c.color === '#ff0000', 'незаблокированные изменены');
    assert(b.color === '#00ff00', 'locked не изменён');
    assert(ctx.__calls.remember === 1, 'remember() вызван ровно один раз');
    assert(ctx.__calls.updatePanels === 1 && ctx.__calls.redraw === 1 && ctx.__calls.scheduleBoardSave === 1
        && ctx.__calls.invalidate === 1, 'инвалидация/панели/перерисовка/сохранение — по одному разу');
    const stateAfter = JSON.stringify({
        stroke: ctx.state.stroke, fill: ctx.state.fill, fillEnabled: ctx.state.fillEnabled,
        width: ctx.state.width, lineStyle: ctx.state.lineStyle, toolSettings: ctx.state.toolSettings
    });
    assert(stateBefore === stateAfter, 'state.* и toolSettings не изменены (Q4)');
});

test('менять нечего: возвращает false, история не пишется', () => {
    const ctx = loadCommon();
    const a = makeLine('a');
    assert(ctx.applyCommonParameter('color', '#111111', [a]) === false, 'тот же цвет → false');
    assert(ctx.__calls.remember === 0, 'remember не вызван');
    assert(ctx.applyCommonParameter('thickness', 3, [a]) === false, 'та же толщина → false');
    assert(ctx.applyCommonParameter('lineStyle', 'solid', [a]) === false, 'тот же штрих → false');
    assert(ctx.__calls.remember === 0, 'remember по-прежнему не вызван');
});

test('все locked: запись не выполняется', () => {
    const ctx = loadCommon();
    const a = makeLine('a', { locked: true });
    const b = makeShape('b', { locked: true });
    assert(ctx.applyCommonParameter('color', '#ff0000', [a, b]) === false, 'целей нет → false');
    assert(ctx.__calls.remember === 0, 'история не пишется');
});

test('graph-адаптер цвета: все функции + graph.color; transparent → чёрный контур', () => {
    const ctx = loadCommon();
    const graph = makeGraphPlane('g');
    graph.functions = [{ color: '#ff0000', strokeWidth: 2 }, { color: '#00ff00', strokeWidth: 2 }];
    assert(ctx.applyCommonParameter('color', '#0000ff', [graph]) === true, 'запись выполнена');
    assert(graph.functions.every(fn => fn.color === '#0000ff'), 'все функции перезаписаны');
    assert(graph.color === '#0000ff', 'graph.color перезаписан');
    assert(ctx.applyCommonParameter('color', 'transparent', [graph]) === true, 'прозрачный контур');
    assert(graph.color === '#000000', 'transparent контура — чёрный (как в одиночном режиме)');
});

test('graph-адаптер толщины: все функции + strokeWidth графика', () => {
    const ctx = loadCommon();
    const graph = makeGraphPlane('g');
    graph.functions = [{ color: '#ff0000', strokeWidth: 2 }, { color: '#ff0000', strokeWidth: 5 }];
    assert(ctx.applyCommonParameter('thickness', 7, [graph]) === true, 'запись выполнена');
    assert(graph.functions.every(fn => fn.strokeWidth === 7), 'все функции');
    assert(graph.strokeWidth === 7, 'graph.strokeWidth');
});

test('unit-circle цвет: ucColor', () => {
    const ctx = loadCommon();
    const graph = makeGraphUnit('gu');
    assert(ctx.applyCommonParameter('color', '#00ff00', [graph]) === true, 'запись выполнена');
    assert(graph.ucColor === '#00ff00', 'ucColor перезаписан');
    assert(ctx.applyCommonParameter('thickness', 7, [graph]) === false, 'толщина к окружности не применима');
});

test('text-заливка: textFillEnabled/textFillColor; transparent — выключение (Q5)', () => {
    const ctx = loadCommon();
    const text = makeText('t');
    assert(ctx.applyCommonParameter('fill', '#ff0000', [text]) === true, 'включение заливки');
    assert(text.textFillEnabled === true && text.textFillColor === '#ff0000', 'поля заливки текста');
    assert(ctx.applyCommonParameter('fill', 'transparent', [text]) === true, 'выключение');
    assert(text.textFillEnabled === false && text.textFillColor === 'transparent', 'плашка выключена');
    const shape = makeShape('s');
    assert(ctx.applyCommonParameter('fill', '#ff0000', [shape, text]) === true, 'смешанная пара shape+text');
    assert(shape.fill === true && shape.fillColor === '#ff0000', 'заливка фигуры');
});

test('эмодзи: глиф и размер с клампом 16–400', () => {
    const ctx = loadCommon();
    const emoji = makeEmoji('e');
    assert(ctx.applyCommonParameter('emoji.glyph', '😡', [emoji]) === true, 'глиф записан');
    assert(emoji.emoji === '😡', 'значение глифа');
    assert(ctx.applyCommonParameter('emoji.size', 999, [emoji]) === true, 'размер записан');
    assert(emoji.width === 400 && emoji.height === 400, 'кламп 400');
    assert(ctx.applyCommonParameter('emoji.size', 1, [emoji]) === true, 'малый размер');
    assert(emoji.width === 16 && emoji.height === 16, 'кламп 16');
});

test('brushType: узловая кривая без brush не получает пресет и не превращается в штрих', () => {
    const ctx = loadCommon();
    const descriptor = ctx.findSelectionCommonDescriptor('brushType');
    const nodeCurve = makeLine('nc', { type: 'curve' });
    const stroke = makeLine('st', { type: 'stroke', brush: 'paint' });
    const brushCurve = makeLine('bc', { type: 'curve', brush: 'paint' });
    assert(descriptor.supportsObject(stroke) === true, 'stroke поддерживает brushType');
    assert(descriptor.supportsObject(brushCurve) === true, 'штрих-кривая с brush поддерживает brushType');
    assert(descriptor.supportsObject(nodeCurve) === false, 'узловая кривая без brush не поддерживает brushType');
    assert(descriptor.supportsObject(makeLine('ln', { type: 'line' })) === false, 'line без brush не поддерживает brushType');
    assert(descriptor.supportsObject(makeLine('bl', { type: 'line', brush: 'pencil' })) === true,
        'лінія помічника з brush підтримує brushType');
    assert(descriptor.supportsObject(makeLine('bs', { type: 'shape', brush: 'marker' })) === true,
        'фігура помічника з brush підтримує brushType');

    const pointsBefore = JSON.stringify(nodeCurve.points);
    assert(ctx.selectionCommonParameters([stroke, nodeCurve]).includes('brushType') === false,
        'в смешанном выделении stroke + узловая кривая brushType скрыт');
    assert(ctx.selectionCommonParameters([stroke, brushCurve]).includes('brushType') === true,
        'stroke + штрих-кривая показывают brushType');

    assert(ctx.applyCommonParameter('brushType', 'marker', [nodeCurve]) === false, 'одиночная узловая кривая не меняется');
    assert(ctx.__calls.remember === 0, 'remember не вызван для узловой кривой');
    assert(ctx.applyCommonParameter('brushType', 'marker', [nodeCurve, stroke]) === true, 'stroke изменяется');
    assert(stroke.brush === 'marker', 'штрих получил новый пресет');
    assert(!('brush' in nodeCurve), 'узловой кривой brush не записан');
    assert(nodeCurve.type === 'curve' && JSON.stringify(nodeCurve.points) === pointsBefore,
        'тип и точки узловой кривой не тронуты');
    assert(ctx.__calls.remember === 1, 'remember один раз');
});

test('коннектор: наконечники, маршрут, подпись, анимация, цвет маркера', () => {
    const ctx = loadCommon();
    const cn = makeConnector('c');
    assert(ctx.applyCommonParameter('connector.startCap', 'arrow', [cn]) === true);
    assert(cn.startCap === 'arrow', 'начальный наконечник');
    assert(ctx.applyCommonParameter('connector.route', 'elbow', [cn]) === true);
    assert(cn.route === 'elbow', 'маршрут');
    assert(ctx.applyCommonParameter('connector.labelEnabled', true, [cn]) === true);
    assert(cn.labelEnabled === true, 'подпись');
    assert(ctx.applyCommonParameter('connector.animated', true, [cn]) === true);
    assert(cn.animated === true, 'анимация');
    assert(ctx.applyCommonParameter('connector.animationColor', 'transparent', [cn]) === true);
    assert(cn.animationColor === null, 'transparent → null (без цвета)');
    assert(ctx.applyCommonParameter('connector.animationColor', '#ff0000', [cn]) === true);
    assert(cn.animationColor === '#ff0000', 'цвет маркера');
    assert(ctx.applyCommonParameter('connector.animationSpeed', 150, [cn]) === true);
    assert(cn.animationSpeed === 150, 'скорость');
});

test('текст: клампы кегля 8–240, интервала 0.6–3, рядков 1–3; corners/autoWidth/hyphenate', () => {
    const ctx = loadCommon();
    const text = makeText('t');
    assert(ctx.applyCommonParameter('text.size', 999, [text]) === true);
    assert(text.size === 240, 'кегль ≤ 240');
    assert(ctx.applyCommonParameter('text.size', 1, [text]) === true);
    assert(text.size === 8, 'кегль ≥ 8');
    assert(ctx.applyCommonParameter('text.lineHeight', 9, [text]) === true);
    assert(text.lineHeight === 3, 'интервал ≤ 3');
    assert(ctx.applyCommonParameter('text.lineHeight', 0.1, [text]) === true);
    assert(Math.abs(text.lineHeight - 0.6) < 1e-9, 'интервал ≥ 0.6');
    assert(ctx.applyCommonParameter('text.lineRows', 7, [text]) === true);
    assert(text.lineRows === 3, 'рядки ≤ 3');
    assert(ctx.applyCommonParameter('text.textCorners', true, [text]) === true);
    assert(text.textCorners === 'rounded', 'скругление');
    assert(ctx.applyCommonParameter('text.autoWidth', false, [text]) === true);
    assert(text.autoWidth === false, 'фиксированная ширина');
    assert(ctx.applyCommonParameter('text.hyphenate', true, [text]) === true);
    assert(text.hyphenate === true, 'перенос');
    assert(ctx.applyCommonParameter('text.font', 'Georgia', [text]) === true);
    assert(text.font === 'Georgia', 'шрифт');
});

test('график: unit и showExpression; переключатели окружности', () => {
    const ctx = loadCommon();
    const plane = makeGraphPlane('gp');
    const unit = makeGraphUnit('gu');
    assert(ctx.applyCommonParameter('graph.unit', 48, [plane, unit]) === true, 'общий масштаб');
    assert(plane.unit === 48 && unit.unit === 48, 'unit записан обоим');
    assert(ctx.applyCommonParameter('graph.showExpression', false, [plane]) === true);
    assert(plane.showExpression === false, 'отображение функции выключено');
    assert(ctx.applyCommonParameter('graph.uc.showTangent', true, [unit]) === true);
    assert(unit.unitCircle.showTangent === true, 'тангенс включён');
    assert(ctx.applyCommonParameter('graph.uc.showSin', true, [unit]) === true);
    assert(unit.unitCircle.showSin === true, 'синус включён');
    assert(ctx.applyCommonParameter('graph.uc.showAngle', false, [unit]) === true);
    assert(unit.unitCircle.showAngle === false, 'угол выключен');
});

test('applySelectionConnectorSwap: from ↔ to, наконечники, waypoints; locked пропускается', () => {
    const ctx = loadCommon();
    const cn = makeConnector('c', { startCap: 'none', endCap: 'arrow', waypoints: [{ u: 1, v: 2 }, { u: 3, v: 4 }] });
    const locked = makeConnector('c2', { locked: true, startCap: 'none', endCap: 'arrow' });
    assert(ctx.applySelectionConnectorSwap([cn, locked]) === true, 'обмен выполнен');
    assert(cn.from.x === 10 && cn.from.y === 10 && cn.to.x === 0 && cn.to.y === 0, 'концы поменялись местами');
    assert(cn.startCap === 'arrow' && cn.endCap === 'none', 'наконечники поменялись местами');
    assert(cn.waypoints.length === 2 && cn.waypoints[0].u === -3 && cn.waypoints[0].v === -4
        && cn.waypoints[1].u === -1 && cn.waypoints[1].v === -2, 'waypoints развёрнуты и инвертированы');
    assert(locked.from.x === 0 && locked.to.x === 10, 'locked не изменён');
    assert(ctx.__calls.remember === 1, 'remember один раз');
    const empty = ctx.applySelectionConnectorSwap([makeConnector('c3', { locked: true })]);
    assert(empty === false, 'все locked → false');
});

test('selectionAngleApplicable: угол есть, если хоть один объект не коннектор (Q2)', () => {
    const ctx = loadCommon();
    assert(ctx.selectionAngleApplicable([makeConnector('c1'), makeConnector('c2')]) === false, 'только коннекторы');
    assert(ctx.selectionAngleApplicable([makeConnector('c1'), makeShape('s1')]) === true, 'коннектор + фигура');
    assert(ctx.selectionAngleApplicable([makeMedia('m1', 'image')]) === true, 'медиа вращается');
    assert(ctx.selectionAngleApplicable([]) === false, 'пустое выделение');
});

// ---------- Source/DOM guards (§3.7.6, §5.1.3) ----------

console.log('\nРазметка и интеграция (source guards):');

test('index.html: #selection-common-group с data-selection-ui и data-param контролов', () => {
    assert(indexHtml.includes('id="selection-common-group"'), 'группа есть');
    assert(indexHtml.includes('data-selection-ui="common"'), 'маркер сервисной группы');
    for (const param of ['color', 'fill', 'thickness', 'lineStyle', 'circleCenter',
        'text.font', 'text.size', 'text.align', 'text.autoWidth', 'text.lineHeight',
        'text.textCorners', 'text.handwriting', 'text.hyphenate',
        'emoji.glyph', 'emoji.size',
        'connector.startCap', 'connector.endCap', 'connector.labelEnabled',
        'connector.animated', 'connector.animationMode', 'connector.animationMarker',
        'connector.animationColor', 'graph.unit', 'graph.showExpression',
        'graph.uc.showAngle', 'graph.uc.showTangent', 'graph.uc.showCotangent',
        'graph.uc.showValues', 'graph.uc.showSin', 'graph.uc.showCos']) {
        assert(indexHtml.includes(`data-param="${param}"`), `контрол data-param="${param}" не найден`);
    }
    assert(indexHtml.includes('id="selection-thickness-val"'), '_readout толщины есть');
    assert(indexHtml.includes('id="selection-angle-group"') && indexHtml.includes('id="selection-angle-input"'),
        'группа и поле угла на месте');
});

test('index.html: пустые опции селекта для смешанного состояния', () => {
    const emptyOptionCount = (indexHtml.match(/<option value="">—<\/option>/g) || []).length;
    assert(emptyOptionCount >= 3, `пустых опций ≥ 3 (найдено ${emptyOptionCount})`);
    for (const id of ['selection-text-align', 'selection-connector-animation-mode', 'selection-connector-animation-marker']) {
        const at = indexHtml.indexOf(`id="${id}"`);
        assert(at > 0, `селект ${id} найден`);
        const block = indexHtml.slice(at, at + 400);
        assert(block.includes('<option value="">—</option>'), `${id}: пустая опция есть`);
    }
});

test('index.html: id мультеконтролов не конфликтуют с одиночными', () => {
    for (const id of ['selection-color-btn', 'selection-fill-btn', 'selection-thickness-trigger',
        'selection-style-trigger', 'selection-circle-center-toggle', 'selection-text-font',
        'selection-emoji-preview', 'selection-emoji-size', 'selection-connector-start-cap',
        'selection-connector-end-cap', 'selection-connector-swap', 'selection-graph-unit',
        'selection-graph-show-expression', 'selection-uc-show-angle']) {
        const occurrences = indexHtml.split(`id="${id}"`).length - 1;
        assert(occurrences === 1, `id ${id} встречается ${occurrences} раз(а)`);
    }
});

test('app.js: updatePanels — режим selection, пропуск selection-ui, вызов синхронизации', () => {
    const updatePanelsBody = extractFunction('updatePanels');
    assert(updatePanelsBody.includes('selectionMode'), 'флаг режима мультивыделения');
    assert(updatePanelsBody.includes('group.dataset.selectionUi'), 'цикл активации пропускает сервисные группы');
    assert(updatePanelsBody.includes('updateSelectionCommonToolbar()'), 'синхронизация общей группы вызывается');
    assert(updatePanelsBody.includes('syncSelectionAngleField()'), 'синхронизация поля угла на месте');
    assert(/if \(!selectionMode\) \{[^}]*syncPenAssistControls\(\);[^}]*syncBrushTypeControls\(\);[^}]*\}/.test(updatePanelsBody),
        'одиночные синхронизации (помощники и «Тип») только вне мультивыделения');
});

test('app.js: неприменимые контролы скрываются через style.display, а не hidden', () => {
    const toolbarBody = extractFunction('updateSelectionCommonToolbar');
    assert(toolbarBody.includes('style.display'), 'скрытие через style.display (.tb-item перекрывает hidden)');
    assert(toolbarBody.includes('data-chunk') || toolbarBody.includes('[data-chunk]'), 'видимость частей по data-chunk');
    assert(toolbarBody.includes('classList.toggle(\'active\''), 'активация группы классом active');
});

test('app.js: маршрутизация поповеров без state.* (Q4)', () => {
    const colorSelectionBody = extractFunction('applyColorSelection');
    const selectionIndex = colorSelectionBody.indexOf('activeSelectionParam');
    const firstBranch = colorSelectionBody.indexOf('invalidateSelectionCacheRects()');
    assert(selectionIndex > 0, 'ветка activeSelectionParam есть');
    assert(colorSelectionBody.includes('applyCommonParameter(param, color, selectionMultiObjects())'),
        'выбор цвета уходит через реестр');
    assert(selectionIndex < firstBranch, 'ранний выход до записи state.*');
    const delegateAt = appSource.indexOf("#pen-color-btn, #line-color-btn, #stroke-color-btn");
    assert(delegateAt > 0, 'делегирование цветовых кнопок найдено');
    const delegateBlock = appSource.slice(delegateAt, delegateAt + 900);
    assert(delegateBlock.includes('#selection-color-btn') && delegateBlock.includes('#selection-fill-btn')
        && delegateBlock.includes('#selection-connector-animation-color'), 'мультеконтролы в списке делегирования');
});

test('app.js: толщина — открытие поповера мультивыбора не применяет state.width', () => {
    assert(appSource.includes("setupThicknessTrigger($('#selection-thickness-trigger'))"),
        'триггер мультивыбора подключён к общему поповеру');
    const triggerBody = appSource.slice(appSource.indexOf('function setupThicknessTrigger('),
        appSource.indexOf('function setupThicknessTrigger(') + 1600);
    assert(triggerBody.includes("triggerElement.id === 'selection-thickness-trigger'")
        && triggerBody.includes('syncSelectionThicknessPopover()'),
        'открытие из мультеконтрола синхронизирует общее значение вместо applyNewThickness');
    const thicknessBody = extractFunction('applyNewThickness');
    assert(thicknessBody.includes('selectionCommonModeActive()'), 'мультивыетка в applyNewThickness');
    const multiIndex = thicknessBody.indexOf('selectionCommonModeActive()');
    const stateIndex = thicknessBody.indexOf('state.width = size');
    assert(multiIndex < stateIndex, 'ранний выход до записи state.width');
});

test('app.js: штрих и цвет в мультирежиме — через applyCommonParameter без state.*', () => {
    const lineStyleAt = appSource.indexOf("$$('.line-style-option').forEach(option => {");
    assert(lineStyleAt > 0, 'обработчик штриха найден');
    const lineStyleBlock = appSource.slice(lineStyleAt, lineStyleAt + 2200);
    assert(lineStyleBlock.includes('selectionCommonModeActive()'), 'мультивыетка есть');
    assert(lineStyleBlock.includes("applyCommonParameter('lineStyle', style, selectionMultiObjects())"),
        'выбор стиля уходит через реестр');
    const multiIndex = lineStyleBlock.indexOf('selectionCommonModeActive()');
    const stateIndex = lineStyleBlock.indexOf('state.lineStyle = style');
    assert(multiIndex < stateIndex, 'ранний выход до записи state.lineStyle');
    assert(appSource.includes("setupLineStyleTrigger($('#selection-style-trigger'))"),
        'триггер мультивыбора подключён к поповеру штриха');
});

test('app.js: блоки текста/эмодзи/коннектора/графика маршрутизируются через реестр', () => {
    for (const call of [
        "applyCommonParameter('text.font'", "applyCommonParameter('text.size'",
        "applyCommonParameter('text.align'", "applyCommonParameter('text.autoWidth'",
        "applyCommonParameter('text.lineHeight'", "applyCommonParameter('text.lineRows'",
        "applyCommonParameter('text.textCorners'", "applyCommonParameter('text.hyphenate'",
        "applyCommonParameter('emoji.size'", "applyCommonParameter('emoji.glyph'",
        "applyCommonParameter('connector.labelEnabled'", "applyCommonParameter('connector.route'",
        "applyCommonParameter('connector.animated'", "applyCommonParameter('connector.animationMode'",
        "applyCommonParameter('connector.animationMarker'",
        // Наконечники пишуться через змінну capParam (start/end) з реєстру:
        "applyCommonParameter(capParam, cap, selectionMultiObjects())",
        "activeConnectorCapTarget === 'start' ? 'connector.startCap' : 'connector.endCap'",
        "applyCommonParameter('graph.unit'", "applyCommonParameter('graph.showExpression'",
        "applyCommonParameter('circleCenter'",
        'applySelectionConnectorSwap(selectionMultiObjects())'
    ]) {
        assert(appSource.includes(call), `вызов не найден: ${call}`);
    }
    assert(appSource.includes("input[data-param^=\"graph.uc.\"]"), 'переключатели окружности подключены');
});

test('app.js: одиночный режим сохраняет прежнее поведение (ветки не удалены)', () => {
    assert(appSource.includes('applyNewThickness(state.width, false)'),
        'одиночное открытие поповера толщины по-прежнему применяет state.width');
    assert(appSource.includes("state.lineStyle = style;"), 'одиночная запись стиля на месте');
    assert(appSource.includes('applyEmojiSelection(button.dataset.emoji);'),
        'одиночный выбор эмодзи из каталога на месте');
    assert(/#connector-label-toggle'\)\?\.addEventListener/.test(appSource), 'одиночный тумблер подписи на месте');
});

test('app.css: стили смешанного состояния и группы мультивыделения', () => {
    assert(appCss.includes('.is-mixed'), 'класс смешанного состояния');
    assert(appCss.includes('#selection-common-group'), 'стили группы есть');
    assert(appCss.includes('#selection-thickness-val'), 'стили readout толщины');
});

test('i18n: ключи смешанного состояния и новых подписей есть в словаре', () => {
    for (const key of ['Разные значения', 'Угол поворота', 'Рядків', 'Інтервал', 'Наконечники', 'Маршрут']) {
        assert(i18nDict.includes(`"${key}"`), `ключ словаря не найден: ${key}`);
    }
});

// ---------- Итог ----------

console.log(`\n${passed} пройдено, ${failed} не удалось`);
process.exitCode = failed ? 1 : 0;

