/*
 * Каталог 2D/3D фигур и текст внутри фигур (этап 6 ТЗ 1.2.1).
 *
 * Функции и константы извлекаются из настоящего app.js и исполняются в vm:
 *  - shapeCatalog['2d'] / shapeCatalog['3d'] согласован с shapeTools/solidTools;
 *  - у каждой фигуры каталога есть собственная SVG-иконка в shapePreviewSvg;
 *  - все подписи/заголовки каталога переведены в i18n-dict.js (uk/en/ru);
 *  - новые 2D-фигуры (octagon, cross, heart, arrow) дают корректную геометрию;
 *  - новые 3D-тела (hexagonal_prism, octahedron) дают валидный mesh, аудит
 *    solidMeshForObject/auditSolidMeshes проходит для всех solidTools;
 *  - drawSolid рисует новые тела без исключений;
 *  - innerText/innerTextSize: отрисовка по центру после фигуры, перенос строк,
 *    скрытие во время правки, сохранение/отмена через text-editor, обычный JSON.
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

/** Извлекает `const NAME = ...;` по балансу скобок/строк (для Set и объекта каталога). */
function extractConst(name) {
    const start = appSource.indexOf('const ' + name + ' = ');
    if (start < 0) throw new Error('не найдена константа ' + name);
    const exprStart = start + ('const ' + name + ' = ').length;
    let depth = 0;
    let quote = '';
    for (let index = exprStart; index < appSource.length; index++) {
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
        if (ch === '{' || ch === '[' || ch === '(') depth++;
        else if (ch === '}' || ch === ']' || ch === ')') depth--;
        else if (ch === ';' && depth === 0) return appSource.slice(exprStart, index);
    }
    throw new Error('не найдена конец константы ' + name);
}

const GLOBALS = {
    console, Math, Number, Object, Array, JSON, Set, Map, WeakMap, String, Boolean,
    Infinity, NaN, isFinite, isNaN, parseFloat, parseInt,
    performance: { now: () => 0 }
};

function createSandbox(extra = {}, preload = []) {
    const sandbox = Object.assign({}, GLOBALS, extra);
    const context = vm.createContext(sandbox);
    for (const snippet of preload) vm.runInContext(snippet, context);
    return context;
}

function loadCatalog() {
    const context = createSandbox();
    vm.runInContext('const shapeTools = (' + extractConst('shapeTools') + ');', context);
    vm.runInContext('const solidTools = (' + extractConst('solidTools') + ');', context);
    vm.runInContext('const shapeCatalog = (' + extractConst('shapeCatalog') + ');', context);
    vm.runInContext(extractFunction('shapePreviewSvg'), context);
    return context;
}

const catalogCtx = loadCatalog();
const shapeCatalog = vm.runInContext('shapeCatalog', catalogCtx);
const shapeTools = vm.runInContext('shapeTools', catalogCtx);
const solidTools = vm.runInContext('solidTools', catalogCtx);
const catalogEntries = [];
for (const category of Object.keys(shapeCatalog)) {
    for (const section of shapeCatalog[category]) {
        for (const [tool, label] of section.items || []) {
            catalogEntries.push({ category, heading: section.heading, tool, label });
        }
    }
}

// ---------- A. Каталог, инструменты, превью, i18n ----------

console.log('Каталог фигур:');

test('shapeTools и solidTools не пересекаются и содержат новые фигуры', () => {
    for (const tool of shapeTools) assert(!solidTools.has(tool), `2D-инструмент ${tool} попал в solidTools`);
    for (const tool of ['octagon', 'cross', 'heart', 'arrow']) assert(shapeTools.has(tool), `нет 2D-инструмента ${tool}`);
    for (const tool of ['hexagonal_prism', 'octahedron']) assert(solidTools.has(tool), `нет 3D-инструмента ${tool}`);
});

test('каждый tool из shapeCatalog есть в shapeTools/solidTools по своей категории', () => {
    assert(catalogEntries.length > 0, 'каталог пуст');
    for (const entry of catalogEntries) {
        const set = entry.category === '3d' ? solidTools : shapeTools;
        assert(set.has(entry.tool), `${entry.category}: ${entry.tool} отсутствует в соответствующем Set`);
    }
});

test('в каталоге нет дублей и каждый инструмент Set показан в каталоге', () => {
    const seen = new Set();
    for (const entry of catalogEntries) {
        assert(!seen.has(entry.tool), `дубль в каталоге: ${entry.tool}`);
        seen.add(entry.tool);
    }
    const normalize = tool => tool.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase();
    const normalizedCatalog = new Set([...seen].map(normalize));
    // В shapeTools есть camelCase-алиасы (rightTriangle), а в каталоге — kebab-case.
    for (const tool of shapeTools) assert(normalizedCatalog.has(normalize(tool)), `shapeTools ${tool} не показан в каталоге`);
    for (const tool of solidTools) assert(seen.has(tool), `solidTools ${tool} не показан в каталоге`);
});

test('для каждого shape/solid есть собственная SVG-иконка (не fallback)', () => {
    const fallback = catalogCtx.shapePreviewSvg('__definitely_missing__');
    for (const entry of catalogEntries) {
        const svg = catalogCtx.shapePreviewSvg(entry.tool);
        assert(typeof svg === 'string' && svg.includes('<svg'), `нет <svg> для ${entry.tool}`);
        assert(svg.includes('viewBox="0 0 24 24"'), `странный viewBox для ${entry.tool}`);
        assert(svg !== fallback, `для ${entry.tool} сработал fallback-превью`);
    }
});

test('все подписи и заголовки каталога есть в i18n-dict.js (uk/en/ru)', () => {
    const i18nSandbox = {};
    i18nSandbox.window = i18nSandbox;
    vm.createContext(i18nSandbox);
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'i18n-dict.js'), 'utf8'), i18nSandbox);
    const dict = i18nSandbox.WB_I18N_DICT;
    const keys = new Set();
    for (const entry of catalogEntries) { keys.add(entry.label); keys.add(entry.heading); }
    for (const key of keys) {
        const entry = dict[key];
        assert(entry, `нет ключа i18n: ${key}`);
        for (const lang of ['uk', 'en', 'ru']) assert(typeof entry[lang] === 'string' && entry[lang].trim(), `нет ${lang} для «${key}»`);
    }
});

// ---------- B. Геометрия 2D и ручки деформации ----------

console.log('2D-геометрия и ручки:');

const geometryCtx = createSandbox({ state: { camera: { zoom: 1 } } });
vm.runInContext(
    `const LONG_EDGE_SCREEN_PX = ${extractConst('LONG_EDGE_SCREEN_PX')};` +
    `const ANCHOR_SPACING_SCREEN_PX = ${extractConst('ANCHOR_SPACING_SCREEN_PX')};`,
    geometryCtx
);
const geometryFunctions = [
    'isNodeCurve', 'isDeformableObject', 'geometryVertices', 'arcStartAngle',
    'isObjectOutlineClosed', 'getObjectOutline', 'objectOutlineMetrics', 'outlinePointAtT',
    'edgeAnchorFractions', 'isSmoothObjectOutline', 'getObjectAnchorPoints',
    'convexHull', 'solidMeshForObject', 'getSolidMesh', 'objectBounds',
    'getRoundShapeHandles', 'getCurvedSolidHandles', 'getNodeCurveHandles', 'getDeformHandles'
];
for (const name of geometryFunctions) vm.runInContext(extractFunction(name), geometryCtx);
vm.runInContext('const solidTransientMeshCache = new WeakMap();', geometryCtx);

function makeShape(tool) {
    return {
        id: 'shape-' + tool, type: 'shape', shape: tool,
        points: [{ x: 100, y: 100 }, { x: 320, y: 240 }],
        fill: true, width: 2, rotation: 0
    };
}
function makeSolid(tool) {
    return {
        id: 'solid-' + tool, type: 'solid', solidVariant: tool,
        points: [{ x: 100, y: 100 }, { x: 400, y: 320 }],
        fill: true, width: 2, rotation: 0
    };
}

test('getDeformHandles не падает для каждого shapeTools и solidTools', () => {
    for (const tool of shapeTools) {
        const handles = geometryCtx.getDeformHandles(makeShape(tool));
        assert(Array.isArray(handles) && handles.length > 0, `нет ручек для 2D ${tool}`);
        for (const handle of handles) {
            assert(Number.isFinite(handle.x) && Number.isFinite(handle.y), `NaN-ручка у 2D ${tool}`);
        }
    }
    for (const tool of solidTools) {
        const handles = geometryCtx.getDeformHandles(makeSolid(tool));
        assert(Array.isArray(handles) && handles.length > 0, `нет ручек для 3D ${tool}`);
        for (const handle of handles) {
            assert(Number.isFinite(handle.x) && Number.isFinite(handle.y), `NaN-ручка у 3D ${tool}`);
        }
    }
});

test('новые 2D-фигуры дают корректный полигон в geometryVertices', () => {
    const expectations = { octagon: 8, cross: 12, heart: 48, arrow: 7 };
    for (const [tool, count] of Object.entries(expectations)) {
        const shape = makeShape(tool);
        const vertices = geometryCtx.geometryVertices(shape);
        assert(Array.isArray(vertices) && vertices.length === count, `${tool}: ожидалось ${count} вершин, получено ${vertices && vertices.length}`);
        for (const point of vertices) {
            assert(Number.isFinite(point.x) && Number.isFinite(point.y), `${tool}: нечисловая вершина`);
            assert(point.x >= 100 - 1e-6 && point.x <= 320 + 1e-6, `${tool}: x вне bbox`);
            assert(point.y >= 100 - 1e-6 && point.y <= 240 + 1e-6, `${tool}: y вне bbox`);
        }
    }
    // Сердце и крест должны занимать всю рамку по обеим осям.
    for (const tool of ['heart', 'cross']) {
        const vertices = geometryCtx.geometryVertices(makeShape(tool));
        const xs = vertices.map(point => point.x), ys = vertices.map(point => point.y);
        assert(Math.abs(Math.min(...xs) - 100) < 1e-6 && Math.abs(Math.max(...xs) - 320) < 1e-6, `${tool}: не растянут по X`);
        assert(Math.abs(Math.min(...ys) - 100) < 1e-6 && Math.abs(Math.max(...ys) - 240) < 1e-6, `${tool}: не растянут по Y`);
    }
});

test('существующие 2D-фигуры по-прежнему строят полигон', () => {
    const checked = ['rectangle', 'square', 'parallelogram', 'trapezoid', 'right-trapezoid', 'rhombus',
        'kite', 'triangle', 'equilateral-triangle', 'isosceles-triangle', 'right-triangle',
        'obtuse-triangle', 'pentagon', 'hexagon', 'star'];
    for (const tool of checked) {
        const vertices = geometryCtx.geometryVertices(makeShape(tool));
        assert(Array.isArray(vertices) && vertices.length >= 3, `${tool}: нет полигона`);
        assert(vertices.every(point => Number.isFinite(point.x) && Number.isFinite(point.y)), `${tool}: NaN`);
    }
});

// ---------- C. 3D-mesh и рендер ----------

console.log('3D-тела:');

const solidsCtx = createSandbox();
vm.runInContext('const solidTools = (' + extractConst('solidTools') + ');', solidsCtx);
vm.runInContext(extractFunction('solidMeshForObject'), solidsCtx);
vm.runInContext(extractFunction('auditSolidMeshes'), solidsCtx);

test('auditSolidMeshes проходит для всех solidTools, включая новые', () => {
    const report = solidsCtx.auditSolidMeshes();
    assert(report.ok, 'аудит mesh не пройден: ' + JSON.stringify(report.variants.filter(item => !item.ok)));
    const variants = new Set(report.variants.map(item => item.variant));
    for (const tool of solidTools) assert(variants.has(tool), `аудит пропустил ${tool}`);
});

test('mesh новых тел: шестиугольная призма и октаэдр имеют ожидаемые вершины/рёбра/грани', () => {
    const hex = solidsCtx.solidMeshForObject(makeSolid('hexagonal_prism'));
    assert(hex, 'hexagonal_prism: mesh null');
    assert(hex.vertices.length === 12, `hexagonal_prism: вершин ${hex.vertices.length}, ожидалось 12`);
    assert(hex.edges.length === 18, `hexagonal_prism: рёбер ${hex.edges.length}, ожидалось 18`);
    assert(hex.faces.length === 8, `hexagonal_prism: граней ${hex.faces.length}, ожидалось 8`);
    assert(hex.faces.some(face => face.vertices.length === 6), 'hexagonal_prism: нет шестиугольной грани');

    const octa = solidsCtx.solidMeshForObject(makeSolid('octahedron'));
    assert(octa, 'octahedron: mesh null');
    assert(octa.vertices.length === 6, `octahedron: вершин ${octa.vertices.length}, ожидалось 6`);
    assert(octa.edges.length === 12, `octahedron: рёбер ${octa.edges.length}, ожидалось 12`);
    assert(octa.faces.length === 8, `octahedron: граней ${octa.faces.length}, ожидалось 8`);
    assert(octa.faces.every(face => face.vertices.length === 3), 'octahedron: грани должны быть треугольными');
    assert(octa.edges.some(edge => edge.hidden), 'octahedron: нет скрытых рёбер');
});

test('drawSolid рисует hexagonal_prism и octahedron без исключений', () => {
    const calls = [];
    const ctx = {
        save() { calls.push('save'); }, restore() { calls.push('restore'); },
        setLineDash() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
        stroke() { calls.push('stroke'); }, fill() { calls.push('fill'); },
        ellipse() {}, arc() {}, rect() {}, fillRect() {}, strokeRect() {},
        set fillStyle(value) {}, set strokeStyle(value) {}, set lineWidth(value) {}
    };
    const sandboxCtx = createSandbox({
        ctx,
        state: { camera: { zoom: 1 }, width: 2, fill: '#ffffff' },
        applyStyle: () => {}
    });
    vm.runInContext(extractFunction('drawSolid'), sandboxCtx);
    for (const tool of ['hexagonal_prism', 'octahedron']) {
        calls.length = 0;
        sandboxCtx.drawSolid(makeSolid(tool));
        assert(calls.includes('stroke'), `${tool}: drawSolid ничего не нарисовал`);
        assert(calls.includes('fill'), `${tool}: drawSolid не залил грани`);
    }
});

// ---------- D. Текст внутри фигур ----------

console.log('Текст внутри фигур:');

function makeTextCtx() {
    const calls = [];
    const ctx = {
        calls,
        save() { calls.push({ name: 'save' }); },
        restore() { calls.push({ name: 'restore' }); },
        setLineDash() {},
        beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
        stroke() { calls.push({ name: 'stroke' }); },
        fill() { calls.push({ name: 'fill' }); },
        measureText(text) { return { width: String(text).length * 10 }; },
        fillText(text, x, y) { calls.push({ name: 'fillText', text, x, y }); },
        set fillStyle(value) { calls.push({ name: 'fillStyle', value }); },
        set font(value) { calls.push({ name: 'font', value }); },
        set textAlign(value) {}, set textBaseline(value) {}, set lineWidth(value) {}
    };
    return ctx;
}

function loadInnerTextContext(options = {}) {
    const ctx = makeTextCtx();
    const sandbox = createSandbox({
        ctx,
        state: { camera: { zoom: 1 }, stroke: '#111111', width: 2, fill: '#ffffff', lineStyle: 'solid', textEdit: options.textEdit || null },
        cssFontFamily: family => `"${family}"`,
        applyStyle: () => {},
        drawPolyline: (...args) => ctx.calls.push({ name: 'drawPolyline', args }),
        drawSolid: object => ctx.calls.push({ name: 'drawSolid', variant: object.solidVariant })
    });
    vm.runInContext(`const INNER_TEXT_FONT = ${extractConst('INNER_TEXT_FONT')}; const INNER_TEXT_DEFAULT_SIZE = ${extractConst('INNER_TEXT_DEFAULT_SIZE')};`, sandbox);
    for (const name of ['isInnerTextObject', 'innerTextSize', 'wrapInnerTextLines', 'drawInnerText',
        'geometryVertices', 'objectBounds', 'isNodeCurve', 'drawObjectContent']) {
        vm.runInContext(extractFunction(name), sandbox);
    }
    return { sandbox, ctx };
}

test('innerTextSize и wrapInnerTextLines: размер по умолчанию, перенос и длинное слово', () => {
    const { sandbox } = loadInnerTextContext();
    assert(sandbox.innerTextSize({}) === 20, 'размер по умолчанию должен быть 20');
    assert(sandbox.innerTextSize({ innerTextSize: 34 }) === 34, 'неверный innerTextSize');
    assert(sandbox.innerTextSize({ innerTextSize: 0 }) === 20, 'нулевой размер должен падать в дефолт');
    const measure = line => line.length * 10;
    const lines = sandbox.wrapInnerTextLines('one two three\nsecond', 80, measure);
    assert(JSON.stringify(lines) === JSON.stringify(['one two', 'three', 'second']), 'неверный перенос: ' + JSON.stringify(lines));
    const longWord = sandbox.wrapInnerTextLines('abcdefghij', 30, measure);
    assert(longWord.join('') === 'abcdefghij' && longWord.every(line => line.length <= 3), 'длинное слово не порезано: ' + JSON.stringify(longWord));
});

test('drawObjectContent рисует innerText по центру после заливки/обводки фигуры', () => {
    const { sandbox, ctx } = loadInnerTextContext();
    const object = { id: 's1', type: 'shape', shape: 'cross', innerText: 'Hi', innerTextSize: 20,
        points: [{ x: 100, y: 100 }, { x: 300, y: 200 }], fill: true, width: 2, rotation: 0, color: '#123456' };
    sandbox.drawObjectContent(object);
    const names = ctx.calls.map(call => call.name);
    assert(names.includes('drawPolyline'), 'фигура не нарисована');
    assert(names.includes('fillText'), 'innerText не нарисован');
    const shapeIndex = names.indexOf('drawPolyline');
    const textIndex = names.indexOf('fillText');
    assert(textIndex > shapeIndex, 'текст должен рисоваться после фигуры');
    const fillText = ctx.calls.find(call => call.name === 'fillText');
    assert(fillText.text === 'Hi', 'неверный текст');
    assert(Math.abs(fillText.x - 200) < 1e-6 && Math.abs(fillText.y - 150) < 1e-6, `текст не по центру: ${fillText.x},${fillText.y}`);
    const fillStyle = ctx.calls.filter(call => call.name === 'fillStyle').pop();
    assert(fillStyle && fillStyle.value === '#123456', 'цвет текста должен браться у фигуры');
});

test('innerText рисуется и у 3D-тела, но скрывается во время редактирования этой фигуры', () => {
    const { sandbox, ctx } = loadInnerTextContext();
    const solid = { id: 'solid1', type: 'solid', solidVariant: 'octahedron', innerText: 'X',
        points: [{ x: 100, y: 100 }, { x: 300, y: 200 }], fill: true, width: 2, rotation: 0 };
    sandbox.drawObjectContent(solid);
    const names = ctx.calls.map(call => call.name);
    assert(names.indexOf('fillText') > names.indexOf('drawSolid'), 'текст 3D-тела должен идти после drawSolid');

    const editing = loadInnerTextContext({ textEdit: { id: 'solid1', inner: true } });
    editing.sandbox.drawObjectContent(solid);
    assert(!editing.ctx.calls.some(call => call.name === 'fillText'), 'во время редактирования текст не должен дублироваться на канве');
    const after = loadInnerTextContext({ textEdit: { id: 'other', inner: true } });
    after.sandbox.drawObjectContent(solid);
    assert(after.ctx.calls.some(call => call.name === 'fillText'), 'чужое редактирование не должно скрывать текст');
});

test('innerText сохраняется обычным JSON без миграции', () => {
    const shape = { id: 's2', type: 'shape', shape: 'rectangle', innerText: 'Привет\nмир', innerTextSize: 28,
        points: [{ x: 0, y: 0 }, { x: 200, y: 100 }], fill: true, width: 2, rotation: 0 };
    const restored = JSON.parse(JSON.stringify(shape));
    assert(restored.innerText === 'Привет\nмир' && restored.innerTextSize === 28, 'поля innerText потерялись');
});

test('beginTextEdit для фигуры привязывается к object.id, хранит innerText и дефолтный размер', () => {
    const elements = new Map();
    const element = selector => {
        if (!elements.has(selector)) {
            elements.set(selector, {
                selector, hidden: false, textContent: '', dataset: {}, style: {},
                classList: { add() {}, remove() {}, toggle() {} },
                addEventListener() {}, setAttribute() {}
            });
        }
        return elements.get(selector);
    };
    const state = { selected: null, selectedIds: new Set(), inspectorMode: 'Слои' };
    const sandbox = createSandbox({
        state,
        connectorLabelEdit: null,
        $: element,
        t: key => key,
        syncTextEditorEmoji: () => {},
        setTimeout: () => {},
        requestAnimationFrame: () => {},
        focusTextEditor: () => {},
        updatePanels: () => {},
        redraw: () => {}
    });
    for (const name of ['isInnerTextObject', 'innerTextSize', 'beginTextEdit']) vm.runInContext(extractFunction(name), sandbox);
    vm.runInContext(`const INNER_TEXT_DEFAULT_SIZE = ${extractConst('INNER_TEXT_DEFAULT_SIZE')};`, sandbox);
    const shape = { id: 'shape-7', type: 'shape', shape: 'rectangle', innerText: 'Старый',
        points: [{ x: 0, y: 0 }, { x: 200, y: 100 }], width: 2, rotation: 0 };
    sandbox.beginTextEdit(shape);
    assert(state.textEdit && state.textEdit.id === 'shape-7', 'textEdit не привязан к id фигуры');
    assert(state.textEdit.inner === true, 'не выставлен режим inner');
    assert(state.textEdit.originalText === 'Старый', 'не сохранён оригинал innerText');
    assert(shape.innerTextSize === 20, 'innerTextSize должен получить дефолт 20');
    assert(element('#text-editor').textContent === 'Старый', 'редактор не заполнен innerText');
    assert(!state.selectedIds.has('shape-7') ? false : true, 'фигура не выделена');
});

test('finishTextEdit сохраняет/отменяет innerText и не трогает text-объекты', () => {
    function runFinish({ cancel, editorText }) {
        const shape = { id: 's9', type: 'shape', shape: 'rectangle', innerText: 'old', innerTextSize: 18,
            points: [{ x: 0, y: 0 }, { x: 100, y: 100 }], width: 2, rotation: 0 };
        const entry = { layer: { objects: [shape] }, object: shape };
        const state = { textEdit: { id: 's9', inner: true, isNew: false, originalText: 'old', originalInnerSize: 18 } };
        const calls = [];
        const makeEl = () => ({ hidden: false, style: {}, classList: { remove() {} } });
        const elements = new Map();
        const sandbox = createSandbox({
            state,
            findObjectById: () => entry,
            textEditorPlainText: () => editorText,
            fitTextObjectWidth: () => calls.push('fit'),
            invalidateObjectBounds: () => calls.push('invalidate'),
            scheduleBoardSave: () => calls.push('save'),
            updatePanels: () => calls.push('panels'),
            redraw: () => calls.push('redraw'),
            $: selector => {
                if (!elements.has(selector)) elements.set(selector, makeEl());
                return elements.get(selector);
            }
        });
        vm.runInContext(extractFunction('finishTextEdit'), sandbox);
        sandbox.finishTextEdit(cancel);
        return { shape, state, calls, editor: elements.get('#text-editor') };
    }
    const saved = runFinish({ cancel: false, editorText: 'new\ntext\n' });
    assert(saved.shape.innerText === 'new\ntext', 'innerText не сохранён: ' + JSON.stringify(saved.shape.innerText));
    assert(saved.state.textEdit === null, 'state.textEdit не сброшен');
    assert(saved.editor.hidden === true, 'редактор не скрыт');
    assert(saved.calls.includes('save') && saved.calls.includes('invalidate') && saved.calls.includes('redraw'), 'нет сохранения/перерисовки');
    assert(!saved.calls.includes('fit'), 'finishTextEdit не должен пересчитывать рамку текстового блока для фигуры');

    const cancelled = runFinish({ cancel: true, editorText: 'edited' });
    assert(cancelled.shape.innerText === 'old', 'отмена должна вернуть innerText');
    assert(cancelled.shape.innerTextSize === 18, 'отмена должна вернуть innerTextSize');
});

test('редактор фигуры обрабатывает Enter (сохранить) и Shift+Enter (перенос), Esc сохраняет', () => {
    const keydownStart = appSource.indexOf("$('#text-editor').addEventListener('keydown'");
    assert(keydownStart >= 0, 'не найден обработчик keydown редактора');
    const keydownBlock = appSource.slice(keydownStart, keydownStart + 900);
    assert(keydownBlock.includes('state.textEdit?.inner'), 'нет ветки inner-текста в keydown');
    assert(keydownBlock.includes("event.key === 'Enter' && !event.shiftKey"), 'Enter для фигуры должен сохранять (Shift+Enter — перенос)');
    assert(keydownBlock.includes("event.key === 'Escape'") && keydownBlock.includes('finishTextEdit(false)'), 'Esc должен сохранять текст');
    assert(appSource.includes('isInnerTextObject(doubleClickHit?.object)'), 'двойной клик по фигуре не открывает редактор');
});

console.log(`\nИтого: ${passed} пройдено, ${failed} не удалось.`);
process.exit(failed ? 1 : 0);
