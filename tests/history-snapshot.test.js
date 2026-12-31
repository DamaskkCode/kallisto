/*
 * История: изоляция снимков (S1).
 *
 * Извлекает реальные функции из app.js и проверяет:
 *   a) cloneBoardData(): глубокая независимость вложенных объектов/массивов/
 *      точек, сохранение примитивов, пустой массив → [], нестандартные
 *      прототипы (Date, экземпляр класса) не ломают клонирование;
 *   b) snapshot(): мутации state не задевают снимок и наоборот; массивы точек
 *      делятся со состоянием (контракт COW из коммита 5b5b821), изоляция
 *      точек — через штатный mutableObjectPoints(); обёртки wbPerfTime
 *      'snapshot.layers' и 'history.estimateBytes' прозрачны (результат
 *      сохранён, значение в snapshotBytes совпало);
 *   c) undo/redo: remember() → правка → undo() возвращает исходное; правка
 *      восстановленного объекта не меняет снимок в redoStack; redo()
 *      возвращает изменённое; повторный undo() — изменённое поле снова
 *      исходное (стандартная семантика: redo перезалепляет текущее состояние
 *      в undoStack, поэтому второй undo даёт состояние до redo-шага).
 *
 * Стилистика — как в tests/history-snapshot-undo.test.js и
 * tests/snapshot-restore.test.js: Node assert + vm, извлечение функций.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const appSource = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');

let passed = 0;
let failed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log('  \u2713 ' + name); }
    catch (error) { failed++; console.log('  \u2717 ' + name + '\n      ' + error.message); }
}

/** Исходник функции из app.js по имени (с телом). */
function extractFunction(name) {
    const marker = `function ${name}(`;
    const start = appSource.indexOf(marker);
    assert.ok(start >= 0, `Функция ${name} не найдена в app.js`);
    let depth = 0;
    let started = false;
    let quote = '';
    for (let index = start; index < appSource.length; index++) {
        const char = appSource[index];
        if (quote) {
            if (char === '\\') index++;
            else if (char === quote) quote = '';
            continue;
        }
        if (char === '"' || char === "'" || char === '`') { quote = char; continue; }
        if (char === '/' && appSource[index + 1] === '/') {
            while (index < appSource.length && appSource[index] !== '\n') index++;
            continue;
        }
        if (char === '{') { depth++; started = true; continue; }
        if (char === '}') {
            depth--;
            if (started && depth === 0) return appSource.slice(start, index + 1);
        }
    }
    throw new Error(`Не удалось разобрать тело функции ${name}`);
}

const FUNCTIONS = [
    'cloneStrokePoint', 'cloneBoardData', 'isSharedPointArray', 'cloneSnapshotData',
    'mutableObjectPoints', 'snapshot', 'estimateSnapshotBytes', 'historyBytes',
    'pushHistory', 'simplifyStrokePoints', 'thinStrokePointsPass', 'remember',
    'restoreSnapshot', 'undo', 'redo'
];

function loadSandbox() {
    const sandbox = {
        console: { log() {}, warn() {}, error() {}, info() {} },
        Math, JSON, Number, String, Boolean, Array, Object, Set, Map, WeakSet, WeakMap,
        structuredClone, Infinity, NaN, isFinite, isNaN,
        UNDO_STEP_LIMIT: 150,
        UNDO_MEMORY_BUDGET: 128 * 1024 * 1024
    };
    // Заглушка таймеров: прозрачно вызывает операцию и записывает имя —
    // так проверяем, что обёртки 'snapshot.layers'/'history.estimateBytes'
    // действительно стоят и ничего не ломают.
    sandbox.wbPerfCalls = [];
    sandbox.wbPerfTime = (name, fn) => { sandbox.wbPerfCalls.push(name); return fn(); };
    sandbox.window = sandbox;
    sandbox.undoStack = [];
    sandbox.redoStack = [];
    sandbox.rememberRedoBackup = null;
    sandbox.snapshotBytes = new WeakMap();
    sandbox.simplifiedStrokeObjects = new WeakSet();
    sandbox.isStaticCacheValid = false;
    sandbox.staticCacheIds = new Set();
    sandbox.staticCacheObjectBounds = new Map();
    sandbox.staticCacheCanvas = { width: 0, height: 0 };
    sandbox.state = {
        layers: [], activeLayerId: 'layer-1', nextLayer: 2, selected: null, selectedIds: new Set(),
        page: { mode: 'canvas', size: 'fit', count: 1, index: 0, margins: false },
        camera: { x: 0, y: 0, zoom: 1 }, surface: { type: 'plain' }, boardTheme: 'light',
        penAssist: 'none', secondaryColor: '#ffffff', toolSettings: {},
        dragMode: null, draft: null, textEdit: null, groupViewRotation: 0
    };
    // Заглушки окружения: проверяем историю/изоляцию, а не UI и кеш.
    sandbox.normalizeSurface = (value) => (value && typeof value === 'object' ? value : { type: 'plain' });
    sandbox.boardToolSettingsSnapshot = () => ({ width: 2 });
    sandbox.normalizePageSettings = (page) => (page ? { ...page } : page);
    sandbox.markBoardMutated = () => {};
    sandbox.invalidateAllObjectBounds = () => {};
    sandbox.invalidateObjectBounds = () => {};
    sandbox.getExportObjectBounds = () => null;
    sandbox.queueStaticCacheDirty = () => {};
    sandbox.staticCachePageKeyValue = () => '';
    sandbox.staticCacheLayerKeyValue = () => '';
    sandbox.applyStoredSurface = () => {};
    sandbox.applyStoredPenAssist = () => {};
    sandbox.applyStoredSecondaryColor = () => {};
    sandbox.applyStoredToolSettings = () => {};
    sandbox.updateSurfaceUI = () => {};
    sandbox.cancelZoomAnimation = () => {};
    sandbox.applyStaticCacheRestoreDiff = () => {};
    sandbox.cancelDeferredCacheBuild = () => {};
    sandbox.redraw = () => {};
    sandbox.updatePanels = () => {};
    sandbox.updatePageUI = () => {};
    sandbox.scheduleBoardSave = () => {};
    sandbox.updateHistoryButtons = () => {};
    vm.createContext(sandbox);
    vm.runInContext(
        FUNCTIONS.map(extractFunction).join('\n\n'),
        sandbox,
        { filename: 'app.history-isolation-extract.js' }
    );
    return sandbox;
}

function makeBoard() {
    const points = [{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 20, y: 5 }];
    const object = {
        id: 'o1', type: 'polyline', x: 10, y: 20, color: '#111111', width: 3,
        points, text: 'hi', functions: [{ expression: 'x^2' }],
        vertices: [{ x: 1, y: 1 }]
    };
    const layers = [{ id: 'layer-1', name: 'L1', visible: true, objects: [object] }];
    return { object, points, layers };
}

// ---------- a) cloneBoardData ----------

console.log('cloneBoardData:');

test('глубокая копия вложенных объектов/массивов/точек — независимость в обе стороны', () => {
    const sb = loadSandbox();
    const src = {
        n: 1, s: 'str', b: true, nul: null,
        arr: [1, 2, { deep: [{ x: 1, y: 2 }] }],
        points: [{ x: 0, y: 0 }, { x: 3, y: 4 }],
        nested: { list: [{ v: 'a' }] }
    };
    const clone = sb.cloneBoardData(src);
    assert.notStrictEqual(clone, src);
    // Сравнение через JSON: клон живёт в другой vm-realm, и deepStrictEqual
    // сверяет прототипы между realm'ами.
    assert.strictEqual(JSON.stringify(clone), JSON.stringify(src));
    // Мутация источника — клон не меняется.
    src.arr[2].deep[0].x = 99;
    src.points[1].y = 77;
    src.nested.list.push({ v: 'b' });
    src.s = 'changed';
    assert.strictEqual(clone.arr[2].deep[0].x, 1);
    assert.strictEqual(clone.points[1].y, 4);
    assert.strictEqual(clone.nested.list.length, 1);
    assert.strictEqual(clone.s, 'str');
    // Мутация клона — источник не меняется.
    clone.arr[0] = 5;
    clone.points[0].x = 42;
    assert.strictEqual(src.arr[0], 1);
    assert.strictEqual(src.points[0].x, 0);
});

test('примитивы и строки сохраняются как есть', () => {
    const sb = loadSandbox();
    assert.strictEqual(sb.cloneBoardData('x'), 'x');
    assert.strictEqual(sb.cloneBoardData(42), 42);
    assert.strictEqual(sb.cloneBoardData(0), 0);
    assert.strictEqual(sb.cloneBoardData(true), true);
    assert.strictEqual(sb.cloneBoardData(null), null);
    assert.strictEqual(sb.cloneBoardData(undefined), undefined);
});

test('пустой массив даёт []', () => {
    const sb = loadSandbox();
    const first = sb.cloneBoardData([]);
    const second = sb.cloneBoardData([]);
    assert.ok(Array.isArray(first) && first.length === 0);
    assert.notStrictEqual(first, second);
    first.push(1);
    assert.strictEqual(second.length, 0);
});

test('нестандартный прототип (Date, экземпляр класса) не ломается', () => {
    const sb = loadSandbox();
    const date = new Date(1700000000000);
    const clonedDate = sb.cloneBoardData(date);
    assert.ok(clonedDate instanceof Date, 'Date клонируется через structuredClone');
    assert.strictEqual(clonedDate.getTime(), 1700000000000);
    clonedDate.setTime(0);
    assert.strictEqual(date.getTime(), 1700000000000);

    class Box { constructor(value) { this.value = value; } }
    const box = new Box(5);
    const clonedBox = sb.cloneBoardData(box);
    assert.strictEqual(clonedBox.value, 5);
    clonedBox.value = 9;
    assert.strictEqual(box.value, 5, 'экземпляр класса клонируется независимо');
});

// ---------- b) snapshot(): изоляция ----------

console.log('snapshot(): изоляция');

test('мутации state не задевают снимок (объект, объекты слоя, страница, камера, выделение)', () => {
    const sb = loadSandbox();
    const { object, layers } = makeBoard();
    sb.state.layers = layers;
    sb.state.page.size = 'A4';
    sb.state.camera = { x: 5, y: 6, zoom: 2 };
    sb.state.selectedIds = new Set(['o1']);
    sb.wbPerfCalls.length = 0;
    const snap = sb.snapshot();
    assert.ok(sb.wbPerfCalls.includes('snapshot.layers'),
        'snapshot() должен вызывать wbPerfTime(\'snapshot.layers\')');
    // Мутации состояния после снимка.
    object.x = 99;
    layers[0].objects.push({ id: 'o2', type: 'pen', x: 0, y: 0, points: [{ x: 0, y: 0 }] });
    sb.state.page.size = 'A3';
    sb.state.camera.zoom = 3;
    sb.state.selectedIds.add('x');
    assert.strictEqual(snap.layers[0].objects[0].x, 10);
    assert.strictEqual(snap.layers[0].objects.length, 1);
    assert.strictEqual(snap.page.size, 'A4');
    assert.strictEqual(snap.camera.zoom, 2);
    assert.ok(Array.isArray(snap.selectedIds));
    assert.ok(snap.selectedIds.includes('o1') && !snap.selectedIds.includes('x'));
});

test('массив points делится со state (контракт COW); mutableObjectPoints изолирует', () => {
    const sb = loadSandbox();
    const { object, points, layers } = makeBoard();
    sb.state.layers = layers;
    const snap = sb.snapshot();
    const snapPoints = snap.layers[0].objects[0].points;
    assert.strictEqual(snapPoints, points,
        'COW-контракт: снимок делит массив точек с живым состоянием');
    // Штатный путь мутации точек: копия массива перед правкой на месте.
    // Приложение меняет точки только на уровне массива — замена слота
    // (setDeformVertex: points[i] = {x, y}), splice/push; in-place правка
    // полей самого точка-объекта COW обходит (приложение так не делает).
    const copy = sb.mutableObjectPoints(object);
    assert.notStrictEqual(copy, points);
    assert.strictEqual(object.points, copy);
    copy[0] = { x: 55, y: 0 };
    copy.push({ x: 9, y: 9 });
    assert.strictEqual(snapPoints[0].x, 0, 'снимок не тронут заменой слота после mutableObjectPoints');
    assert.strictEqual(snapPoints.length, 3);
    assert.strictEqual(object.points.length, 4);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(object.points[0])), { x: 55, y: 0 });
});

test('мутации снимка не задевают state (обратное направление)', () => {
    const sb = loadSandbox();
    const { object, layers } = makeBoard();
    sb.state.layers = layers;
    const snap = sb.snapshot();
    snap.layers[0].objects[0].x = 123;
    snap.layers[0].objects[0].vertices.push({ x: 7, y: 7 });
    snap.layers[0].objects.push({ id: 'oX', type: 'pen' });
    snap.page.size = 'Z';
    snap.camera.zoom = 9;
    snap.selectedIds.push('zzz');
    assert.strictEqual(object.x, 10);
    assert.strictEqual(object.vertices.length, 1);
    assert.strictEqual(layers[0].objects.length, 1);
    assert.strictEqual(sb.state.page.size, 'fit');
    assert.strictEqual(sb.state.camera.zoom, 1);
    assert.ok(!sb.state.selectedIds.has('zzz'));
});

test('pushHistory(): обёртка wbPerfTime(\'history.estimateBytes\') прозрачна — результат сохранён', () => {
    const sb = loadSandbox();
    const { layers } = makeBoard();
    sb.state.layers = layers;
    const snap = sb.snapshot();
    sb.wbPerfCalls.length = 0;
    sb.pushHistory(sb.undoStack, snap);
    assert.ok(sb.wbPerfCalls.includes('history.estimateBytes'),
        'pushHistory() должен вызывать wbPerfTime(\'history.estimateBytes\')');
    assert.strictEqual(sb.undoStack.length, 1);
    assert.strictEqual(sb.undoStack[0], snap);
    const expected = sb.estimateSnapshotBytes(snap);
    assert.strictEqual(sb.snapshotBytes.get(snap), expected,
        'значение estimateSnapshotBytes сохранено в snapshotBytes');
    assert.strictEqual(sb.historyBytes(sb.undoStack), expected);
});

// ---------- c) undo/redo ----------

console.log('undo/redo:');

test('remember → правка → undo() возвращает исходное; redoStack не тронут правкой восстановленного объекта; redo() возвращает изменённое; повторный undo() — поле снова исходное', () => {
    const sb = loadSandbox();
    const { object, layers } = makeBoard();
    sb.state.layers = layers;
    const liveObj = () => sb.state.layers[0].objects[0];

    sb.remember();
    const s0 = sb.undoStack[0];
    assert.strictEqual(s0.layers[0].objects[0].x, 10);
    assert.strictEqual(sb.redoStack.length, 0);

    // Правка после remember(): скаляр — снимок s0 изолирован глубоким клоном.
    object.x = 99;

    sb.undo();
    assert.strictEqual(liveObj().x, 10, 'undo() возвращает исходное состояние');
    assert.strictEqual(sb.redoStack.length, 1);
    const s0b = sb.redoStack[0];
    assert.strictEqual(s0b.layers[0].objects[0].x, 99, 's0b — состояние изменённое');

    // Правка восстановленного объекта: скаляр + замена слота точек
    // (путь setDeformVertex: points[i] = {x, y} после mutableObjectPoints).
    liveObj().color = '#222222';
    const copy = sb.mutableObjectPoints(liveObj());
    copy[1] = { x: 10, y: 88 };

    assert.strictEqual(s0b.layers[0].objects[0].color, '#111111',
        'правка восстановленного объекта не меняет снимок в redoStack (скаляр)');
    assert.strictEqual(s0b.layers[0].objects[0].points[1].y, 10,
        'правка восстановленного объекта не меняет снимок в redoStack (точки через COW)');

    sb.redo();
    assert.strictEqual(liveObj().x, 99, 'redo() возвращает изменённое состояние');
    assert.strictEqual(liveObj().color, '#111111');

    // Второй undo(): redo() на своём шаге запечатлел текущее состояние
    // (s0c) в undoStack, поэтому undo возвращает состояние до redo-шага:
    // изменённое поле x снова исходное (10), а пост-undo правки (color)
    // остаются — стандартная семантика линейной истории.
    sb.undo();
    assert.strictEqual(liveObj().x, 10, 'повторный undo(): изменённое поле снова исходное');
    assert.ok(sb.wbPerfCalls.includes('undo.snapshot') && sb.wbPerfCalls.includes('redo.snapshot'),
        'undo/redo срабатывают через существующие обёртки wbPerfTime');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
