/*
 * Поле «Угол» верхнего бара (этап 3 ТЗ, ред. 2, §7.3, R6 §3.6):
 * состояние поля для текущего выделения, применение угла, подтверждение
 * ввода и синхронизация поля.
 *
 * Функции извлекаются из настоящего app.js и выполняются в vm-песочнице.
 *
 * Контракт:
 *  - selectionAngleState(): {visible, disabled, mixed, degrees} — правила
 *    видимости (tool 'select' + непустое выделение; только коннекторы —
 *    скрыто; все locked — disabled), смешанное состояние (разница углов
 *    больше ANGLE_EQUAL_EPS) и нормализованный угол 0..359;
 *  - applySelectionAngleDegrees(value): одиночный объект — rotation на месте;
 *    группа с общим углом — поворот вокруг центра рамки на кратчайшую знаковую
 *    разность (правила R3.3.2); группа в смешанном состоянии — точный угол
 *    вокруг собственного центра каждого объекта; remember() один раз и только
 *    если что-то реально изменилось;
 *  - commitSelectionAngleInput(): пустая строка/нечисловой ввод возвращают
 *    предыдущее значение; иначе значение применяется, а поле показывает
 *    нормализованный результат;
 *  - syncSelectionAngleField(): класс active группы, значение/placeholder/
 *    title/disabled поля — по состоянию; ввод в фокусе не перезаписывается.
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
const DEG = Math.PI / 180;
function near(a, b, tol) {
    return Math.abs(a - b) <= (tol === undefined ? EPS : tol);
}
function pointNear(p, q, tol) {
    return Boolean(p && q) && near(p.x, q.x, tol) && near(p.y, q.y, tol);
}
/** Равенство углов по круговой разнице: 2π−ε и 0 — «равны». */
function angleNearRad(a, b, tol) {
    const full = Math.PI * 2;
    let delta = ((((a || 0) - (b || 0)) % full) + full) % full;
    if (delta > Math.PI) delta -= full;
    return Math.abs(delta) <= (tol === undefined ? EPS : tol);
}
function clone(value) {
    return JSON.parse(JSON.stringify(value));
}

/** Эталонный поворот точки (зеркало app.js rotatePoint) — для расчёта ожиданий. */
function rotateRef(point, center, angle) {
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    const dx = point.x - center.x;
    const dy = point.y - center.y;
    return { x: center.x + dx * cosine - dy * sine, y: center.y + dx * sine + dy * cosine };
}

function makeState() {
    return {
        tool: 'select',
        selectedIds: new Set(),
        camera: { zoom: 1 },
        groupViewRotation: 0,
        dragMode: null,
        layers: []
    };
}

const ANGLE_FUNCTIONS = [
    'normalizeAngleRad', 'normalizeAngleDeg', 'shortestAngleDeltaRad',
    'entriesByIds', 'selectedEntries', 'findObjectById', 'allObjectEntries',
    'geometryVertices', 'objectBounds', 'objectsBounds', 'connectorBounds',
    'objectLocalBounds', 'objectOrientedBounds', 'objectWorldBounds',
    'selectionFrame', 'frameCorners', 'solidMeshBounds', 'rotatePoint',
    'objectCenter', 'applyGroupRotate',
    // Этап 3 (§3.6) — настоящие новые функции:
    'selectionAngleApplicable',
    'selectionAngleState', 'syncSelectionAngleField',
    'commitSelectionAngleInput', 'applySelectionAngleDegrees'
];

function loadAngle(extra) {
    const calls = { remember: 0, updatePanels: 0, redraw: 0, scheduleBoardSave: 0 };
    const sandbox = Object.assign({
        console,
        structuredClone,
        Math, Number, Object, Array, JSON, Set, Map, Date, String, Boolean,
        Infinity, NaN, isFinite, isNaN, parseFloat, parseInt,
        state: makeState(),
        window: {},
        activeObjectIndex: null,
        // Верхнеуровневый const в app.js извлекается regex-ом из исходника.
        ANGLE_EQUAL_EPS: eval((appSource.match(/const ANGLE_EQUAL_EPS\s*=\s*([^;]+);/) || [null, 'NaN'])[1]),
        // Побочные эффекты настоящего кода — счётчики вызовов.
        remember: () => { calls.remember++; },
        updatePanels: () => { calls.updatePanels++; },
        redraw: () => { calls.redraw++; },
        scheduleBoardSave: () => { calls.scheduleBoardSave++; },
        t: key => key,
        document: { activeElement: null },
        solidMeshRenderState: () => null,
        connectorSamplePoints: connector => connector.points || [],
        connectorCapSize: () => 14,
        connectorLabelLayout: () => null,
        // Кривая по вузлам в тестах угла не участвует: заглушки objectBounds.
        isNodeCurve: object => Boolean(object && object.type === 'curve' && !object.brush),
        nodeCurveSamplePoints: object => (object && object.points) || []
    }, extra);
    sandbox.__calls = calls;
    const context = vm.createContext(sandbox);
    for (const name of ANGLE_FUNCTIONS) {
        vm.runInContext(extractFunction(name), context);
    }
    return context;
}

// ---------- Фиктивный DOM и фикстуры ----------

function makeFakeInput() {
    const attrs = Object.create(null);
    return {
        value: '',
        disabled: false,
        placeholder: '',
        title: '',
        setAttribute(name, value) { attrs[name] = value; },
        getAttribute(name) { return attrs[name]; }
    };
}
function makeFakeGroup() {
    const classes = new Set();
    return {
        classList: {
            toggle(name, on) { if (on) classes.add(name); else classes.delete(name); },
            contains(name) { return classes.has(name); }
        }
    };
}

/** Песочница с подставными #selection-angle-group / #selection-angle-input. */
function loadAngleWithDom(extra) {
    const group = makeFakeGroup();
    const input = makeFakeInput();
    const context = loadAngle(Object.assign({
        $: selector => (selector === '#selection-angle-group' ? group
            : selector === '#selection-angle-input' ? input : null)
    }, extra));
    return { context, group, input };
}

function makeShape(id, x1, y1, x2, y2, rotation) {
    const shape = { id, type: 'shape', shape: 'rectangle', points: [{ x: x1, y: y1 }, { x: x2, y: y2 }] };
    if (rotation !== undefined) shape.rotation = rotation;
    return shape;
}

function selectObjects(context, objects) {
    context.state.layers = [{ id: 'layer-1', visible: true, objects }];
    context.state.selectedIds = new Set(objects.map(object => object.id));
}

console.log('Состояние поля «Угол» (selectionAngleState):');

test('инструмент не «Выбор»: поле скрыто', () => {
    const ctx = loadAngle();
    selectObjects(ctx, [makeShape('shape-a', 0, 0, 100, 50)]);
    ctx.state.tool = 'move';
    const state = ctx.selectionAngleState();
    assert(state.visible === false, 'при tool !== select поле скрыто: ' + JSON.stringify(state));
});

test('пустое выделение и id без объекта: поле скрыто', () => {
    const ctx = loadAngle();
    ctx.state.layers = [{ id: 'layer-1', visible: true, objects: [makeShape('shape-a', 0, 0, 100, 50)] }];
    ctx.state.selectedIds = new Set();
    assert(ctx.selectionAngleState().visible === false, 'пустое выделение → скрыто');
    ctx.state.selectedIds = new Set(['ghost']);
    assert(ctx.selectionAngleState().visible === false, 'id без объекта → скрыто');
});

test('только коннекторы: поле скрыто', () => {
    const ctx = loadAngle();
    const connector = {
        id: 'conn-1', type: 'connector', route: 'straight', waypoints: [],
        points: [{ x: 0, y: 0 }, { x: 50, y: 50 }],
        from: { x: 0, y: 0 }, to: { x: 50, y: 50 }
    };
    selectObjects(ctx, [connector]);
    assert(ctx.selectionAngleState().visible === false, 'одиночный коннектор → скрыто');
    const second = { ...connector, id: 'conn-2', points: [{ x: 60, y: 0 }, { x: 110, y: 50 }], from: { x: 60, y: 0 }, to: { x: 110, y: 50 } };
    selectObjects(ctx, [connector, second]);
    assert(ctx.selectionAngleState().visible === false, 'группа из коннекторов → скрыто');
});

test('одиночный объект: угол нормализуется в 0..359', () => {
    const ctx = loadAngle();
    selectObjects(ctx, [makeShape('shape-a', 0, 0, 100, 50)]);
    const state = ctx.selectionAngleState();
    assert(state.visible === true && state.mixed === false && state.disabled === false,
        'видим, не смешан, не отключён: ' + JSON.stringify(state));
    assert(state.degrees === 0, 'без rotation → 0: ' + state.degrees);
    selectObjects(ctx, [makeShape('shape-a', 0, 0, 100, 50, 359.8 * DEG)]);
    assert(ctx.selectionAngleState().degrees === 0, '359.8° округляется до 360 → 0');
    selectObjects(ctx, [makeShape('shape-a', 0, 0, 100, 50, 90 * DEG)]);
    assert(ctx.selectionAngleState().degrees === 90, '90° → 90');
});

test('одиночный locked: поле видимое, но disabled', () => {
    const ctx = loadAngle();
    const shape = makeShape('locked-1', 0, 0, 100, 50, 45 * DEG);
    shape.locked = true;
    selectObjects(ctx, [shape]);
    const state = ctx.selectionAngleState();
    assert(state.visible === true && state.disabled === true,
        'все locked → visible + disabled: ' + JSON.stringify(state));
    assert(state.degrees === 45, 'значение вычисляется как обычно: ' + state.degrees);
});

test('группа с общим углом: смешанного состояния нет', () => {
    const ctx = loadAngle();
    selectObjects(ctx, [
        makeShape('shape-a', 0, 0, 100, 50),
        makeShape('shape-b', 10, 10, 40, 30, 0.4 * DEG)
    ]);
    const state = ctx.selectionAngleState();
    assert(state.visible === true && state.mixed === false,
        'разница 0.4° в пределах допуска: ' + JSON.stringify(state));
    assert(state.degrees === 0, 'общий угол — опорный объект: ' + state.degrees);
    selectObjects(ctx, [
        makeShape('shape-a', 0, 0, 100, 50, 359.8 * DEG),
        makeShape('shape-b', 10, 10, 40, 30, 0.1 * DEG)
    ]);
    const state2 = ctx.selectionAngleState();
    assert(state2.mixed === false && state2.degrees === 0,
        '359.8°/0.1° — общие, показывает 0: ' + JSON.stringify(state2));
});

test('группа с разными углами: смешанное состояние', () => {
    const ctx = loadAngle();
    selectObjects(ctx, [
        makeShape('shape-a', 0, 0, 100, 50),
        makeShape('shape-b', 10, 10, 40, 30, 90 * DEG)
    ]);
    const state = ctx.selectionAngleState();
    assert(state.visible === true && state.mixed === true,
        'разница 90° → смешанное состояние: ' + JSON.stringify(state));
});

test('коннектор в группе не мешает показу', () => {
    const ctx = loadAngle();
    const connector = {
        id: 'conn-1', type: 'connector', route: 'straight', waypoints: [],
        points: [{ x: 120, y: 0 }, { x: 180, y: 0 }],
        from: { x: 120, y: 0 }, to: { x: 180, y: 0 }
    };
    selectObjects(ctx, [makeShape('shape-a', 0, 0, 100, 50, 30 * DEG), connector]);
    const state = ctx.selectionAngleState();
    assert(state.visible === true && state.mixed === false,
        'один вращаемый + коннектор: ' + JSON.stringify(state));
    assert(state.degrees === 30, 'угол объекта: ' + state.degrees);
});

test('группа: все locked → disabled; locked с другим углом → mixed', () => {
    const ctx = loadAngle();
    const lockedA = makeShape('locked-a', 0, 0, 100, 50);
    lockedA.locked = true;
    const lockedB = makeShape('locked-b', 10, 10, 40, 30);
    lockedB.locked = true;
    selectObjects(ctx, [lockedA, lockedB]);
    const state = ctx.selectionAngleState();
    assert(state.visible === true && state.disabled === true,
        'все locked → visible + disabled: ' + JSON.stringify(state));
    const free = makeShape('free-1', 60, 10, 90, 40, 90 * DEG);
    selectObjects(ctx, [lockedA, free]);
    const state2 = ctx.selectionAngleState();
    assert(state2.mixed === true && state2.disabled === false,
        'locked 0° + свободный 90° → mixed, не disabled: ' + JSON.stringify(state2));
});

console.log('\nПрименение угла (applySelectionAngleDegrees):');

test('одиночный объект: rotation на месте, геометрия и центр не двигаются', () => {
    const ctx = loadAngle();
    const shape = makeShape('shape-a', 0, 0, 100, 50);
    selectObjects(ctx, [shape]);
    const pointsBefore = clone(shape.points);
    const result = ctx.applySelectionAngleDegrees(90);
    assert(result === true, 'должно вернуть true');
    assert(near(shape.rotation, Math.PI / 2), 'rotation = π/2: ' + shape.rotation);
    assert(pointNear(shape.points[0], pointsBefore[0]) && pointNear(shape.points[1], pointsBefore[1]),
        'центр и геометрия не двигаются: ' + JSON.stringify(shape.points));
    assert(ctx.__calls.remember === 1, 'remember вызван один раз: ' + ctx.__calls.remember);
    assert(ctx.__calls.updatePanels === 1 && ctx.__calls.redraw === 1 && ctx.__calls.scheduleBoardSave === 1,
        'панели/перерисовка/сохранение: ' + JSON.stringify(ctx.__calls));
});

test('нормализация при применении: −1 → 359, 725 → 5, 360 → 0', () => {
    const ctx = loadAngle();
    const shape = makeShape('shape-a', 0, 0, 100, 50, 90 * DEG);
    selectObjects(ctx, [shape]);
    assert(ctx.applySelectionAngleDegrees(-1) === true, '−1 применяется');
    assert(near(shape.rotation, 359 * DEG, 1e-9), '−1 → 359: ' + shape.rotation);
    assert(ctx.applySelectionAngleDegrees(725) === true, '725 применяется');
    assert(near(shape.rotation, 5 * DEG, 1e-9), '725 → 5: ' + shape.rotation);
    assert(ctx.applySelectionAngleDegrees(360) === true, '360 применяется');
    assert(near(shape.rotation, 0, 1e-9), '360 → 0: ' + shape.rotation);
});

test('одиночный объект: значение совпадает / locked / коннектор / не select → false', () => {
    const ctx = loadAngle();
    const shape = makeShape('shape-a', 0, 0, 100, 50, 90 * DEG);
    selectObjects(ctx, [shape]);
    assert(ctx.applySelectionAngleDegrees(90) === false, 'совпадающее значение → false');
    assert(ctx.__calls.remember === 0, 'история не пишется: ' + ctx.__calls.remember);
    shape.locked = true;
    assert(ctx.applySelectionAngleDegrees(45) === false, 'locked → false');
    assert(ctx.__calls.remember === 0, 'locked: история не пишется');
    shape.locked = false;
    selectObjects(ctx, [{
        id: 'conn-1', type: 'connector', route: 'straight', waypoints: [],
        points: [{ x: 0, y: 0 }, { x: 50, y: 50 }], from: { x: 0, y: 0 }, to: { x: 50, y: 50 }
    }]);
    assert(ctx.applySelectionAngleDegrees(90) === false, 'коннектор → false');
    ctx.state.tool = 'move';
    selectObjects(ctx, [makeShape('shape-b', 0, 0, 100, 50)]);
    assert(ctx.applySelectionAngleDegrees(90) === false, 'tool !== select → false');
});

test('группа с общим углом: поворот вокруг центра рамки на кратчайшую разность', () => {
    const ctx = loadAngle();
    const a = makeShape('shape-a', 0, 0, 100, 50);
    const b = makeShape('shape-b', 10, 10, 40, 30);
    selectObjects(ctx, [a, b]);
    const frame = ctx.selectionFrame();
    assert(frame && near(frame.cx, 50) && near(frame.cy, 25),
        'рамка {cx:50,cy:25,100,50}: ' + JSON.stringify(frame));
    const result = ctx.applySelectionAngleDegrees(90);
    assert(result === true, 'должно вернуть true');
    assert(near(a.rotation, Math.PI / 2) && near(b.rotation, Math.PI / 2),
        'оба rotation = π/2: ' + a.rotation + ' / ' + b.rotation);
    // Центр shape-a (50,25) совпадает с центром рамки — его геометрия не двигается.
    assert(pointNear(a.points[0], { x: 0, y: 0 }) && pointNear(a.points[1], { x: 100, y: 50 }),
        'объект с центром в центре рамки: ' + JSON.stringify(a.points));
    // Центр shape-b (25,20) по орбите вокруг (50,25) на π/2 → (55,0); t = (30,−20).
    assert(pointNear(b.points[0], { x: 40, y: -10 }) && pointNear(b.points[1], { x: 70, y: 10 }),
        'центр второго объекта едет по орбите: ' + JSON.stringify(b.points));
    assert(ctx.__calls.remember === 1, 'remember один раз: ' + ctx.__calls.remember);
});

test('359 → 0 это +1°, 0 → 359 это −1°, ровно 180° — по часовой (+π)', () => {
    // Оба объекта концентричны с центром рамки: t = 0, проверяем только rotation.
    const run = (fromDeg, toDeg, expectedDeg) => {
        const ctx = loadAngle();
        selectObjects(ctx, [
            makeShape('shape-a', 0, 0, 100, 50, fromDeg * DEG),
            makeShape('shape-b', 25, 10, 75, 40, fromDeg * DEG)
        ]);
        const result = ctx.applySelectionAngleDegrees(toDeg);
        assert(result === true, fromDeg + ' → ' + toDeg + ': должно вернуть true');
        const objects = ctx.state.layers[0].objects;
        for (const object of objects) {
            assert(angleNearRad(object.rotation, expectedDeg * DEG, 1e-6),
                fromDeg + ' → ' + toDeg + ': rotation ' + object.id + ' = ' + object.rotation);
        }
    };
    run(359, 0, 0);    // +1°
    run(0, 359, 359);  // −1°
    run(0, 180, 180);  // ровно 180° — по часовой стрелке
    const ctx = loadAngle();
    selectObjects(ctx, [
        makeShape('shape-a', 0, 0, 100, 50, 90 * DEG),
        makeShape('shape-b', 25, 10, 75, 40, 90 * DEG)
    ]);
    assert(ctx.applySelectionAngleDegrees(90) === false, 'delta < 1e-9 → false');
    assert(ctx.__calls.remember === 0, 'история не пишется при нулевой разнице');
});

console.log('\nГрупповой угол продолжение:');

test('общий угол с коннектором: коннектор двигается через свободный конец', () => {
    const ctx = loadAngle();
    const shape = makeShape('shape-a', 0, 0, 100, 50);
    const connector = {
        id: 'conn-1', type: 'connector', route: 'straight', waypoints: [],
        points: [{ x: 0, y: 0 }, { x: 200, y: 0 }],
        from: { objectId: 'host-1', t: 0.25 }, // привязанный конец
        to: { x: 200, y: 0 }                   // свободный конец
    };
    selectObjects(ctx, [shape, connector]);
    const frame = ctx.selectionFrame();
    assert(frame, 'рамка должна существовать');
    const center = { x: frame.cx, y: frame.cy };
    const delta = 90 * DEG;
    const result = ctx.applySelectionAngleDegrees(90);
    assert(result === true, 'должно вернуть true');
    assert(angleNearRad(shape.rotation, delta), 'угол объекта обновлён: ' + shape.rotation);
    // Свободный конец едет по орбите вокруг центра рамки.
    const expectedTo = rotateRef({ x: 200, y: 0 }, center, delta);
    assert(pointNear(connector.to, expectedTo),
        'свободный конец: ожидался ' + JSON.stringify(expectedTo) + ', получен ' + JSON.stringify(connector.to));
    // Привязанный конец не перезаписывается; rotation коннектору не ставится.
    assert(connector.from.objectId === 'host-1' && connector.from.t === 0.25,
        'привязанный конец: ' + JSON.stringify(connector.from));
    assert(connector.rotation === undefined, 'rotation коннектору не ставится: ' + connector.rotation);
    assert(ctx.__calls.remember === 1, 'remember один раз');
});

test('смешанное состояние: точный угол вокруг собственного центра каждого', () => {
    const ctx = loadAngle();
    const a = makeShape('shape-a', 0, 0, 100, 50);            // 0°
    const b = makeShape('shape-b', 10, 10, 40, 30, 90 * DEG); // 90°
    selectObjects(ctx, [a, b]);
    const pointsBefore = clone([a.points, b.points]);
    const result = ctx.applySelectionAngleDegrees(45);
    assert(result === true, 'должно вернуть true');
    assert(angleNearRad(a.rotation, 45 * DEG) && angleNearRad(b.rotation, 45 * DEG),
        'оба получают точный угол 45°: ' + a.rotation + ' / ' + b.rotation);
    // Центры не перемещаются, геометрия не меняется.
    assert(pointNear(a.points[0], pointsBefore[0][0]) && pointNear(a.points[1], pointsBefore[0][1]),
        'geometry shape-a не меняется: ' + JSON.stringify(a.points));
    assert(pointNear(b.points[0], pointsBefore[1][0]) && pointNear(b.points[1], pointsBefore[1][1]),
        'geometry shape-b не меняется: ' + JSON.stringify(b.points));
    assert(ctx.__calls.remember === 1, 'remember один раз');
});

test('смешанное состояние: locked пропускается, коннектор не меняется', () => {
    const ctx = loadAngle();
    const locked = makeShape('locked-1', 0, 0, 100, 50, 30 * DEG);
    locked.locked = true;
    const free = makeShape('free-1', 120, 0, 180, 50, 90 * DEG);
    const connector = {
        id: 'conn-1', type: 'connector', route: 'straight', waypoints: [],
        points: [{ x: 0, y: 0 }, { x: 50, y: 50 }],
        from: { x: 0, y: 0 }, to: { x: 50, y: 50 }
    };
    selectObjects(ctx, [locked, free, connector]);
    const result = ctx.applySelectionAngleDegrees(45);
    assert(result === true, 'должно вернуть true');
    assert(angleNearRad(free.rotation, 45 * DEG), 'свободный объект получает 45°: ' + free.rotation);
    assert(angleNearRad(locked.rotation, 30 * DEG), 'locked не меняется: ' + locked.rotation);
    assert(connector.rotation === undefined, 'коннектор не меняется');
    assert(pointNear(connector.to, { x: 50, y: 50 }), 'свободный конец коннектора на месте');
});

test('смешанное состояние: применять нечего → false, история не пишется', () => {
    const ctx = loadAngle();
    const locked = makeShape('locked-1', 0, 0, 100, 50); // 0°
    locked.locked = true;
    const free = makeShape('free-1', 120, 0, 180, 50, 45 * DEG);
    selectObjects(ctx, [locked, free]);
    // Смешанное состояние (0° vs 45°), но свободный объект уже стоит на цели.
    assert(ctx.applySelectionAngleDegrees(45) === false, 'изменений нет → false');
    assert(ctx.__calls.remember === 0, 'история не пишется');
    // Все locked → тоже false.
    const ctx2 = loadAngle();
    const lockedA = makeShape('locked-a', 0, 0, 100, 50);
    lockedA.locked = true;
    const lockedB = makeShape('locked-b', 120, 0, 180, 50, 45 * DEG);
    lockedB.locked = true;
    selectObjects(ctx2, [lockedA, lockedB]);
    assert(ctx2.applySelectionAngleDegrees(90) === false, 'все locked → false');
    assert(ctx2.__calls.remember === 0, 'все locked: история не пишется');
});

console.log('\nПодтверждение ввода (commitSelectionAngleInput):');

test('ввод числа: применение и показ нормализованного значения', () => {
    const dom = loadAngleWithDom();
    const shape = makeShape('shape-a', 0, 0, 100, 50, 90 * DEG);
    selectObjects(dom.context, [shape]);
    dom.input.value = '120';
    dom.context.commitSelectionAngleInput();
    assert(angleNearRad(shape.rotation, 120 * DEG), 'rotation = 120°: ' + shape.rotation);
    assert(dom.input.value === '120', 'поле показывает 120: ' + dom.input.value);
    assert(dom.context.__calls.remember === 1, 'remember один раз');
});

test('нечисловой и пустой ввод: предыдущее значение, история не пишется', () => {
    const dom = loadAngleWithDom();
    const shape = makeShape('shape-a', 0, 0, 100, 50, 45 * DEG);
    selectObjects(dom.context, [shape]);
    dom.input.value = 'abc';
    dom.context.commitSelectionAngleInput();
    assert(dom.input.value === '45', 'пустой/нечисловой ввод возвращает 45: ' + dom.input.value);
    assert(angleNearRad(shape.rotation, 45 * DEG), 'rotation не меняется');
    assert(dom.context.__calls.remember === 0, 'история не пишется');
    dom.input.value = '   ';
    dom.context.commitSelectionAngleInput();
    assert(dom.input.value === '45', 'пробелы — то же поведение: ' + dom.input.value);
    assert(dom.context.__calls.remember === 0, 'история не пишется');
});

test('ввод 725 и −1: нормализация 5 и 359', () => {
    const dom = loadAngleWithDom();
    const shape = makeShape('shape-a', 0, 0, 100, 50);
    selectObjects(dom.context, [shape]);
    dom.input.value = '725';
    dom.context.commitSelectionAngleInput();
    assert(dom.input.value === '5', '725 → 5: ' + dom.input.value);
    assert(angleNearRad(shape.rotation, 5 * DEG), 'rotation = 5°');
    dom.input.value = '-1';
    dom.context.commitSelectionAngleInput();
    assert(dom.input.value === '359', '−1 → 359: ' + dom.input.value);
    assert(angleNearRad(shape.rotation, 359 * DEG), 'rotation = 359°');
});

console.log('\nСинхронизация поля (syncSelectionAngleField):');

test('одиночный объект: группа активна, поле показывает нормализованный угол', () => {
    const dom = loadAngleWithDom();
    selectObjects(dom.context, [makeShape('shape-a', 0, 0, 100, 50, 90 * DEG)]);
    dom.context.syncSelectionAngleField();
    assert(dom.group.classList.contains('active'), 'группа видима (класс active)');
    assert(dom.input.value === '90', 'значение 90: ' + dom.input.value);
    assert(dom.input.disabled === false, 'не отключено');
    assert(dom.input.placeholder === '' && dom.input.title === '', 'без смешанных подписей');
    assert(dom.input.getAttribute('aria-label') === 'Угол поворота', 'aria-label: ' + dom.input.getAttribute('aria-label'));
});

test('смешанное состояние: поле пустое, placeholder «—», подпись «Разные значения»', () => {
    const dom = loadAngleWithDom();
    selectObjects(dom.context, [
        makeShape('shape-a', 0, 0, 100, 50),
        makeShape('shape-b', 10, 10, 40, 30, 90 * DEG)
    ]);
    dom.context.syncSelectionAngleField();
    assert(dom.group.classList.contains('active'), 'группа видима');
    assert(dom.input.value === '', 'поле пустое: ' + JSON.stringify(dom.input.value));
    assert(dom.input.placeholder === '—', 'placeholder «—»: ' + dom.input.placeholder);
    assert(dom.input.title === 'Разные значения', 'title: ' + dom.input.title);
    assert(dom.input.getAttribute('aria-label') === 'Разные значения', 'aria-label');
});

test('скрытые случаи: только коннекторы, не select, все locked', () => {
    const dom = loadAngleWithDom();
    selectObjects(dom.context, [{
        id: 'conn-1', type: 'connector', route: 'straight', waypoints: [],
        points: [{ x: 0, y: 0 }, { x: 50, y: 50 }], from: { x: 0, y: 0 }, to: { x: 50, y: 50 }
    }]);
    dom.context.syncSelectionAngleField();
    assert(!dom.group.classList.contains('active'), 'только коннекторы → скрыто');
    selectObjects(dom.context, [makeShape('shape-a', 0, 0, 100, 50)]);
    dom.context.state.tool = 'move';
    dom.context.syncSelectionAngleField();
    assert(!dom.group.classList.contains('active'), 'tool !== select → скрыто');
    dom.context.state.tool = 'select';
    const shape = makeShape('shape-a', 0, 0, 100, 50, 45 * DEG);
    shape.locked = true;
    selectObjects(dom.context, [shape]);
    dom.context.syncSelectionAngleField();
    assert(dom.group.classList.contains('active') && dom.input.disabled === true,
        'все locked → видно и disabled');
    assert(dom.input.value === '45', 'значение вычисляется как обычно: ' + dom.input.value);
});

test('в фокусе значение не перезаписывается', () => {
    const dom = loadAngleWithDom();
    selectObjects(dom.context, [makeShape('shape-a', 0, 0, 100, 50, 90 * DEG)]);
    dom.input.value = '55'; // пользователь печатает
    dom.context.document.activeElement = dom.input;
    dom.context.syncSelectionAngleField();
    assert(dom.input.value === '55', 'ввод в фокусе не перезаписан: ' + dom.input.value);
    dom.context.document.activeElement = null;
    dom.context.syncSelectionAngleField();
    assert(dom.input.value === '90', 'вне фокуса синхронизация происходит: ' + dom.input.value);
});

console.log('\nSource guards:');

test('index.html: разметка группы поля угла (ТЗ 241–251)', () => {
    assert(indexHtml.includes('<div class="tb-group" id="selection-angle-group" data-selection-ui="angle">'),
        'группа #selection-angle-group с data-selection-ui="angle"');
    assert(indexHtml.includes('<label class="tb-label" for="selection-angle-input">Угол</label>'),
        'подпись «Угол» с for');
    assert(indexHtml.includes('id="selection-angle-input" class="selection-angle-input" type="text" inputmode="numeric"'),
        'поле ввода с классом и inputmode');
    assert(indexHtml.includes('autocomplete="off" spellcheck="false" aria-label="Угол поворота"'),
        'атрибуты поля');
    assert(indexHtml.includes('<span class="selection-angle-suffix" aria-hidden="true">°</span>'),
        'суффикс «°»');
    const angleAt = indexHtml.indexOf('id="selection-angle-group"');
    const selectAt = indexHtml.indexOf('data-tools="select"');
    assert(angleAt > 0 && selectAt > angleAt,
        'группа стоит в начале .context-toolbar, перед data-tools="select"');
});

test('app.js: поле управляется вручную вне цикла .tb-group', () => {
    assert(appSource.includes('if (group.dataset.selectionUi) return;'),
        'цикл активации .tb-group пропускает data-selection-ui');
    const updatePanelsBody = extractFunction('updatePanels');
    assert(/syncSelectionAngleField\(\);/.test(updatePanelsBody),
        'updatePanels вызывает syncSelectionAngleField');
});

test('app.js: живая синхронизация в жестах поворота', () => {
    const pointerMoveBody = extractFunction('pointerMove');
    assert(/applyGroupRotate\(drag\.objects[\s\S]*?syncSelectionAngleField\(\);/.test(pointerMoveBody),
        'group-rotate обновляет поле');
    assert(/object\.rotation = normalizeAngleRad\(\(state\.dragMode\.original[\s\S]*?syncSelectionAngleField\(\);/.test(pointerMoveBody),
        'одиночный rotate обновляет поле');
});

test('app.js: мёртвый обработчик #selected-rotation удалён, новое поле подключено', () => {
    assert(!appSource.includes('#selected-rotation'),
        'ссылок на #selected-rotation не осталось');
    assert(/angleInput\.addEventListener\('keydown'/.test(appSource), 'keydown-обработчик поля');
    assert(/angleInput\.addEventListener\('change', commitSelectionAngleInput\)/.test(appSource),
        'change-обработчик (потеря фокуса)');
    assert(appSource.includes("event.key === 'Enter'") && appSource.includes("event.key === 'Escape'")
        && appSource.includes("event.key === 'ArrowUp'"), 'Enter/Esc/стрелки');
});

test('i18n: новые ключи словаря есть и переводятся', () => {
    const dictCtx = {};
    dictCtx.global = dictCtx;
    dictCtx.window = dictCtx;
    vm.createContext(dictCtx);
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'i18n-dict.js'), 'utf8'), dictCtx);
    const DICT = dictCtx.WB_I18N_DICT || {};
    for (const key of ['Угол', 'Угол поворота', 'Разные значения']) {
        assert(DICT[key] && DICT[key].uk && DICT[key].en && DICT[key].ru,
            'ключ с переводами uk/en/ru: ' + key);
    }
    assert(DICT['Угол поворота'].en !== 'Угол поворота', 'английский перевод «Угол поворота»');
    assert(DICT['Разные значения'].en !== 'Разные значения', 'английский перевод «Разные значения»');
});

test('app.css: стили поля и суффикса есть', () => {
    assert(/\.selection-angle-input \{/.test(appCss), 'стили .selection-angle-input');
    assert(/\.selection-angle-suffix \{/.test(appCss), 'стили .selection-angle-suffix');
    assert(/#selection-angle-group \.tb-item/.test(appCss), 'grid-раскладка поля с суффиксом');
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
if (failed) process.exit(1);
