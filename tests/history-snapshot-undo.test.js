/*
 * История: структурное разделение снимков (S2).
 *
 * Извлекает реальные функции из app.js и проверяет:
 *   1) cloneSnapshotData()/snapshot() делят массивы точек (points) между живым
 *      состоянием и снимком, но глубоко клонируют остальные поля;
 *   2) COW-граница (mutableObjectPoints) в правке вершин не мутирует снимки;
 *   3) прореживание штрихов (thinStrokePointsPass) не задевает снимок;
 *   4) оракул undo/redo: детерминированная сценарная последовательность
 *      рисования/перемещения/стиля/текста/вершин/стирания/слоёв/undo/redo
 *      сверяется с независимым глубоким клоном (JSON) после каждого шага;
 *      тест падает при наивном шаринге без COW.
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
    'restoreSnapshot', 'undo', 'redo', 'moveObject', 'insertVertexForHandle',
    'setDeformVertex', 'removeDeformVertex'
];

function loadSandbox() {
    const sandbox = {
        console: { log() {}, warn() {}, error() {} },
        Math, JSON, Number, String, Boolean, Array, Object, Set, Map, WeakSet, WeakMap,
        structuredClone, Infinity, NaN, isFinite, isNaN
    };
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
    sandbox.UNDO_STEP_LIMIT = 1000;
    sandbox.UNDO_MEMORY_BUDGET = 1e12;
    sandbox.state = {
        layers: [], activeLayerId: 'layer-1', nextLayer: 2, selected: null, selectedIds: new Set(),
        page: { mode: 'canvas', size: 'fit', count: 1, index: 0, margins: false },
        camera: { x: 0, y: 0, zoom: 1 }, surface: { type: 'plain' }, boardTheme: 'light',
        penAssist: 'none', secondaryColor: '#ffffff', toolSettings: {}, grid: { size: 24 },
        groupViewRotation: 0
    };
    // Заглушки окружения: проверяем историю/COW, а не UI и кеш.
    sandbox.normalizeSurface = (value) => (value && typeof value === 'object' ? value : { type: 'plain' });
    sandbox.boardToolSettingsSnapshot = () => ({ width: 2, stroke: '#000000' });
    sandbox.normalizePageSettings = (page) => (page ? { ...page } : page);
    sandbox.markBoardMutated = () => {};
    sandbox.invalidateAllObjectBounds = () => {};
    sandbox.invalidateObjectBounds = () => {};
    sandbox.wbPerfTime = (name, fn) => (typeof fn === 'function' ? fn() : fn);
    sandbox.staticCachePageKeyValue = () => '';
    sandbox.staticCacheLayerKeyValue = () => '';
    sandbox.applyStoredSurface = (saved) => { if (saved.surface) sandbox.state.surface = sandbox.normalizeSurface(saved.surface); };
    sandbox.applyStoredPenAssist = (saved) => { sandbox.state.penAssist = saved.penAssist || 'none'; };
    sandbox.applyStoredSecondaryColor = (saved) => { if (saved.secondaryColor) sandbox.state.secondaryColor = saved.secondaryColor; };
    sandbox.applyStoredToolSettings = (saved) => { if (saved.toolSettings) sandbox.state.toolSettings = saved.toolSettings; };
    sandbox.updateSurfaceUI = () => {};
    sandbox.cancelZoomAnimation = () => {};
    sandbox.applyStaticCacheRestoreDiff = () => {};
    sandbox.cancelDeferredCacheBuild = () => {};
    sandbox.redraw = () => {};
    sandbox.updatePanels = () => {};
    sandbox.updatePageUI = () => {};
    sandbox.scheduleBoardSave = () => {};
    sandbox.updateHistoryButtons = () => {};
    sandbox.queueStaticCacheDirty = () => {};
    sandbox.getExportObjectBounds = () => null;
    sandbox.prepareConnectorAnchorsForInsert = () => {};
    sandbox.adjustConnectorAnchorsAfterInsert = () => {};
    sandbox.connectorsAttachedTo = () => [];
    vm.createContext(sandbox);
    vm.runInContext(
        FUNCTIONS.map(extractFunction).join('\n\n'),
        sandbox,
        { filename: 'app.history-extract.js' }
    );
    return sandbox;
}

function makeBoard() {
    const points = [{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 20, y: 5 }, { x: 30, y: 0 }];
    const object = {
        id: 'o1', type: 'polyline', points, width: 3, color: '#111111', closed: false,
        vertices: [{ x: 1, y: 1 }, { x: 2, y: 2 }, { x: 3, y: 3 }],
        functions: [{ expression: 'x^2', color: '#0000ff' }],
        solidMesh: { vertices: [{ x: 4, y: 4 }], faces: [[0, 1, 2]], dirty: false },
        waypoints: [{ x: 5, y: 5 }]
    };
    return {
        layers: [{ id: 'l1', name: 'L1', visible: true, objects: [object] }],
        object, points
    };
}

// ---------- Юнит-тесты структурного разделения и COW ----------

console.log('Структурное разделение снимков истории:');

test('cloneSnapshotData разделяет points и глубоко клонирует остальные поля', () => {
    const sb = loadSandbox();
    const board = makeBoard();
    const copy = sb.cloneSnapshotData(board.layers);
    assert.notStrictEqual(copy, board.layers, 'массив слоёв должен быть новым');
    assert.notStrictEqual(copy[0], board.layers[0], 'слой должен быть новым');
    assert.notStrictEqual(copy[0].objects, board.layers[0].objects, 'массив объектов должен быть новым');
    const copyObject = copy[0].objects[0];
    assert.notStrictEqual(copyObject, board.object, 'объект должен быть новым');
    assert.strictEqual(copyObject.points, board.points, 'массив точек должен разделяться');
    assert.notStrictEqual(copyObject.vertices, board.object.vertices, 'vertices клонируются');
    assert.notStrictEqual(copyObject.vertices[0], board.object.vertices[0], 'точки vertices клонируются');
    assert.notStrictEqual(copyObject.waypoints, board.object.waypoints, 'waypoints клонируются');
    assert.notStrictEqual(copyObject.functions, board.object.functions, 'functions клонируются');
    assert.notStrictEqual(copyObject.solidMesh, board.object.solidMesh, 'solidMesh клонируется');
    assert.notStrictEqual(copyObject.solidMesh.vertices, board.object.solidMesh.vertices, 'solidMesh.vertices клонируется');
    assert.strictEqual(JSON.stringify(copy), JSON.stringify(board.layers), 'JSON-содержимое совпадает');
});

test('cloneSnapshotData обрабатывает пустой points и structuredClone-поля', () => {
    const sb = loadSandbox();
    const value = [{
        id: 'l', visible: true, objects: [{ id: 'o', type: 'line', points: [] }],
        createdAt: new Date(1700000000000)
    }];
    const copy = sb.cloneSnapshotData(value);
    assert.notStrictEqual(copy[0].objects[0].points, value[0].objects[0].points, 'пустой массив не разделяется');
    assert.ok(copy[0].createdAt instanceof Date && copy[0].createdAt !== value[0].createdAt, 'Date скопирован');
    assert.strictEqual(copy[0].createdAt.getTime(), 1700000000000);
});

test('snapshot() кладёт разделяемые points и не зависит от последующих правок живого состояния', () => {
    const sb = loadSandbox();
    const board = makeBoard();
    sb.state.layers = board.layers;
    const snap = sb.snapshot();
    assert.strictEqual(snap.layers[0].objects[0].points, board.points, 'snapshot делит массив точек');
    board.object.x = 999;
    board.object.color = '#ff0000';
    board.object.vertices.push({ x: 9, y: 9 });
    board.object.points = [{ x: 1, y: 2 }];
    assert.strictEqual(snap.layers[0].objects[0].x, undefined);
    assert.strictEqual(snap.layers[0].objects[0].color, '#111111');
    assert.strictEqual(snap.layers[0].objects[0].vertices.length, 3);
    assert.strictEqual(snap.layers[0].objects[0].points.length, 4);
    snap.layers[0].objects[0].color = '#00ff00';
    snap.layers[0].objects[0].vertices.push({ x: 7, y: 7 });
    assert.strictEqual(board.object.color, '#ff0000');
    assert.strictEqual(board.object.vertices.length, 4);
});

test('insertVertexForHandle/setDeformVertex/removeDeformVertex: COW не меняет снимок', () => {
    const sb = loadSandbox();
    const board = makeBoard();
    sb.state.layers = board.layers;
    const snap = sb.snapshot();
    const snapshotPoints = snap.layers[0].objects[0].points;
    const before = JSON.stringify(snapshotPoints);

    const inserted = sb.insertVertexForHandle(board.object, { x: 15, y: 7, edgeIndex: 0, segmentT: 0.5 });
    assert.strictEqual(inserted, 1);
    assert.notStrictEqual(board.object.points, snapshotPoints, 'после вставки у объекта свой массив');
    assert.strictEqual(board.object.points.length, 5);
    assert.strictEqual(JSON.stringify(snapshotPoints), before, 'вставка не тронула снимок');
    assert.strictEqual(snap.layers[0].objects[0].points.length, 4);

    sb.setDeformVertex(board.object, 1, { x: 111, y: 222 }, { x: 0, y: 0 });
    assert.notStrictEqual(board.object.points, snapshotPoints);
    assert.strictEqual(board.object.points[1].x, 111);
    assert.strictEqual(board.object.points[1].y, 222);
    assert.strictEqual(JSON.stringify(snapshotPoints), before, 'замена вершины не тронула снимок');

    const removed = sb.removeDeformVertex(board.object, 2);
    assert.strictEqual(removed, true);
    assert.strictEqual(board.object.points.length, 4);
    assert.strictEqual(board.object.points[2].x, 20);
    assert.strictEqual(JSON.stringify(snapshotPoints), before, 'удаление вершины не тронуло снимок');
    assert.strictEqual(snap.layers[0].objects[0].points.length, 4);
});

test('thinStrokePointsPass переназначает points и не мутирует массив снимка', () => {
    const sb = loadSandbox();
    const points = [];
    // 12 горизонтальных отрезков по 4 точки: RDP убирает середины рёбер,
    // но сохраняет изломы (результат ≥ 1/4 исходной длины, иначе guard).
    for (let segment = 0; segment < 12; segment++) {
        const y = segment % 2 === 0 ? -0.2 : 0.2;
        for (let step = 0; step < 4; step++) points.push({ x: segment * 4 + step, y });
    }
    const stroke = { id: 's1', type: 'stroke', points, width: 2, color: '#000000' };
    sb.state.layers = [{ id: 'l1', objects: [stroke] }];
    const snap = sb.snapshot();
    const beforeJson = JSON.stringify(snap.layers[0].objects[0].points);
    sb.thinStrokePointsPass();
    assert.notStrictEqual(stroke.points, points, 'прореженный штрих получил новый массив');
    assert.ok(stroke.points.length < points.length, 'штрих действительно прорежен');
    assert.strictEqual(JSON.stringify(points), beforeJson, 'исходный массив точек не изменён');
    assert.strictEqual(JSON.stringify(snap.layers[0].objects[0].points), beforeJson, 'снимок не изменён');
});

test('JSON-сериализация снимка совпадает с живой доской (формат сохранения не меняется)', () => {
    const sb = loadSandbox();
    const board = makeBoard();
    sb.state.layers = board.layers;
    const snap = sb.snapshot();
    assert.strictEqual(JSON.stringify(JSON.parse(JSON.stringify(snap)).layers), JSON.stringify(board.layers));
});

// ---------- Оракул undo/redo ----------

function mulberry32(seed) {
    let value = seed >>> 0;
    return function next() {
        value = (value + 0x6D2B79F5) >>> 0;
        let t = Math.imul(value ^ (value >>> 15), 1 | value);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function normalizeKeys(value) {
    if (Array.isArray(value)) return value.map(normalizeKeys);
    if (value && typeof value === 'object') {
        const out = {};
        for (const key of Object.keys(value).sort()) out[key] = normalizeKeys(value[key]);
        return out;
    }
    return value;
}

function stateKey(stateLike) {
    return JSON.stringify(normalizeKeys({
        layers: stateLike.layers,
        activeLayerId: stateLike.activeLayerId,
        nextLayer: stateLike.nextLayer
    }));
}

function snapshotKey(snap) {
    return JSON.stringify(normalizeKeys({
        layers: snap.layers,
        activeLayerId: snap.activeLayerId,
        nextLayer: snap.nextLayer
    }));
}

function cloneJson(value) {
    return JSON.parse(JSON.stringify(value));
}

function initialBoard() {
    return {
        layers: [{
            id: 'layer-1', name: 'Шар 1', visible: true,
            objects: [{
                id: 'o-1', type: 'polyline', closed: false,
                points: [{ x: 0, y: 0 }, { x: 40, y: 15 }, { x: 80, y: 0 }],
                color: '#111111', width: 3
            }]
        }],
        activeLayerId: 'layer-1',
        nextLayer: 2
    };
}

function layerIndexOf(stateLike, predicate) {
    for (let index = 0; index < stateLike.layers.length; index++) {
        if (predicate(stateLike.layers[index])) return index;
    }
    return -1;
}

function allRefs(stateLike, predicate) {
    const refs = [];
    stateLike.layers.forEach((layer, li) => {
        (layer.objects || []).forEach((object, oi) => {
            if (!predicate || predicate(object)) refs.push({ li, oi });
        });
    });
    return refs;
}

function objectAt(stateLike, ref) {
    return stateLike.layers[ref.li].objects[ref.oi];
}

function assertStateAndStacks(sb, oracle, oracleUndo, oracleRedo, label) {
    assert.strictEqual(stateKey(sb.state), stateKey(oracle), `${label}: состояние не совпало с оракулом`);
    assert.strictEqual(sb.undoStack.length, oracleUndo.length, `${label}: длина undoStack`);
    assert.strictEqual(sb.redoStack.length, oracleRedo.length, `${label}: длина redoStack`);
    for (let index = 0; index < oracleUndo.length; index++) {
        assert.strictEqual(snapshotKey(sb.undoStack[index]), oracleUndo[index], `${label}: undoStack[${index}] повреждён`);
    }
    for (let index = 0; index < oracleRedo.length; index++) {
        assert.strictEqual(snapshotKey(sb.redoStack[index]), oracleRedo[index], `${label}: redoStack[${index}] повреждён`);
    }
}

function runOracleScenario(sb) {
    const rng = mulberry32(0xC0FFEE);
    const initial = initialBoard();
    sb.state.layers = cloneJson(initial.layers);
    sb.state.activeLayerId = initial.activeLayerId;
    sb.state.nextLayer = initial.nextLayer;
    sb.state.selected = null;
    sb.state.selectedIds = new Set();
    sb.undoStack = [];
    sb.redoStack = [];

    const oracle = cloneJson(initial);
    const oracleUndo = [];
    const oracleRedo = [];
    const ctx = { objectSeq: 1, textSeq: 0, layerSeq: 1 };

    const shouldRemember = () => {
        oracleUndo.push(stateKey(oracle));
        oracleRedo.length = 0;
        sb.remember();
    };
    const colors = ['#111111', '#2255ff', '#dd2222', '#22aa66', '#ff9900'];
    const activeLayerIndex = (stateLike) => {
        const byId = layerIndexOf(stateLike, layer => layer.id === stateLike.activeLayerId);
        return byId >= 0 ? byId : stateLike.layers.length - 1;
    };
    const drawObject = () => {
        shouldRemember();
        const layerIndex = activeLayerIndex(sb.state);
        const isLine = rng() < 0.25;
        const count = isLine ? 2 : 3 + Math.floor(rng() * 4);
        const baseX = Math.round(rng() * 200 - 100);
        const baseY = Math.round(rng() * 200 - 100);
        const points = [];
        for (let index = 0; index < count; index++) {
            points.push({
                x: baseX + index * 17 + Math.round(rng() * 5),
                y: baseY + Math.round(rng() * 30 - 15)
            });
        }
        const template = {
            id: `o-${++ctx.objectSeq}`,
            type: isLine ? 'line' : 'polyline',
            points,
            closed: false,
            color: colors[Math.floor(rng() * colors.length)],
            width: 1 + Math.floor(rng() * 6)
        };
        sb.state.layers[layerIndex].objects.push(template);
        oracle.layers[layerIndex].objects.push(cloneJson(template));
    };
    const drawText = () => {
        shouldRemember();
        const layerIndex = activeLayerIndex(sb.state);
        const template = {
            id: `o-${++ctx.objectSeq}`,
            type: 'text',
            text: `Текст ${++ctx.textSeq}`,
            x: Math.round(rng() * 300 - 150),
            y: Math.round(rng() * 200 - 100),
            width: 120, height: 28,
            color: colors[Math.floor(rng() * colors.length)],
            fontSize: 16
        };
        sb.state.layers[layerIndex].objects.push(template);
        oracle.layers[layerIndex].objects.push(cloneJson(template));
    };

    for (let step = 0; step < 180; step++) {
        const roll = rng();
        let label = `шаг ${step + 1}`;
        if (roll < 0.08) {
            label += ' undo';
            const beforeKey = stateKey(oracle);
            const hadUndo = oracleUndo.length > 0;
            sb.undo();
            if (hadUndo) {
                oracleRedo.push(beforeKey);
                Object.assign(oracle, JSON.parse(oracleUndo.pop()));
            } else {
                assert.strictEqual(sb.undoStack.length, 0, 'undo при пустом стеке');
            }
        } else if (roll < 0.16) {
            label += ' redo';
            const beforeKey = stateKey(oracle);
            const hadRedo = oracleRedo.length > 0;
            sb.redo();
            if (hadRedo) {
                oracleUndo.push(beforeKey);
                Object.assign(oracle, JSON.parse(oracleRedo.pop()));
            } else {
                assert.strictEqual(sb.redoStack.length, 0, 'redo при пустом стеке');
            }
        } else if (roll < 0.29) {
            label += ' draw';
            drawObject();
        } else if (roll < 0.40) {
            const refs = allRefs(sb.state);
            if (!refs.length) { drawObject(); label += ' draw(fallback)'; }
            else {
                label += ' move';
                shouldRemember();
                const ref = refs[Math.floor(rng() * refs.length)];
                const dx = Math.round(rng() * 80 - 40);
                const dy = Math.round(rng() * 80 - 40);
                sb.moveObject(objectAt(sb.state, ref), dx, dy);
                sb.moveObject(objectAt(oracle, ref), dx, dy);
            }
        } else if (roll < 0.49) {
            const refs = allRefs(sb.state);
            if (!refs.length) { drawObject(); label += ' draw(fallback)'; }
            else {
                label += ' style';
                shouldRemember();
                const ref = refs[Math.floor(rng() * refs.length)];
                const color = colors[Math.floor(rng() * colors.length)];
                const width = 1 + Math.floor(rng() * 6);
                for (const stateLike of [sb.state, oracle]) {
                    const object = objectAt(stateLike, ref);
                    object.color = color;
                    object.width = width;
                }
            }
        } else if (roll < 0.57) {
            const refs = allRefs(sb.state, object => object.type === 'text');
            if (!refs.length) { drawText(); label += ' text(new)'; }
            else {
                label += ' text(edit)';
                shouldRemember();
                const ref = refs[Math.floor(rng() * refs.length)];
                const nextText = `Текст ${++ctx.textSeq} правка`;
                for (const stateLike of [sb.state, oracle]) objectAt(stateLike, ref).text = nextText;
            }
        } else if (roll < 0.67) {
            const refs = allRefs(sb.state, object => (object.type === 'polyline' || object.type === 'line')
                && Array.isArray(object.points) && object.points.length >= 1);
            if (!refs.length) { drawObject(); label += ' draw(fallback)'; }
            else {
                label += ' vertexSet';
                shouldRemember();
                const ref = refs[Math.floor(rng() * refs.length)];
                const point = { x: Math.round(rng() * 200 - 100), y: Math.round(rng() * 200 - 100) };
                const actualObject = objectAt(sb.state, ref);
                const index = Math.floor(rng() * actualObject.points.length);
                sb.setDeformVertex(actualObject, index, point, { x: 0, y: 0 });
                sb.setDeformVertex(objectAt(oracle, ref), index, point, { x: 0, y: 0 });
            }
        } else if (roll < 0.75) {
            const refs = allRefs(sb.state, object => (object.type === 'polyline' || object.type === 'line')
                && Array.isArray(object.points) && object.points.length >= 2);
            if (!refs.length) { drawObject(); label += ' draw(fallback)'; }
            else {
                label += ' vertexInsert';
                shouldRemember();
                const ref = refs[Math.floor(rng() * refs.length)];
                const actualObject = objectAt(sb.state, ref);
                const edgeIndex = Math.floor(rng() * (actualObject.points.length - 1));
                const point = { x: Math.round(rng() * 200 - 100), y: Math.round(rng() * 200 - 100) };
                const handle = { x: point.x, y: point.y, edgeIndex, segmentT: 0.5 };
                sb.insertVertexForHandle(objectAt(sb.state, ref), handle);
                sb.insertVertexForHandle(objectAt(oracle, ref), handle);
            }
        } else if (roll < 0.82) {
            const refs = allRefs(sb.state, object => (object.type === 'polyline' || object.type === 'line')
                && Array.isArray(object.points) && object.points.length > 2);
            if (!refs.length) { drawObject(); label += ' draw(fallback)'; }
            else {
                label += ' vertexRemove';
                shouldRemember();
                const ref = refs[Math.floor(rng() * refs.length)];
                const actualObject = objectAt(sb.state, ref);
                const index = Math.floor(rng() * actualObject.points.length);
                const removedActual = sb.removeDeformVertex(actualObject, index);
                const removedOracle = sb.removeDeformVertex(objectAt(oracle, ref), index);
                assert.strictEqual(removedActual, removedOracle, 'removeDeformVertex вернул разное');
                assert.strictEqual(removedActual, true, 'вершина должна удалиться');
            }
        } else if (roll < 0.88) {
            const refs = allRefs(sb.state);
            if (!refs.length) { drawObject(); label += ' draw(fallback)'; }
            else {
                label += ' erase';
                shouldRemember();
                const ref = refs[Math.floor(rng() * refs.length)];
                sb.state.layers[ref.li].objects.splice(ref.oi, 1);
                oracle.layers[ref.li].objects.splice(ref.oi, 1);
            }
        } else if (roll < 0.93) {
            label += ' layerAdd';
            shouldRemember();
            const id = `layer-${++ctx.layerSeq}`;
            const template = { id, name: `Шар ${ctx.layerSeq}`, visible: true, objects: [] };
            sb.state.layers.push(template);
            oracle.layers.push(cloneJson(template));
            sb.state.activeLayerId = id;
            oracle.activeLayerId = id;
            sb.state.nextLayer += 1;
            oracle.nextLayer += 1;
        } else if (roll < 0.97) {
            label += ' layerToggle';
            shouldRemember();
            if (oracle.layers.length) {
                const index = Math.floor(rng() * oracle.layers.length);
                sb.state.layers[index].visible = !sb.state.layers[index].visible;
                oracle.layers[index].visible = !oracle.layers[index].visible;
            }
        } else {
            label += ' layerReorder';
            shouldRemember();
            if (oracle.layers.length > 1) {
                const first = Math.floor(rng() * oracle.layers.length);
                let second = Math.floor(rng() * oracle.layers.length);
                if (second === first) second = (first + 1) % oracle.layers.length;
                const swap = (stateLike) => {
                    const layers = stateLike.layers;
                    const temp = layers[first];
                    layers[first] = layers[second];
                    layers[second] = temp;
                };
                swap(sb.state);
                swap(oracle);
            }
        }
        assertStateAndStacks(sb, oracle, oracleUndo, oracleRedo, label);
    }

    // Полная прокрутка undo до пустого стека, затем redo до конца.
    let guard = 0;
    while (oracleUndo.length) {
        const beforeKey = stateKey(oracle);
        sb.undo();
        oracleRedo.push(beforeKey);
        Object.assign(oracle, JSON.parse(oracleUndo.pop()));
        assertStateAndStacks(sb, oracle, oracleUndo, oracleRedo, `финальный undo ${++guard}`);
        assert.ok(guard < 1000, 'слишком длинный undo');
    }
    assert.strictEqual(sb.undoStack.length, 0);
    guard = 0;
    while (oracleRedo.length) {
        const beforeKey = stateKey(oracle);
        sb.redo();
        oracleUndo.push(beforeKey);
        Object.assign(oracle, JSON.parse(oracleRedo.pop()));
        assertStateAndStacks(sb, oracle, oracleUndo, oracleRedo, `финальный redo ${++guard}`);
        assert.ok(guard < 1000, 'слишком длинный redo');
    }
    assert.strictEqual(stateKey(sb.state), stateKey(oracle), 'после redo состояние совпадает с исходным');
}

console.log('Оракул undo/redo на сценарной последовательности:');

test('сценарий рисования/правок/слоёв/undo/redo совпадает с эталонным глубоким клоном', () => {
    const sb = loadSandbox();
    runOracleScenario(sb);
});

test('оракул падает на наивном шаринге без COW (mutableObjectPoints возвращает тот же массив)', () => {
    const sb = loadSandbox();
    sb.mutableObjectPoints = (object) => (object && Array.isArray(object.points) ? object.points : null);
    assert.throws(
        () => runOracleScenario(sb),
        /не совпал с оракулом|повреждён|длина undoStack|длина redoStack/,
        'наивный шаринг должен ломать эталон'
    );
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
if (failed) process.exit(1);
