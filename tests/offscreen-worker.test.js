/*
 * R2: фоновий рендер тайлів у Worker через OffscreenCanvas (?renderer=offscreen).
 *
 * Тести вирізують справжні функції з app.js і женуть їх у vm (той самий патерн,
 * що й у tests/tile-cache.test.js), плюс smoke-прогін згенерованого воркер-бандлу
 * зі стабами (self/OffscreenCanvas/createImageBitmap/fetch/FontFace).
 *
 * Покрывается:
 *   1) флаг ?renderer=offscreen / localStorage (default off; сховище, що кидає —
 *      false); offscreen автоматично ввімикає тайловий режим (source-assert);
 *   2) предикат offscreenActive (умови fallback на R1);
 *   3) offscreenBuildStep: ≤1 запит на кадр, ліміт in-flight, гейт ресурсів,
 *      форма запиту (mode 'tile' — flush покритий повною перебудовою);
 *   4) offscreenHandleBuilt: успіх → блить+close; cancelled/stale/revision/
 *      unknown — відкидання із закриттям бітмапа;
 *   5) offscreenFail: console.warn + terminate + очищення in-flight + build=null;
 *   6) BFS-замкнення на справжньому джерелі app.js (drift-gate): рендер-ядро в
 *      замкненні, усі функції витягуються, немає конфліктів імен з емодзі-шімом;
 *   7) воркер-бандл: компіляція (vm.Script) + smoke-прогін у node
 *      (init→ready, resource→register, build→built: stroke та text+емодзі).
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const appSource = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const surfaceSource = fs.readFileSync(path.join(ROOT, 'board-surface.js'), 'utf8');
const unitSource = fs.readFileSync(path.join(ROOT, 'unit-circle-layout.js'), 'utf8');
const emojiSource = fs.readFileSync(path.join(ROOT, 'emoji.js'), 'utf8');

let passed = 0;
let failed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log('  ✓ ' + name); }
    catch (error) { failed++; console.log('  ✗ ' + name + '\n      ' + (error && error.stack ? error.stack.split('\n').slice(0, 3).join('\n      ') : error)); }
}
const asyncQueue = [];
function testAsync(name, fn) { asyncQueue.push([name, fn]); }

/** Исходник функции из app.js (со скобками) — same as tile-cache.test.js,
 *  плюс перестрибування списку параметрів (дефолти з {} ламають наївний
 *  пошук першого '{' — див. offscreenFunctionBodyBounds в app.js). */
function extractFunction(name) {
    const marker = `function ${name}(`;
    const fnStart = appSource.indexOf(marker);
    assert.ok(fnStart >= 0, `Функция ${name} не найдена в app.js`);
    // async-префікс перед 'function' входить у видобутий текст (інакше await
    // у тілі дає SyntaxError у vm).
    let start = fnStart;
    const asyncMatch = appSource.slice(Math.max(0, fnStart - 10), fnStart).match(/async\s+$/);
    if (asyncMatch) start -= asyncMatch[0].length;
    // 1. Перестрибнути список параметрів.
    let depth = 0;
    let quote = '';
    let index = fnStart + marker.length - 1; // '(' — відкриття параметрів
    for (; index < appSource.length; index++) {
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
        if (char === '/' && appSource[index + 1] === '*') {
            index = appSource.indexOf('*/', index) + 1;
            continue;
        }
        if (char === '(') depth++;
        else if (char === ')') { depth--; if (depth === 0) break; }
    }
    // 2. Перший не-пробіл після ')' — '{' тіла.
    let bodyStart = -1;
    for (let j = index + 1; j < appSource.length; j++) {
        const char = appSource[j];
        if (char === '{') { bodyStart = j; break; }
        if (char === ' ' || char === '\t' || char === '\r' || char === '\n') continue;
        if (char === '/' && appSource[j + 1] === '/') {
            while (j < appSource.length && appSource[j] !== '\n') j++;
            continue;
        }
        if (char === '/' && appSource[j + 1] === '*') { j = appSource.indexOf('*/', j) + 1; continue; }
        break;
    }
    assert.ok(bodyStart >= 0, `Тіло функції ${name} не знайдено`);
    // 3. Balance-скан тіла.
    depth = 0;
    let started = false;
    quote = '';
    for (let k = bodyStart; k < appSource.length; k++) {
        const char = appSource[k];
        if (quote) {
            if (char === '\\') k++;
            else if (char === quote) quote = '';
            continue;
        }
        if (char === '"' || char === "'" || char === '`') { quote = char; continue; }
        if (char === '/' && appSource[k + 1] === '/') {
            while (k < appSource.length && appSource[k] !== '\n') k++;
            continue;
        }
        if (char === '/' && appSource[k + 1] === '*') { k = appSource.indexOf('*/', k) + 1; continue; }
        if (char === '{') { depth++; started = true; continue; }
        if (char === '}') {
            depth--;
            if (started && depth === 0) return appSource.slice(start, k + 1);
        }
    }
    throw new Error(`Не удалось разобрать тело функции ${name}`);
}

// ---------- 1. Флаг ----------

function flagFn() {
    // URLSearchParams — не ECMAScript-бібліотка, у голому vm-контексті її немає
    return vm.runInNewContext(extractFunction('offscreenRendererFlagEnabled') + '\noffscreenRendererFlagEnabled;', { URLSearchParams });
}

test('offscreenRendererFlagEnabled: ?renderer=offscreen вмикає, default off', () => {
    const fn = flagFn();
    assert.strictEqual(fn('?renderer=offscreen', null), true);
    assert.strictEqual(fn('?renderer=offscreen&x=1', null), true);
    assert.strictEqual(fn('?renderer=webgl', null), false);
    assert.strictEqual(fn('', null), false);
    assert.strictEqual(fn('?cache=tiles', null), false);
});

test('offscreenRendererFlagEnabled: localStorage key, default off', () => {
    const fn = flagFn();
    const storage = { getItem: key => (key === 'kallisto.renderer.offscreen' ? '1' : null) };
    assert.strictEqual(fn('', storage), true);
    assert.strictEqual(fn('', { getItem: () => null }), false);
    assert.strictEqual(fn('', { getItem: () => '0' }), false);
});

test('offscreenRendererFlagEnabled: сховище, що кидає — false (без падіння)', () => {
    const fn = flagFn();
    const throwing = { getItem() { throw new Error('denied'); } };
    assert.strictEqual(fn('?renderer=offscreen', throwing), true, 'URL-флаг читається до сховища');
    assert.strictEqual(fn('', throwing), false);
});

test('offscreen автоматично ввімикає тайловий режим (source-level)', () => {
    assert.ok(
        /const tileCacheEnabled = tileCacheFlagEnabled\(window\.location\.search, window\.localStorage\) \|\| offscreenRendererEnabled;/.test(appSource),
        'tileCacheEnabled = tileCacheFlagEnabled(...) || offscreenRendererEnabled'
    );
    assert.ok(
        /const offscreenRendererEnabled = offscreenRendererFlagEnabled\(window\.location\.search, window\.localStorage\);/.test(appSource),
        'offscreenRendererEnabled читає флаг (default off)'
    );
});

// ---------- 2. offscreenActive ----------

function makeActiveSandbox(overrides) {
    const sandbox = Object.assign({
        offscreenRendererEnabled: true,
        offscreenBroken: false,
        offscreenWorkerReady: true,
        offscreenWorker: { dummy: true }
    }, overrides || {});
    sandbox.window = sandbox;
    sandbox.global = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(extractFunction('offscreenActive') + '\nthis.__api = { offscreenActive };', sandbox);
    return sandbox;
}

test('offscreenActive: флаг+воркер+ready — true; broken/not-ready/нема воркера — false', () => {
    assert.strictEqual(makeActiveSandbox().__api.offscreenActive(), true);
    assert.strictEqual(makeActiveSandbox({ offscreenRendererEnabled: false }).__api.offscreenActive(), false, 'флаг вимкн.');
    assert.strictEqual(makeActiveSandbox({ offscreenBroken: true }).__api.offscreenActive(), false, 'воркер зламався');
    assert.strictEqual(makeActiveSandbox({ offscreenWorkerReady: false }).__api.offscreenActive(), false, 'воркер не ready');
    assert.strictEqual(makeActiveSandbox({ offscreenWorker: null }).__api.offscreenActive(), false, 'воркера немає');
});

// ---------- 3. offscreenBuildStep ----------

function makeBuildSandbox() {
    const posted = [];
    const sandbox = {
        console, Math, JSON, Number, String, Array, Object, Set, Map,
        TILE_CACHE_OFFSCREEN_MAX_INFLIGHT: 2,
        offscreenInflight: new Map(),
        offscreenReqSeq: 0,
        boardContentRevision: 5,
        renderScale: 1,
        state: { camera: { x: 10, y: 20, zoom: 2 } },
        offscreenWorker: { postMessage: msg => posted.push(msg) },
        offscreenStateSnapshot: () => ({ camera: { x: 10, y: 20, zoom: 2 } }),
        tileCacheTileItems: (cache, tile) => [{ id: 'item-' + tile.cellKey }],
        offscreenFail: () => { sandbox.__failed = true; },
        __posted: posted
    };
    sandbox.window = sandbox;
    sandbox.global = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(extractFunction('offscreenBuildStep') + '\nthis.__api = { offscreenBuildStep };', sandbox);
    return sandbox;
}

function makeQueueTile(cellKey, extra) {
    return Object.assign({
        cellKey, col: 0, row: 0, worldX: 0, worldY: 0,
        dirty: true, complete: false, queued: true, build: null, pendingRects: []
    }, extra || {});
}

test('offscreenBuildStep: ≤1 запит на кадр із черги з 3 тайлів', () => {
    const sandbox = makeBuildSandbox();
    const cache = { buildQueue: [makeQueueTile('a'), makeQueueTile('b'), makeQueueTile('c')], offscreenPendingResources: 0 };
    assert.strictEqual(sandbox.__api.offscreenBuildStep(cache), true);
    assert.strictEqual(sandbox.__posted.length, 1, 'один запит за один виклик (один кадр)');
    assert.strictEqual(sandbox.__posted[0].cellKey, 'a');
    // Другий виклик: перший тайл in-flight → другий отримує запит
    assert.strictEqual(sandbox.__api.offscreenBuildStep(cache), true);
    assert.strictEqual(sandbox.__posted.length, 2);
    assert.strictEqual(sandbox.__posted[1].cellKey, 'b');
});

test('offscreenBuildStep: ліміт in-flight (TILE_CACHE_OFFSCREEN_MAX_INFLIGHT=2)', () => {
    const sandbox = makeBuildSandbox();
    const cache = { buildQueue: [makeQueueTile('a'), makeQueueTile('b'), makeQueueTile('c')], offscreenPendingResources: 0 };
    sandbox.__api.offscreenBuildStep(cache);
    sandbox.__api.offscreenBuildStep(cache);
    assert.strictEqual(sandbox.offscreenInflight.size, 2);
    assert.strictEqual(sandbox.__api.offscreenBuildStep(cache), false, 'in-flight ліміт — третього запита немає');
    assert.strictEqual(sandbox.__posted.length, 2);
});

test('offscreenBuildStep: гейт незавершених пушів ресурсів', () => {
    const sandbox = makeBuildSandbox();
    const cache = { buildQueue: [makeQueueTile('a')], offscreenPendingResources: 1 };
    assert.strictEqual(sandbox.__api.offscreenBuildStep(cache), false, 'пуш ресурсів ще не завершився');
    assert.strictEqual(sandbox.__posted.length, 0);
    cache.offscreenPendingResources = 0;
    assert.strictEqual(sandbox.__api.offscreenBuildStep(cache), true);
});

test('offscreenBuildStep: форма запиту — mode tile, revision, camera, items, state', () => {
    const sandbox = makeBuildSandbox();
    // Тайл із pendingRects (flush-кандидат) — mode лишається 'tile' (flush покритий
    // повною перебудовою; див. коментар до offscreenBuildStep).
    const tile = makeQueueTile('a', { complete: true, pendingRects: [{ x: 0, y: 0, width: 10, height: 10 }] });
    const cache = { buildQueue: [tile], offscreenPendingResources: 0, scale: 2, ratio: 1, layerKey: 'l', pageKey: 'p', selectionKey: 's' };
    assert.strictEqual(sandbox.__api.offscreenBuildStep(cache), true);
    const req = sandbox.__posted[0];
    assert.strictEqual(req.type, 'build');
    assert.strictEqual(req.reqId, 1);
    assert.strictEqual(req.mode, 'tile');
    assert.strictEqual(req.cellKey, 'a');
    assert.strictEqual(req.col, 0);
    assert.strictEqual(req.row, 0);
    assert.strictEqual(req.revision, 5);
    assert.strictEqual(req.scale, 2);
    assert.strictEqual(req.ratio, 1);
    assert.strictEqual(req.layerKey, 'l');
    assert.strictEqual(req.pageKey, 'p');
    assert.strictEqual(req.selectionKey, 's');
    assert.strictEqual(req.renderScale, 1);
    assert.strictEqual(req.lang, 'uk', 'WBI18N відсутній — default uk');
    // deepEqual (не strict): об'єкти створюються всередині vm-контексту —
    // прототипи Object різні між realm-ами, структура ідентична.
    assert.deepEqual(req.camera, { x: 10, y: 20, zoom: 2 });
    assert.deepEqual(req.state, { camera: { x: 10, y: 20, zoom: 2 } });
    assert.deepEqual(req.items, [{ id: 'item-a' }], 'items — з tileCacheTileItems');
    assert.strictEqual(req.rects, null);
    assert.strictEqual(req.budgetMs, null);
    // Локальний стан тайла: build з inFlight + запис в offscreenInflight
    assert.strictEqual(tile.build.inFlight, true);
    assert.strictEqual(tile.build.active, true);
    assert.strictEqual(tile.build.stale, false);
    assert.strictEqual(tile.build.reqId, 1);
    const entry = sandbox.offscreenInflight.get(1);
    assert.strictEqual(entry.tile, tile);
    assert.strictEqual(entry.cellKey, 'a');
    assert.strictEqual(entry.revision, 5);
});

test('offscreenBuildStep: тайл з in-flight build пропускається', () => {
    const sandbox = makeBuildSandbox();
    const busy = makeQueueTile('busy', { build: { reqId: 0, inFlight: true, active: true } });
    const ready = makeQueueTile('ready');
    const cache = { buildQueue: [busy, ready], offscreenPendingResources: 0 };
    assert.strictEqual(sandbox.__api.offscreenBuildStep(cache), true);
    assert.strictEqual(sandbox.__posted.length, 1);
    assert.strictEqual(sandbox.__posted[0].cellKey, 'ready');
});

// ---------- 4. offscreenHandleBuilt ----------

function makeBuiltSandbox(setup) {
    const recorder = { drawImageCalls: [], closeCount: 0, afterBuildStepCalls: 0 };
    const tileCtx = {
        setTransform() {},
        clearRect() {},
        drawImage(source, x, y) { recorder.drawImageCalls.push({ source, x, y }); }
    };
    const sandbox = {
        console, Math, Set, Map,
        offscreenInflight: new Map(),
        tileCache: null,
        boardContentRevision: 5,
        tileCacheAfterBuildStep: () => { recorder.afterBuildStepCalls++; },
        tileCacheKey: () => 'key',
        __recorder: recorder
    };
    sandbox.window = sandbox;
    sandbox.global = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(extractFunction('offscreenHandleBuilt') + '\nthis.__api = { offscreenHandleBuilt };', sandbox);
    const result = setup(sandbox, recorder, tileCtx);
    return { sandbox, recorder, tileCtx, result };
}

function makeBitmap(recorder) {
    return {
        width: 520, height: 520, complete: true,
        close() { recorder.closeCount++; }
    };
}

test('offscreenHandleBuilt: успіх — блить bitmap у тайл, close, стан завершено', () => {
    const { sandbox, recorder } = makeBuiltSandbox((sb, rec, tileCtx) => {
        const tile = makeQueueTile('a', { ctx: tileCtx, size: 520, dirty: true, complete: false });
        const cache = { tiles: new Map([['a', tile]]), buildQueue: [tile] };
        sb.tileCache = cache;
        tile.build = { reqId: 1, revision: 5, inFlight: true, active: true, stale: false };
        sb.offscreenInflight.set(1, { tile, cache, cellKey: 'a', revision: 5 });
        sb.__api.offscreenHandleBuilt({ reqId: 1, ok: true, bitmap: makeBitmap(rec) });
        return tile;
    });
    assert.strictEqual(recorder.drawImageCalls.length, 1, 'один блить');
    assert.strictEqual(recorder.drawImageCalls[0].x, 0);
    assert.strictEqual(recorder.drawImageCalls[0].y, 0);
    assert.strictEqual(recorder.closeCount, 1, 'бітмап закрито (GPU-витоків немає)');
    assert.strictEqual(recorder.afterBuildStepCalls, 1);
    // Стан тайла після успіху
    const tile = sandbox.tileCache.tiles.get('a');
    assert.strictEqual(tile.build, null);
    assert.strictEqual(tile.dirty, false);
    assert.strictEqual(tile.complete, true);
    assert.strictEqual(tile.queued, false);
    assert.strictEqual(tile.pendingRects.length, 0, 'pendingRects спорожнено (cross-realm масив — лише length)');
    assert.strictEqual(tile.key, 'key');
    assert.strictEqual(sandbox.offscreenInflight.size, 0);
});

test('offscreenHandleBuilt: cancelled (тайл витіснено з кеша) — close, без бліту', () => {
    const { sandbox, recorder } = makeBuiltSandbox((sb, rec, tileCtx) => {
        const tile = makeQueueTile('a', { ctx: tileCtx, size: 520 });
        const cache = { tiles: new Map() }; // тайл вже витіснений
        sb.tileCache = cache;
        tile.build = { reqId: 1, inFlight: true, active: true };
        sb.offscreenInflight.set(1, { tile, cache, cellKey: 'a', revision: 5 });
        sb.__api.offscreenHandleBuilt({ reqId: 1, ok: true, bitmap: makeBitmap(rec) });
    });
    assert.strictEqual(recorder.drawImageCalls.length, 0, 'бліту немає');
    assert.strictEqual(recorder.closeCount, 1);
});

test('offscreenHandleBuilt: cancelled (чужий reqId у build) — close, без бліту', () => {
    const { sandbox, recorder } = makeBuiltSandbox((sb, rec, tileCtx) => {
        const tile = makeQueueTile('a', { ctx: tileCtx, size: 520 });
        const cache = { tiles: new Map([['a', tile]]) };
        sb.tileCache = cache;
        tile.build = { reqId: 2, inFlight: true, active: true }; // вже новіший запит
        sb.offscreenInflight.set(1, { tile, cache, cellKey: 'a', revision: 5 });
        sb.__api.offscreenHandleBuilt({ reqId: 1, ok: true, bitmap: makeBitmap(rec) });
    });
    assert.strictEqual(recorder.drawImageCalls.length, 0);
    assert.strictEqual(recorder.closeCount, 1);
    assert.strictEqual(sandbox.offscreenInflight.size, 0);
});

test('offscreenHandleBuilt: stale (позначений під час збірки) — відкинуто, build=null', () => {
    const { sandbox, recorder } = makeBuiltSandbox((sb, rec, tileCtx) => {
        const tile = makeQueueTile('a', { ctx: tileCtx, size: 520, dirty: true, complete: true });
        const cache = { tiles: new Map([['a', tile]]) };
        sb.tileCache = cache;
        tile.build = { reqId: 1, revision: 5, inFlight: true, active: true, stale: true };
        sb.offscreenInflight.set(1, { tile, cache, cellKey: 'a', revision: 5 });
        sb.__api.offscreenHandleBuilt({ reqId: 1, ok: true, bitmap: makeBitmap(rec) });
        return { tile };
    });
    assert.strictEqual(recorder.drawImageCalls.length, 0, 'застарілий растр не блить');
    assert.strictEqual(recorder.closeCount, 1);
    const tile = sandbox.tileCache.tiles.get('a');
    assert.strictEqual(tile.build, null, 'тайл лишається брудним — наступна збірка');
    assert.strictEqual(tile.dirty, true);
    assert.strictEqual(tile.complete, false, 'застарілий растр не лишається валідним');
});

test('offscreenHandleBuilt: revision змінився під час збірки — відкинуто', () => {
    const { sandbox, recorder } = makeBuiltSandbox((sb, rec, tileCtx) => {
        const tile = makeQueueTile('a', { ctx: tileCtx, size: 520, complete: true });
        const cache = { tiles: new Map([['a', tile]]) };
        sb.tileCache = cache;
        sb.boardContentRevision = 6; // head уже змістив вміст
        tile.build = { reqId: 1, revision: 5, inFlight: true, active: true, stale: false };
        sb.offscreenInflight.set(1, { tile, cache, cellKey: 'a', revision: 5 });
        sb.__api.offscreenHandleBuilt({ reqId: 1, ok: true, bitmap: makeBitmap(rec) });
    });
    assert.strictEqual(recorder.drawImageCalls.length, 0);
    assert.strictEqual(recorder.closeCount, 1);
    const tile = sandbox.tileCache.tiles.get('a');
    assert.strictEqual(tile.build, null);
    assert.strictEqual(tile.dirty, true, 'зміна ревізії інвалідує тайл навіть без dirty-rect');
    assert.strictEqual(tile.complete, false, 'старий растр не можна композитити');
});

test('offscreenHandleBuilt: ok=false — тайл брудний, close, після кроку', () => {
    const { sandbox, recorder } = makeBuiltSandbox((sb, rec, tileCtx) => {
        const tile = makeQueueTile('a', { ctx: tileCtx, size: 520, complete: true, dirty: false });
        const cache = { tiles: new Map([['a', tile]]) };
        sb.tileCache = cache;
        tile.build = { reqId: 1, revision: 5, inFlight: true, active: true, stale: false };
        sb.offscreenInflight.set(1, { tile, cache, cellKey: 'a', revision: 5 });
        sb.__api.offscreenHandleBuilt({ reqId: 1, ok: false, bitmap: makeBitmap(rec) });
    });
    assert.strictEqual(recorder.drawImageCalls.length, 0);
    assert.strictEqual(recorder.closeCount, 1);
    const tile = sandbox.tileCache.tiles.get('a');
    assert.strictEqual(tile.complete, false);
    assert.strictEqual(tile.dirty, true);
    assert.strictEqual(recorder.afterBuildStepCalls, 1);
});

test('offscreenHandleBuilt: unknown reqId — bitmap close, без падіння', () => {
    const { sandbox, recorder } = makeBuiltSandbox((sb, rec) => {
        sb.__api.offscreenHandleBuilt({ reqId: 99, ok: true, bitmap: makeBitmap(rec) });
    });
    assert.strictEqual(recorder.closeCount, 1);
    assert.strictEqual(recorder.afterBuildStepCalls, 0);
});

// ---------- 5. offscreenFail ----------

function makeFailSandbox() {
    const warns = [];
    const scheduled = [];
    const sandbox = {
        console: { warn: (...args) => warns.push(args) },
        offscreenBroken: false,
        offscreenWorker: { terminate() { sandbox.__terminated = (sandbox.__terminated || 0) + 1; } },
        offscreenWorkerReady: true,
        offscreenInflight: new Map([['r1', {}], ['r2', {}]]),
        tileCache: { tiles: new Map([['a', { build: { reqId: 1 } }], ['b', { build: { reqId: 2 } }]]) },
        scheduleTileCacheBuildStep: cache => scheduled.push(cache),
        __warns: warns,
        __scheduled: scheduled
    };
    sandbox.window = sandbox;
    sandbox.global = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(extractFunction('offscreenFail') + '\nthis.__api = { offscreenFail };', sandbox);
    return sandbox;
}

test('offscreenFail: fallback на R1 — warn, terminate, очищення, build=null', () => {
    const sandbox = makeFailSandbox();
    sandbox.__api.offscreenFail('тестова помилка', null);
    assert.strictEqual(sandbox.offscreenBroken, true);
    assert.strictEqual(sandbox.__warns.length, 1);
    assert.ok(String(sandbox.__warns[0][0]).includes('[offscreen]'), 'console.warn з префіксом [offscreen]');
    assert.strictEqual(sandbox.__terminated, 1);
    assert.strictEqual(sandbox.offscreenWorker, null);
    assert.strictEqual(sandbox.offscreenWorkerReady, false);
    assert.strictEqual(sandbox.offscreenInflight.size, 0);
    for (const tile of sandbox.tileCache.tiles.values()) assert.strictEqual(tile.build, null, 'усі тайли готовы до R1-збірки');
    assert.strictEqual(sandbox.__scheduled.length, 1, 'перепланування кроку збірки');
});

test('offscreenFail: ідемпотентний (другий виклик — без повторів)', () => {
    const sandbox = makeFailSandbox();
    sandbox.__api.offscreenFail('перша', null);
    sandbox.__api.offscreenFail('друга', null);
    assert.strictEqual(sandbox.__warns.length, 1);
    assert.strictEqual(sandbox.__terminated, 1);
});

test('offscreenFail: без кеша — не падає', () => {
    const sandbox = makeFailSandbox();
    sandbox.tileCache = null;
    sandbox.__api.offscreenFail('помилка без кеша', new Error('x'));
    assert.strictEqual(sandbox.offscreenBroken, true);
    assert.strictEqual(sandbox.__scheduled.length, 0);
});

// ---------- 6. BFS-замкнення (drift-gate) ----------

const GENERATOR_FUNCTIONS = [
    'offscreenFunctionBodyBounds',
    'offscreenExtractFunctionFrom',
    'offscreenScanIdents',
    'offscreenLocalsOf',
    'offscreenCollectDeclarations',
    'offscreenCollectClosure',
    'offscreenYieldToEventLoop',
    'offscreenCollectDeclarationsAsync',
    'offscreenCollectClosureAsync',
    'offscreenAssembleWorkerBundleAsync',
    'offscreenWorkerPreamble',
    'offscreenWorkerOverrides',
    'offscreenWorkerEmojiShim',
    'offscreenAssembleWorkerBundle'
];

function makeGeneratorSandbox() {
    const sandbox = {
        console, Math, JSON, Number, String, Boolean, Array, Object, Set, Map, WeakMap, WeakSet,
        RegExp, Error, Promise, Date, isNaN, isFinite, parseInt, parseFloat,
        OFFSCREEN_BUNDLE_CHUNK_MS: 12
    };
    sandbox.window = sandbox;
    sandbox.global = sandbox;
    sandbox.__timerCalls = 0;
    sandbox.setTimeout = (fn, ms) => { sandbox.__timerCalls++; return setTimeout(fn, ms); };
    sandbox.clearTimeout = clearTimeout;
    vm.createContext(sandbox);
    const script = GENERATOR_FUNCTIONS.map(extractFunction).join('\n\n')
        + '\nthis.__api = { ' + GENERATOR_FUNCTIONS.join(', ') + ' };';
    vm.runInContext(script, sandbox);
    return sandbox;
}

test('BFS-замкнення: рендер-ядро в замкненні (дрейф-гейт)', () => {
    const sandbox = makeGeneratorSandbox();
    const closure = sandbox.__api.offscreenCollectClosure(appSource);
    const funcs = new Set(closure.funcs);
    const vars = new Set(closure.vars.map(v => v.init ? nameOfDecl(appSource, v) : '').filter(Boolean));
    // Варіанти імен з var-оголошень: init починається з "const name =" — витягуємо ім'я
    function nameOfDecl(source, decl) {
        const m = /^[\s]*(const|let|var)\s+([A-Za-z_$][\w$]*)/.exec(decl.init);
        return m ? m[2] : null;
    }
    // FUNCS
    for (const name of [
        'drawObject', 'staticCacheRenderObject', 'renderTileCacheTile', 'tileCacheTileItems',
        'tileCacheParams', 'tileCacheCellWorldRect', 'tileCacheKey', 'drawObjectContent',
        'collectStaticObjects', 'loadVideoPoster', 'loadImageObject', 'offscreenRendererFlagEnabled',
        'tileCacheFlagEnabled', 'wrapTextLines', 'drawRichTextLine', 'getStaticCacheObjectBounds'
    ]) {
        assert.ok(funcs.has(name), `функція ${name} має бути в замкненні`);
    }
    // VARS
    for (const name of [
        'state', 'renderScale', 'boardContentRevision', 'imageCache', 'videoPosterCache',
        'ctx', 'canvas', 'isRenderingStaticCache', 'offscreenRendererEnabled', 'tileCacheEnabled',
        'EMOJI_FONT', 'HANDWRITING_FONT_STACK', 'pendingImages'
    ]) {
        assert.ok(vars.has(name), `змінна ${name} має бути в замкненні`);
    }
    // Конфлікти імен з емодзі-шімом (шім оголошує ці імена сам)
    for (const name of ['unified', 'candidates', 'url', 'splitGraphemes', 'isEmoji', 'notify']) {
        assert.ok(!funcs.has(name), `ім'я ${name} не должно конфліктувати з емодзі-шімом`);
    }
    // Усі функції замкнення витягуються (генератор бандлу не впаде)
    for (const name of closure.funcs) {
        const body = sandbox.__api.offscreenExtractFunctionFrom(appSource, name);
        assert.ok(body.length > 0 && body.includes('function ' + name + '('), `видобуток ${name}`);
    }
    // Протокол витягується і не посилається на tileCacheFlushTile (flush покритий
    // повною перебудовою; сама функція — лише R1-шлях)
    const protocol = extractFunction('offscreenWorkerProtocol');
    assert.ok(protocol.includes('self.onmessage'));
    assert.ok(!/tileCacheFlushTile/.test(protocol), 'протокол не викликає tileCacheFlushTile');
});

test('BFS-замкнення: розмір і стабільність (fixpoint повторний == перший)', () => {
    const sandbox = makeGeneratorSandbox();
    const first = sandbox.__api.offscreenCollectClosure(appSource);
    const second = sandbox.__api.offscreenCollectClosure(appSource);
    assert.deepStrictEqual(first.funcs, second.funcs);
    assert.strictEqual(first.vars.length, second.vars.length);
    assert.ok(first.funcs.length > 300, `очікуємо ~400 функцій (є ${first.funcs.length})`);
    assert.ok(first.vars.length > 150, `очікуємо ~200 змінних (є ${first.vars.length})`);
});

// ---------- 7. Бандл: компіляція + smoke-прогін ----------

const LOCATION = { search: '?renderer=offscreen', hash: '', href: 'http://localhost:47846/index.html' };

testAsync('порціонна генерація: async бандл === sync бандл і yield між порціями', async () => {
    const sandbox = makeGeneratorSandbox();
    const options = { appSource, surfaceSource, unitSource, emojiSource, location: LOCATION };
    const syncBundle = sandbox.__api.offscreenAssembleWorkerBundle(options);
    const asyncBundle = await sandbox.__api.offscreenAssembleWorkerBundleAsync(options);
    assert.strictEqual(asyncBundle, syncBundle, 'бандл байт-у-байт той самий');
    assert.ok(sandbox.__timerCalls > 0, 'генерація віддає потік між порціями (setTimeout)');
});

testAsync('порціонна генерація: declarations/closure async === sync', async () => {
    const sandbox = makeGeneratorSandbox();
    const syncDecl = sandbox.__api.offscreenCollectDeclarations(appSource);
    const asyncDecl = await sandbox.__api.offscreenCollectDeclarationsAsync(appSource);
    assert.deepStrictEqual([...asyncDecl.funcDecls.keys()], [...syncDecl.funcDecls.keys()]);
    assert.deepStrictEqual([...asyncDecl.varDecls.keys()], [...syncDecl.varDecls.keys()]);
    for (const [name, decl] of syncDecl.funcDecls) {
        const other = asyncDecl.funcDecls.get(name);
        assert.strictEqual(other.start, decl.start);
        assert.strictEqual(other.end, decl.end);
        assert.strictEqual(other.full, decl.full);
    }
    for (const [name, decl] of syncDecl.varDecls) {
        assert.strictEqual(asyncDecl.varDecls.get(name).init, decl.init);
    }
    const syncClosure = sandbox.__api.offscreenCollectClosure(appSource);
    const asyncClosure = await sandbox.__api.offscreenCollectClosureAsync(appSource);
    assert.deepStrictEqual(asyncClosure.funcs, syncClosure.funcs);
    assert.deepStrictEqual(
        asyncClosure.vars.map(decl => [decl.start, decl.end, decl.init, decl.kind]),
        syncClosure.vars.map(decl => [decl.start, decl.end, decl.init, decl.kind])
    );
});

function makeBundle() {
    const sandbox = makeGeneratorSandbox();
    return sandbox.__api.offscreenAssembleWorkerBundle({
        appSource,
        surfaceSource,
        unitSource,
        emojiSource,
        location: LOCATION
    });
}

test('воркер-бандл: компілюється (vm.Script) і містить протокол', () => {
    const bundle = makeBundle();
    assert.ok(bundle.length > 50000, `розмір бандлу ${bundle.length} > 50KB`);
    assert.ok(bundle.includes('var window = self;'), 'preamble: window = self');
    assert.ok(bundle.includes('"search":"?renderer=offscreen"'), 'location з head вбудований');
    assert.ok(bundle.includes('offscreenWorkerProtocol();'), 'протокол викликається');
    assert.ok(bundle.includes('window.WBEmoji = {'), 'WBEmoji-шім присутній');
    new vm.Script(bundle); // SyntaxError — test fails
});

test('preamble: $/$$/t/tr визначені (const $ з app.js бандл не бачить)', () => {
    const sandbox = makeGeneratorSandbox();
    const preamble = sandbox.__api.offscreenWorkerPreamble(LOCATION);
    assert.ok(preamble.includes('var $ = function (selector)'), '$ defined');
    assert.ok(preamble.includes('var $$ = function (selector)'), '$$ defined');
    assert.ok(preamble.includes('var t = function (key, vars)'), 't defined');
    assert.ok(preamble.includes('var tr = function (source)'), 'tr defined');
    new vm.Script(preamble);
    // Функціонально: t інтерполює {var} і повертає ключ (як head без запису DICT)
    const selfStub = { postMessage() {}, addEventListener() {}, fonts: { add() {} } };
    const sb = { self: selfStub, console, Object, String, JSON, Math, Set, Map, Array, Intl, RegExp, Error, Promise };
    sb.window = undefined;
    vm.createContext(sb);
    vm.runInContext(preamble + '\nthis.__t = t; this.__tr = tr;', sb);
    assert.strictEqual(sb.__t('Сторінка {n}', { n: 2 }), 'Сторінка 2');
    assert.strictEqual(sb.__t('видео'), 'видео');
    assert.strictEqual(sb.__t(null), '');
    assert.strictEqual(sb.__tr('рад'), 'рад');
});

/** Стаби воркер-навколища для node-прогону бандлу. */
function makeWorkerStubs() {
    const posted = [];
    const drawCalls = [];
    const fakeCtx2d = new Proxy({ imageSmoothingEnabled: true }, {
        get(target, prop) {
            if (prop === 'measureText') return (...args) => { drawCalls.push({ prop: 'measureText', args }); return { width: 10 }; };
            if (prop === 'canvas') return { width: 512, height: 512 };
            if (prop in target) return target[prop];
            if (typeof prop === 'string') return (...args) => { drawCalls.push({ prop, args }); };
            return undefined;
        },
        set(target, prop, value) { target[prop] = value; return true; }
    });
    class OffscreenCanvasStub {
        constructor(width, height) { this.width = width; this.height = height; }
        getContext() { return fakeCtx2d; }
    }
    let bitmapSeq = 0;
    const bitmaps = [];
    const sandbox = {
        console, Math, JSON, Number, String, Boolean, Array, Object, Set, Map, WeakMap, WeakSet,
        RegExp, Error, Promise, Date, Intl, isNaN, isFinite, parseInt, parseFloat,
        // WHATWG--API, яких немає у голому vm-контексті (у воркері браузера вони є)
        URL, URLSearchParams, TextEncoder, TextDecoder, Blob,
        setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask,
        performance: { now: () => Date.now() },
        OffscreenCanvas: OffscreenCanvasStub,
        Image: class { constructor() { this.complete = false; this.naturalWidth = 0; this.naturalHeight = 0; } set src(v) { this._src = v; } get src() { return this._src; } },
        FontFace: class { constructor(family, buffer) { this.family = family; } load() { return Promise.resolve(); } },
        indexedDB: { open: () => ({ addEventListener() {}, setResult() {} }) },
        fetch: url => Promise.resolve({
            ok: true,
            status: 200,
            arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)),
            text: () => Promise.resolve('')
        }),
        createImageBitmap: source => {
            const bitmap = {
                width: source && source.width ? source.width : 520,
                height: source && source.height ? source.height : 520,
                complete: true,
                close() { bitmap.closed = true; }
            };
            bitmaps.push(bitmap);
            return Promise.resolve(bitmap);
        },
        requestAnimationFrame: fn => { fn(); return 1; },
        cancelAnimationFrame() {},
        // У воркері self — І об'єкт глобальній області (bare WBEmoji т.що
        // window.WBEmoji резолвиться через нього), емулюємо самосиланням.
        postMessage(msg) { posted.push(msg); },
        addEventListener() {},
        removeEventListener() {},
        // FontFaceSet-шім: у воркері браузера self.fonts — реальний FontFaceSet
        // із check(); workerLoadFonts реєструє Propysy + Marck Script.
        fonts: { add() {}, check: () => true, load: () => Promise.resolve([]) },
        __posted: posted,
        __drawCalls: drawCalls,
        __bitmaps: bitmaps,
        __self: null
    };
    sandbox.self = sandbox;
    sandbox.__self = sandbox;
    vm.createContext(sandbox);
    return sandbox;
}

async function runBundleSmoke() {
    const bundle = makeBundle();
    const sandbox = makeWorkerStubs();
    vm.runInContext(bundle, sandbox);
    assert.strictEqual(typeof sandbox.__self.onmessage, 'function', 'протокол підписав onmessage');

    // init → ready (шрифти «завантажені» стаб-фетчем)
    await sandbox.__self.onmessage({ data: {
        type: 'init', baseUrl: 'http://localhost:47846/', lang: 'uk', handwritingFont: null, renderScale: 1
    } });
    const ready = sandbox.__posted.find(m => m.type === 'ready');
    assert.ok(ready, 'init → ready');

    // resource → register (емодзі)
    await sandbox.__self.onmessage({ data: {
        type: 'resource', kind: 'emoji', key: '😀', bitmap: { width: 160, height: 160, complete: true, close() {} }
    } });

    // build (stroke) → built
    const stateSnapshot = {
        camera: { x: 0, y: 0, zoom: 1 },
        stroke: '#000000', width: 2, lineStyle: 'solid', fill: 'none',
        emojiSize: 72, emojiChar: '😀', textEdit: null, selectedIds: [],
        surface: { type: 'plain' }, boardTheme: 'light', grid: null,
        page: { mode: 'infinite' }, tool: 'pen', draft: null, dragMode: null,
        pointer: null, polyline: null, selected: null, alignGuides: [],
        boxSelect: null, connectorHover: null, groupViewRotation: 0, lasso: null
    };
    await sandbox.__self.onmessage({ data: {
        type: 'build', reqId: 1, mode: 'tile', cellKey: 'c0r0', col: 0, row: 0,
        revision: 1, scale: 2, ratio: 1, layerKey: 'l', pageKey: 'p', selectionKey: 's',
        renderScale: 1, lang: 'uk', camera: { x: 0, y: 0, zoom: 1 },
        state: stateSnapshot,
        items: [{ id: 's1', type: 'stroke', points: [{ x: 10, y: 10 }, { x: 100, y: 80 }], width: 3, color: '#123456' }],
        rects: null, budgetMs: null
    } });
    const built = sandbox.__posted.find(m => m.type === 'built' && m.reqId === 1);
    assert.ok(built, 'build → built');
    assert.strictEqual(built.ok, true, 'збірка штриха успішна');
    assert.ok(built.bitmap && typeof built.bitmap.close === 'function', 'built несе bitmap');
    assert.ok(
        sandbox.__drawCalls.some(c => c.prop === 'stroke' || c.prop === 'bezierCurveTo' || c.prop === 'moveTo'),
        'рендер-ядро намалювало штрих у стаб-контексті'
    );

    // build (text з емодзі) → built; емодзі малюється з зареєстрованого bitmap
    sandbox.__drawCalls.length = 0;
    await sandbox.__self.onmessage({ data: {
        type: 'build', reqId: 2, mode: 'tile', cellKey: 'c0r0', col: 0, row: 0,
        revision: 1, scale: 2, ratio: 1, layerKey: 'l', pageKey: 'p', selectionKey: 's',
        renderScale: 1, lang: 'uk', camera: { x: 0, y: 0, zoom: 1 },
        state: stateSnapshot,
        items: [{
            id: 't1', type: 'text', text: 'привіт 😀', x: 0, y: 0, width: 200, height: 60,
            size: 28, color: '#ffffff', font: 'handwriting', align: 'left', bold: false, italic: false
        }],
        rects: null, budgetMs: null
    } });
    const built2 = sandbox.__posted.find(m => m.type === 'built' && m.reqId === 2);
    assert.ok(built2, 'build text → built');
    assert.strictEqual(built2.ok, true, 'текст+емодзі успішні');
    assert.ok(sandbox.__drawCalls.some(c => c.prop === 'fillText'), 'текст намальовано (fillText)');
    assert.ok(sandbox.__drawCalls.some(c => c.prop === 'drawImage'), 'емодзі намальовано (drawImage з зареєстрованого bitmap)');

    // error-шлях: build з items=[null] → drawObject(null) кидає → error message
    // (протокол ловить і повідомляє; воркер не вмирає)
    await sandbox.__self.onmessage({ data: { type: 'build', reqId: 3, mode: 'tile', cellKey: 'x', col: 0, row: 0, revision: 1, scale: 2, ratio: 1, state: {}, items: [null] } });
    const errMsg = sandbox.__posted.find(m => m.type === 'error' && m.reqId === 3);
    assert.ok(errMsg, 'помилка build → error message');
}

testAsync('воркер-бандл: smoke-прогін у node (init→ready, resource→register, build→built)', runBundleSmoke);

// ---------- Final ----------

(async () => {
    for (const [name, fn] of asyncQueue) {
        try {
            await fn();
            passed++;
            console.log('  ✓ ' + name);
        } catch (error) {
            failed++;
            console.log('  ✗ ' + name + '\n      ' + (error && error.stack ? error.stack.split('\n').slice(0, 4).join('\n      ') : error));
        }
    }
    console.log(`\n${passed} passed, ${failed} failed`);
    if (failed > 0) process.exitCode = 1;
})();
