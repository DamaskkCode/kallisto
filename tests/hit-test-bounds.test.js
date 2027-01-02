/*
 * Хит-тест: дешёвый предфильтр по закешированным границам не должен менять
 * результат выбора.
 *
 * findObjectAt() отсеивает объекты по прямоугольнику (cachedObjectBounds) до
 * перебора точек штриха — иначе клик на доске в 5000 штрихов перебирает
 * ~300 тыс. сегментов. Тест берёт настоящие функции из app.js и сравнивает
 * новый поиск со старой реализацией (без предфильтра) на плотной сетке точек:
 * результаты обязаны совпадать объект-в-объект.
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
    try { fn(); passed++; console.log('  ✓ ' + name); }
    catch (error) { failed++; console.log('  ✗ ' + name + '\n      ' + error.message); }
}

/** Исходник функции из app.js по имени (со скобками). */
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

// ---------- Sandbox ----------

const sandbox = {
    console, Math, JSON, Number, String, Boolean, Array, Object, Set, Map, Date,
    Infinity, NaN, isFinite, isNaN, parseFloat, parseInt
};
sandbox.global = sandbox;
sandbox.window = sandbox;
vm.createContext(sandbox);

sandbox.state = {
    camera: { x: 0, y: 0, zoom: 1 },
    layers: [],
    width: 3,
    lineStyle: 'solid',
    emojiSize: 72
};
sandbox.objectBoundsMemo = new WeakMap();
sandbox.objectBoundsEpoch = 0;
sandbox.TEXT_CACHE_INK_PAD_RATIO = 1;
sandbox.textRenderSize = (object, size) => Math.max(1, Number(size != null ? size : object?.size) || 16);

// ---- Подменённые зависимости отрисовки/раскладки ----
sandbox.measureRichLine = (text, object) => String(text || '').length * ((Number(object?.size) || 32) / 2);
sandbox.splitWordForWidth = () => null;
/** Детерминированная раскладка: один символ — половина кегля, строки по 32 px. */
sandbox.textLayout = (object) => {
    const text = String(object.text || '');
    const lines = text.length ? text.split('\n') : [];
    const lineWidths = lines.map(line => sandbox.measureRichLine(line, object));
    return {
        key: 'test',
        lines,
        lineWidths,
        lineEmoji: [],
        lineInk: lines.map(() => ({ ascent: 14, descent: 6 })),
        cell: { side: 16 },
        lineHeight: 32,
        topPad: 0,
        baselineOffset: 24,
        contentHeight: Math.max(1, lines.length * 32),
        inkOverhang: 2
    };
};
sandbox.geometryVertices = (object) => object.vertices || object.points || [];
sandbox.connectorSamplePoints = (connector) => connector.points || [];
sandbox.connectorCapSize = () => 14;
sandbox.connectorLabelLayout = () => null;
sandbox.connectorLabelContainsPoint = () => false;
// Кривая по вузлам в этом наборе не участвует: заглушки для objectHit/objectBounds.
sandbox.isNodeCurve = object => Boolean(object && object.type === 'curve' && !object.brush);
sandbox.nodeCurveSamplePoints = object => (object && object.points) || [];

const EXPORTED = [
    'hitTestBoundsReach', 'cachedObjectBounds', 'getStaticCacheObjectBounds',
    'getExportObjectBounds', 'textVisualBounds', 'textContentBounds', 'textFrameBounds', 'textFillPadding',
    'objectBounds', 'objectCenter', 'rotatePoint', 'toObjectSpace', 'unionWorldRects',
    'arcBounds', 'arcStartAngle', 'arcSweepRadians',
    'findObjectAt', 'objectHit', 'distanceToSegment', 'pointInPolygon',
    'connectorBounds',
    // Модель ориентированных границ (ТЗ §3.2): хит-тест фильтрует по мировому
    // AABB повёрнутого объекта, поэтому нужна вся цепочка OBB-помощников.
    'objectWorldBounds', 'objectOrientedBounds', 'objectLocalBounds',
    'frameCorners', 'normalizeAngleRad', 'solidMeshBounds'
];

const constMatch = appSource.match(/const HIT_TEST_NO_STROKE_PAD = new Set\(\[[^\]]*\]\);/);
assert.ok(constMatch, 'в app.js должна быть константа HIT_TEST_NO_STROKE_PAD');

// Эталон: та же логика поиска, но БЕЗ предфильтра по границам.
const REFERENCE = `
function referenceFindObjectAt(point) {
    const tolerance = 9 / state.camera.zoom;
    for (let layerIndex = state.layers.length - 1; layerIndex >= 0; layerIndex--) {
        const layer = state.layers[layerIndex];
        if (!layer.visible) continue;
        for (let objectIndex = layer.objects.length - 1; objectIndex >= 0; objectIndex--) {
            const object = layer.objects[objectIndex];
            if (object.type === 'connector' && objectHit(point, object, tolerance)) return { layerId: layer.id, id: object.id };
        }
    }
    let textFallback = null;
    for (let layerIndex = state.layers.length - 1; layerIndex >= 0; layerIndex--) {
        const layer = state.layers[layerIndex];
        if (!layer.visible) continue;
        for (let objectIndex = layer.objects.length - 1; objectIndex >= 0; objectIndex--) {
            const object = layer.objects[objectIndex];
            if (object.type === 'connector') continue;
            if (object.type === 'text') {
                if (objectHit(point, object, tolerance, true)) return { layerId: layer.id, id: object.id };
                if (!textFallback && objectHit(point, object, tolerance)) textFallback = { layerId: layer.id, id: object.id };
            } else if (objectHit(point, object, tolerance)) {
                return { layerId: layer.id, id: object.id };
            }
        }
    }
    return textFallback;
}
`;

const script = constMatch[0] + '\n' + EXPORTED.map(extractFunction).join('\n\n');
vm.runInContext(
    script + REFERENCE + '\nthis.__api = { ' + [...EXPORTED, 'referenceFindObjectAt'].join(', ') + ' };',
    sandbox
);
const api = sandbox.__api;

// ---------- Фикстура ----------

function makeObject() {
    const objects = [];
    const strokePoints = [];
    for (let index = 0; index < 24; index++) {
        strokePoints.push({ x: 100 + index * 8, y: 100 + Math.sin(index / 2) * 26 });
    }
    objects.push({ id: 'st1', type: 'stroke', points: strokePoints, width: 6, color: '#111' });
    objects.push({
        id: 'st2', type: 'stroke', points: [{ x: 320, y: 120 }, { x: 360, y: 90 }, { x: 400, y: 150 }, { x: 440, y: 120 }],
        width: 2, rotation: 0.6
    });
    objects.push({ id: 'ln1', type: 'line', points: [{ x: 500, y: 100 }, { x: 700, y: 100 }], width: 3 });
    objects.push({
        id: 'rect1', type: 'shape', shape: 'rectangle', closed: true, fill: true,
        points: [{ x: 100, y: 300 }, { x: 210, y: 300 }, { x: 210, y: 390 }, { x: 100, y: 390 }], width: 2
    });
    objects.push({ id: 'circ1', type: 'shape', shape: 'circle', points: [{ x: 400, y: 330 }, { x: 460, y: 330 }], width: 2 });
    objects.push({ id: 'ell1', type: 'shape', shape: 'ellipse', points: [{ x: 600, y: 300 }, { x: 760, y: 380 }], width: 2 });
    objects.push({ id: 'arc1', type: 'shape', shape: 'arc', points: [{ x: 900, y: 330 }, { x: 960, y: 330 }], arcAngle: 120, width: 2 });
    objects.push({
        id: 'tx1', type: 'text', text: 'Hello world', x: 100, y: 480, width: 240, height: 0,
        size: 32, align: 'left', rotation: 0, autoWidth: true
    });
    objects.push({
        id: 'tx2', type: 'text', text: 'Мир', x: 460, y: 480, width: 180, height: 60,
        size: 26, align: 'center', rotation: 0.35, autoWidth: false
    });
    objects.push({ id: 'im1', type: 'image', x: 800, y: 460, width: 200, height: 120, rotation: 0 });
    objects.push({ id: 'vd1', type: 'video', x: 1050, y: 460, width: 200, height: 120 });
    objects.push({ id: 'em1', type: 'emoji', x: 400, y: 520, width: 64, height: 64 });
    objects.push({ id: 'gr1', type: 'graph', x: 620, y: 80, width: 300, height: 220, functions: [] });
    objects.push({
        id: 'cn1', type: 'connector', points: [{ x: 1200, y: 120 }, { x: 1320, y: 420 }],
        width: 3, startCap: 'arrow', endCap: 'arrow'
    });
    return objects;
}

sandbox.state.layers = [
    { id: 'layer-1', name: 'One', visible: true, objects: makeObject() },
    { id: 'layer-2', name: 'Two', visible: true, objects: [{ id: 'st3', type: 'stroke', points: [{ x: 200, y: 620 }, { x: 320, y: 660 }], width: 4 }] },
    { id: 'layer-3', name: 'Hidden', visible: false, objects: [{ id: 'hidden-1', type: 'image', x: 0, y: 0, width: 4000, height: 4000 }] }
];

/** Прогон нового поиска и приведение результата к стабильному виду. */
function find(point) {
    const hit = api.findObjectAt(point);
    return hit ? { layerId: hit.layer.id, id: hit.object.id } : null;
}

function reference(point) {
    return api.referenceFindObjectAt(point);
}

// Точки: вокруг каждого объекта (рамка, края, зазоры 1..20 px) + общая сетка.
function samplePoints() {
    const points = [];
    const seen = new Set();
    const push = (x, y) => {
        const key = `${Math.round(x * 100)},${Math.round(y * 100)}`;
        if (seen.has(key)) return;
        seen.add(key);
        points.push({ x, y });
    };
    const offsets = [-20, -12, -8, -3, -1, 0, 1, 3, 8, 12, 20];
    for (const layer of sandbox.state.layers) {
        for (const object of layer.objects) {
            const bounds = api.cachedObjectBounds(object);
            if (!bounds) continue;
            const xs = [bounds.x, bounds.x + bounds.width / 2, bounds.x + bounds.width];
            const ys = [bounds.y, bounds.y + bounds.height / 2, bounds.y + bounds.height];
            for (const x of xs) for (const y of ys) for (const dx of offsets) for (const dy of offsets) push(x + dx, y + dy);
            if (Array.isArray(object.points)) {
                for (const point of object.points) push(point.x, point.y);
            }
        }
    }
    for (let x = 0; x <= 1400; x += 17) for (let y = 0; y <= 700; y += 17) push(x, y);
    return points;
}

// ---------- Тесты ----------

console.log('hit-test bounds prefilter');

test('предфильтр не меняет выбор ни в одной точке (эталон = старая логика)', () => {
    const points = samplePoints();
    const mismatches = [];
    for (const point of points) {
        const expected = reference(point);
        const actual = find(point);
        if (JSON.stringify(expected) !== JSON.stringify(actual)) {
            mismatches.push({ point, expected, actual });
            if (mismatches.length >= 5) break;
        }
    }
    assert.deepStrictEqual(mismatches, [], 'расхождения предфильтра: ' + JSON.stringify(mismatches.slice(0, 3)));
    assert.ok(points.length > 2000, 'выборка точек должна быть плотной, получили ' + points.length);
});

test('клик рядом с концом толстого штриха по-прежнему попадает в него', () => {
    const stroke = sandbox.state.layers[0].objects[0];
    const last = stroke.points[stroke.points.length - 1];
    // tolerance 9 + width 6 = 15 px радиуса вокруг сегмента.
    const point = { x: last.x + 8, y: last.y + 8 };
    assert.strictEqual(JSON.stringify(find(point)), JSON.stringify(reference(point)), 'предфильтр не должен расходиться с эталоном');
    const hit = find(point);
    assert.ok(hit && hit.id === 'st1', 'ожидался штрих st1, получили ' + JSON.stringify(hit));
});

test('клик по пустой части текстовой рамки ловит текстовый блок (fallback)', () => {
    // Текст «Hello world» занимает ~176 px из 240 — кликаем в правую пустую часть.
    const hit = find({ x: 100 + 230, y: 480 + 20 });
    assert.ok(hit && hit.id === 'tx1', 'ожидался tx1, получили ' + JSON.stringify(hit));
});

test('невидимый слой не участвует в поиске', () => {
    assert.strictEqual(find({ x: 2000, y: 2000 }), null);
    const hiddenHit = find({ x: 100, y: 100 });
    assert.ok(!hiddenHit || hiddenHit.layerId !== 'layer-3', 'объект скрытого слоя не должен выбираться');
});

test('предфильтр отсекает далёкие объекты по границам', () => {
    const far = { x: 5000, y: 5000 };
    for (const layer of sandbox.state.layers) {
        if (!layer.visible) continue;
        for (const object of layer.objects) {
            assert.strictEqual(api.hitTestBoundsReach(far, object, 9), false, 'объект ' + object.id + ' не должен считаться достижимым');
        }
    }
});

test('предфильтр считает достижимой любую точку внутри границ', () => {
    for (const layer of sandbox.state.layers) {
        if (!layer.visible) continue;
        for (const object of layer.objects) {
            const bounds = api.cachedObjectBounds(object);
            if (!bounds) continue;
            const point = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
            assert.strictEqual(api.hitTestBoundsReach(point, object, 9), true, 'центр границ объекта ' + object.id + ' должен быть достижим');
        }
    }
});

test('source guard: findObjectAt использует предфильтр в обоих проходах', () => {
    const body = extractFunction('findObjectAt');
    const uses = body.split('hitTestBoundsReach(').length - 1;
    assert.strictEqual(uses, 2, 'ожидалось 2 вызова hitTestBoundsReach (коннекторы и общий проход), найдено ' + uses);
    const filterAt = body.lastIndexOf('hitTestBoundsReach(');
    const preciseAt = body.indexOf('objectHit(point, object, tolerance, true)');
    assert.ok(filterAt > 0 && preciseAt > filterAt, 'предфильтр должен стоять до перебора точек текста/штриха');
    // Коннекторный проход: предфильтр и objectHit в одном условии.
    assert.ok(/hitTestBoundsReach\(point, object, tolerance\)\s*&&\s*objectHit\(point, object, tolerance\)/.test(body),
        'коннекторный проход должен фильтроваться по границам до objectHit');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
