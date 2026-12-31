/*
 * Инструмент «Кривая»: кнопка data-tool="curve" в index.html, ручки
 * деформации кривой по узлам (вершины + середины рёбер), вставка
 * и удаление вершин, сохранение законченной кривой через finishPolyline.
 *
 * Функции извлекаются из настоящего app.js и выполняются в vm-песочнице.
 *
 * Контракт:
 *  - isNodeCurve(object): true только для object.type === 'curve' БЕЗ brush
 *    (старый штрих-кривая с brush: 'paint' — не кривая по узлам);
 *  - getDeformHandles/getNodeCurveHandles: для кривой/полилинии — вершины
 *    {kind:'vertex', x, y, index} + середины рёбер {kind:'insert', x, y,
 *    edgeIndex, segmentT: 0.5}; для замкнутой кривой включая замыкающее
 *    ребро (последняя→первая); для штриха с brush — без insert-ручек;
 *  - insertVertexForHandle: вставка {x:handle.x,y:handle.y} в points по
 *    индексу min(points.length, edgeIndex + 1); prepareConnectorAnchorsForInsert
 *    до вставки, adjustConnectorAnchorsAfterInsert(object.id, edgeIndex,
 *    fraction, index) после; возвращает новый индекс;
 *  - removeDeformVertex: удаляет points[index], true; false при <= 2 точках
 *    или индексе вне диапазона;
 *  - finishPolyline: при points.length > 1 пушит state.polyline (с type
 *    как есть, 'curve') в activeLayer().objects, чистит выделение,
 *    scheduleBoardSave, state.polyline = null, polylineUndoDepth = 0,
 *    updatePanels + redraw.
 *
 * Зависимости вне проверяемых функций — детерминированные заглушки
 * (connectorsAttachedTo → [], invalidateObjectBounds → noop и т.п.).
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

// ---------- Песочница ----------

const EPS = 1e-6;
function near(a, b, tol) {
    return Math.abs(a - b) <= (tol === undefined ? EPS : tol);
}
function pointNear(p, q, tol) {
    return Boolean(p && q) && near(p.x, q.x, tol) && near(p.y, q.y, tol);
}

const GLOBALS = {
    console,
    Math, Number, Object, Array, JSON, Set, Map, String, Boolean,
    Infinity, NaN, isFinite, isNaN, parseFloat, parseInt
};

/** Песочница для функций ручек: все зависимости — настоящие из app.js. */
function loadHandles() {
    const sandbox = Object.assign({}, GLOBALS);
    const context = vm.createContext(sandbox);
    for (const name of ['isNodeCurve', 'isDeformableObject', 'getNodeCurveHandles', 'getDeformHandles']) {
        vm.runInContext(extractFunction(name), context);
    }
    return context;
}

/** Песочница для insertVertexForHandle: хелперы якорей записывают вызовы. */
function loadInsert() {
    const calls = [];
    const sandbox = Object.assign({}, GLOBALS, {
        // prepare вызывается ДО вставки — фиксируем геометрию на момент вызова.
        prepareConnectorAnchorsForInsert: object => {
            calls.push({ fn: 'prepare', object, pointsAtCall: JSON.parse(JSON.stringify(object.points || [])) });
        },
        adjustConnectorAnchorsAfterInsert: (objectId, edgeIndex, fraction, vertexIndex) => {
            calls.push({ fn: 'adjust', objectId, edgeIndex, fraction, vertexIndex });
        }
    });
    const context = vm.createContext(sandbox);
    vm.runInContext(extractFunction('mutableObjectPoints'), context);
    vm.runInContext(extractFunction('insertVertexForHandle'), context);
    return { context, calls };
}

/** Песочница для removeDeformVertex: коннекторов нет, bounds — noop. */
function loadRemove() {
    const sandbox = Object.assign({}, GLOBALS, {
        connectorsAttachedTo: () => [],
        invalidateObjectBounds: () => {}
    });
    const context = vm.createContext(sandbox);
    vm.runInContext(extractFunction('mutableObjectPoints'), context);
    vm.runInContext(extractFunction('removeDeformVertex'), context);
    return context;
}

/** Песочница для хит-теста и границ кривой: реальные функции из app.js. */
function loadGeometry() {
    const sandbox = Object.assign({}, GLOBALS);
    const context = vm.createContext(sandbox);
    for (const name of ['isNodeCurve', 'nodeCurveBezierSegments', 'nodeCurveSamplePoints',
        'objectBounds', 'objectLocalBounds', 'objectCenter', 'rotatePoint', 'toObjectSpace',
        'distanceToSegment', 'pointInPolygon', 'objectHit']) {
        vm.runInContext(extractFunction(name), context);
    }
    return context;
}

/** Песочница для finishPolyline: слой, сохранение, панели, перерисовка. */
function loadFinish(state, history) {
    const objects = [];
    const calls = [];
    const undoStack = (history && history.undoStack) || [];
    const redoStack = (history && history.redoStack) || [];
    const sandbox = Object.assign({}, GLOBALS, {
        undoStack,
        redoStack,
        rememberRedoBackup: (history && history.rememberRedoBackup) || null,
        activeLayer: () => ({ objects }),
        scheduleBoardSave: () => calls.push('save'),
        updatePanels: () => calls.push('panels'),
        redraw: () => calls.push('redraw'),
        updateHistoryButtons: () => calls.push('history'),
        state
    });
    const context = vm.createContext(sandbox);
    vm.runInContext(extractFunction('finishPolyline'), context);
    vm.runInContext(extractFunction('rollbackGestureHistory'), context);
    return { context, objects, calls, undoStack, redoStack, sandbox };
}

// ---------- Фикстуры ----------

const POINT_A = { x: 0, y: 0 };
const POINT_B = { x: 10, y: 0 };
const POINT_C = { x: 10, y: 10 };

function makeCurve(id, points, closed) {
    return {
        id,
        type: 'curve',
        points: points.map(point => ({ x: point.x, y: point.y })),
        closed: Boolean(closed)
    };
}

function vertexHandles(handles) {
    return handles.filter(handle => handle.kind === 'vertex');
}
function insertHandles(handles) {
    return handles.filter(handle => handle.kind === 'insert');
}

// ---------- A. Кнопка инструмента ----------

console.log('Кнопка инструмента «Кривая»:');

test('index.html содержит строку с data-tool="curve"', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const found = html.split(/\r?\n/).some(line => line.includes('data-tool="curve"'));
    assert(found, 'в index.html нет строки с data-tool="curve"');
});

// ---------- B. isNodeCurve ----------

console.log('\nisNodeCurve:');

test('true для type=curve без brush; false для штриха с brush и для polyline', () => {
    const ctx = loadHandles();
    assert(ctx.isNodeCurve({ type: 'curve', points: [] }) === true,
        'кривая без brush должна быть кривой по узлам');
    assert(ctx.isNodeCurve({ type: 'curve', brush: 'paint', points: [] }) === false,
        'старый штрих-кривая с brush не должен считаться кривой по узлам');
    assert(ctx.isNodeCurve({ type: 'polyline', points: [] }) === false,
        'polyline — не curve');
});

// ---------- C. Ручки деформации ----------

console.log('\nРучки деформации кривой (getDeformHandles):');

test('открытая кривая из 3 точек: 3 вершины + 2 середины рёбер', () => {
    const ctx = loadHandles();
    const curve = makeCurve('curve-1', [POINT_A, POINT_B, POINT_C], false);
    const handles = ctx.getDeformHandles(curve);
    assert(Array.isArray(handles), 'должен возвращаться массив ручек');
    const vertices = vertexHandles(handles);
    const inserts = insertHandles(handles);
    assert(vertices.length === 3, 'ожидалось 3 вершины, получено ' + vertices.length);
    assert(inserts.length === 2, 'ожидалось 2 середины рёбер, получено ' + inserts.length);
    vertices.forEach((handle, index) => {
        assert(handle.index === index, 'индекс вершины ' + index + ': ' + handle.index);
        assert(pointNear(handle, curve.points[index]),
            'позиция вершины ' + index + ': ' + JSON.stringify(handle));
    });
    // Середина ребра 0 (A→B) и ребра 1 (B→C).
    assert(inserts[0].edgeIndex === 0 && inserts[0].segmentT === 0.5,
        'ребро 0: ' + JSON.stringify(inserts[0]));
    assert(pointNear(inserts[0], { x: 5, y: 0 }),
        'середина A→B должна быть (5,0): ' + JSON.stringify(inserts[0]));
    assert(inserts[1].edgeIndex === 1 && inserts[1].segmentT === 0.5,
        'ребро 1: ' + JSON.stringify(inserts[1]));
    assert(pointNear(inserts[1], { x: 10, y: 5 }),
        'середина B→C должна быть (10,5): ' + JSON.stringify(inserts[1]));
});

test('замкнутая кривая из 3 точек: 3 вершины + 3 середины (включая замыкающее ребро)', () => {
    const ctx = loadHandles();
    const curve = makeCurve('curve-2', [POINT_A, POINT_B, POINT_C], true);
    const handles = ctx.getDeformHandles(curve);
    const vertices = vertexHandles(handles);
    const inserts = insertHandles(handles);
    assert(vertices.length === 3, 'ожидалось 3 вершины, получено ' + vertices.length);
    assert(inserts.length === 3, 'ожидалось 3 середины рёбер, получено ' + inserts.length);
    assert(inserts.map(handle => handle.edgeIndex).join(',') === '0,1,2',
        'edgeIndex должны быть 0,1,2: ' + JSON.stringify(inserts.map(handle => handle.edgeIndex)));
    inserts.forEach(handle => assert(handle.segmentT === 0.5,
        'segmentT должен быть 0.5: ' + JSON.stringify(handle)));
    // Замыкающее ребро 2: C→A, середина (5,5).
    assert(pointNear(inserts[2], { x: 5, y: 5 }),
        'середина замыкающего ребра C→A должна быть (5,5): ' + JSON.stringify(inserts[2]));
});

test('штрих-кривая с brush: "paint" — без midpoint-ручек', () => {
    const ctx = loadHandles();
    const stroke = { id: 'stroke-1', type: 'curve', brush: 'paint', points: [POINT_A, POINT_B, POINT_C] };
    const handles = ctx.getDeformHandles(stroke);
    assert(Array.isArray(handles), 'должен возвращаться массив');
    assert(insertHandles(handles).length === 0,
        'у штриха с brush не должно быть insert-ручек: ' + JSON.stringify(handles));
});

test('polyline получает те же ручки, что и кривая по узлам', () => {
    const ctx = loadHandles();
    const polyline = { id: 'poly-1', type: 'polyline', points: [POINT_A, POINT_B, POINT_C], closed: false };
    const handles = ctx.getDeformHandles(polyline);
    assert(vertexHandles(handles).length === 3 && insertHandles(handles).length === 2,
        'ожидалось 3 вершины + 2 середины: ' + JSON.stringify(handles));
});

// ---------- D. Вставка вершины ----------

console.log('\nВставка вершины (insertVertexForHandle):');

test('открытая кривая A,B: ручка ребра 0 → точки [A, new, B], возвращает 1', () => {
    const { context, calls } = loadInsert();
    const curve = makeCurve('curve-3', [POINT_A, POINT_B], false);
    const handle = { kind: 'insert', edgeIndex: 0, segmentT: 0.5, x: 5, y: 5 };
    const index = context.insertVertexForHandle(curve, handle);
    assert(index === 1, 'ожидался индекс 1, получен ' + index);
    assert(curve.points.length === 3, 'должно остаться 3 точки: ' + JSON.stringify(curve.points));
    assert(pointNear(curve.points[0], POINT_A) && pointNear(curve.points[2], POINT_B),
        'соседние точки не должны сдвинуться: ' + JSON.stringify(curve.points));
    assert(pointNear(curve.points[1], { x: 5, y: 5 }),
        'новая точка должна стоять на позиции ручки: ' + JSON.stringify(curve.points[1]));
    // Порядок хелперов якорей: prepare до вставки, adjust после.
    assert(calls.length === 2, 'ожидалось 2 вызова хелперов, получено ' + JSON.stringify(calls));
    assert(calls[0].fn === 'prepare' && calls[0].object === curve,
        'prepareConnectorAnchorsForInsert должен вызываться до вставки: ' + JSON.stringify(calls[0]));
    assert(calls[0].pointsAtCall.length === 2,
        'prepare должен видеть старую геометрию (2 точки): ' + JSON.stringify(calls[0].pointsAtCall));
    assert(calls[1].fn === 'adjust' && calls[1].objectId === 'curve-3'
        && calls[1].edgeIndex === 0 && calls[1].fraction === 0.5 && calls[1].vertexIndex === 1,
        'adjustConnectorAnchorsAfterInsert(id, 0, 0.5, 1): ' + JSON.stringify(calls[1]));
});

test('замкнутая кривая A,B,C: ручка замыкающего ребра 2 → точка в конец, индекс 3', () => {
    const { context, calls } = loadInsert();
    const curve = makeCurve('curve-4', [POINT_A, POINT_B, POINT_C], true);
    const handle = { kind: 'insert', edgeIndex: 2, segmentT: 0.5, x: 5, y: 5 };
    const index = context.insertVertexForHandle(curve, handle);
    assert(index === 3, 'ожидался индекс 3, получен ' + index);
    assert(curve.points.length === 4, 'длина должна быть 4: ' + JSON.stringify(curve.points));
    assert(pointNear(curve.points[0], POINT_A) && pointNear(curve.points[1], POINT_B)
        && pointNear(curve.points[2], POINT_C),
        'порядок A,B,C должен сохраниться: ' + JSON.stringify(curve.points));
    assert(pointNear(curve.points[3], { x: 5, y: 5 }),
        'новая точка добавляется в конец: ' + JSON.stringify(curve.points[3]));
    const prepare = calls.find(call => call.fn === 'prepare');
    const adjust = calls.find(call => call.fn === 'adjust');
    assert(prepare && prepare.pointsAtCall.length === 3,
        'prepare должен вызываться до вставки: ' + JSON.stringify(prepare));
    assert(adjust && adjust.objectId === 'curve-4' && adjust.edgeIndex === 2
        && adjust.fraction === 0.5 && adjust.vertexIndex === 3,
        'adjust должен получить (id, 2, 0.5, 3): ' + JSON.stringify(adjust));
});

// ---------- E. Удаление вершины ----------

console.log('\nУдаление вершины (removeDeformVertex):');

test('кривая из 3 точек: удаление средней вершины → true, остаётся 2 точки', () => {
    const ctx = loadRemove();
    const curve = makeCurve('curve-5', [POINT_A, POINT_B, POINT_C], false);
    const result = ctx.removeDeformVertex(curve, 1);
    assert(result === true, 'ожидалось true, получено ' + result);
    assert(curve.points.length === 2, 'должно остаться 2 точки: ' + JSON.stringify(curve.points));
    assert(pointNear(curve.points[0], POINT_A) && pointNear(curve.points[1], POINT_C),
        'удалиться должна была точка B: ' + JSON.stringify(curve.points));
});

test('кривая из 2 точек: удаление отклоняется (false), точки не меняются', () => {
    const ctx = loadRemove();
    const curve = makeCurve('curve-6', [POINT_A, POINT_B], false);
    const result = ctx.removeDeformVertex(curve, 0);
    assert(result === false, 'ожидалось false, получено ' + result);
    assert(curve.points.length === 2, 'точки не должны меняться: ' + JSON.stringify(curve.points));
    assert(pointNear(curve.points[0], POINT_A) && pointNear(curve.points[1], POINT_B),
        'состав точек не изменился: ' + JSON.stringify(curve.points));
});

test('индекс вне диапазона: false (и за длиной, и отрицательный)', () => {
    const ctx = loadRemove();
    const curve = makeCurve('curve-7', [POINT_A, POINT_B, POINT_C], false);
    assert(ctx.removeDeformVertex(curve, 5) === false, 'индекс 5 при 3 точках должен давать false');
    assert(ctx.removeDeformVertex(curve, -1) === false, 'индекс −1 должен давать false');
    assert(curve.points.length === 3, 'точки не должны меняться: ' + JSON.stringify(curve.points));
});

// ---------- F. Завершение кривой ----------

console.log('\nЗавершение кривой (finishPolyline):');

test('сохраняет объект с type "curve", чистит выделение и зовёт слоты', () => {
    const state = {
        polyline: { id: 'c1', type: 'curve', points: [{ x: 0, y: 0 }, { x: 10, y: 10 }], closed: false },
        polylineUndoDepth: 0,
        selected: 'x',
        selectedIds: new Set(['x']),
        camera: { zoom: 1 }
    };
    const { context, objects, calls } = loadFinish(state);
    context.finishPolyline();
    assert(objects.length === 1, 'объект должен быть добавлен на слой: ' + JSON.stringify(objects));
    assert(objects[0].type === 'curve', 'тип должен сохраниться как "curve": ' + objects[0].type);
    assert(objects[0].id === 'c1', 'id должен сохраниться: ' + objects[0].id);
    assert(state.polyline === null, 'state.polyline должен стать null');
    assert(state.polylineUndoDepth === 0, 'polylineUndoDepth должен обнулиться');
    assert(state.selected === null, 'выделение должно сброситься');
    assert(state.selectedIds.size === 0, 'selectedIds должен очиститься');
    assert(calls.includes('save'), 'scheduleBoardSave должен быть вызван: ' + JSON.stringify(calls));
    assert(calls.includes('panels') && calls.includes('redraw'),
        'updatePanels и redraw должны быть вызваны: ' + JSON.stringify(calls));
});

test('одна точка: объект не сохраняется, состояние чистится, redo-стек возвращается', () => {
    const state = {
        polyline: { id: 'c2', type: 'curve', points: [{ x: 0, y: 0 }], closed: false },
        polylineUndoDepth: 2,
        selected: 'x',
        selectedIds: new Set(['x']),
        camera: { zoom: 1 }
    };
    const redoEntry = { layers: [{ id: 'past', objects: [] }] };
    const { context, objects, calls, undoStack, redoStack, sandbox } = loadFinish(state, {
        undoStack: ['before-gesture', 'gesture-snapshot'],
        redoStack: [],
        rememberRedoBackup: { undoDepth: 2, redo: [redoEntry] }
    });
    context.finishPolyline();
    assert(objects.length === 0, 'одна точка не должна попадать на слой: ' + JSON.stringify(objects));
    assert(state.polyline === null, 'state.polyline должен стать null');
    assert(calls.includes('panels') && calls.includes('redraw'),
        'панели и перерисовка должны вызываться: ' + JSON.stringify(calls));
    assert(undoStack.length === 1 && undoStack[0] === 'before-gesture',
        'лишний шаг Undo у пустой полилинии убирается: ' + JSON.stringify(undoStack));
    assert(redoStack.length === 1, 'redo-стек жеста должен восстановиться');
    assert(redoStack[0] === redoEntry, 'возвращается тот же снимок redo');
    assert(sandbox.rememberRedoBackup === null, 'резервная копия redo очищается');
});

test('одна точка при изменившейся глубине истории не трогает чужие записи', () => {
    const state = {
        polyline: { id: 'c2b', type: 'curve', points: [{ x: 0, y: 0 }], closed: false },
        polylineUndoDepth: 1,
        selected: null,
        selectedIds: new Set(),
        camera: { zoom: 1 }
    };
    const { context, undoStack, redoStack } = loadFinish(state, {
        undoStack: ['before-gesture', 'foreign-change', 'another'],
        redoStack: ['keep-me']
    });
    context.finishPolyline();
    assert(JSON.stringify(undoStack) === JSON.stringify(['before-gesture', 'foreign-change', 'another']),
        'чужие записи Undo не удаляются: ' + JSON.stringify(undoStack));
    assert(JSON.stringify(redoStack) === JSON.stringify(['keep-me']),
        'чужой redo не затирается: ' + JSON.stringify(redoStack));
});

test('история жеста: rollbackGestureHistory чистит свой шаг и возвращает redo только при совпадении глубины', () => {
    const state = { polyline: null, polylineUndoDepth: 0, selected: null, selectedIds: new Set(), camera: { zoom: 1 } };
    const { context, undoStack, redoStack, sandbox } = loadFinish(state, {
        undoStack: ['a', 'b'],
        redoStack: [],
        rememberRedoBackup: { undoDepth: 2, redo: ['r1', 'r2'] }
    });
    assert(context.rollbackGestureHistory(1) === false, 'несовпадение глубины — отказ');
    assert(JSON.stringify(undoStack) === JSON.stringify(['a', 'b']), 'стек Undo не тронут');
    assert(redoStack.length === 0, 'redo не тронут при отказе');
    assert(context.rollbackGestureHistory(2) === true, 'совпадение глубины — откат');
    assert(JSON.stringify(undoStack) === JSON.stringify(['a']), 'удалён только шаг жеста');
    assert(JSON.stringify(redoStack) === JSON.stringify(['r1', 'r2']), 'redo восстановлен');
    assert(sandbox.rememberRedoBackup === null, 'резерв сброшен');
    assert(context.rollbackGestureHistory(0) === false, 'без ожидаемой глубины откат не выполняется');
});

test('близкие первый/последний точки замыкают контур (closed = true)', () => {
    const state = {
        polyline: { id: 'c3', type: 'curve', points: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 2, y: 1 }], closed: false },
        polylineUndoDepth: 0,
        selected: null,
        selectedIds: new Set(),
        camera: { zoom: 1 }
    };
    const { context, objects } = loadFinish(state);
    context.finishPolyline();
    assert(objects.length === 1, 'объект должен быть на слое: ' + JSON.stringify(objects));
    assert(objects[0].closed === true,
        'близкие первый/последний точки должны замыкать контур: closed = ' + objects[0].closed);
    assert(objects[0].type === 'curve', 'тип должен сохраниться: ' + objects[0].type);
});

// ---------- G. Хит-тест и границы ----------

console.log('\nХит-тест и границы кривой по Безье:');

test('клик по видимому изгибу (вдали от хорд узлов) ловит кривую', () => {
    const ctx = loadGeometry();
    const curve = {
        id: 'curve-hit', type: 'curve', width: 3,
        points: [{ x: -300, y: 100 }, { x: -150, y: -100 }, { x: 0, y: 100 }],
        closed: false
    };
    const samples = ctx.nodeCurveSamplePoints(curve, 24);
    // Ищем семпл, максимально удалённый от хорд между узлами.
    let worst = samples[0];
    let deviation = 0;
    for (const sample of samples) {
        let minDist = Infinity;
        for (let i = 1; i < curve.points.length; i++) {
            const distance = ctx.distanceToSegment(sample, curve.points[i - 1], curve.points[i]);
            if (distance < minDist) minDist = distance;
        }
        if (minDist > deviation) { deviation = minDist; worst = sample; }
    }
    assert(deviation > 10, 'ожидался заметный изгиб от хорд, получено ' + deviation.toFixed(2));
    assert(ctx.objectHit(worst, curve, 4, false) === true,
        'клик по точке на видимом Безье должен попадать в кривую: ' + JSON.stringify(worst));
    // Середина хорды A→B — там, где нарисованной кривой нет.
    const chordMid = { x: (-300 - 150) / 2, y: (100 - 100) / 2 };
    let distanceToCurve = Infinity;
    for (let i = 1; i < samples.length; i++) {
        const distance = ctx.distanceToSegment(chordMid, samples[i - 1], samples[i]);
        if (distance < distanceToCurve) distanceToCurve = distance;
    }
    assert(distanceToCurve > 4 + curve.width,
        'середина хорды должна быть далеко от кривой: ' + distanceToCurve.toFixed(2));
    assert(ctx.objectHit(chordMid, curve, 4, false) === false,
        'клик по пустому месту (середина хорды) не должен ловить кривую');
});

test('objectBounds учитывает выгиб Безье за пределы узлов', () => {
    const ctx = loadGeometry();
    // Catmull-Rom выгибается выше узлов (y max 50) и ниже (y min 0).
    const curve = {
        id: 'curve-bounds', type: 'curve', width: 3,
        points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 105, y: 50 }, { x: 200, y: 50 }],
        closed: false
    };
    const bounds = ctx.objectBounds(curve);
    assert(bounds, 'межі должны считаться');
    assert(bounds.y < -3, 'верхняя граница должна покрывать выгиб выше узлов (y < -3): ' + bounds.y);
    assert(bounds.y + bounds.height > 53,
        'нижняя граница должна покрывать выгиб ниже узлов: ' + (bounds.y + bounds.height));
    assert(bounds.x <= 0 && bounds.x + bounds.width >= 200,
        'по x границы охватывают узлы: ' + JSON.stringify(bounds));
});

test('замкнутая кривая: старое дублирование последней точки не даёт лишнего сегмента', () => {
    const ctx = loadGeometry();
    const unique = [{ x: 0, y: 0 }, { x: 50, y: 20 }, { x: 10, y: 60 }];
    const withDuplicate = unique.concat([{ x: 0, y: 0 }]);
    const first = ctx.nodeCurveBezierSegments(unique, true);
    const second = ctx.nodeCurveBezierSegments(withDuplicate, true);
    assert(first.length === 3 && second.length === 3,
        'ожидалось 3 сегмента у замкнутой кривой, получено ' + first.length + '/' + second.length);
});

// ---------- H. Завершение, стили и зеркало ----------

console.log('\nЗавершение полилинии, стили кривой и зеркало:');

test('finishPolyline убирает дублирующий последний узел замкнутой кривой', () => {
    const state = {
        polyline: {
            id: 'c-close', type: 'curve', closed: false,
            points: [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 60 }, { x: 2, y: 1 }]
        },
        polylineUndoDepth: 0,
        selected: null,
        selectedIds: new Set(),
        camera: { zoom: 1 }
    };
    const { context, objects } = loadFinish(state);
    context.finishPolyline();
    assert(objects.length === 1, 'объект не добавлен');
    assert(objects[0].closed === true, 'контур не замкнут');
    assert(objects[0].points.length === 3, 'дублирующий узел не удалён: ' + objects[0].points.length);
    assert(pointNear(objects[0].points[2], { x: 60, y: 60 }),
        'последним должен остаться третий узел: ' + JSON.stringify(objects[0].points));
});

test('drawNodeCurve рисует wavy/calligraphy как полилиния и заливает замкнутый контур', () => {
    const draws = [];
    const fills = [];
    const ctx = {
        beginPath() { draws.push('begin'); },
        moveTo() { draws.push('move'); },
        lineTo() { draws.push('line'); },
        bezierCurveTo() { draws.push('bezier'); },
        closePath() { draws.push('close'); },
        fill() { fills.push('fill'); },
        stroke() { draws.push('stroke'); }
    };
    const sandbox = Object.assign({}, GLOBALS, {
        ctx,
        state: { lineStyle: 'solid', width: 3, stroke: '#000000', fill: '#ffffff' },
        applyLineStyle: (style) => draws.push('style:' + style),
        drawTaperedStroke: (c, pts, width, color, closed) => draws.push('wavy:' + pts.length + ':' + closed),
        drawCalligraphyStroke: (c, pts, width, color, closed) => draws.push('calligraphy:' + pts.length + ':' + closed)
    });
    const context = vm.createContext(sandbox);
    for (const name of ['nodeCurveBezierSegments', 'nodeCurveSamplePoints', 'drawNodeCurve', 'tracePolylinePath']) {
        vm.runInContext(extractFunction(name), context);
    }
    const curve = {
        id: 'curve-style', type: 'curve', closed: true, fill: true,
        points: [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 40, y: 70 }]
    };
    context.drawNodeCurve({ ...curve, style: 'wavy' });
    assert(fills.length === 1, 'замкнута wavy-кривая має заливатися');
    const wavy = draws.find(item => item.startsWith('wavy:'));
    assert(wavy && wavy.endsWith(':true'), 'wavy має отримати замкнений контур: ' + JSON.stringify(draws));
    draws.length = 0;
    fills.length = 0;
    context.drawNodeCurve({ ...curve, style: 'calligraphy' });
    assert(fills.length === 1, 'замкнута каліграфічна крива має заливатися');
    const calligraphy = draws.find(item => item.startsWith('calligraphy:'));
    assert(calligraphy && calligraphy.endsWith(':true'),
        'calligraphy має отримати замкнений контур: ' + JSON.stringify(draws));
    draws.length = 0;
    fills.length = 0;
    context.drawNodeCurve({ ...curve, style: 'dashed' });
    assert(draws.includes('style:dashed') && draws.includes('stroke') && draws.includes('bezier'),
        'пунктирна крива має малюватися Безьє зі стилем: ' + JSON.stringify(draws));
});

test('крива по вузлах дзеркалиться, а старий штрих-крива з brush — ні', () => {
    const sandbox = Object.assign({}, GLOBALS, {
        objectBounds: object => {
            const points = object.points || [];
            const xs = points.map(point => point.x);
            const ys = points.map(point => point.y);
            const left = Math.min(...xs), top = Math.min(...ys);
            return { x: left, y: top, width: Math.max(...xs) - left, height: Math.max(...ys) - top };
        },
        normalizeAngleRad: angle => angle
    });
    const context = vm.createContext(sandbox);
    for (const name of ['isNodeCurve', 'isFlippableObject', 'mirrorObjectGeometry']) {
        vm.runInContext(extractFunction(name), context);
    }
    const curve = { type: 'curve', points: [{ x: 10, y: 20 }, { x: 110, y: 60 }] };
    assert(context.isFlippableObject(curve) === true, 'крива по вузлах має дзеркалитися');
    assert(context.mirrorObjectGeometry(curve, 'x') === true, 'mirror повернув false');
    assert(pointNear(curve.points[0], { x: 110, y: 20 }) && pointNear(curve.points[1], { x: 10, y: 60 }),
        'точки не віддзеркалилися: ' + JSON.stringify(curve.points));
    const oldStrokeCurve = { type: 'curve', brush: 'paint', points: [{ x: 0, y: 0 }] };
    assert(context.isFlippableObject(oldStrokeCurve) === false, 'штрих-крива з brush не має дзеркалитися');
});

test('setTool дороблює незавершену полілінію/криву при зміні інструмента', () => {
    const start = appSource.indexOf('function setTool(');
    const end = appSource.indexOf('\nfunction ', start + 10);
    assert(start >= 0 && end > start, 'не знайдено setTool');
    const body = appSource.slice(start, end);
    assert(body.includes('if (state.polyline && tool !== state.tool) finishPolyline();'),
        'setTool має завершувати активну полілінію/криву перед зміною інструмента');
});

test('коміт «Линии» відкидає клік без протяжки й прибирає запис історії', () => {
    const start = appSource.indexOf('function pointerUp(event)');
    const end = appSource.indexOf('if (state.dragMode?.kind === \'connector\'', start);
    const commit = appSource.slice(start, end);
    assert(commit.includes('const degenerateLine ='), 'немає перевірки нульової лінії в pointerUp');
    assert(commit.includes('if (degenerateLine)') && commit.includes('rollbackGestureHistory(state.draftUndoDepth)'),
        'нульова лінія має прибирати власний запис історії й повертати redo');
    assert(commit.includes('} else {') && commit.includes('layer.objects.push(finishedStroke)'),
        'нульова лінія не має додаватися на шар');
});

test('скасовані жести (конектор, дуга, полілінія, Esc) відкочують історію через rollbackGestureHistory', () => {
    const pointerUp = extractFunction('pointerUp');
    assert(/rollbackGestureHistory\(state\.draftUndoDepth\)/.test(pointerUp),
        'конектор без протяжки повертає redo');
    const finishArc = extractFunction('finishArc');
    assert(/rollbackGestureHistory\(state\.draftUndoDepth\)/.test(finishArc),
        'дуга без кута повертає redo');
    const finishPolyline = extractFunction('finishPolyline');
    assert(/rollbackGestureHistory\(state\.polylineUndoDepth\)/.test(finishPolyline),
        'порожня полілінія повертає redo');
    // В обробнику Escape це остання гілка `state.draft?.shape === 'arc'`
    // (раніше в коді є перевірки для відмальовки/оновлення прев'ю дуги).
    const escStart = appSource.lastIndexOf('if (state.draft?.shape === \'arc\')');
    assert(escStart > 0, 'найдено обробник Escape для незавершених жестів');
    const escBlock = appSource.slice(escStart - 400, escStart + 2200);
    assert(/state\.draft\?\.shape === 'arc'[\s\S]{0,220}rollbackGestureHistory\(state\.draftUndoDepth\)/.test(escBlock),
        'Esc на дузі повертає redo');
    assert(/state\.draft\?\.type === 'connector'[\s\S]{0,260}rollbackGestureHistory\(state\.draftUndoDepth\)/.test(escBlock),
        'Esc на конекторі повертає redo');
    assert(/if \(state\.polyline\)[\s\S]{0,360}rollbackGestureHistory\(state\.polylineUndoDepth\)/.test(escBlock),
        'Esc на полілінії/кривій повертає redo');
    for (const marker of ['state.draftUndoDepth = undoStack.length', 'state.polylineUndoDepth = undoStack.length']) {
        assert(appSource.includes(marker), 'глубина истории жеста запоминается: ' + marker);
    }
});

// ---------- Итог ----------

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
if (failed) process.exit(1);