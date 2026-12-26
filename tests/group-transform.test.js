/*
 * Групповые трансформации (этап 2 ТЗ, ред. 2): ориентированная рамка
 * группового выделения, ручки группового ресайза/поворота, сам групповой
 * ресайз и поворот, дзеркалювання, хит-тест під поворотом, курсор ресайзу.
 *
 * Функции извлекаются из настоящего app.js и выполняются в vm-песочнице.
 *
 * Контракт:
 *  - selectionFrame(): орієнтована рамка {cx, cy, width, height, angle};
 *    один об'єкт — його орієнтовані межі (OBB); кілька — якщо всі кути
 *    обертових об'єктів рівні в межах ANGLE_EQUAL_EPS, рамка орієнтована на
 *    спільний кут, інакше віссeva (AABB по OBB всіх виділених, включно з
 *    locked); порожнє виділення — null;
 *  - selectionFrameBounds(): об'єднання границь (віссeva форма {x,y,...});
 *    порожнє виділення — null;
 *  - getGroupTransformHandle(point): 4 кутові ручки ресайзу (на 10/zoom
 *    назовні від кутів рамки, радіус 10/zoom) і ручка повороту (на 28/zoom
 *    вище центра верхньої сторони, радіус 19/zoom); тільки при виділенні
 *    >= 2 об'єктів; позиції повертаються разом з frame.angle і
 *    state.groupViewRotation;
 *  - applyGroupResize(objects, originals, frame, corner, worldPoint, lockAspect):
 *    рамка орієнтована {cx, cy, width, height, angle}; геометрія
 *    перераховується зі знімка originals при кожному виклику (жест не
 *    накопичується), протилежний кут (якір) залишається на місці, кегль
 *    тексту росте разом з рамкою, locked-об'єкти не чіпаються; якщо кути
 *    об'єктів відрізняються більше ніж на ANGLE_EQUAL_EPS — примусово
 *    пропорційний масштаб (forceUniform); повертає нову орієнтовану рамку;
 *  - applyGroupRotate(objects, originals, center, angle): орбітальна модель —
 *    геометрія зсувається на зміщення орбіти, object.rotation доповнюється на
 *    angle (нормалізація в [0, 2π)); у конектора rotation НЕ ставиться
 *    (ранній вихід у конекторній гілці).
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
/** Орієнтована рамка {cx,cy,width,height,angle}: кут — через кругову різницю. */
function orientedFrameNear(frame, expected, tol) {
    if (!frame) return false;
    const tolerance = tol === undefined ? EPS : tol;
    if (!near(frame.cx, expected.cx, tolerance) || !near(frame.cy, expected.cy, tolerance)) return false;
    if (!near(frame.width, expected.width, tolerance) || !near(frame.height, expected.height, tolerance)) return false;
    const full = Math.PI * 2;
    let delta = (((frame.angle || 0) - (expected.angle || 0)) % full + full) % full;
    if (delta > Math.PI) delta -= full;
    return Math.abs(delta) <= tolerance;
}
function clone(value) {
    return JSON.parse(JSON.stringify(value));
}

/** Еталонный поворот точки (зеркало app.js rotatePoint) — для расчёта ожидаемых позиций ручек. */
function rotateRef(point, center, angle) {
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    const dx = point.x - center.x;
    const dy = point.y - center.y;
    return { x: center.x + dx * cosine - dy * sine, y: center.y + dx * sine + dy * cosine };
}

/**
 * Цільову точку для рівномірного масштабу k при куті corner: локальна точка
 * (sign·w·(k−½), sign·h·(k−½)) відносно центра рамки, повёрнута на frame.angle.
 * При однакових sx = sy mapPoint — гомотетія навколо світового кута-якоря.
 */
function homotheticTarget(frame, corner, k) {
    const signX = (corner === 0 || corner === 3) ? -1 : 1;
    const signY = (corner === 0 || corner === 1) ? -1 : 1;
    const lx = signX * frame.width * (k - 0.5);
    const ly = signY * frame.height * (k - 0.5);
    const angle = frame.angle || 0;
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    return { x: frame.cx + lx * cosine - ly * sine, y: frame.cy + lx * sine + ly * cosine };
}

/** Очікувана рамка і карта точок при рівномірном масштабі k (гомотетія навколо якоря). */
function homotheticExpectation(ctx, frame, corner, k) {
    const corners = ctx.frameCorners(frame);
    const anchorW = corners[(corner + 2) % 4];
    const map = point => ({
        x: anchorW.x + (point.x - anchorW.x) * k,
        y: anchorW.y + (point.y - anchorW.y) * k
    });
    const center = map({ x: frame.cx, y: frame.cy });
    return {
        anchorW,
        map,
        nextFrame: { cx: center.x, cy: center.y, width: frame.width * k, height: frame.height * k, angle: frame.angle || 0 }
    };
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
        window: {},
        activeObjectIndex: null,
        // Верхнеуровневые const в app.js (extractFunction забирает только
        // функции), поэтому значения берутся прямо из исходника: песочница
        // не должна разъезжаться с app.js при изменении констант.
        ANGLE_EQUAL_EPS: eval((appSource.match(/const ANGLE_EQUAL_EPS\s*=\s*([^;]+);/) || [null, 'NaN'])[1]),
        UNIT_CIRCLE_TWO_PI: eval((appSource.match(/const UNIT_CIRCLE_TWO_PI\s*=\s*([^;]+);/) || [null, 'NaN'])[1]),
        RESIZE_CURSOR_SVG: eval('(' + (appSource.match(/const RESIZE_CURSOR_SVG\s*=\s*([^;]+);/) || [null, '""'])[1] + ')'),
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
        textVisualBounds: () => null,
        textContentBounds: () => null,
        connectorSamplePoints: connector => connector.points || [],
        connectorCapSize: () => 14,
        connectorLabelLayout: () => null,
        connectorLabelContainsPoint: () => false,
        solidMeshRenderState: () => null,
        // Кривая по вузлам в групповых тестах не участвует: заглушки для objectBounds/objectHit.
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
    'applyGroupResize', 'applyGroupRotate',
    // Этап 1 ТЗ — чистые геометрические помощники (§7.1):
    'normalizeAngleRad', 'normalizeAngleDeg', 'shortestAngleDeltaRad',
    'objectLocalBounds', 'objectOrientedBounds', 'objectWorldBounds',
    'selectionFrame', 'solidMeshBounds',
    // Этап 2 — зависимости ресайза/поворота/отражения/хит-теста (настоящие):
    'objectCenter', 'toObjectSpace', 'objectPointToWorld', 'worldPointToObject',
    'isObjectOutlineClosed', 'getObjectOutline', 'objectOutlineMetrics', 'outlinePointAtT',
    'getObjectPointAtT', 'objectHit', 'pointInPolygon', 'distanceToSegment',
    'ensureShapeVertices', 'isFlippableObject', 'mirrorObjectGeometry',
    'unitCircleSettings', 'unitCircleGeometry', 'normalizeUnitCircleAngle',
    'connectorRawEndpointResolved', 'connectorResolveEndpoints', 'connectorAnchorWorldPoint',
    'connectorWaypointsWorld', 'connectorWorldToWaypoint',
    'findObjectById', 'rebuildObjectIndex', 'allObjectEntries', 'findSelectedObject',
    'resizeCursorUrl', 'transformHandleCursor'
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

/** Группа для ресайза: рамка {cx:50,cy:25,100×50}; первый прямоугольник заполняет её точно. */
function makeResizeGroup() {
    return [
        { id: 'shape-a', type: 'shape', shape: 'rectangle', points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] },
        { id: 'shape-b', type: 'shape', shape: 'rectangle', points: [{ x: 10, y: 10 }, { x: 40, y: 30 }] }
    ];
}

/** Все ли углы OBB объекта входят в ориентированную рамку (в системе рамки)? */
function frameContainsObject(ctx, frame, object) {
    const oriented = ctx.objectOrientedBounds(object);
    if (!oriented) return false;
    const center = { x: frame.cx, y: frame.cy };
    for (const corner of ctx.frameCorners(oriented)) {
        const local = rotateRef(corner, center, -(frame.angle || 0));
        if (Math.abs(local.x - center.x) > frame.width / 2 + 1e-6) return false;
        if (Math.abs(local.y - center.y) > frame.height / 2 + 1e-6) return false;
    }
    return true;
}

// ---------- 0. Чистые геометрические помощники (этап 1 ТЗ) ----------

console.log('Геометрические помощники (этап 1 ТЗ):');

test('normalizeAngleRad: нормализация в [0, 2π)', () => {
    const ctx = loadGroup();
    assert(near(ctx.normalizeAngleRad(0), 0), '0 → 0');
    assert(near(ctx.normalizeAngleRad(-Math.PI / 2), 3 * Math.PI / 2), '−π/2 → 3π/2');
    assert(near(ctx.normalizeAngleRad(2 * Math.PI + 0.3), 0.3), '2π + 0.3 → 0.3');
    assert(near(ctx.normalizeAngleRad(3 * Math.PI), Math.PI), '3π → π');
    assert(near(ctx.normalizeAngleRad(undefined), 0) && near(ctx.normalizeAngleRad(NaN), 0),
        'мусор на входе → 0');
});

test('normalizeAngleDeg: целые 0..359; 359.5 → 0, −1 → 359', () => {
    const ctx = loadGroup();
    assert(ctx.normalizeAngleDeg(359) === 359, '359 → 359');
    assert(ctx.normalizeAngleDeg(360) === 0, '360 → 0');
    assert(ctx.normalizeAngleDeg(359.5) === 0, '359.5 округляется до 360 → 0');
    assert(ctx.normalizeAngleDeg(359.4) === 359, '359.4 → 359');
    assert(ctx.normalizeAngleDeg(-1) === 359, '−1 → 359');
    assert(ctx.normalizeAngleDeg('45') === 45, 'строка «45» → 45');
    assert(ctx.normalizeAngleDeg(undefined) === 0 && ctx.normalizeAngleDeg(NaN) === 0,
        'мусор на входе → 0');
});

test('shortestAngleDeltaRad: кратчайшая знаковая разность в (−π, π]', () => {
    const ctx = loadGroup();
    const D = Math.PI / 180;
    assert(near(ctx.shortestAngleDeltaRad(0, 90 * D), 90 * D), '0 → 90° = +90°');
    assert(near(ctx.shortestAngleDeltaRad(90 * D, 0), -90 * D), '90° → 0 = −90°');
    // Круговая разница: 359° → 0° это +1°, а не −359°.
    assert(near(ctx.shortestAngleDeltaRad(359 * D, 0), 1 * D), '359° → 0° = +1°');
    assert(near(ctx.shortestAngleDeltaRad(0, 359 * D), -1 * D), '0° → 359° = −1°');
    // Ровно 180° — по часовой стрелке (+π), в обе стороны.
    assert(near(ctx.shortestAngleDeltaRad(0, 180 * D), Math.PI), '0 → 180° = +π');
    assert(near(ctx.shortestAngleDeltaRad(180 * D, 0), Math.PI), '180° → 0 = +π');
    // Результат всегда в (−π, π].
    for (let deg = 0; deg < 360; deg += 7) {
        const delta = ctx.shortestAngleDeltaRad(deg * D, (deg + 193) * D);
        assert(delta > -Math.PI - EPS && delta <= Math.PI + EPS,
            'диапазон (−π, π] нарушен для ' + deg + '°: ' + delta);
    }
});

test('допуск ANGLE_EQUAL_EPS = 0.5°: 359.8° и 0.1° — «равные» углы', () => {
    const ctx = loadGroup();
    const D = Math.PI / 180;
    const near1 = Math.abs(ctx.shortestAngleDeltaRad(359.8 * D, 0.1 * D));
    const near2 = Math.abs(ctx.shortestAngleDeltaRad(359.8 * D, 0.4 * D));
    assert(near1 <= 0.5 * D && near(near1, 0.3 * D, 1e-9), 'разность 0.3° в допуске: ' + near1 / D);
    assert(near2 > 0.5 * D, 'разность 0.6° вне допуска: ' + near2 / D);
});

test('objectLocalBounds: solid с solidMesh — границы по вершинам mesh, а не по точкам', () => {
    const ctx = loadGroup();
    const solid = {
        id: 'solid-1',
        type: 'solid',
        points: [{ x: 0, y: 0 }, { x: 50, y: 50 }], // устаревшие точки после solidify
        solidMesh: { vertices: [{ x: 10, y: 10 }, { x: 90, y: 70 }] }
    };
    const bounds = ctx.objectLocalBounds(solid);
    assert(bounds && near(bounds.x, 10) && near(bounds.y, 10)
        && near(bounds.width, 80) && near(bounds.height, 60),
        'ожидалось {10,10,80,60} по вершинам mesh: ' + JSON.stringify(bounds));
    const plain = ctx.objectLocalBounds({ id: 'solid-2', type: 'solid', points: [{ x: 0, y: 0 }, { x: 50, y: 50 }] });
    assert(plain && near(plain.x, 0) && near(plain.width, 50) && near(plain.height, 50),
        'без mesh — обычные границы по точкам: ' + JSON.stringify(plain));
    assert(ctx.objectLocalBounds(null) === null, 'null → null');
});

// ---------- 0b. Секция 0 продолжение ----------

test('objectOrientedBounds: локальные границы + rotation как angle', () => {
    const ctx = loadGroup();
    const shape = { id: 'shape-a', type: 'shape', shape: 'rectangle', points: [{ x: 0, y: 0 }, { x: 120, y: 70 }] };
    const oriented = ctx.objectOrientedBounds(shape);
    assert(oriented && near(oriented.cx, 60) && near(oriented.cy, 35)
        && near(oriented.width, 120) && near(oriented.height, 70) && near(oriented.angle, 0),
        'OBB без поворота: ' + JSON.stringify(oriented));
    shape.rotation = -Math.PI / 2;
    const rotated = ctx.objectOrientedBounds(shape);
    assert(rotated && near(rotated.angle, 3 * Math.PI / 2),
        'отрицательный угол нормализуется в [0, 2π): ' + (rotated && rotated.angle));
    assert(rotated && near(rotated.cx, 60) && near(rotated.cy, 35),
        'центр OBB — центр локальных границ: ' + JSON.stringify(rotated));
    assert(ctx.objectOrientedBounds(null) === null, 'null → null');
});

test('objectOrientedBounds: коннектор — angle 0, границы как connectorBounds', () => {
    const ctx = loadGroup();
    const connector = {
        id: 'conn-1',
        type: 'connector',
        route: 'straight',
        waypoints: [],
        points: [{ x: 0, y: 0 }, { x: 100, y: 50 }],
        from: { x: 0, y: 0 },
        to: { x: 100, y: 50 }
    };
    const oriented = ctx.objectOrientedBounds(connector);
    const cb = ctx.connectorBounds(connector);
    assert(oriented && cb, 'коннектор должен давать границы');
    assert(oriented.angle === 0, 'угол коннектора всегда 0: ' + oriented.angle);
    assert(near(oriented.cx, cb.x + cb.width / 2) && near(oriented.cy, cb.y + cb.height / 2)
        && near(oriented.width, cb.width) && near(oriented.height, cb.height),
        'OBB коннектора = connectorBounds (pad симметричен): ' + JSON.stringify({ oriented, cb }));
});

test('objectWorldBounds: мировой AABB повёрнутого прямоугольника', () => {
    const ctx = loadGroup();
    const shape = { id: 'shape-a', type: 'shape', shape: 'rectangle', points: [{ x: 0, y: 0 }, { x: 120, y: 70 }], rotation: Math.PI / 2 };
    const wb = ctx.objectWorldBounds(shape);
    // Центр (60,35); после поворота на 90° углы занимают x∈[25,95], y∈[−25,95].
    assert(wb && near(wb.x, 25) && near(wb.y, -25) && near(wb.width, 70) && near(wb.height, 120),
        'ожидалось {25,−25,70,120}: ' + JSON.stringify(wb));
    shape.rotation = 0;
    const axis = ctx.objectWorldBounds(shape);
    assert(axis && near(axis.x, 0) && near(axis.y, 0) && near(axis.width, 120) && near(axis.height, 70),
        'без поворота мировой AABB = локальные границы: ' + JSON.stringify(axis));
    assert(ctx.objectWorldBounds(null) === null, 'null → null');
});

test('objectsBounds: мировой AABB объединения с учётом поворота', () => {
    const ctx = loadGroup();
    const a = { id: 'shape-a', type: 'shape', shape: 'rectangle', points: [{ x: 0, y: 0 }, { x: 120, y: 70 }] };
    const b = { id: 'shape-b', type: 'shape', shape: 'rectangle', points: [{ x: 20, y: 10 }, { x: 100, y: 50 }], rotation: Math.PI / 2 };
    const bounds = ctx.objectsBounds([a, b]);
    // b в мире: {40, −10, 40, 80}; объединение с a {0, 0, 120, 70} → {0, −10, 120, 80}.
    assert(bounds && near(bounds.x, 0) && near(bounds.y, -10)
        && near(bounds.width, 120) && near(bounds.height, 80),
        'ожидалось {0,−10,120,80}: ' + JSON.stringify(bounds));
    assert(ctx.objectsBounds([]) === null, 'пустой список → null');
});

// ---------- 0c. selectionFrame ----------

test('selectionFrame: один объект — его OBB (центр, размеры, угол)', () => {
    const ctx = loadGroup();
    const shape = { id: 'shape-a', type: 'shape', shape: 'rectangle', points: [{ x: 0, y: 0 }, { x: 120, y: 70 }], rotation: 0.3 };
    ctx.state.layers = [{ id: 'layer-1', visible: true, objects: [shape] }];
    ctx.state.selectedIds = new Set(['shape-a']);
    const frame = ctx.selectionFrame();
    assert(frame && near(frame.cx, 60) && near(frame.cy, 35) && near(frame.width, 120)
        && near(frame.height, 70) && near(frame.angle, 0.3),
        'ожидался OBB shape-a: ' + JSON.stringify(frame));
});

test('selectionFrame: несколько объектов с равным углом — рамка на общий угол', () => {
    const ctx = loadGroup();
    const a = { id: 'shape-a', type: 'shape', shape: 'rectangle', points: [{ x: 0, y: 0 }, { x: 120, y: 70 }], rotation: 0.5 };
    const b = { id: 'shape-b', type: 'shape', shape: 'rectangle', points: [{ x: 20, y: 10 }, { x: 100, y: 50 }], rotation: 0.501 };
    ctx.state.layers = [{ id: 'layer-1', visible: true, objects: [a, b] }];
    ctx.state.selectedIds = new Set(['shape-a', 'shape-b']);
    const frame = ctx.selectionFrame();
    assert(frame, 'рамка не должна быть null');
    assert(near(frame.angle, 0.5), 'общий угол = опорный (первый не-коннектор): ' + frame.angle);
    assert(frameContainsObject(ctx, frame, a) && frameContainsObject(ctx, frame, b),
        'оба объекта должны входить в рамку: ' + JSON.stringify(frame));
});

test('selectionFrame: 359.8° и 0.1° — общий угол (круговая разница в пределах 0.5°)', () => {
    const ctx = loadGroup();
    const D = Math.PI / 180;
    const a = { id: 'shape-a', type: 'shape', shape: 'rectangle', points: [{ x: 0, y: 0 }, { x: 120, y: 70 }], rotation: 359.8 * D };
    const b = { id: 'shape-b', type: 'shape', shape: 'rectangle', points: [{ x: 20, y: 10 }, { x: 100, y: 50 }], rotation: 0.1 * D };
    ctx.state.layers = [{ id: 'layer-1', visible: true, objects: [a, b] }];
    ctx.state.selectedIds = new Set(['shape-a', 'shape-b']);
    const frame = ctx.selectionFrame();
    assert(frame && near(frame.angle, 359.8 * D),
        'общий угол 359.8° (опорный): ' + (frame && frame.angle));
});

test('selectionFrame: разные углы → осевая рамка angle 0, покрывает все OBB', () => {
    const ctx = loadGroup();
    const a = { id: 'shape-a', type: 'shape', shape: 'rectangle', points: [{ x: 0, y: 0 }, { x: 120, y: 70 }] };
    const b = { id: 'shape-b', type: 'shape', shape: 'rectangle', points: [{ x: 20, y: 10 }, { x: 100, y: 50 }], rotation: Math.PI / 2 };
    ctx.state.layers = [{ id: 'layer-1', visible: true, objects: [a, b] }];
    ctx.state.selectedIds = new Set(['shape-a', 'shape-b']);
    const frame = ctx.selectionFrame();
    // b в мире {40,−10,40,80}; объединение с a → рамка с центром (60,30), 120×80, angle 0.
    assert(frame && near(frame.angle, 0) && near(frame.cx, 60) && near(frame.cy, 30)
        && near(frame.width, 120) && near(frame.height, 80),
        'ожидалась осевая рамка (60,30,120,80): ' + JSON.stringify(frame));
    assert(frameContainsObject(ctx, frame, a) && frameContainsObject(ctx, frame, b),
        'оба объекта должны входить в рамку');
});

test('selectionFrame: locked-объект входит в рамку', () => {
    const ctx = loadGroup();
    const a = { id: 'shape-a', type: 'shape', shape: 'rectangle', points: [{ x: 0, y: 0 }, { x: 120, y: 70 }] };
    const c = { id: 'locked-1', type: 'shape', shape: 'rectangle', locked: true, points: [{ x: 130, y: 0 }, { x: 180, y: 50 }] };
    ctx.state.layers = [{ id: 'layer-1', visible: true, objects: [a, c] }];
    ctx.state.selectedIds = new Set(['shape-a', 'locked-1']);
    const frame = ctx.selectionFrame();
    // Объём x 0..180, y 0..70 → центр (90,35), размеры 180×70.
    assert(frame && near(frame.cx, 90) && near(frame.cy, 35)
        && near(frame.width, 180) && near(frame.height, 70) && near(frame.angle, 0),
        'locked должен входить в рамку: ' + JSON.stringify(frame));
});

test('selectionFrame: коннектор не ломает общий угол объекта', () => {
    const ctx = loadGroup();
    const shape = { id: 'shape-a', type: 'shape', shape: 'rectangle', points: [{ x: 0, y: 0 }, { x: 120, y: 70 }], rotation: Math.PI / 2 };
    const connector = {
        id: 'conn-1',
        type: 'connector',
        route: 'straight',
        waypoints: [],
        points: [{ x: 0, y: 0 }, { x: 50, y: 50 }],
        from: { x: 0, y: 0 },
        to: { x: 50, y: 50 }
    };
    ctx.state.layers = [{ id: 'layer-1', visible: true, objects: [connector, shape] }];
    ctx.state.selectedIds = new Set(['conn-1', 'shape-a']);
    const frame = ctx.selectionFrame();
    assert(frame && near(frame.angle, Math.PI / 2),
        'угол берётся у объекта; коннектор в проверке равенства не участвует: ' + (frame && frame.angle));
});

test('selectionFrame: пустое выделение и id без объекта → null', () => {
    const ctx = loadGroup();
    ctx.state.layers = [{ id: 'layer-1', visible: true, objects: [makeShapeA(), makeShapeB()] }];
    ctx.state.selectedIds = new Set();
    assert(ctx.selectionFrame() === null, 'пустое выделение → null');
    ctx.state.selectedIds = new Set(['ghost']);
    assert(ctx.selectionFrame() === null, 'id без объекта на доске → null');
});

// ---------- 0d. frameCorners ----------

test('frameCorners: осевая форма {x,y,width,height} — обратная совместимость', () => {
    const ctx = loadGroup();
    const corners = ctx.frameCorners({ x: 10, y: 20, width: 100, height: 50 });
    assert(corners.length === 4, 'ожидались четыре угла');
    assert(pointNear(corners[0], { x: 10, y: 20 }) && pointNear(corners[1], { x: 110, y: 20 })
        && pointNear(corners[2], { x: 110, y: 70 }) && pointNear(corners[3], { x: 10, y: 70 }),
        'углы осевой рамки: ' + JSON.stringify(corners));
    assert(ctx.frameCorners(null).length === 0, 'null → пустой список');
});

test('frameCorners: ориентированная форма — углы повёрнуты вокруг центра', () => {
    const ctx = loadGroup();
    const frame = { cx: 50, cy: 50, width: 100, height: 50, angle: Math.PI / 2 };
    const corners = ctx.frameCorners(frame);
    // Форма с центром: верх-лево выводится как (cx − w/2, cy − h/2) = (0,25).
    const base = [{ x: 0, y: 25 }, { x: 100, y: 25 }, { x: 100, y: 75 }, { x: 0, y: 75 }];
    const expected = base.map(corner => rotateRef(corner, { x: 50, y: 50 }, Math.PI / 2));
    for (let i = 0; i < 4; i++) {
        assert(pointNear(corners[i], expected[i]),
            'угол ' + i + ': ожидался ' + JSON.stringify(expected[i]) + ', получен ' + JSON.stringify(corners[i]));
    }
    // Форма с центром без угла — осевая.
    const axis = ctx.frameCorners({ cx: 50, cy: 50, width: 100, height: 50 });
    assert(pointNear(axis[0], { x: 0, y: 25 }) && pointNear(axis[2], { x: 100, y: 75 }),
        'форма с центром без угла: ' + JSON.stringify(axis));
});

// ---------- A. Рамка группового выделения ----------

console.log('\nРамка группового выделения:');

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
    // Рамка {cx:60,cy:35,120×70}, pad = 10/zoom: угловые ручки на 10 px наружу от углов.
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

test('все выделенные locked: ручек нет (ТЗ §3.5)', () => {
    const ctx = loadGroup();
    ctx.state.layers = [{
        id: 'layer-1',
        visible: true,
        objects: [
            { id: 'locked-a', type: 'shape', shape: 'rectangle', locked: true, points: [{ x: 0, y: 0 }, { x: 120, y: 70 }] },
            { id: 'locked-b', type: 'shape', shape: 'rectangle', locked: true, points: [{ x: 20, y: 10 }, { x: 100, y: 50 }] }
        ]
    }];
    ctx.state.selectedIds = new Set(['locked-a', 'locked-b']);
    assert(ctx.getGroupTransformHandle({ x: -10, y: -10 }) === null,
        'все locked — угловых ручек нет');
    assert(ctx.getGroupTransformHandle({ x: 60, y: -28 }) === null,
        'все locked — ручки поворота нет');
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
    // Рамка жеста — ориентированная форма {cx,cy,...} (новая модель рамки).
    ctx.state.dragMode = { kind: 'group-resize', frame: { cx: 505, cy: 505, width: 10, height: 10, angle: 0 }, viewFrame: null };
    const handle = ctx.getGroupTransformHandle({ x: 490, y: 490 });
    assert(handle && handle.kind === 'resize' && handle.corner === 0,
        'ручки должны считаться от рамки жеста: ' + JSON.stringify(handle));
    ctx.state.dragMode = {
        kind: 'group-rotate',
        frame: { cx: 60, cy: 35, width: 120, height: 70, angle: 0 },
        viewFrame: { cx: 220, cy: 220, width: 40, height: 40, angle: 0 }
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
    const frame = { cx: 50, cy: 25, width: 100, height: 50, angle: 0 };
    // Угол 0 (верх-лево) тянем в (−100,−50): якорь — противоположный угол (100,50).
    const next = ctx.applyGroupResize(objects, originals, frame, 0, { x: -100, y: -50 }, false);
    assert(next, 'должна возвращаться новая рамка');
    assert(orientedFrameNear(next, { cx: 0, cy: 0, width: 200, height: 100, angle: 0 }),
        'ожидалась рамка {cx:0,cy:0,200,100}, получено ' + JSON.stringify(next));
    // Якорь (противоположный угол рамки) остаётся на месте.
    const anchorAfter = ctx.frameCorners(next)[2];
    assert(pointNear(anchorAfter, { x: 100, y: 50 }),
        'якорный угол (100,50) должен остаться на месте: ' + JSON.stringify(anchorAfter));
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
    const frame = { cx: 50, cy: 25, width: 100, height: 50, angle: 0 };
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
    const frame = { cx: 50, cy: 25, width: 100, height: 50, angle: 0 };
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
    const frame = { cx: 50, cy: 25, width: 100, height: 50, angle: 0 };
    const target = { x: -100, y: -50 };
    const firstFrame = ctx.applyGroupResize(objects, originals, frame, 0, target, false);
    const firstShape = clone(shape.points);
    const firstText = { size: text.size, x: text.x, y: text.y, width: text.width };
    const secondFrame = ctx.applyGroupResize(objects, originals, frame, 0, target, false);
    assert(orientedFrameNear(secondFrame, firstFrame),
        'рамка не должна меняться при повторе: ' + JSON.stringify(secondFrame));
    assert(pointNear(shape.points[0], firstShape[0]) && pointNear(shape.points[1], firstShape[1]),
        'точки фигуры не должны накапливаться: ' + JSON.stringify(shape.points));
    assert(text.size === firstText.size && text.size === 40,
        'кегль не должен накапливаться: ' + text.size);
    assert(near(text.x, firstText.x) && near(text.y, firstText.y) && near(text.width, firstText.width),
        'рамка текста не должна накапливаться');
});

// ---------- C2. Групповой ресайз продолжение ----------

test('тяга угла 0 в (−20,−20): точная рамка {−20,−20,120,70} (×1.2/×1.4, не «вдвое»)', () => {
    const ctx = loadGroup();
    const objects = makeResizeGroup();
    const originals = clone(objects);
    const frame = { cx: 50, cy: 25, width: 100, height: 50, angle: 0 };
    const next = ctx.applyGroupResize(objects, originals, frame, 0, { x: -20, y: -20 }, false);
    assert(next, 'должна возвращаться новая рамка');
    // dx = −120, dy = −70 относительно якоря (100,50): width ×1.2 = 120, height ×1.4 = 70.
    assert(orientedFrameNear(next, { cx: 40, cy: 15, width: 120, height: 70, angle: 0 }),
        'ожидалась рамка {cx:40,cy:15,120,70}, получено ' + JSON.stringify(next));
    const anchorAfter = ctx.frameCorners(next)[2];
    assert(pointNear(anchorAfter, { x: 100, y: 50 }),
        'якорный угол должен остаться на месте');
});

test('lockAspect: пропорции рамки сохраняются', () => {
    const ctx = loadGroup();
    const objects = makeResizeGroup();
    const originals = clone(objects);
    const frame = { cx: 50, cy: 25, width: 100, height: 50, angle: 0 }; // аспект 2
    // Тяга в (−100,−10): dx=−200, dy=−60 — непропорционально; lockAspect должен
    // выровнять dy под аспект рамки (dy = −100), масштаб станет ×2/×2.
    const next = ctx.applyGroupResize(objects, originals, frame, 0, { x: -100, y: -10 }, true);
    assert(next, 'должна возвращаться новая рамка');
    assert(orientedFrameNear(next, { cx: 0, cy: 0, width: 200, height: 100, angle: 0 }),
        'ожидалась рамка {cx:0,cy:0,200,100}, получено ' + JSON.stringify(next));
    assert(near(next.width / next.height, 2),
        'пропорции рамки должны сохраниться: ' + JSON.stringify(next));
});

test('пустой вход: null', () => {
    const ctx = loadGroup();
    const frame = { cx: 5, cy: 5, width: 10, height: 10, angle: 0 };
    assert(ctx.applyGroupResize([], [], frame, 0, { x: 0, y: 0 }, false) === null,
        'пустые списки должны давать null');
    assert(ctx.applyGroupResize(null, null, null, 0, { x: 0, y: 0 }, false) === null,
        'null-вход должен давать null');
});

// ---------- C3. forceUniform ----------

test('разные углы объектов: примусово пропорційний масштаб (ТЗ §3.4.2)', () => {
    const ctx = loadGroup();
    const a = { id: 'shape-a', type: 'shape', shape: 'rectangle', points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] };
    const b = { id: 'shape-b', type: 'shape', shape: 'rectangle', rotation: Math.PI / 2, points: [{ x: 10, y: 10 }, { x: 40, y: 30 }] };
    const objects = [a, b];
    const originals = clone(objects);
    const frame = { cx: 50, cy: 25, width: 100, height: 50, angle: 0 };
    // Тяга (−100,−20): dx=−200, dy=−70 — непропорционально; forceUniform должен
    // заморозить dy под аспект (−100) и масштабировать uniformly ×2/×2.
    const next = ctx.applyGroupResize(objects, originals, frame, 0, { x: -100, y: -20 }, false);
    assert(orientedFrameNear(next, { cx: 0, cy: 0, width: 200, height: 100, angle: 0 }),
        'ожидалась пропорциональная рамка {cx:0,cy:0,200,100}, получено ' + JSON.stringify(next));
});

test('равные углы (0 и 0.001 рад): точный режим — высота растёт independently', () => {
    const ctx = loadGroup();
    const a = { id: 'shape-a', type: 'shape', shape: 'rectangle', points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] };
    const b = { id: 'shape-b', type: 'shape', shape: 'rectangle', rotation: 0.001, points: [{ x: 10, y: 10 }, { x: 40, y: 30 }] };
    const objects = [a, b];
    const originals = clone(objects);
    const frame = { cx: 50, cy: 25, width: 100, height: 50, angle: 0 };
    // Разница 0.001 рад ≈ 0.057° ≤ 0.5° — forceUniform НЕ включается:
    // тяга (−20,−20) даёт ×1.2 по ширине и ×1.4 по высоте.
    const next = ctx.applyGroupResize(objects, originals, frame, 0, { x: -20, y: -20 }, false);
    assert(orientedFrameNear(next, { cx: 40, cy: 15, width: 120, height: 70, angle: 0 }),
        'ожидалась точная рамка {cx:40,cy:15,120,70}, получено ' + JSON.stringify(next));
});

test('один вращаемый объект + коннектор: forceUniform не включается', () => {
    const ctx = loadGroup();
    const shape = { id: 'shape-a', type: 'shape', shape: 'rectangle', points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] };
    const connector = {
        id: 'conn-1',
        type: 'connector',
        route: 'straight',
        waypoints: [],
        from: { x: 10, y: 10 },
        to: { x: 40, y: 30 }
    };
    const objects = [shape, connector];
    const originals = clone(objects);
    const frame = { cx: 50, cy: 25, width: 100, height: 50, angle: 0 };
    // Коннектор не участвует в проверке углов; rotatables.length < 2 → точный режим.
    const next = ctx.applyGroupResize(objects, originals, frame, 0, { x: -20, y: -20 }, false);
    assert(orientedFrameNear(next, { cx: 40, cy: 15, width: 120, height: 70, angle: 0 }),
        'ожидалась точная рамка {cx:40,cy:15,120,70}, получено ' + JSON.stringify(next));
});

test('locked с другим углом: forceUniform включается, locked не трансформируется', () => {
    const ctx = loadGroup();
    const locked = { id: 'locked-1', type: 'shape', shape: 'rectangle', locked: true, rotation: Math.PI / 2, points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] };
    const free = { id: 'shape-a', type: 'shape', shape: 'rectangle', points: [{ x: 10, y: 10 }, { x: 40, y: 30 }] };
    const objects = [locked, free];
    const originals = clone(objects);
    const frame = { cx: 50, cy: 25, width: 100, height: 50, angle: 0 };
    const next = ctx.applyGroupResize(objects, originals, frame, 0, { x: -100, y: -20 }, false);
    assert(orientedFrameNear(next, { cx: 0, cy: 0, width: 200, height: 100, angle: 0 }),
        'ожидалась пропорциональная рамка, получено ' + JSON.stringify(next));
    assert(pointNear(locked.points[0], { x: 0, y: 0 }) && pointNear(locked.points[1], { x: 100, y: 50 }),
        'locked не должен двигаться: ' + JSON.stringify(locked.points));
    assert(near(locked.rotation, Math.PI / 2), 'rotation locked не должен меняться: ' + locked.rotation);
    assert(pointNear(free.points[0], { x: -80, y: -30 }) && pointNear(free.points[1], { x: -20, y: 10 }),
        'свободный объект масштабируется: ' + JSON.stringify(free.points));
});

// ---------- C4. Повёрнутая рамка ----------

test('рамка з кутом π/2: масштабування відбувається у локальних осях рамки', () => {
    const ctx = loadGroup();
    const a = { id: 'shape-a', type: 'shape', shape: 'rectangle', rotation: Math.PI / 2, points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] };
    const b = { id: 'shape-b', type: 'shape', shape: 'rectangle', rotation: Math.PI / 2, points: [{ x: 20, y: 10 }, { x: 80, y: 40 }] };
    ctx.state.layers = [{ id: 'layer-1', visible: true, objects: [a, b] }];
    ctx.state.selectedIds = new Set(['shape-a', 'shape-b']);
    const frame = ctx.selectionFrame();
    assert(orientedFrameNear(frame, { cx: 50, cy: 25, width: 100, height: 50, angle: Math.PI / 2 }),
        'рамка на спільний кут π/2: ' + JSON.stringify(frame));
    const objects = [a, b];
    const originals = clone(objects);
    // Тяга кута 0 в (125,−125) — подівоження відносно якорного кута рамки.
    const next = ctx.applyGroupResize(objects, originals, frame, 0, { x: 125, y: -125 }, false);
    assert(orientedFrameNear(next, { cx: 75, cy: -25, width: 200, height: 100, angle: Math.PI / 2 }),
        'ожидалась рамка {cx:75,cy:−25,200,100,π/2}, получено ' + JSON.stringify(next));
    assert(pointNear(a.points[0], { x: -25, y: -75 }) && pointNear(a.points[1], { x: 175, y: 25 }),
        'точки shape-a: ' + JSON.stringify(a.points));
    assert(pointNear(b.points[0], { x: 15, y: -55 }) && pointNear(b.points[1], { x: 135, y: 5 }),
        'точки shape-b: ' + JSON.stringify(b.points));
    assert(frameContainsObject(ctx, next, a) && frameContainsObject(ctx, next, b),
        'трансформовані об\'єкти повинні точно заповнювати рамку');
});

test('рамка під кутом 45°/270°: гомолетичне масштабування навколо світового якоря', () => {
    for (const angle of [Math.PI / 4, 3 * Math.PI / 2]) {
        const ctx = loadGroup();
        const a = { id: 'shape-a', type: 'shape', shape: 'rectangle', rotation: angle, points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] };
        const b = { id: 'shape-b', type: 'shape', shape: 'rectangle', rotation: angle, points: [{ x: 20, y: 10 }, { x: 80, y: 40 }] };
        const objects = [a, b];
        const originals = clone(objects);
        const frame = { cx: 50, cy: 25, width: 100, height: 50, angle };
        const k = 2;
        const target = homotheticTarget(frame, 0, k);
        const expectation = homotheticExpectation(ctx, frame, 0, k);
        const next = ctx.applyGroupResize(objects, originals, frame, 0, target, false);
        const deg = Math.round(angle * 180 / Math.PI);
        assert(orientedFrameNear(next, expectation.nextFrame),
            deg + '°: ожидалась рамка ' + JSON.stringify(expectation.nextFrame) + ', получено ' + JSON.stringify(next));
        for (let index = 0; index < objects.length; index++) {
            const object = objects[index];
            for (let pointIndex = 0; pointIndex < object.points.length; pointIndex++) {
                const expectedPoint = expectation.map(originals[index].points[pointIndex]);
                assert(pointNear(object.points[pointIndex], expectedPoint),
                    deg + '°: точка ' + pointIndex + ' об\'єкта ' + object.id +
                    ': ожидалась ' + JSON.stringify(expectedPoint) + ', получена ' + JSON.stringify(object.points[pointIndex]));
            }
        }
    }
});

// ---------- C5. Спеціальні типи ----------

test('текст: кегль обрізається знизу (6): 8 при масштабі ×0.5 → 6', () => {
    const ctx = loadGroup();
    const shape = { id: 'shape-a', type: 'shape', shape: 'rectangle', points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] };
    const text = { id: 'text-1', type: 'text', text: 'Hi', x: 0, y: 0, width: 100, height: 50, size: 8 };
    const objects = [shape, text];
    const originals = clone(objects);
    const frame = { cx: 50, cy: 25, width: 100, height: 50, angle: 0 };
    // Кут 2 тягнемо в (50,25): масштаб ×0.5 відносно якоря (0,0).
    ctx.applyGroupResize(objects, originals, frame, 2, { x: 50, y: 25 }, false);
    assert(text.size === 6, 'ожидался размер 6 (обрезка с 4), получено ' + text.size);
    assert(near(text.width, 50) && near(text.height, 25),
        'рамка текста: ' + JSON.stringify({ width: text.width, height: text.height }));
    assert(near(text.x, 0) && near(text.y, 0),
        'рамка текста должна остаться на (0,0): ' + JSON.stringify({ x: text.x, y: text.y }));
});

test('текст: кегль обрізається зверху (480): 60 при масштабі ×11 → 480', () => {
    const ctx = loadGroup();
    const shape = { id: 'shape-a', type: 'shape', shape: 'rectangle', points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] };
    const text = { id: 'text-1', type: 'text', text: 'Hi', x: 0, y: 0, width: 100, height: 50, size: 60 };
    const objects = [shape, text];
    const originals = clone(objects);
    const frame = { cx: 50, cy: 25, width: 100, height: 50, angle: 0 };
    // Кут 0 тягнемо в (−1000,−500): масштаб ×11 → 60×11 = 660 → обрезка 480.
    ctx.applyGroupResize(objects, originals, frame, 0, { x: -1000, y: -500 }, false);
    assert(text.size === 480, 'ожидался размер 480 (обрезка с 660), получено ' + text.size);
});

test('текст з autoWidth: висота залишається нульовою після ресайзу (ТЗ 201)', () => {
    const fitCalls = [];
    const ctx = loadGroup({
        textAutoWidth: () => true,
        fitTextObjectToContent: object => fitCalls.push(object.id)
    });
    const shape = { id: 'shape-a', type: 'shape', shape: 'rectangle', points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] };
    const text = { id: 'text-1', type: 'text', text: 'Hi', x: 0, y: 0, width: 100, height: 50, size: 20 };
    const objects = [shape, text];
    const originals = clone(objects);
    const frame = { cx: 50, cy: 25, width: 100, height: 50, angle: 0 };
    ctx.applyGroupResize(objects, originals, frame, 0, { x: -100, y: -50 }, false);
    assert(text.height === 0, 'авто-висота має залишитись нульовою, получено ' + text.height);
    assert(fitCalls.includes('text-1'), 'fitTextObjectToContent має бути викликаний');
    assert(text.size === 40, 'кегль має масштабуватись: ' + text.size);
});

// ---------- C5b. Спеціальні типи продовження ----------

test('граф unit-circle: одиниця масштабу перераховується під новий розмір', () => {
    const ctx = loadGroup();
    const graph = { id: 'graph-1', type: 'graph', mode: 'unit-circle', x: 0, y: 0, width: 200, height: 200 };
    const objects = [graph];
    const originals = clone(objects);
    const frame = { cx: 100, cy: 100, width: 200, height: 200, angle: 0 };
    const next = ctx.applyGroupResize(objects, originals, frame, 0, { x: -100, y: -100 }, false);
    assert(orientedFrameNear(next, { cx: 50, cy: 50, width: 300, height: 300, angle: 0 }),
        'ожидалась рамка {cx:50,cy:50,300,300}, получено ' + JSON.stringify(next));
    assert(near(graph.width, 300) && near(graph.height, 300),
        'розмір графіка: ' + JSON.stringify({ width: graph.width, height: graph.height }));
    assert(near(graph.x, -100) && near(graph.y, -100),
        'позиція графіка: ' + JSON.stringify({ x: graph.x, y: graph.y }));
    // Радіус = max(12, 300/2 − 86) = 64 (у песочниці UnitCircleLayout відсутній).
    assert(graph.unit === 64, 'ожидалась одиниця 64, получено ' + graph.unit);
});

test('граф не unit-circle: unit не змінюється', () => {
    const ctx = loadGroup();
    const graph = { id: 'graph-1', type: 'graph', mode: 'cartesian', x: 0, y: 0, width: 200, height: 200, unit: 42 };
    const objects = [graph];
    const originals = clone(objects);
    const frame = { cx: 100, cy: 100, width: 200, height: 200, angle: 0 };
    ctx.applyGroupResize(objects, originals, frame, 0, { x: -100, y: -100 }, false);
    assert(graph.unit === 42, 'unit не має змінюватись: ' + graph.unit);
    assert(near(graph.width, 300) && near(graph.height, 300), 'розмір має масштабуватись');
});

test('solid з mesh: вершини та крива масштабуються, points синхронізуються', () => {
    const ctx = loadGroup();
    const solid = {
        id: 'solid-1',
        type: 'solid',
        points: [{ x: 10, y: 10 }, { x: 90, y: 70 }],
        solidMesh: {
            vertices: [{ x: 10, y: 10 }, { x: 90, y: 70 }],
            curves: [{ cx: 50, cy: 40, rx: 20, ry: 10 }]
        }
    };
    const objects = [solid];
    const originals = clone(objects);
    const frame = { cx: 50, cy: 40, width: 80, height: 60, angle: 0 };
    // Тяга кута 0 у (−50,−30): sx = 140/80 = 1.75, sy = 100/60 = 5/3.
    const next = ctx.applyGroupResize(objects, originals, frame, 0, { x: -50, y: -30 }, false);
    assert(orientedFrameNear(next, { cx: 20, cy: 20, width: 140, height: 100, angle: 0 }),
        'ожидалась рамка {cx:20,cy:20,140,100}, получено ' + JSON.stringify(next));
    const mesh = solid.solidMesh;
    assert(pointNear(mesh.vertices[0], { x: -50, y: -30 }),
        'вершина 1: ' + JSON.stringify(mesh.vertices[0]));
    assert(pointNear(mesh.vertices[1], { x: 90, y: 70 }),
        'вершина 2 (якірна) має залишитись на місці: ' + JSON.stringify(mesh.vertices[1]));
    assert(near(mesh.curves[0].cx, 20) && near(mesh.curves[0].cy, 20),
        'центр кривої: ' + JSON.stringify(mesh.curves[0]));
    assert(near(mesh.curves[0].rx, 35) && near(mesh.curves[0].ry, 50 / 3),
        'радіуси кривої: ' + JSON.stringify(mesh.curves[0]));
    assert(mesh.dirty === true, 'mesh.dirty має бути встановлений');
    assert(solid.points.length === 2
        && pointNear(solid.points[0], { x: -50, y: -30 })
        && pointNear(solid.points[1], { x: 90, y: 70 }),
        'points мають синхронізуватись з межами mesh: ' + JSON.stringify(solid.points));
});

test('емодзі: квадрат за більшою віссю масштабу', () => {
    const ctx = loadGroup();
    const emoji = { id: 'emoji-1', type: 'emoji', x: 0, y: 0, width: 40, height: 40 };
    const objects = [emoji];
    const originals = clone(objects);
    const frame = { cx: 50, cy: 25, width: 100, height: 50, angle: 0 };
    // Тяга (−100,−20): sx = 2, sy = 1.4 → сторона = 40·max(2,1.4) = 80.
    const next = ctx.applyGroupResize(objects, originals, frame, 0, { x: -100, y: -20 }, false);
    assert(emoji.width === 80 && emoji.height === 80,
        'сторона має бути 80: ' + JSON.stringify({ width: emoji.width, height: emoji.height }));
    assert(near(emoji.x, -100) && near(emoji.y, -32),
        'позиція: ' + JSON.stringify({ x: emoji.x, y: emoji.y }));
    assert(orientedFrameNear(next, { cx: 0, cy: 15, width: 200, height: 70, angle: 0 }),
        'рамка: ' + JSON.stringify(next));
});

// ---------- C6. Конектори ----------

test('конектор: точний перерахунок waypoints відносно нових кінців', () => {
    const ctx = loadGroup();
    const host = { id: 'host-1', type: 'shape', shape: 'rectangle', points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] };
    const connector = {
        id: 'conn-1',
        type: 'connector',
        route: 'straight',
        waypoints: [{ u: 0, v: 20 }],
        from: { objectId: 'host-1', t: 0.5 },
        to: { x: 200, y: 100 }
    };
    ctx.state.layers = [{ id: 'layer-1', visible: true, objects: [host, connector] }];
    const objects = [host, connector];
    const originals = clone(objects);
    const frame = { cx: 50, cy: 25, width: 100, height: 50, angle: 0 };
    ctx.applyGroupResize(objects, originals, frame, 0, { x: -100, y: -50 }, false);
    // Прив'язаний кінець не перезаписується (слідує за хостом; t = 0.5 на
    // контурі прямокутника {0,0}–{100,50} — це кут (100,50), він і є якорем).
    assert(connector.from.objectId === 'host-1' && connector.from.t === 0.5,
        'прив\'язаний кінець не має перезаписуватись: ' + JSON.stringify(connector.from));
    assert(pointNear(connector.to, { x: 300, y: 150 }),
        'вільний кінець: ' + JSON.stringify(connector.to));
    const waypoint = connector.waypoints[0];
    assert(near(waypoint.u, 0) && near(waypoint.v, 40),
        'waypoint має бути точно перерахований від нових кінців: ' + JSON.stringify(waypoint));
    // Хост сам масштабуються.
    assert(pointNear(host.points[0], { x: -100, y: -50 }) && pointNear(host.points[1], { x: 100, y: 50 }),
        'хост: ' + JSON.stringify(host.points));
});

test('конектор при forceUniform: u/v масштабуються на s', () => {
    const ctx = loadGroup();
    const a = { id: 'shape-a', type: 'shape', shape: 'rectangle', points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] };
    const b = { id: 'shape-b', type: 'shape', shape: 'rectangle', rotation: Math.PI / 2, points: [{ x: 10, y: 10 }, { x: 40, y: 30 }] };
    const connector = {
        id: 'conn-1',
        type: 'connector',
        route: 'straight',
        waypoints: [{ u: 10, v: 20 }],
        from: { x: 0, y: 0 },
        to: { x: 100, y: 50 }
    };
    const objects = [a, b, connector];
    const originals = clone(objects);
    const frame = { cx: 50, cy: 25, width: 100, height: 50, angle: 0 };
    // Різні кути → forceUniform: тяга (−100,−20) → dy заморожується → s = 2.
    const next = ctx.applyGroupResize(objects, originals, frame, 0, { x: -100, y: -20 }, false);
    assert(orientedFrameNear(next, { cx: 0, cy: 0, width: 200, height: 100, angle: 0 }),
        'рамка: ' + JSON.stringify(next));
    const waypoint = connector.waypoints[0];
    assert(near(waypoint.u, 20) && near(waypoint.v, 40),
        'u/v мають масштабуватись на s = 2: ' + JSON.stringify(waypoint));
});

test('конектор з обидвома кінцями на зовнішніх хостах: no-op', () => {
    const ctx = loadGroup();
    const connector = {
        id: 'conn-1',
        type: 'connector',
        route: 'straight',
        waypoints: [{ u: 5, v: 5 }],
        from: { objectId: 'host-a', t: 0.25 },
        to: { objectId: 'host-b', t: 0.75 }
    };
    const objects = [connector];
    const originals = clone(objects);
    const frame = { cx: 50, cy: 25, width: 100, height: 50, angle: 0 };
    ctx.applyGroupResize(objects, originals, frame, 0, { x: -100, y: -50 }, false);
    // Обидва хости — зовнішні (не в групі): конектор не рухається.
    assert(connector.waypoints.length === 1 && connector.waypoints[0].u === 5 && connector.waypoints[0].v === 5,
        'waypoints не мають змінюватись: ' + JSON.stringify(connector.waypoints));
    assert(connector.from.objectId === 'host-a' && connector.to.objectId === 'host-b',
        'кінці не мають змінюватись');
});

// ---------- D. Групповой поворот ----------

console.log('\nГрупповой поворот:');

test('поворот на 90°: центр об\'єкта рухається по орбіті, геометрія зсувається', () => {
    const ctx = loadGroup();
    const shape = { id: 'shape-a', type: 'shape', shape: 'rectangle', points: [{ x: 0, y: 0 }, { x: 200, y: 100 }] };
    const originals = clone([shape]);
    const center = { x: 0, y: 0 };
    const angle = Math.PI / 2;
    const centerBefore = ctx.objectCenter(shape);
    assert(pointNear(centerBefore, { x: 100, y: 50 }), 'центр до повороту: ' + JSON.stringify(centerBefore));
    ctx.applyGroupRotate([shape], originals, center, angle);
    // Центр (100,50) по орбіті в (−50,100): t = (−150,50); точки зсуваються на t.
    assert(pointNear(shape.points[0], { x: -150, y: 50 }),
        'точка 1: ' + JSON.stringify(shape.points[0]));
    assert(pointNear(shape.points[1], { x: 50, y: 150 }),
        'точка 2: ' + JSON.stringify(shape.points[1]));
    const centerAfter = ctx.objectCenter(shape);
    assert(pointNear(centerAfter, { x: -50, y: 100 }), 'центр після повороту: ' + JSON.stringify(centerAfter));
    // Довжина вектора центра до центра повороту зберігається (орбіта).
    assert(near(Math.hypot(centerBefore.x, centerBefore.y), Math.hypot(centerAfter.x, centerAfter.y)),
        'орбіта: |c| має зберігатись');
    // Координати действительно изменились.
    assert(!pointNear(shape.points[0], { x: 0, y: 0 }) && !pointNear(shape.points[1], { x: 200, y: 100 }),
        'координати должны измениться');
});

test('object.rotation доповнюється на кут повороту (нормалізація в [0, 2π))', () => {
    const ctx = loadGroup();
    const shape = { id: 'shape-a', type: 'shape', shape: 'rectangle', rotation: 0.5, points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] };
    const text = { id: 'text-1', type: 'text', text: 'Hi', x: 100, y: 0, width: 100, height: 50, size: 20, rotation: 0.3 };
    const wrap = { id: 'wrap-1', type: 'shape', shape: 'rectangle', rotation: 3 * Math.PI / 2, points: [{ x: 0, y: 0 }, { x: 50, y: 50 }] };
    const objects = [shape, text, wrap];
    const originals = clone(objects);
    ctx.applyGroupRotate(objects, originals, { x: 0, y: 0 }, Math.PI / 2);
    assert(near(shape.rotation, 0.5 + Math.PI / 2), 'rotation фігури: ' + shape.rotation);
    assert(near(text.rotation, 0.3 + Math.PI / 2), 'rotation тексту: ' + text.rotation);
    // 3π/2 + π/2 = 2π → нормалізація в 0.
    assert(near(wrap.rotation, 0), 'нормалізація 2π → 0: ' + wrap.rotation);
});

test('locked-объект не трогается при повороте', () => {
    const ctx = loadGroup();
    const locked = { id: 'locked-1', type: 'shape', shape: 'rectangle', locked: true, points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] };
    const free = { id: 'shape-a', type: 'shape', shape: 'rectangle', points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] };
    const objects = [locked, free];
    const originals = clone(objects);
    ctx.applyGroupRotate(objects, originals, { x: 0, y: 0 }, Math.PI / 2);
    assert(pointNear(locked.points[0], { x: 0, y: 0 }) && pointNear(locked.points[1], { x: 100, y: 50 }),
        'locked-объект не должен двигаться: ' + JSON.stringify(locked.points));
    assert(!locked.rotation, 'rotation locked не має встановлюватись: ' + locked.rotation);
    // Центр (50,25) по орбіті в (−25,50): t = (−75,25).
    assert(pointNear(free.points[0], { x: -75, y: 25 }) && pointNear(free.points[1], { x: 25, y: 75 }),
        'свободный объект должен сдвинуться по орбіті: ' + JSON.stringify(free.points));
});

test('объект-коробка (текст): центр по орбіті, x/y пересчитаны, width/height сохранены', () => {
    const ctx = loadGroup();
    const text = { id: 'text-1', type: 'text', text: 'Hi', x: 100, y: 0, width: 100, height: 50, size: 20, rotation: 0 };
    const originals = clone([text]);
    const distanceBefore = Math.hypot(150, 25); // центр коробки (150,25) до центра повороту (0,0)
    ctx.applyGroupRotate([text], originals, { x: 0, y: 0 }, Math.PI / 2);
    // Центр коробки (150,25) по орбіті в (−25,150): t = (−175,125).
    assert(near(text.x, -75) && near(text.y, 125),
        'ожидался угол коробки (−75,125): ' + JSON.stringify({ x: text.x, y: text.y }));
    assert(text.width === 100 && text.height === 50,
        'width/height должны сохраниться: ' + JSON.stringify({ width: text.width, height: text.height }));
    assert(near(text.rotation, Math.PI / 2), 'rotation тексту має встановлюватись: ' + text.rotation);
    const centerAfter = { x: text.x + text.width / 2, y: text.y + text.height / 2 };
    assert(near(Math.hypot(centerAfter.x, centerAfter.y), distanceBefore),
        'відстань центра повороту до центра коробки має зберегтись');
});

test('жест повороту: повторні виклики з накопиченим кутом — коробка на орбіті, а не сума зсувів', () => {
    // Регресія «текст улетает при зміні кута»: під час перетягування ручки
    // pointerMove викликає applyGroupRotate неодноразово з накопиченим кутом
    // від originals. Позиція коробки має бути абсолютною (original + t), а не
    // накопичуватись «+=» — інакше кожен кадр додавав зсув до вже зсуненого.
    const ctx = loadGroup();
    const text = { id: 'text-1', type: 'text', text: 'Hi', x: 100, y: 0, width: 100, height: 50, size: 20, rotation: 0 };
    const shape = { id: 'shape-a', type: 'shape', shape: 'rectangle', points: [{ x: 0, y: 0 }, { x: 200, y: 100 }] };
    const objects = [text, shape];
    const originals = clone(objects);
    const center = { x: 0, y: 0 };
    // Жест: π/6 → π/3 → π/2 (кожен виклик — кут ВІД originals, як pointermove).
    ctx.applyGroupRotate(objects, originals, center, Math.PI / 6);
    ctx.applyGroupRotate(objects, originals, center, Math.PI / 3);
    ctx.applyGroupRotate(objects, originals, center, Math.PI / 2);
    // Еталон — один виклик на підсумковий кут π/2 (той самий розрахунок).
    const ref = loadGroup();
    const refText = { id: 'text-1', type: 'text', text: 'Hi', x: 100, y: 0, width: 100, height: 50, size: 20, rotation: 0 };
    const refShape = { id: 'shape-a', type: 'shape', shape: 'rectangle', points: [{ x: 0, y: 0 }, { x: 200, y: 100 }] };
    ref.applyGroupRotate([refText, refShape], clone([refText, refShape]), center, Math.PI / 2);
    assert(near(text.x, refText.x) && near(text.y, refText.y),
        'позиція тексту = орбіта від originals, а не сума зсувів: ' +
        JSON.stringify({ got: { x: text.x, y: text.y }, expected: { x: refText.x, y: refText.y } }));
    assert(near(text.rotation, Math.PI / 2) && near(refText.rotation, Math.PI / 2),
        'rotation — абсолютний від originals');
    assert(text.width === 100 && text.height === 50, 'width/height зберігаються');
    assert(pointNear(shape.points[0], refShape.points[0]) && pointNear(shape.points[1], refShape.points[1]),
        'точки фігури збігаються з одиночним викликом');
});

test('конектор: вільні кінці слідкують орбіті, прив\'язаний і waypoints — ні, rotation НЕ ставиться', () => {
    const ctx = loadGroup();
    const connector = {
        id: 'conn-1',
        type: 'connector',
        route: 'straight',
        waypoints: [{ u: 5, v: 5 }],
        from: { x: 100, y: 0 },
        to: { x: 0, y: 100, objectId: 'shape-a' }
    };
    const originals = clone([connector]);
    ctx.applyGroupRotate([connector], originals, { x: 0, y: 0 }, Math.PI / 2);
    assert(pointNear(connector.from, { x: 0, y: 100 }),
        'вільний кінець має повернутись: ' + JSON.stringify(connector.from));
    assert(connector.to.objectId === 'shape-a' && connector.to.x === 0 && connector.to.y === 100,
        'прив\'язаний кінець не має мінятись: ' + JSON.stringify(connector.to));
    assert(connector.waypoints.length === 1 && connector.waypoints[0].u === 5 && connector.waypoints[0].v === 5,
        'waypoints не мають мінятись: ' + JSON.stringify(connector.waypoints));
    // Конекторна гілка повертається РАЗОМ — rotation конектору не встановлюється.
    assert(connector.rotation === undefined, 'rotation конектору не має ставитись: ' + connector.rotation);
});

test('angle = 0: ранній вихід — нічого не змінюється', () => {
    const ctx = loadGroup();
    const shape = { id: 'shape-a', type: 'shape', shape: 'rectangle', rotation: 0.5, points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] };
    const objects = [shape];
    const originals = clone(objects);
    const result = ctx.applyGroupRotate(objects, originals, { x: 0, y: 0 }, 0);
    assert(result === undefined, 'ожидалось undefined');
    assert(pointNear(shape.points[0], { x: 0, y: 0 }) && pointNear(shape.points[1], { x: 100, y: 50 }),
        'точки не мають рухатись: ' + JSON.stringify(shape.points));
    assert(shape.rotation === 0.5, 'rotation не має змінюватись: ' + shape.rotation);
});

test('applyGroupRotate возвращает undefined', () => {
    const ctx = loadGroup();
    const shape = { id: 'shape-a', type: 'shape', shape: 'rectangle', points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] };
    const result = ctx.applyGroupRotate([shape], clone([shape]), { x: 0, y: 0 }, Math.PI / 2);
    assert(result === undefined, 'ожидалось undefined, получено ' + JSON.stringify(result));
});

// ---------- F. Отражение, хит-тест, курсор ----------

console.log('\nОтражение, хит-тест, курсор:');

test('mirrorObjectGeometry: вісь X — точки та вершини дзеркальні, rotation = π − rotation', () => {
    const ctx = loadGroup();
    const shape = { id: 'shape-a', type: 'shape', shape: 'rectangle', rotation: 0.5, points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] };
    const result = ctx.mirrorObjectGeometry(shape, 'x');
    assert(result === true, 'повинен повертатись true');
    assert(pointNear(shape.points[0], { x: 100, y: 0 }) && pointNear(shape.points[1], { x: 0, y: 50 }),
        'точки мають віддзеркалитись: ' + JSON.stringify(shape.points));
    // Вершини матеріалізуються з геометрії та дзеркаляться:
    // [(0,0),(100,0),(100,50),(0,50)] → [(100,0),(0,0),(0,50),(100,50)].
    assert(shape.vertices && shape.vertices.length === 4, 'вершини мають матеріалізуватись');
    assert(pointNear(shape.vertices[0], { x: 100, y: 0 }) && pointNear(shape.vertices[2], { x: 0, y: 50 }),
        'вершини мають віддзеркалитись: ' + JSON.stringify(shape.vertices));
    assert(near(shape.rotation, Math.PI - 0.5), 'rotation: ' + shape.rotation);
});

test('mirrorObjectGeometry: вісь Y — rotation = −rotation; лінія теж дзеркалиться', () => {
    const ctx = loadGroup();
    const shape = { id: 'shape-a', type: 'shape', shape: 'rectangle', rotation: 0.5, points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] };
    ctx.mirrorObjectGeometry(shape, 'y');
    assert(pointNear(shape.points[0], { x: 0, y: 50 }) && pointNear(shape.points[1], { x: 100, y: 0 }),
        'точки: ' + JSON.stringify(shape.points));
    assert(near(shape.rotation, Math.PI * 2 - 0.5), 'rotation = нормалізований (−0.5): ' + shape.rotation);
    const line = { id: 'line-1', type: 'line', rotation: 0.4, points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] };
    assert(ctx.mirrorObjectGeometry(line, 'x') === true, 'лінія має дзеркалитись');
    assert(pointNear(line.points[0], { x: 100, y: 0 }) && pointNear(line.points[1], { x: 0, y: 50 }),
        'точки лінії: ' + JSON.stringify(line.points));
    assert(near(line.rotation, Math.PI - 0.4), 'rotation лінії: ' + line.rotation);
});

test('mirrorObjectGeometry: rotation 0/undefined не змінюється; не-фігури → false', () => {
    const ctx = loadGroup();
    const a = { id: 'a', type: 'shape', shape: 'rectangle', points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] };
    ctx.mirrorObjectGeometry(a, 'x');
    assert(!a.rotation, 'rotation undefined має залишитись falsy: ' + a.rotation);
    const b = { id: 'b', type: 'shape', shape: 'rectangle', rotation: 0, points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] };
    ctx.mirrorObjectGeometry(b, 'x');
    assert(b.rotation === 0, 'rotation 0 має залишитись 0: ' + b.rotation);
    assert(ctx.mirrorObjectGeometry({ id: 't', type: 'text' }, 'x') === false, 'text → false');
    assert(ctx.mirrorObjectGeometry({ id: 'i', type: 'image' }, 'x') === false, 'image → false');
    assert(ctx.mirrorObjectGeometry(null, 'x') === false, 'null → false');
});

test('isFlippableObject: тільки shape/line/polyline', () => {
    const ctx = loadGroup();
    assert(ctx.isFlippableObject({ type: 'shape' }) === true, 'shape');
    assert(ctx.isFlippableObject({ type: 'line' }) === true, 'line');
    assert(ctx.isFlippableObject({ type: 'polyline' }) === true, 'polyline');
    assert(ctx.isFlippableObject({ type: 'text' }) === false, 'text');
    assert(ctx.isFlippableObject({ type: 'image' }) === false, 'image');
    assert(ctx.isFlippableObject({ type: 'connector' }) === false, 'connector');
    assert(ctx.isFlippableObject(null) === false, 'null');
});

test('objectHit: хит-тест з урахуванням повороту (toObjectSpace)', () => {
    const ctx = loadGroup();
    const shape = { id: 'shape-a', type: 'shape', shape: 'rectangle', rotation: Math.PI / 2, width: 3, points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] };
    // Центр (50,25). Світова точка (75,−25) → локальна (0,0) — кут прямокутника.
    assert(ctx.objectHit({ x: 75, y: -25 }, shape, 5) === true, 'кінець усередині після повороту');
    // Світова точка (−75,25) → локальна (50,150) — далеко назовні.
    assert(ctx.objectHit({ x: -75, y: 25 }, shape, 5) === false, 'точка назовні після повороту');
});

test('objectHit: орбітальна модель — наміновані кути залишаються клікабельними', () => {
    const ctx = loadGroup();
    const shape = { id: 'shape-a', type: 'shape', shape: 'rectangle', width: 3, points: [{ x: 0, y: 0 }, { x: 120, y: 70 }] };
    const originals = clone([shape]);
    ctx.applyGroupRotate([shape], originals, { x: 0, y: 0 }, Math.PI / 2);
    // centerNow (60,35) → t = (−95,25); точки (−95,25)/(25,95); rotation π/2.
    assert(pointNear(shape.points[0], { x: -95, y: 25 }) && pointNear(shape.points[1], { x: 25, y: 95 }),
        'точки після повороту: ' + JSON.stringify(shape.points));
    assert(near(shape.rotation, Math.PI / 2), 'rotation: ' + shape.rotation);
    // Намальовані кути: c' + R(π/2)(локальний кут − c'), c' = (−35,60):
    // (0,0)→(0,0); (120,0)→(0,120); (120,70)→(−70,120); (0,70)→(−70,0).
    assert(ctx.objectHit({ x: 0, y: 0 }, shape, 5) === true, 'кінець (0,0) — центр повороту');
    assert(ctx.objectHit({ x: 0, y: 120 }, shape, 5) === true, 'кінець (120,0) → (0,120)');
    assert(ctx.objectHit({ x: -70, y: 120 }, shape, 5) === true, 'кінець (120,70) → (−70,120)');
    assert(ctx.objectHit({ x: -70, y: 0 }, shape, 5) === true, 'кінець (0,70) → (−70,0)');
    // Стара позиція (120,0) більше не намальована — туди попадання має бути хибним.
    assert(ctx.objectHit({ x: 120, y: 0 }, shape, 5) === false, 'стара позиція має промахуватись');
});

test('transformHandleCursor: група — кут із рамки + діагональ', () => {
    const ctx = loadGroup();
    ctx.state.layers = [{
        id: 'layer-1',
        visible: true,
        objects: [
            { id: 'shape-a', type: 'shape', shape: 'rectangle', rotation: 0.5, points: [{ x: 0, y: 0 }, { x: 120, y: 70 }] },
            { id: 'shape-b', type: 'shape', shape: 'rectangle', rotation: 0.5, points: [{ x: 20, y: 10 }, { x: 100, y: 50 }] }
        ]
    }];
    ctx.state.selectedIds = new Set(['shape-a', 'shape-b']);
    // Кут рамки 0.5 рад = 28.65°; +45° діагоналі → 73.65 → округлення 74.
    const url = ctx.transformHandleCursor({ kind: 'resize', corner: 0 });
    assert(url.includes('rotate(74%2012%2012)'), 'курсор групи: ' + url);
    const corner1 = ctx.transformHandleCursor({ kind: 'resize', corner: 1 });
    // Кут 1: −45° → 28.65 − 45 = −16.35 → округлення −16.
    assert(corner1.includes('rotate(-16%2012%2012)'), 'діагональ іншого кута: ' + corner1);
    assert(ctx.transformHandleCursor({ kind: 'rotate' }) === 'grab', 'ручка повороту → grab');
    assert(ctx.transformHandleCursor(null) === null, 'null-ручка → null');
});

test('transformHandleCursor: одиночний об\'єкт — кут з object.rotation; бічна ручка — горизонталь', () => {
    const ctx = loadGroup();
    const shape = { id: 'shape-a', type: 'shape', shape: 'rectangle', rotation: 0.5, points: [{ x: 0, y: 0 }, { x: 120, y: 70 }] };
    ctx.state.layers = [{ id: 'layer-1', visible: true, objects: [shape] }];
    ctx.state.selectedIds = new Set(['shape-a']);
    ctx.state.selected = 'shape-a';
    // 28.65° + 45° → 74.
    const url = ctx.transformHandleCursor({ kind: 'resize', corner: 0 });
    assert(url.includes('rotate(74%2012%2012)'), 'одиночний об\'єкт: ' + url);
    // Бічна ручка: база 0 → 28.65 → округлення 29.
    const side = ctx.transformHandleCursor({ kind: 'resize', edge: 'left' });
    assert(side.includes('rotate(29%2012%2012)'), 'бічна ручка: ' + side);
});

test('transformHandleCursor: група з різними кутами — рамка осева, курсор 45°', () => {
    const ctx = loadGroup();
    ctx.state.layers = [{
        id: 'layer-1',
        visible: true,
        objects: [
            { id: 'shape-a', type: 'shape', shape: 'rectangle', points: [{ x: 0, y: 0 }, { x: 120, y: 70 }] },
            { id: 'shape-b', type: 'shape', shape: 'rectangle', rotation: Math.PI / 2, points: [{ x: 20, y: 10 }, { x: 100, y: 50 }] }
        ]
    }];
    ctx.state.selectedIds = new Set(['shape-a', 'shape-b']);
    // Різні кути → рамка осева (angle 0) → 0 + 45 = 45.
    const url = ctx.transformHandleCursor({ kind: 'resize', corner: 0 });
    assert(url.includes('rotate(45%2012%2012)'), 'осева рамка: ' + url);
});

test('resizeCursorUrl: кут округлюється і підставляється в SVG', () => {
    const ctx = loadGroup();
    const url = ctx.resizeCursorUrl(73.6);
    assert(url.includes('rotate(74%2012%2012)'), 'округлення 73.6 → 74: ' + url);
    assert(url.startsWith('url("data:image/svg+xml,'), 'data URL: ' + url.slice(0, 40));
    assert(url.endsWith(', ew-resize'), 'fallback курсор: ' + url.slice(-12));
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

test('геометрические помощники этапа 1 присутствуют в app.js', () => {
    for (const marker of ['function normalizeAngleRad(', 'function normalizeAngleDeg(',
        'function shortestAngleDeltaRad(', 'function objectLocalBounds(',
        'function objectOrientedBounds(', 'function objectWorldBounds(',
        'function selectionFrame(', 'const ANGLE_EQUAL_EPS = 0.5 * Math.PI / 180']) {
        assert(appSource.includes(marker), 'в app.js нет «' + marker + '»');
    }
});

test('помощники этапа 2 присутствуют в app.js', () => {
    for (const marker of ['forceUniform', 'function transformHandleCursor(',
        'function resizeCursorUrl(', 'const RESIZE_CURSOR_SVG',
        'function mirrorObjectGeometry(', 'function isFlippableObject(']) {
        assert(appSource.includes(marker), 'в app.js нет «' + marker + '»');
    }
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
if (failed) process.exit(1);
