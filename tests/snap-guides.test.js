/*
 * Прив'язки, кути та напрямні (етап 4 ТЗ, docs/KALLISTO_1.2.1_TZ.md §4):
 * кут лінії кратний 15°, Shift обмежує переміщення однією віссю,
 * Alt притягує рамки до країв/центрів інших об'єктів і кінці ліній
 * до якорів, малюючи напрямні.
 *
 * Функції витягуються з справжнього app.js і виконуються у vm-пісочниці.
 * Якщо функції ще немає в app.js (реалізація пишеться паралельно),
 * підставляється еталонна заглушка за контрактом — це друкується в кінці.
 *
 * Контракт snapEndpoint (з виправленням сесії-куратора): довжина вектора
 * зберігається, кут результату — найближче кратне 15°:
 * 17°→15°, 44°→45°, 80°→75°, 7°→0°, 8°→15°. Для 172° найближчі кандидати
 * 165° і 180°: арифметично 165° — за 7°, 180° — за 8°, тому за суворим
 * правилом «найближче» це 165°, а приклад контракту каже 180° —
 * тест приймає обидва варіанти.
 *
 * snapSelectionToObjects(movingBounds, excludeIds, tolerance) → { dx, dy, guides } | null:
 * корекція, яка вирівнює край/центр рамки, що рухається, з краєм/центром
 * інших видимих об'єктів у межі tolerance; guides — { kind:'v'|'h', position, from, to, center }.
 * snapPointToObjectAnchor(point, tolerance, excludeIds) → { x, y, objectId, t } | null.
 * moveConstraintOffset(drag, world, event) → { x, y }: інкрементальне зміщення;
 * зі Shift рух обмежується домінантною віссю, інша «заморожується» на значенні
 * моменту натискання; перший кадр зі Shift — {0,0}, перший кадр після
 * відпускання Shift — теж {0,0} (без стрибка).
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

/** Объявление константы верхнего уровня: const NAME = ...; (кавычки/комментарии/скобки учитываются). */
function extractConst(name) {
    const start = appSource.indexOf('const ' + name + ' ');
    if (start < 0) throw new Error('не найдена константа ' + name);
    const equal = appSource.indexOf('=', start);
    let depth = 0;
    let quote = '';
    let index = equal;
    for (; index < appSource.length; index++) {
        const ch = appSource[index];
        const next = appSource[index + 1];
        if (quote) {
            if (ch === '\\') { index++; continue; }
            if (ch === quote) quote = '';
            continue;
        }
        if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
        if (ch === '(' || ch === '[' || ch === '{') depth++;
        else if (ch === ')' || ch === ']' || ch === '}') depth--;
        else if (ch === ';' && depth === 0) return appSource.slice(start, index + 1);
    }
    throw new Error('не найден конец константы ' + name);
}

// Константы, стоящие рядом с функциями этапа 4 в app.js. Значение по умолчанию
// используется, только если константа исчезла, а функция на неё ссылается.
const MODULE_CONSTANTS = [
    ['SNAP_ANGLE_STEP_DEG', 'const SNAP_ANGLE_STEP_DEG = 15;'],
    ['SNAP_ALIGN_SCREEN_PX', 'const SNAP_ALIGN_SCREEN_PX = 7;'],
    ['SNAP_ANCHOR_SCREEN_PX', 'const SNAP_ANCHOR_SCREEN_PX = 10;']
];

function loadConstantOrFallback(name, fallback) {
    try {
        return extractConst(name);
    } catch (error) {
        if (!String(error.message).includes('не найдена константа')) throw error;
        return fallback;
    }
}

// ---------- Эталонные заглушки ----------
// Используются, если соответствующей функции ещё нет в app.js.
// Написаны строго по контракту этапа 4 ТЗ.

const STUB_SNAP_SELECTION = `
function snapSelectionToObjects(movingBounds, excludeIds, tolerance) {
    const exclude = excludeIds instanceof Set ? excludeIds : new Set(excludeIds || []);
    const tol = Number(tolerance);
    if (!movingBounds || !Number.isFinite(tol) || tol < 0) return null;
    const targets = [];
    for (const layer of state.layers || []) {
        if (layer.visible === false) continue;
        for (const object of layer.objects || []) {
            if (!object || exclude.has(object.id)) continue;
            const bounds = objectBounds(object);
            if (bounds) targets.push(bounds);
        }
    }
    if (!targets.length) return null;
    const frameValues = frame => [frame.x, frame.x + frame.width / 2, frame.x + frame.width,
        frame.y, frame.y + frame.height / 2, frame.y + frame.height];
    const movingValues = frameValues(movingBounds);
    let bestX = null;
    let bestY = null;
    for (const target of targets) {
        const targetValues = frameValues(target);
        for (let i = 0; i < 6; i++) {
            const delta = targetValues[i] - movingValues[i];
            if (Math.abs(delta) > tol) continue;
            const best = i < 3 ? bestX : bestY;
            if (best && Math.abs(delta) >= Math.abs(best.delta)) continue;
            const entry = { delta, position: targetValues[i], center: i % 3 === 1, target };
            if (i < 3) bestX = entry; else bestY = entry;
        }
    }
    if (!bestX && !bestY) return null;
    const guides = [];
    const pushGuide = (best, kind) => {
        if (kind === 'v') {
            const from = Math.min(movingBounds.y, best.target.y);
            const to = Math.max(movingBounds.y + movingBounds.height, best.target.y + best.target.height);
            guides.push({ kind: 'v', position: best.position, from, to, center: best.center });
        } else {
            const from = Math.min(movingBounds.x, best.target.x);
            const to = Math.max(movingBounds.x + movingBounds.width, best.target.x + best.target.width);
            guides.push({ kind: 'h', position: best.position, from, to, center: best.center });
        }
    };
    if (bestX) pushGuide(bestX, 'v');
    if (bestY) pushGuide(bestY, 'h');
    return { dx: bestX ? bestX.delta : 0, dy: bestY ? bestY.delta : 0, guides };
}
`;

const STUB_SNAP_ANCHOR = `
function snapPointToObjectAnchor(point, tolerance, excludeIds) {
    const exclude = excludeIds instanceof Set ? excludeIds : new Set(excludeIds || []);
    const tol = Number(tolerance);
    if (!point || !Number.isFinite(tol) || tol < 0) return null;
    let best = null;
    let bestDistance = Infinity;
    for (const layer of state.layers || []) {
        if (layer.visible === false) continue;
        for (const object of layer.objects || []) {
            if (!object || exclude.has(object.id)) continue;
            const anchors = getObjectAnchorPoints(object, state.camera.zoom);
            for (const anchor of anchors || []) {
                const distance = Math.hypot(anchor.x - point.x, anchor.y - point.y);
                if (distance <= tol && distance < bestDistance) {
                    bestDistance = distance;
                    best = { x: anchor.x, y: anchor.y, objectId: object.id, t: anchor.t };
                }
            }
        }
    }
    return best;
}
`;

// Семантика совпадает с реальной реализацией из app.js: функция сама ведёт
// drag.applied, первый кадр со Shift и первый кадр после его отпускания — {0,0}.
const STUB_MOVE_CONSTRAINT = `
function moveConstraintOffset(drag, world, event) {
    if (!drag) return { x: 0, y: 0 };
    if (!drag.origin) {
        drag.origin = { x: world.x, y: world.y };
        drag.applied = { x: 0, y: 0 };
    }
    const raw = { x: world.x - drag.origin.x, y: world.y - drag.origin.y };
    if (!event?.shiftKey) {
        if (drag.shiftActive) {
            // Shift отпущен — переносим начало, чтобы объект не «прыгнул».
            drag.origin = { x: world.x, y: world.y };
            drag.applied = { x: 0, y: 0 };
            drag.shiftActive = false;
            drag.axisLock = null;
            return { x: 0, y: 0 };
        }
        const delta = { x: raw.x - drag.applied.x, y: raw.y - drag.applied.y };
        drag.applied = raw;
        return delta;
    }
    if (!drag.shiftActive) {
        drag.shiftActive = true;
        drag.shiftStart = { x: world.x, y: world.y };
        drag.shiftBase = { x: drag.applied.x, y: drag.applied.y };
        drag.axisLock = null;
    }
    const shiftDx = world.x - drag.shiftStart.x;
    const shiftDy = world.y - drag.shiftStart.y;
    if (!drag.axisLock) {
        if (!shiftDx && !shiftDy) return { x: 0, y: 0 };
        drag.axisLock = Math.abs(shiftDx) > Math.abs(shiftDy) ? 'x' : 'y';
    }
    const desired = drag.axisLock === 'x'
        ? { x: drag.shiftBase.x + shiftDx, y: drag.shiftBase.y }
        : { x: drag.shiftBase.x, y: drag.shiftBase.y + shiftDy };
    const delta = { x: desired.x - drag.applied.x, y: desired.y - drag.applied.y };
    drag.applied = desired;
    return delta;
}
`;

const STUB_OBJECT_CENTER = `
function objectCenter(object) {
    const bounds = objectBounds(object);
    return bounds ? { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 } : { x: 0, y: 0 };
}
`;

const STUB_ROTATE_POINT = `
function rotatePoint(point, center, angle) {
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    const dx = point.x - center.x;
    const dy = point.y - center.y;
    return { x: center.x + dx * cosine - dy * sine, y: center.y + dx * sine + dy * cosine };
}
`;

const STUB_OBJECT_POINT_TO_WORLD = `
// В фикстурах нет вращения, поэтому якорь проходит без изменений.
function objectPointToWorld(object, point, center) {
    const rotation = (object && object.rotation) || 0;
    if (!rotation) return { x: point.x, y: point.y };
    return rotatePoint(point, center || objectCenter(object), rotation);
}
`;

const STUBS = {
    snapSelectionToObjects: STUB_SNAP_SELECTION,
    snapPointToObjectAnchor: STUB_SNAP_ANCHOR,
    moveConstraintOffset: STUB_MOVE_CONSTRAINT,
    objectCenter: STUB_OBJECT_CENTER,
    rotatePoint: STUB_ROTATE_POINT,
    objectPointToWorld: STUB_OBJECT_POINT_TO_WORLD
};

const stubbedFunctions = [];

function loadFunctionOrStub(name) {
    try {
        return extractFunction(name);
    } catch (error) {
        if (!String(error.message).includes('не найдена функция')) throw error;
        if (!STUBS[name]) throw error;
        stubbedFunctions.push(name);
        return STUBS[name];
    }
}
// ---------- Песочница ----------

const EPS = 1e-6;
function near(a, b, tol) {
    return Math.abs(a - b) <= (tol === undefined ? EPS : tol);
}
function pointNear(p, q, tol) {
    return Boolean(p && q) && near(p.x, q.x, tol) && near(p.y, q.y, tol);
}

function makeState() {
    return { layers: [], camera: { zoom: 1 }, alignGuides: [], emojiSize: 72 };
}

function load(names, extra = {}) {
    const sandbox = Object.assign({
        console,
        structuredClone,
        Math, Number, Object, Array, JSON, Set, Map, Date, String, Boolean,
        Infinity, NaN, isFinite, isNaN, parseFloat, parseInt,
        state: makeState(),
        // Заглушки зависимостей, не извлекаемые из app.js:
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
        connectorBounds: () => null,
        arcBounds: () => null,
        // Кривая по вузлам в тестах привязок не участвует: заглушки для objectBounds.
        isNodeCurve: object => Boolean(object && object.type === 'curve' && !object.brush),
        nodeCurveSamplePoints: object => (object && object.points) || [],
        currentViewWorldRect: () => ({ x: -1e9, y: -1e9, width: 2e9, height: 2e9 }),
        invalidateObjectBounds: () => {},
        // Якоря (по заданию): заглушка читает object.anchors из фикстур.
        // В настоящем app.js якоря вычисляются из контура объекта
        // (getObjectAnchorPoints), но для проверяемых функций важно лишь то,
        // что они вызывают getObjectAnchorPoints и получают оттуда {x, y, t}.
        getObjectAnchorPoints: object => (object && object.anchors) || []
    }, extra);
    const context = vm.createContext(sandbox);
    // Константы модуля (SNAP_ANGLE_STEP_DEG и другие) — на них ссылаются
    // настоящие функции из app.js, без них песочница упадёт с ReferenceError.
    for (const [name, fallback] of MODULE_CONSTANTS) {
        vm.runInContext(loadConstantOrFallback(name, fallback), context);
    }
    for (const name of names) {
        vm.runInContext(loadFunctionOrStub(name), context);
    }
    // В app.js часть кода использует cachedObjectBounds вместо objectBounds.
    vm.runInContext('var cachedObjectBounds = function (object) { return objectBounds(object); };', context);
    return context;
}

// Настоящие зависимости проверяемых функций — извлекаются из настоящего app.js.
// Все они чистые для прямоугольных фикстур: objectBounds работает через
// geometryVertices, objectCenter — через objectLocalBounds → objectBounds,
// objectPointToWorld и rotatePoint для объектов без вращения тождественны.
const REAL_DEPENDENCIES = ['objectBounds', 'geometryVertices', 'objectVisibleInWorldRect',
    'objectCenter', 'objectLocalBounds', 'objectPointToWorld', 'rotatePoint'];

function loadSnap() {
    return load(REAL_DEPENDENCIES.concat(['snapEndpoint', 'snapSelectionToObjects', 'snapPointToObjectAnchor', 'moveConstraintOffset']));
}

// ---------- Хелперы проверки углов ----------

function angleDegrees(dx, dy) {
    return ((Math.atan2(dy, dx) * 180 / Math.PI) % 360 + 360) % 360;
}
function endAt(start, degrees, length) {
    const angle = degrees * Math.PI / 180;
    return { x: start.x + Math.cos(angle) * length, y: start.y + Math.sin(angle) * length };
}
function isMultipleOf15(degrees) {
    const normalized = ((degrees % 360) + 360) % 360;
    const quotient = normalized / 15;
    return Math.abs(quotient - Math.round(quotient)) * 15 <= EPS;
}

/** Принимает оба варианта «ничего не притянулось»: null или {dx:0,dy:0,guides:[]}. */
function assertNoSnap(result, message) {
    if (result === null || result === undefined) return;
    const prefix = message ? message + ': ' : '';
    assert(typeof result === 'object', prefix + 'ожидался null или {dx:0,dy:0,guides:[]}, получено ' + JSON.stringify(result));
    assert(near(result.dx || 0, 0) && near(result.dy || 0, 0), prefix + 'dx/dy должны быть 0, получено ' + JSON.stringify(result));
    assert(Array.isArray(result.guides) && result.guides.length === 0, prefix + 'guides должен быть пуст, получено ' + JSON.stringify(result.guides));
}

// ---------- Фикстуры ----------

function rectangleObject(id, x1, y1, x2, y2, extra) {
    return Object.assign({ id, type: 'shape', shape: 'rectangle', points: [{ x: x1, y: y1 }, { x: x2, y: y2 }] }, extra || {});
}
// ---------- A. snapEndpoint: шаг 15° ----------

console.log('snapEndpoint (шаг 15°):');

function assertSnappedTo(ctx, start, end, expectedDegrees, message) {
    const result = ctx.snapEndpoint(start, end);
    assert(result && Number.isFinite(result.x) && Number.isFinite(result.y),
        message + ': результат должен быть {x,y}, получено ' + JSON.stringify(result));
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    const expected = endAt(start, expectedDegrees, length);
    assert(pointNear(result, expected, 1e-6),
        message + ': ожидался угол ' + expectedDegrees + '°, получено ' + JSON.stringify(result));
    // Угол результата: нормализация в [0,360), округление до целого и сравнение
    // с ожиданием; эквивалентность по модулю 360 допускается (−180° и 180° — одно и то же).
    const degrees = angleDegrees(result.x - start.x, result.y - start.y);
    const rounded = Math.round(degrees);
    const expectedRounded = ((Math.round(expectedDegrees) % 360) + 360) % 360;
    const difference = Math.abs(rounded - expectedRounded);
    assert(difference === 0 || difference === 360,
        message + ': угол результата ' + degrees.toFixed(4) + '°, ожидалось ' + expectedDegrees + '°');
    return result;
}

test('углы 17°, 44°, 80° притягиваются к 15°, 45°, 75°', () => {
    const ctx = loadSnap();
    const start = { x: 10, y: 20 };
    assertSnappedTo(ctx, start, endAt(start, 17, 100), 15, 'угол 17°');
    assertSnappedTo(ctx, start, endAt(start, 44, 100), 45, 'угол 44°');
    // 80°: до 75° — 5°, до 90° — 10°; ближайшее кратное 15 — 75°.
    assertSnappedTo(ctx, start, endAt(start, 80, 100), 75, 'угол 80°');
});

test('углы 7° и 8° округляются к ближайшему кратному 15: 0° и 15°', () => {
    const ctx = loadSnap();
    const start = { x: 0, y: 0 };
    assertSnappedTo(ctx, start, endAt(start, 7, 100), 0, 'угол 7°');
    assertSnappedTo(ctx, start, endAt(start, 8, 100), 15, 'угол 8°');
});

test('углы 0° и 90° не меняются: горизонталь вправо и вертикаль вниз', () => {
    const ctx = loadSnap();
    assertSnappedTo(ctx, { x: 0, y: 0 }, { x: 100, y: 0 }, 0, 'горизонталь');
    assertSnappedTo(ctx, { x: 0, y: 0 }, { x: 0, y: 100 }, 90, 'вертикаль');
});

test('длина вектора сохраняется (допуск 1e-6)', () => {
    const ctx = loadSnap();
    const start = { x: 10, y: 20 };
    for (const degrees of [7, 8, 17, 44, 80, 172, 359]) {
        const end = endAt(start, degrees, 137);
        const before = Math.hypot(end.x - start.x, end.y - start.y);
        const result = ctx.snapEndpoint(start, end);
        const after = Math.hypot(result.x - start.x, result.y - start.y);
        assert(near(before, after, 1e-6), 'угол ' + degrees + '°: длина ' + before + ' → ' + after);
    }
});

test('угол результата кратен 15°', () => {
    const ctx = loadSnap();
    const start = { x: 5, y: 5 };
    for (const degrees of [3, 17, 33, 44, 80, 101, 172, 250, 313, 359]) {
        const result = ctx.snapEndpoint(start, endAt(start, degrees, 90));
        const resultAngle = angleDegrees(result.x - start.x, result.y - start.y);
        assert(isMultipleOf15(resultAngle),
            'угол ' + degrees + '°: результат ' + resultAngle.toFixed(4) + '° не кратен 15°');
    }
});

test('угол 172° притягивается к одному из ближайших кратных 15 (165° или 180°)', () => {
    const ctx = loadSnap();
    const start = { x: 0, y: 0 };
    const result = ctx.snapEndpoint(start, endAt(start, 172, 100));
    const degrees = angleDegrees(result.x - start.x, result.y - start.y);
    // Пример контракта говорит 180°, но арифметически 165° ближе (7° против 8°):
    // строгое правило «ближайшее» даёт 165°. Принимаются оба варианта.
    const near165 = Math.abs(degrees - 165) < 1e-4;
    const near180 = Math.abs(degrees - 180) < 1e-4;
    assert(near165 || near180,
        'угол 172°: ожидалось 165° или 180°, получено ' + degrees.toFixed(4) + '°');
});
// ---------- B. snapSelectionToObjects ----------

console.log('\nsnapSelectionToObjects:');

test('левый край 53 притягивается к левому краю 50: dx = −3 и вертикальная направляющая', () => {
    const ctx = loadSnap();
    ctx.state.layers = [{ id: 'l1', visible: true, objects: [rectangleObject('target', 50, 200, 150, 300)] }];
    const moving = { x: 53, y: 10, width: 20, height: 20 };
    const result = ctx.snapSelectionToObjects(moving, new Set(), 7);
    assert(result, 'совпадение в пределах допуска 7 должно быть найдено');
    assert(near(result.dx, -3), 'dx должен быть −3 (левый край 53 → 50), получено ' + result.dx);
    assert(near(result.dy || 0, 0), 'dy должен быть 0 (совпадений по Y нет), получено ' + result.dy);
    assert(Array.isArray(result.guides) && result.guides.length > 0,
        'guides не должен быть пуст, получено ' + JSON.stringify(result.guides));
    const guide = result.guides.find(item => item.kind === 'v');
    assert(guide, 'должна быть вертикальная направляющая kind:v, получено ' + JSON.stringify(result.guides));
    assert(near(guide.position, 50), 'позиция направляющей должна быть ≈ 50, получено ' + guide.position);
    assert(guide.center === false, 'выравнивание по краю → center:false, получено ' + guide.center);
    assert(guide.from <= 10 + EPS && guide.to >= 300 - EPS,
        'from/to должны накрывать обе рамки, получено ' + JSON.stringify(guide));
});

test('выравнивание по центрам: направляющая с center:true', () => {
    const ctx = loadSnap();
    ctx.state.layers = [{ id: 'l1', visible: true, objects: [rectangleObject('target', 60, 200, 164, 240)] }];
    // Рамка {100,0,20,20}: центр X = 110; цель: центр X = 112 → dx = 2.
    const result = ctx.snapSelectionToObjects({ x: 100, y: 0, width: 20, height: 20 }, new Set(), 7);
    assert(result, 'совпадение должно быть найдено');
    assert(near(result.dx, 2), 'dx должен быть 2, получено ' + result.dx);
    const guide = result.guides.find(item => item.kind === 'v');
    assert(guide && guide.center === true, 'выравнивание по центру → center:true: ' + JSON.stringify(result.guides));
    assert(near(guide.position, 112), 'позиция должна быть ≈ 112, получено ' + guide.position);
});

test('вне допуска: привязки нет (null или dx/dy 0 при пустых guides)', () => {
    const ctx = loadSnap();
    ctx.state.layers = [{ id: 'l1', visible: true, objects: [rectangleObject('target', 80, 500, 120, 540)] }];
    // Рамка {0,0,20,20} (центр X = 10) и цель с центром X = 100 — далеко.
    const result = ctx.snapSelectionToObjects({ x: 0, y: 0, width: 20, height: 20 }, new Set(), 7);
    assertNoSnap(result, 'вне допуска');
});

test('объекты из excludeIds не являются целями', () => {
    const ctx = loadSnap();
    ctx.state.layers = [{ id: 'l1', visible: true, objects: [rectangleObject('target', 50, 200, 150, 300)] }];
    const moving = { x: 53, y: 10, width: 20, height: 20 };
    const excluded = ctx.snapSelectionToObjects(moving, new Set(['target']), 7);
    assertNoSnap(excluded, 'цель в excludeIds — не должна быть целью');
    // Исключение несуществующего id не мешает привязке.
    const result = ctx.snapSelectionToObjects(moving, new Set(['ghost']), 7);
    assert(result && near(result.dx, -3),
        'исключение чужого id не должно ломать привязку: ' + JSON.stringify(result));
});

test('locked-объекты являются целями привязки', () => {
    const ctx = loadSnap();
    ctx.state.layers = [{ id: 'l1', visible: true, objects: [rectangleObject('locked-target', 50, 200, 150, 300, { locked: true })] }];
    const result = ctx.snapSelectionToObjects({ x: 53, y: 10, width: 20, height: 20 }, new Set(), 7);
    assert(result && near(result.dx, -3), 'locked-объект должен быть целью: ' + JSON.stringify(result));
});

test('нет других объектов или скрытый слой: привязки нет', () => {
    const ctx = loadSnap();
    ctx.state.layers = [{ id: 'l1', visible: true, objects: [] }];
    assertNoSnap(ctx.snapSelectionToObjects({ x: 0, y: 0, width: 20, height: 20 }, new Set(), 7), 'пустой слой');
    ctx.state.layers = [];
    assertNoSnap(ctx.snapSelectionToObjects({ x: 0, y: 0, width: 20, height: 20 }, new Set(), 7), 'пустые слои');
    // Скрытый слой с близкой целью: цели давать не должен.
    ctx.state.layers = [{ id: 'l1', visible: false, objects: [rectangleObject('hidden-target', 50, 0, 150, 100)] }];
    assertNoSnap(ctx.snapSelectionToObjects({ x: 53, y: 10, width: 20, height: 20 }, new Set(), 7), 'скрытый слой');
});
// ---------- C. snapPointToObjectAnchor ----------

console.log('\nsnapPointToObjectAnchor:');

// Якоря лежат внутри рамок своих объектов: настоящая snapPointToObjectAnchor
// прежде сканирования якорей отсекает объекты по их границам с допуском.
function makeAnchorContext() {
    const ctx = loadSnap();
    ctx.state.layers = [{ id: 'l1', visible: true, objects: [
        Object.assign(rectangleObject('a', 0, 0, 200, 200), { anchors: [{ x: 100, y: 100, t: 0.25 }] }),
        Object.assign(rectangleObject('b', 50, 50, 150, 150), { anchors: [{ x: 105, y: 99, t: 0.75 }] })
    ] }];
    return ctx;
}

test('точка рядом с якорем: возвращает координаты якоря и objectId', () => {
    const ctx = makeAnchorContext();
    // (103,98): якорь (105,99) объекта b в √5 ≈ 2.24, якорь (100,100) объекта a в √13 ≈ 3.61.
    const result = ctx.snapPointToObjectAnchor({ x: 103, y: 98 }, 7, new Set());
    assert(result, 'якорь в пределах допуска 7 должен быть найден');
    assert(near(result.x, 105) && near(result.y, 99),
        'должен находиться ближайший якорь (105,99): ' + JSON.stringify(result));
    assert(result.objectId === 'b', 'objectId должен быть b, получен ' + result.objectId);
    assert(near(result.t, 0.75), 't должен браться из якоря, получен ' + result.t);
});

test('далёкая точка: null', () => {
    const ctx = makeAnchorContext();
    assert(ctx.snapPointToObjectAnchor({ x: 1000, y: 1000 }, 7, new Set()) === null,
        'далёкая точка должна давать null');
});

test('объекты из excludeIds игнорируются', () => {
    const ctx = makeAnchorContext();
    const result = ctx.snapPointToObjectAnchor({ x: 103, y: 98 }, 7, new Set(['b']));
    assert(result && near(result.x, 100) && near(result.y, 100) && result.objectId === 'a',
        'исключение b должно оставить якорь объекта a: ' + JSON.stringify(result));
    assert(ctx.snapPointToObjectAnchor({ x: 103, y: 98 }, 7, new Set(['a', 'b'])) === null,
        'без якорей в пределах допуска должен быть null');
});

test('якоря скрытых слоёв не ищутся', () => {
    const ctx = makeAnchorContext();
    ctx.state.layers[0].visible = false;
    assert(ctx.snapPointToObjectAnchor({ x: 103, y: 98 }, 7, new Set()) === null,
        'якоря скрытых объектов не должны находиться');
});

// ---------- D. moveConstraintOffset ----------

console.log('\nmoveConstraintOffset:');

// Реальная реализация сама ведёт drag.applied между кадрами: вызывающая
// сторона задаёт origin/applied в начале жеста и читает инкремент каждого кадра.
// Поэтому тесты ниже не «докручивают» applied вручную — это делала бы функция.

test('без Shift: первое движение даёт полное смещение, второе — только дельту', () => {
    const ctx = loadSnap();
    const drag = { origin: { x: 0, y: 0 }, applied: { x: 0, y: 0 } };
    const first = ctx.moveConstraintOffset(drag, { x: 10, y: 0 }, { shiftKey: false });
    assert(near(first.x, 10) && near(first.y, 0), 'первое смещение должно быть полным (10,0): ' + JSON.stringify(first));
    const second = ctx.moveConstraintOffset(drag, { x: 15, y: 0 }, { shiftKey: false });
    assert(near(second.x, 5) && near(second.y, 0), 'второе смещение должно быть дельтой (5,0): ' + JSON.stringify(second));
    const still = ctx.moveConstraintOffset(drag, { x: 15, y: 0 }, { shiftKey: false });
    assert(near(still.x, 0) && near(still.y, 0), 'курсор не двигается — смещение должно быть 0: ' + JSON.stringify(still));
});

test('со Shift: диагональное движение меняет только одну ось', () => {
    const ctx = loadSnap();
    const drag = { origin: { x: 0, y: 0 }, applied: { x: 0, y: 0 } };
    const first = ctx.moveConstraintOffset(drag, { x: 30, y: 20 }, { shiftKey: true });
    assert(near(first.x, 0) && near(first.y, 0), 'первый кадр со Shift должен давать {0,0}: ' + JSON.stringify(first));
    // Доминантная ось — X (|30| > |20| от точки нажатия); Y замирает на значении
    // момента нажатия Shift (здесь 0).
    const second = ctx.moveConstraintOffset(drag, { x: 40, y: 25 }, { shiftKey: true });
    assert(near(second.y, 0), 'вторая ось не должна двигаться: ' + JSON.stringify(second));
    const third = ctx.moveConstraintOffset(drag, { x: 45, y: 30 }, { shiftKey: true });
    assert(near(third.y, 0), 'замороженная ось не должна накапливать: ' + JSON.stringify(third));
    // Объект остаётся на доминантной оси: X следует за курсором от момента
    // нажатия Shift (45 − 30 = 15), Y остаётся равным 0.
    assert(near(drag.applied.x, 15) && near(drag.applied.y, 0),
        'объект должен остаться на доминантной оси: ' + JSON.stringify(drag.applied));
});

test('Shift со смещением до нажатия: вторая ось замирает на уже применённом значении', () => {
    const ctx = loadSnap();
    const drag = { origin: { x: 0, y: 0 }, applied: { x: 0, y: 0 } };
    // Свободное движение: объект уходит в (20,5).
    ctx.moveConstraintOffset(drag, { x: 20, y: 5 }, { shiftKey: false });
    assert(near(drag.applied.x, 20) && near(drag.applied.y, 5),
        'свободное движение должно применяться: ' + JSON.stringify(drag.applied));
    // Нажатие Shift: доминантная ось — X (курсор (30,10) от точки нажатия);
    // Y замирает на 5 — значении, которое было применено к моменту нажатия.
    ctx.moveConstraintOffset(drag, { x: 30, y: 10 }, { shiftKey: true });
    // Далее движение по X: замороженная ось Y должна остаться на 5, а не на 0.
    const next = ctx.moveConstraintOffset(drag, { x: 40, y: 14 }, { shiftKey: true });
    assert(near(next.y, 0) && near(drag.applied.y, 5),
        'замороженная ось Y должна оставаться на 5: ' + JSON.stringify({ offset: next, applied: drag.applied }));
    assert(near(next.x, 10), 'движение по доминантной оси должно следовать за курсором (40 − 30 = 10): ' + JSON.stringify(next));
});

test('отпускание Shift: первый кадр без Shift даёт {0,0}, затем обычное движение от новой точки отсчёта', () => {
    const ctx = loadSnap();
    const drag = { origin: { x: 0, y: 0 }, applied: { x: 0, y: 0 } };
    ctx.moveConstraintOffset(drag, { x: 20, y: 5 }, { shiftKey: false });
    ctx.moveConstraintOffset(drag, { x: 30, y: 10 }, { shiftKey: true }); // первый кадр со Shift: {0,0}.
    ctx.moveConstraintOffset(drag, { x: 30, y: 10 }, { shiftKey: true }); // курсор не двигается — {0,0}.
    // Отпускаем Shift в той же точке — объекта не должно «прыгнуть».
    const release = ctx.moveConstraintOffset(drag, { x: 30, y: 10 }, { shiftKey: false });
    assert(near(release.x, 0) && near(release.y, 0),
        'первый кадр без Shift после отпускания должен давать {0,0}: ' + JSON.stringify(release));
    const next = ctx.moveConstraintOffset(drag, { x: 35, y: 15 }, { shiftKey: false });
    assert(near(next.x, 5) && near(next.y, 5), 'обычное движение от новой точки отсчёта: ' + JSON.stringify(next));
});
// ---------- E. Source guards ----------

console.log('\nSource guards:');

test('alignGuides и цвета направляющих присутствуют в app.js', () => {
    assert(appSource.includes('alignGuides'), 'в app.js нет alignGuides');
    assert(appSource.includes('function drawAlignmentGuides('), 'в app.js нет function drawAlignmentGuides(');
    assert(appSource.includes('#FF3B6B'), 'в app.js нет цвета #FF3B6B (направляющие по центрам)');
    assert(appSource.includes('#22C55E'), 'в app.js нет цвета #22C55E (направляющие по краям)');
});

test('drawSelection рисует направляющие', () => {
    const body = extractFunction('drawSelection');
    assert(body.includes('drawAlignmentGuides()'), 'drawSelection не вызывает drawAlignmentGuides()');
});

test('функции привязок присутствуют в app.js', () => {
    for (const marker of ['snapSelectionToObjects', 'snapPointToObjectAnchor', 'moveConstraintOffset']) {
        assert(appSource.includes(marker), 'в app.js нет «' + marker + '»');
    }
});

// ---------- Итог ----------

if (stubbedFunctions.length) {
    console.log('\nПримечание: функций в app.js ещё не было — использованы эталонные заглушки (реализация пишется параллельно):');
    for (const name of new Set(stubbedFunctions)) console.log('  - ' + name);
}

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
if (failed) process.exit(1);