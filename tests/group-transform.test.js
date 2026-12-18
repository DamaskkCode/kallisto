/*
 * Групповые трансформации (этап 3 ТЗ): рамка группового выделения, ручки
 * группового ресайза/поворота, сам групповой ресайз и поворот.
 *
 * Функции извлекаются из настоящего app.js и выполняются в vm-песочнице.
 *
 * Контракт:
 *  - selectionFrameBounds(): объединение границ выделенных объектов;
 *    один объект — его собственные границы; пустое выделение — null;
 *  - getGroupTransformHandle(point): 4 угловые ручки ресайза (на 10/zoom
 *    наружу от углов рамки, радиус 10/zoom) и ручка поворота (на 28/zoom
 *    выше центра верхней стороны, радиус 19/zoom); только при выделении
 *    >= 2 объектов; позиции поворачиваются вместе с state.groupViewRotation;
 *  - applyGroupResize(objects, originals, frame, corner, worldPoint, lockAspect):
 *    геометрия пересчитывается из снимка originals при каждом вызове
 *    (жест не накапливается), противоположный угол (якорь) остаётся на месте,
 *    кегль текста растёт вместе с рамкой, locked-объекты не трогаются;
 *    возвращает новую рамку группы;
 *  - applyGroupRotate(objects, originals, center, angle): геометрия
 *    поворачивается вокруг center; object.rotation НЕ меняется (иначе был бы
 *    двойной поворот); locked-объекты не трогаются; свободные концы
 *    конекторов едут за поворотом; возвращает undefined.
 *
 * Замечание к точной математике ресайза: тяга угла 0 рамки {0,0,100,50}
 * в точку (−20,−20) даёт рамку {−20,−20,120,70} (×1.2 по ширине, ×1.4 по
 * высоте), а не «удвоение» — удвоение происходит только при тяге в
 * (−100,−50). Тесты зафиксировали фактические точные значения.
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
function frameNear(frame, expected, tol) {
    return Boolean(frame) && near(frame.x, expected.x, tol) && near(frame.y, expected.y, tol)
        && near(frame.width, expected.width, tol) && near(frame.height, expected.height, tol);
}
function clone(value) {
    return JSON.parse(JSON.stringify(value));
}

/** Эталонный поворот точки (зеркало app.js rotatePoint) — для расчёта ожидаемых позиций ручек. */
function rotateRef(point, center, angle) {
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    const dx = point.x - center.x;
    const dy = point.y - center.y;
    return { x: center.x + dx * cosine - dy * sine, y: center.y + dx * sine + dy * cosine };
}

function makeState() {
    return {
        selectedIds: new Set(),
        camera: { zoom: 1 },
        groupViewRotation: 0,
        dragMode: null,
        layers: [],
        emojiSize: 72,
        width: 3
    };
}

function load(names, extra = {}) {
    const sandbox = Object.assign({
        console,
        structuredClone,
        Math, Number, Object, Array, JSON, Set, Map, Date, String, Boolean,
        Infinity, NaN, isFinite, isNaN, parseFloat, parseInt,
        state: makeState(),
        // Зависимости, которых нет в наборе извлекаемых функций, — детерминированные заглушки:
        textAutoWidth: () => false,
        fitTextObjectToContent: () => {},
        textMinimumWidth: () => 20,
        invalidateObjectBounds: () => {},
        textLayout: object => ({
            inkOverhang: 0,
            contentHeight: Math.max(1, Number(object.height) || 0),
            lines: [],
            lineWidths: [],
            lineInk: [],
            topPad: 0,
            lineHeight: 0,
            baselineOffset: 0
        }),
        connectorSamplePoints: connector => connector.points || [],
        connectorCapSize: () => 14,
        connectorLabelLayout: () => null,
        solidMeshRenderState: () => null,
        // Кривая по вузлам в групповых тестах не участвует: заглушки для objectBounds.
        isNodeCurve: object => Boolean(object && object.type === 'curve' && !object.brush),
        nodeCurveSamplePoints: object => (object && object.points) || []
    }, extra);
    const context = vm.createContext(sandbox);
    for (const name of names) {
        vm.runInContext(extractFunction(name), context);
    }
    return context;
}

// Функции групповых трансформаций и их зависимости — извлекаются настоящими.
const GROUP_FUNCTIONS = [
    'entriesByIds', 'selectedEntries', 'geometryVertices', 'objectBounds', 'objectsBounds',
    'connectorBounds', 'rotatePoint', 'frameCorners', 'selectionFrameBounds',
    'groupSelectionFrame', 'getGroupTransformHandle',
    'scaleObjectGeometry', 'rotateObjectGeometry', 'applyGroupResize', 'applyGroupRotate'
];

function loadGroup(extra) {
    return load(GROUP_FUNCTIONS, extra);
}

// ---------- Фикстуры ----------

/** Два прямоугольника: объединение границ — ровно {0,0,120,70}. */
function makeShapeA() {
    return { id: 'shape-a', type: 'shape', shape: 'rectangle', points: [{ x: 0, y: 0 }, { x: 120, y: 70 }] };
}
function makeShapeB() {
    return { id: 'shape-b', type: 'shape', shape: 'rectangle', points: [{ x: 20, y: 10 }, { x: 100, y: 50 }] };
}

function selectTwoShapes(ctx) {
    ctx.state.layers = [{ id: 'layer-1', visible: true, objects: [makeShapeA(), makeShapeB()] }];
    ctx.state.selectedIds = new Set(['shape-a', 'shape-b']);
}

/** Группа для ресайза: рамка {0,0,100,50}; первый прямоугольник заполняет её точно. */
function makeResizeGroup() {
    return [
        { id: 'shape-a', type: 'shape', shape: 'rectangle', points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] },
        { id: 'shape-b', type: 'shape', shape: 'rectangle', points: [{ x: 10, y: 10 }, { x: 40, y: 30 }] }
    ];
}

// ---------- A. Рамка группового выделения ----------

console.log('Рамка группового выделения:');

test('два объекта: рамка = объединение границ {0,0,120,70}', () => {
    const ctx = loadGroup();
    selectTwoShapes(ctx);
    const frame = ctx.selectionFrameBounds();
    assert(frame, 'рамка не должна быть null при выделении двух объектов');
    assert(frameNear(frame, { x: 0, y: 0, width: 120, height: 70 }),
        'ожидалось {0,0,120,70}, получено ' + JSON.stringify(frame));
});

test('один объект: рамка = его собственные границы', () => {
    const ctx = loadGroup();
    selectTwoShapes(ctx);
    ctx.state.selectedIds = new Set(['shape-b']);
    const frame = ctx.selectionFrameBounds();
    assert(frameNear(frame, { x: 20, y: 10, width: 80, height: 40 }),
        'ожидалось {20,10,80,40}, получено ' + JSON.stringify(frame));
});

test('пустое выделение: рамка = null', () => {
    const ctx = loadGroup();
    ctx.state.layers = [{ id: 'layer-1', visible: true, objects: [makeShapeA(), makeShapeB()] }];
    ctx.state.selectedIds = new Set();
    assert(ctx.selectionFrameBounds() === null, 'пустое выделение должно давать null');
    ctx.state.selectedIds = new Set(['ghost']); // id без объекта на доске
    assert(ctx.selectionFrameBounds() === null, 'выделение без объектов должно давать null');
});

// ---------- B. Ручки групповой рамки ----------

console.log('\nРучки групповой рамки:');

test('угловая ручка: попадание в угол рамки возвращает {kind:resize, corner}', () => {
    const ctx = loadGroup();
    selectTwoShapes(ctx);
    // Рамка {0,0,120,70}, pad = 10/zoom: угловые ручки на 10 px наружу от углов.
    const corner0 = ctx.getGroupTransformHandle({ x: -10, y: -10 });
    assert(corner0 && corner0.kind === 'resize' && corner0.corner === 0,
        'угол 0: ожидался {kind:resize,corner:0}, получено ' + JSON.stringify(corner0));
    const corner2 = ctx.getGroupTransformHandle({ x: 130, y: 80 });
    assert(corner2 && corner2.kind === 'resize' && corner2.corner === 2,
        'угол 2: ожидался {kind:resize,corner:2}, получено ' + JSON.stringify(corner2));
});

test('ручка поворота: 28 px выше центра верхней стороны рамки', () => {
    const ctx = loadGroup();
    selectTwoShapes(ctx);
    // Центр рамки {60,35}; ручка поворота — {60, 0−28} = {60,−28}, радиус 19/zoom.
    const handle = ctx.getGroupTransformHandle({ x: 60, y: -28 });
    assert(handle && handle.kind === 'rotate',
        'ожидался rotate, получено ' + JSON.stringify(handle));
    // Точка в радиусе ручки, но далеко от углов — всё равно поворот.
    const inside = ctx.getGroupTransformHandle({ x: 60, y: -13 });
    assert(inside && inside.kind === 'rotate',
        'попадание в радиус 19 px должно давать rotate: ' + JSON.stringify(inside));
});

test('одиночное выделение: групповых ручек нет', () => {
    const ctx = loadGroup();
    selectTwoShapes(ctx);
    ctx.state.selectedIds = new Set(['shape-a']);
    assert(ctx.getGroupTransformHandle({ x: -10, y: -10 }) === null,
        'один объект не должен давать групповых ручек');
    assert(ctx.getGroupTransformHandle({ x: 60, y: -28 }) === null,
        'ручка поворота доступна только группе');
});

test('далёкая точка: ручек нет', () => {
    const ctx = loadGroup();
    selectTwoShapes(ctx);
    assert(ctx.getGroupTransformHandle({ x: 1000, y: 1000 }) === null,
        'далёкая точка должна давать null');
    assert(ctx.getGroupTransformHandle({ x: 60, y: 35 }) === null,
        'центр рамки — не ручка');
});

test('ручки следуют за state.groupViewRotation', () => {
    const ctx = loadGroup();
    selectTwoShapes(ctx);
    const angle = Math.PI / 2;
    ctx.state.groupViewRotation = angle;
    const center = { x: 60, y: 35 };
    // Позиции нарисованных ручек поворачиваются вокруг центра рамки тем же углом.
    const corner0 = rotateRef({ x: -10, y: -10 }, center, angle);
    const handle0 = ctx.getGroupTransformHandle(corner0);
    assert(handle0 && handle0.kind === 'resize' && handle0.corner === 0,
        'повёрнутый угол 0: ' + JSON.stringify(handle0));
    const rotateHandle = rotateRef({ x: 60, y: -28 }, center, angle);
    const handleR = ctx.getGroupTransformHandle(rotateHandle);
    assert(handleR && handleR.kind === 'rotate',
        'повёрнутая ручка поворота: ' + JSON.stringify(handleR));
    // Неповёрнутая позиция угла 0 больше не должна попадать в ручку.
    assert(ctx.getGroupTransformHandle({ x: -10, y: -10 }) === null,
        'старая позиция угла 0 не должна оставаться ручкой');
});

test('во время группового жеста рамка берётся из dragMode (viewFrame приоритетнее)', () => {
    const ctx = loadGroup();
    selectTwoShapes(ctx);
    ctx.state.dragMode = { kind: 'group-resize', frame: { x: 500, y: 500, width: 10, height: 10 }, viewFrame: null };
    const handle = ctx.getGroupTransformHandle({ x: 490, y: 490 });
    assert(handle && handle.kind === 'resize' && handle.corner === 0,
        'ручки должны считаться от рамки жеста: ' + JSON.stringify(handle));
    ctx.state.dragMode = {
        kind: 'group-rotate',
        frame: { x: 0, y: 0, width: 120, height: 70 },
        viewFrame: { x: 200, y: 200, width: 40, height: 40 }
    };
    const onView = ctx.getGroupTransformHandle({ x: 190, y: 190 });
    assert(onView && onView.kind === 'resize' && onView.corner === 0,
        'viewFrame должен иметь приоритет: ' + JSON.stringify(onView));
    assert(ctx.getGroupTransformHandle({ x: -10, y: -10 }) === null,
        'исходная рамка не должна использоваться при активном viewFrame');
});

// ---------- C. Групповой ресайз ----------

console.log('\nГрупповой ресайз:');

test('тяга угла 0: противоположный угол (якорь) зафиксирован, геометрия растёт из снимка', () => {
    const ctx = loadGroup();
    const objects = makeResizeGroup();
    const originals = clone(objects);
    const frame = { x: 0, y: 0, width: 100, height: 50 };
    // Угол 0 (верх-лево) тянем в (−100,−50): якорь — противоположный угол (100,50).
    const next = ctx.applyGroupResize(objects, originals, frame, 0, { x: -100, y: -50 }, false);
    assert(next, 'должна возвращаться новая рамка');
    assert(frameNear(next, { x: -100, y: -50, width: 200, height: 100 }),
        'ожидалась рамка {−100,−50,200,100}, получено ' + JSON.stringify(next));
    // Якорь (противоположный угол рамки) остаётся на месте.
    assert(near(next.x + next.width, 100) && near(next.y + next.height, 50),
        'якорный угол (100,50) должен остаться на месте: ' + JSON.stringify(next));
    // Фигура масштабируется относительно якоря: вершина на якоре не движется.
    assert(pointNear(objects[0].points[0], { x: -100, y: -50 }),
        'вершина 1 первой фигуры: ' + JSON.stringify(objects[0].points[0]));
    assert(pointNear(objects[0].points[1], { x: 100, y: 50 }),
        'вершина на якоре не должна двигаться: ' + JSON.stringify(objects[0].points[1]));
    assert(pointNear(objects[1].points[0], { x: -80, y: -30 }),
        'вершина 1 второй фигуры: ' + JSON.stringify(objects[1].points[0]));
    assert(pointNear(objects[1].points[1], { x: -20, y: 10 }),
        'вершина 2 второй фигуры: ' + JSON.stringify(objects[1].points[1]));
    // Границы фигуры выросли во столько же раз относительно якоря.
    const bounds = ctx.objectBounds(objects[0]);
    assert(bounds && near(bounds.x, -100) && near(bounds.y, -50)
        && near(bounds.width, 200) && near(bounds.height, 100),
        'границы фигуры: ' + JSON.stringify(bounds));
});

test('текст: кегль растёт вместе с рамкой (20 → 40 при масштабе ×2)', () => {
    const ctx = loadGroup();
    const shape = { id: 'shape-a', type: 'shape', shape: 'rectangle', points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] };
    const text = { id: 'text-1', type: 'text', text: 'Hi', x: 0, y: 0, width: 100, height: 50, size: 20 };
    const objects = [shape, text];
    const originals = clone(objects);
    const frame = { x: 0, y: 0, width: 100, height: 50 };
    ctx.applyGroupResize(objects, originals, frame, 0, { x: -100, y: -50 }, false);
    assert(text.size === 40, 'ожидался размер 40, получено ' + text.size);
    assert(near(text.x, -100) && near(text.y, -50) && near(text.width, 200),
        'рамка текста должна масштабироваться: ' + JSON.stringify({ x: text.x, y: text.y, width: text.width }));
    assert(originals[1].size === 20, 'снимок не должен изменяться');
});

test('locked-объект не трогается, свободный — масштабируется', () => {
    const ctx = loadGroup();
    const locked = { id: 'locked-1', type: 'shape', shape: 'rectangle', locked: true, points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] };
    const free = { id: 'shape-a', type: 'shape', shape: 'rectangle', points: [{ x: 10, y: 10 }, { x: 40, y: 30 }] };
    const objects = [locked, free];
    const originals = clone(objects);
    const frame = { x: 0, y: 0, width: 100, height: 50 };
    ctx.applyGroupResize(objects, originals, frame, 0, { x: -100, y: -50 }, false);
    assert(pointNear(locked.points[0], { x: 0, y: 0 }) && pointNear(locked.points[1], { x: 100, y: 50 }),
        'locked-объект не должен двигаться: ' + JSON.stringify(locked.points));
    assert(pointNear(free.points[0], { x: -80, y: -30 }) && pointNear(free.points[1], { x: -20, y: 10 }),
        'свободный объект должен масштабироваться: ' + JSON.stringify(free.points));
});

test('повторный вызов: результат не накапливается (пересчёт из снимка)', () => {
    const ctx = loadGroup();
    const shape = { id: 'shape-a', type: 'shape', shape: 'rectangle', points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] };
    const text = { id: 'text-1', type: 'text', text: 'Hi', x: 0, y: 0, width: 100, height: 50, size: 20 };
    const objects = [shape, text];
    const originals = clone(objects);
    const frame = { x: 0, y: 0, width: 100, height: 50 };
    const target = { x: -100, y: -50 };
    const firstFrame = ctx.applyGroupResize(objects, originals, frame, 0, target, false);
    const firstShape = clone(shape.points);
    const firstText = { size: text.size, x: text.x, y: text.y, width: text.width };
    const secondFrame = ctx.applyGroupResize(objects, originals, frame, 0, target, false);
    assert(frameNear(secondFrame, firstFrame),
        'рамка не должна меняться при повторе: ' + JSON.stringify(secondFrame));
    assert(pointNear(shape.points[0], firstShape[0]) && pointNear(shape.points[1], firstShape[1]),
        'точки фигуры не должны накапливаться: ' + JSON.stringify(shape.points));
    assert(text.size === firstText.size && text.size === 40,
        'кегль не должен накапливаться: ' + text.size);
    assert(near(text.x, firstText.x) && near(text.y, firstText.y) && near(text.width, firstText.width),
        'рамка текста не должна накапливаться');
});

test('тяга угла 0 в (−20,−20): точная рамка {−20,−20,120,70} (×1.2/×1.4, не «вдвое»)', () => {
    const ctx = loadGroup();
    const objects = makeResizeGroup();
    const originals = clone(objects);
    const frame = { x: 0, y: 0, width: 100, height: 50 };
    const next = ctx.applyGroupResize(objects, originals, frame, 0, { x: -20, y: -20 }, false);
    assert(next, 'должна возвращаться новая рамка');
    // dx = −120, dy = −70 относительно якоря (100,50): width ×1.2 = 120, height ×1.4 = 70.
    assert(frameNear(next, { x: -20, y: -20, width: 120, height: 70 }),
        'ожидалась рамка {−20,−20,120,70}, получено ' + JSON.stringify(next));
    assert(near(next.x + next.width, 100) && near(next.y + next.height, 50),
        'якорный угол должен остаться на месте');
});

test('lockAspect: пропорции рамки сохраняются', () => {
    const ctx = loadGroup();
    const objects = makeResizeGroup();
    const originals = clone(objects);
    const frame = { x: 0, y: 0, width: 100, height: 50 }; // аспект 2
    // Тяга в (−100,−10): dx=−200, dy=−60 — непропорционально; lockAspect должен
    // выровнять dy под аспект рамки (dy = −100), масштаб станет ×2/×2.
    const next = ctx.applyGroupResize(objects, originals, frame, 0, { x: -100, y: -10 }, true);
    assert(next, 'должна возвращаться новая рамка');
    assert(near(next.width, 200) && near(next.height, 100),
        'ожидалась рамка {−100,−50,200,100}, получено ' + JSON.stringify(next));
    assert(near(next.width / next.height, 2),
        'пропорции рамки должны сохраниться: ' + JSON.stringify(next));
});

test('пустой вход: null', () => {
    const ctx = loadGroup();
    const frame = { x: 0, y: 0, width: 10, height: 10 };
    assert(ctx.applyGroupResize([], [], frame, 0, { x: 0, y: 0 }, false) === null,
        'пустые списки должны давать null');
    assert(ctx.applyGroupResize(null, null, null, 0, { x: 0, y: 0 }, false) === null,
        'null-вход должен давать null');
});

// ---------- D. Групповой поворот ----------

console.log('\nГрупповой поворот:');

test('поворот на 90° вокруг центра: длина вектора сохраняется, координаты меняются', () => {
    const ctx = loadGroup();
    const shape = { id: 'shape-a', type: 'shape', shape: 'rectangle', points: [{ x: 100, y: 0 }, { x: 100, y: 100 }] };
    const originals = clone([shape]);
    const center = { x: 0, y: 0 };
    const angle = Math.PI / 2;
    const before = shape.points.map(point => Math.hypot(point.x - center.x, point.y - center.y));
    ctx.applyGroupRotate([shape], originals, center, angle);
    const after = shape.points.map(point => Math.hypot(point.x - center.x, point.y - center.y));
    assert(near(after[0], before[0]) && near(after[1], before[1]),
        'длина вектора должна сохраниться: ' + JSON.stringify(after));
    assert(pointNear(shape.points[0], { x: 0, y: 100 }),
        '(100,0) должен перейти в (0,100): ' + JSON.stringify(shape.points[0]));
    assert(pointNear(shape.points[1], { x: -100, y: 100 }),
        '(100,100) должен перейти в (−100,100): ' + JSON.stringify(shape.points[1]));
    // Координаты действительно изменились (не «после поворота то же самое»).
    assert(!pointNear(shape.points[0], { x: 100, y: 0 }) && !pointNear(shape.points[1], { x: 100, y: 100 }),
        'координаты должны измениться');
});

test('object.rotation при групповом повороте НЕ меняется', () => {
    const ctx = loadGroup();
    const shape = { id: 'shape-a', type: 'shape', shape: 'rectangle', rotation: 0.5, points: [{ x: 100, y: 0 }, { x: 100, y: 100 }] };
    const text = { id: 'text-1', type: 'text', text: 'Hi', x: 100, y: 0, width: 100, height: 50, size: 20, rotation: 0.3 };
    const objects = [shape, text];
    const originals = clone(objects);
    ctx.applyGroupRotate(objects, originals, { x: 0, y: 0 }, Math.PI / 2);
    assert(shape.rotation === 0.5, 'rotation фигуры изменился: ' + shape.rotation);
    assert(text.rotation === 0.3, 'rotation текста изменился: ' + text.rotation);
});

test('locked-объект не трогается при повороте', () => {
    const ctx = loadGroup();
    const locked = { id: 'locked-1', type: 'shape', shape: 'rectangle', locked: true, points: [{ x: 100, y: 0 }, { x: 100, y: 100 }] };
    const free = { id: 'shape-a', type: 'shape', shape: 'rectangle', points: [{ x: 100, y: 0 }, { x: 100, y: 100 }] };
    const objects = [locked, free];
    const originals = clone(objects);
    ctx.applyGroupRotate(objects, originals, { x: 0, y: 0 }, Math.PI / 2);
    assert(pointNear(locked.points[0], { x: 100, y: 0 }) && pointNear(locked.points[1], { x: 100, y: 100 }),
        'locked-объект не должен двигаться: ' + JSON.stringify(locked.points));
    assert(pointNear(free.points[0], { x: 0, y: 100 }),
        'свободный объект должен повернуться: ' + JSON.stringify(free.points));
});

test('объект-коробка (текст): центр рамки поворачивается, x/y пересчитаны, width/height сохранены', () => {
    const ctx = loadGroup();
    const text = { id: 'text-1', type: 'text', text: 'Hi', x: 100, y: 0, width: 100, height: 50, size: 20, rotation: 0 };
    const originals = clone([text]);
    const distanceBefore = Math.hypot(150, 25); // центр коробки (150,25) до центра поворота (0,0)
    ctx.applyGroupRotate([text], originals, { x: 0, y: 0 }, Math.PI / 2);
    // Центр коробки (150,25) поворачивается в (−25,150); коробка перестраивается вокруг нового центра.
    assert(near(text.x, -75) && near(text.y, 125),
        'ожидался угол коробки (−75,125): ' + JSON.stringify({ x: text.x, y: text.y }));
    assert(text.width === 100 && text.height === 50,
        'width/height должны сохраниться: ' + JSON.stringify({ width: text.width, height: text.height }));
    const centerAfter = { x: text.x + text.width / 2, y: text.y + text.height / 2 };
    assert(near(Math.hypot(centerAfter.x, centerAfter.y), distanceBefore),
        'расстояние центра поворота до центра коробки должно сохраниться');
});

test('конектор: свободный конец следует повороту, привязанный к объекту — нет', () => {
    const ctx = loadGroup();
    const connector = {
        id: 'conn-1',
        type: 'connector',
        route: 'straight',
        waypoints: [],
        from: { x: 100, y: 0 },
        to: { x: 0, y: 100, objectId: 'shape-a' }
    };
    const originals = clone([connector]);
    ctx.applyGroupRotate([connector], originals, { x: 0, y: 0 }, Math.PI / 2);
    assert(pointNear(connector.from, { x: 0, y: 100 }),
        'свободный конец должен повернуться: ' + JSON.stringify(connector.from));
    assert(connector.to.objectId === 'shape-a' && connector.to.x === 0 && connector.to.y === 100,
        'привязанный конец не должен меняться: ' + JSON.stringify(connector.to));
});

test('applyGroupRotate возвращает undefined', () => {
    const ctx = loadGroup();
    const shape = { id: 'shape-a', type: 'shape', shape: 'rectangle', points: [{ x: 100, y: 0 }, { x: 100, y: 100 }] };
    const result = ctx.applyGroupRotate([shape], clone([shape]), { x: 0, y: 0 }, Math.PI / 2);
    assert(result === undefined, 'ожидалось undefined, получено ' + JSON.stringify(result));
});

// ---------- E. Source guards ----------

console.log('\nSource guards:');

test('групповые трансформации присутствуют в app.js', () => {
    for (const marker of ['group-resize', 'group-rotate', 'selectionFrameBounds',
        'getGroupTransformHandle', 'applyGroupResize', 'applyGroupRotate']) {
        assert(appSource.includes(marker), 'в app.js нет «' + marker + '»');
    }
});

test('drawSelection: при selectedIds.size > 1 рисуется одна групповая рамка', () => {
    const body = extractFunction('drawSelection');
    assert(/state\.selectedIds\.size > 1/.test(body),
        'в drawSelection нет ветки для size > 1');
    assert(body.includes('drawGroupSelection()'),
        'drawSelection не рисует групповую рамку');
    const groupAt = body.indexOf('drawGroupSelection()');
    const perObjectAt = body.indexOf('drawObjectSelection(object)');
    assert(groupAt >= 0 && perObjectAt > groupAt,
        'рамки отдельных объектов должны остаться только в ветке одиночного выделения');
});

test('групповые жесты подключены в pointerDown/pointerMove', () => {
    assert(/kind:\s*'group-resize'/.test(appSource),
        'pointerDown не запускает групповой ресайз');
    assert(/kind:\s*'group-rotate'/.test(appSource),
        'pointerDown не запускает групповой поворот');
    assert(/applyGroupResize\(drag\.objects/.test(appSource),
        'pointerMove не применяет applyGroupResize к группе');
    assert(/applyGroupRotate\(drag\.objects/.test(appSource),
        'pointerMove не применяет applyGroupRotate к группе');
});

test('групповые ручки используются инструментом выбора', () => {
    const body = extractFunction('selectionTransformHandle');
    assert(/getGroupTransformHandle\(point\)/.test(body),
        'selectionTransformHandle не спрашивает групповые ручки');
    const frameBody = extractFunction('groupSelectionFrame');
    assert(frameBody.includes('viewFrame'),
        'groupSelectionFrame не берёт viewFrame во время жеста');
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
if (failed) process.exit(1);