/*
 * Тесты авто-привязки конекторов (v1.2.1, пункт 1.8 ТЗ).
 *
 * Проверяем «живой» авто-якорь: клик по телу фигуры не фиксирует точку,
 * а коннектор сам выбирает точку контура со стороны другого конца,
 * держит внешний зазор и следует за фигурой при её движении.
 *
 * Функции берутся из настоящего app.js и выполняются в vm-песочнице,
 * чтобы тест не требовал Electron/браузера.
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

/** Достаёт тело функции по имени (скобки считаются с учётом строк/комментариев). */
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

function makeSandbox(overrides = {}) {
    const hosts = overrides.hosts || {};
    const sandbox = {
        console,
        state: { width: 3, camera: { zoom: 1 } },
        // Контур: для тестов достаточно одной точки по направлению к цели.
        getNearestObjectT: (object, point) => ({
            x: point.x,
            y: point.y,
            t: 0.5,
            distance: 0
        }),
        objectOutlineMetrics: () => null,
        findObjectById: (id) => (hosts[id] ? { object: hosts[id] } : null),
        objectPointToWorld: (object, point) => ({ x: point.x, y: point.y }),
        worldPointToObject: (object, point) => ({ x: point.x, y: point.y }),
        connectorOutwardNormal: () => ({ x: 1, y: 0 }),
        objectCenter: (object) => ({ x: object?.centerX || 0, y: object?.centerY || 0 }),
        getObjectPointAtT: (object, t) => ({ x: Number(t) * 100, y: 0 }),
        getSolidMesh: () => null
    };
    Object.assign(sandbox, overrides.extra || {});
    return sandbox;
}

function loadFunctions(names, overrides = {}) {
    const sandbox = makeSandbox(overrides);
    const context = vm.createContext(sandbox);
    for (const name of names) {
        vm.runInContext(extractFunction(name), context);
    }
    return context;
}

console.log('Авто-якорь конектора:');

test('connectorAnchorDescriptor сохраняет { kind: "auto" }', () => {
    const ctx = loadFunctions(['connectorAnchorDescriptor']);
    const descriptor = ctx.connectorAnchorDescriptor({ type: 'shape' }, { kind: 'auto' }, 0.42);
    assert(descriptor && descriptor.kind === 'auto', 'ожидался kind:auto, получено ' + JSON.stringify(descriptor));
    assert(!('t' in descriptor), 'у auto-якоря не должно быть поля t');
});

test('connectorAnchorWorldPoint не возвращает координату для auto', () => {
    const ctx = loadFunctions(['connectorAnchorWorldPoint']);
    const point = ctx.connectorAnchorWorldPoint({ type: 'shape' }, { kind: 'auto' });
    assert(point === null, 'auto-якорь не должен иметь сохранённой точки');
});

test('connectorAutoAnchorLocalPoint берёт ближайшую точку контура', () => {
    const ctx = loadFunctions(['connectorAutoAnchorLocalPoint']);
    const local = ctx.connectorAutoAnchorLocalPoint({ type: 'shape' }, { x: 42, y: 7 });
    assert(local && local.x === 42 && local.y === 7, 'ожидалась точка (42,7), получено ' + JSON.stringify(local));
    assert(local.t === 0.5, 'ожидался t = 0.5');
});

test('connectorAutoAnchorWorldPoint переводит точку в мировые координаты', () => {
    const ctx = loadFunctions(['connectorAutoAnchorLocalPoint', 'connectorAutoAnchorWorldPoint']);
    const world = ctx.connectorAutoAnchorWorldPoint({ type: 'shape' }, { x: 10, y: 20 });
    assert(world && world.x === 10 && world.y === 20, 'получено ' + JSON.stringify(world));
});

test('connectorEndpointGap учитывает толщину и лежит в 6…24', () => {
    const ctx = loadFunctions(['connectorEndpointGap']);
    const thin = ctx.connectorEndpointGap({ width: 3 }, { width: 2 });
    const thick = ctx.connectorEndpointGap({ width: 20 }, { width: 10 });
    assert(thin >= 6 && thin <= 24, 'зазор вне диапазона: ' + thin);
    assert(thick >= 6 && thick <= 24, 'зазор вне диапазона: ' + thick);
    assert(thick > thin, 'толстый коннектор должен давать больший зазор');
});

test('два auto-кінця на одній фігурі дають різні точки', () => {
    const host = { id: 'host-1', type: 'shape', centerX: 0, centerY: 0 };
    const ctx = loadFunctions([
        'connectorAutoAnchorLocalPoint',
        'connectorEndpointGap',
        'connectorEndpointFallbackPoint',
        'connectorRawEndpointResolved',
        'connectorResolveEndpoints'
    ], { hosts: { 'host-1': host } });
    const connector = {
        from: { objectId: 'host-1', anchor: { kind: 'auto' }, x: 0, y: 0 },
        to: { objectId: 'host-1', anchor: { kind: 'auto' }, x: 0, y: 0 }
    };
    const resolved = ctx.connectorResolveEndpoints(connector);
    assert(resolved.from && resolved.to, 'концы не разрешились');
    assert(Math.hypot(resolved.from.x - resolved.to.x, resolved.from.y - resolved.to.y) > 1e-6,
        'авто-концы совпали: ' + JSON.stringify(resolved));
});

test('auto-конец смещается наружу от фигуры (есть зазор)', () => {
    const host = { id: 'host-1', type: 'shape', centerX: 0, centerY: 0 };
    const ctx = loadFunctions([
        'connectorAutoAnchorLocalPoint',
        'connectorEndpointGap',
        'connectorEndpointFallbackPoint',
        'connectorRawEndpointResolved',
        'connectorResolveEndpoints'
    ], {
        hosts: { 'host-1': host },
        extra: {
            // Точка контура = (10, 0), внешняя нормаль = (+1, 0).
            getNearestObjectT: () => ({ x: 10, y: 0, t: 0.5, distance: 0 })
        }
    });
    const connector = {
        from: { objectId: 'host-1', anchor: { kind: 'auto' }, x: 10, y: 0 },
        to: { x: 200, y: 0 }
    };
    const resolved = ctx.connectorResolveEndpoints(connector);
    assert(resolved.from.x > 10, 'конец не смещён наружу: ' + resolved.from.x);
    assert(resolved.from.y === 0, 'смещение должно идти по нормали');
});

test('обычный (не auto) якорь не смещается', () => {
    const host = { id: 'host-1', type: 'shape', centerX: 0, centerY: 0 };
    const ctx = loadFunctions([
        'connectorAutoAnchorLocalPoint',
        'connectorEndpointGap',
        'connectorEndpointFallbackPoint',
        'connectorRawEndpointResolved',
        'connectorResolveEndpoints'
    ], {
        hosts: { 'host-1': host },
        extra: {
            getNearestObjectT: () => ({ x: 10, y: 0, t: 0.5, distance: 0 }),
            connectorAnchorWorldPoint: () => ({ x: 5, y: 5 })
        }
    });
    const connector = {
        from: { objectId: 'host-1', anchor: { kind: 'vertex', index: 0 }, x: 5, y: 5 },
        to: { x: 200, y: 0 }
    };
    const resolved = ctx.connectorResolveEndpoints(connector);
    assert(resolved.from.x === 5 && resolved.from.y === 5,
        'закреплённый якорь должен остаться на месте: ' + JSON.stringify(resolved.from));
});

console.log('\nSource guards:');

test('допуск точного якоря увеличен до 20 px', () => {
    assert(/const CONNECTOR_ANCHOR_SNAP_SCREEN = 20;/.test(appSource),
        'CONNECTOR_ANCHOR_SNAP_SCREEN должен быть 20');
});

test('клик по телу фигуры создаёт auto-якорь', () => {
    assert(/anchorData: \{ kind: 'auto' \}/.test(appSource),
        'в connectorSnapTarget нет anchorData: { kind: "auto" }');
    assert(/anchor: false,/.test(appSource), 'в connectorSnapTarget нет ветки anchor: false');
});

test('connectorEndpointForTarget сохраняет auto-дескриптор', () => {
    assert(/const isAuto = target\.anchorData\?\.kind === 'auto';/.test(appSource),
        'connectorEndpointForTarget не различает auto-якоря');
});

test('bindFreeConnectorEndpoint больше не превращает авто-якорь в edge', () => {
    const start = appSource.indexOf('function bindFreeConnectorEndpoint');
    const body = appSource.slice(start, start + 1200);
    assert(/endpoint\.anchor = \{ kind: 'auto' \};/.test(body),
        'свободный конец внутри фигуры должен становиться auto-якорем');
});

test('маршрут считается через connectorResolveEndpoints', () => {
    const start = appSource.indexOf('function connectorRouteGeometry');
    const body = appSource.slice(start, start + 600);
    assert(/connectorResolveEndpoints\(connector\)/.test(body),
        'connectorRouteGeometry должен разрешать концы парой');
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
if (failed) process.exit(1);
