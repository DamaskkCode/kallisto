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

// ---------- 2b. offscreenPushAssets: емодзі-скан один раз на незмінний текст ----------

function makePushSandbox(objects) {
    let scans = 0;
    const emoji = '😀';
    const sandbox = {
        console, Math, JSON, Number, String, Array, Object, Set, Map,
        imageCache: new Map(),
        pendingImages: new Set(),
        videoPosterCache: new Map(),
        offscreenPushedImages: new Map(),
        offscreenPushedPosters: new Map(),
        offscreenPushedEmoji: new Map(),
        offscreenEmojiWanted: new Set(),
        offscreenEmojiScanMemo: new WeakMap(),
        collectStaticObjects: () => objects,
        offscreenActive: () => true,
        offscreenPushBitmap: () => {},
        window: {
            WBEmoji: {
                splitGraphemes: text => { scans++; return Array.from(String(text || '')); },
                isEmoji: ch => ch === emoji,
                get: () => null,
                load: () => Promise.resolve(null)
            }
        }
    };
    sandbox.global = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(
        extractFunction('offscreenPushAssets') + '\n' +
        extractFunction('offscreenScanObjectEmoji') + '\n' +
        extractFunction('offscreenScanEmoji') + '\n' +
        extractFunction('offscreenWantEmoji') + '\n' +
        'this.__api = { offscreenPushAssets };',
        sandbox
    );
    return { sandbox, scans: () => scans };
}

test('offscreenPushAssets: незмінний текст не сканується повторно (pointerdown)', () => {
    const objects = [
        { id: 't1', type: 'text', text: 'привіт 😀' },
        { id: 't2', type: 'text', text: 'без емодзі' },
        { id: 's1', type: 'solid', innerText: 'схема' },
        { id: 'e1', type: 'emoji', emoji: '😀' }
    ];
    const { sandbox, scans } = makePushSandbox(objects);
    const cache = {};
    sandbox.__api.offscreenPushAssets(cache);
    const first = scans();
    assert.strictEqual(first, 4, 'перший пуш сканує 4 тексти');
    assert.ok(sandbox.offscreenEmojiWanted.has('😀'));
    sandbox.__api.offscreenPushAssets(cache);
    assert.strictEqual(scans(), first, 'повторний пуш з тим самим текстом — 0 сканів');
    objects[0].text = 'інший 😀';
    objects[1].text = 'тепер теж 😀';
    sandbox.__api.offscreenPushAssets(cache);
    assert.strictEqual(scans(), first + 2, 'змінений текст сканується знову');
    objects.push({ id: 't3', type: 'text', text: 'нове' });
    sandbox.__api.offscreenPushAssets(cache);
    assert.strictEqual(scans(), first + 3, 'новий об\'єкт сканується один раз');
    sandbox.__api.offscreenPushAssets(cache);
    assert.strictEqual(scans(), first + 3, 'і більше не сканується');
    // Після prune кластер випав із wanted — memo-гілка повертає його без сканування.
    sandbox.offscreenEmojiWanted.clear();
    sandbox.__api.offscreenPushAssets(cache);
    assert.ok(sandbox.offscreenEmojiWanted.has('😀'), 'memo-гілка повертає кластер у wanted');
    assert.strictEqual(scans(), first + 3, 'повернення з memo — без повторного сканування');
});

test('offscreenLiveResourceKeys: усі шари, дедуплікація емодзі, мемо текстів, видалені зникають', () => {
    let scans = 0;
    const emoji = '😀';
    const layers = [
        { visible: true, objects: [
            { id: 'i1', type: 'image' },
            { id: 'v1', type: 'video' },
            { id: 't1', type: 'text', text: 'привіт 😀' }
        ] },
        { visible: false, objects: [
            { id: 'i2', type: 'image' },
            { id: 'e1', type: 'emoji', emoji: '😀' },
            { id: 's1', type: 'solid', innerText: 'схема' }
        ] }
    ];
    const sandbox = {
        console, Math, JSON, Number, String, Array, Object, Set, Map, WeakMap,
        state: { layers },
        offscreenEmojiWanted: new Set(),
        offscreenEmojiScanMemo: new WeakMap(),
        window: {
            WBEmoji: {
                splitGraphemes: text => { scans++; return Array.from(String(text || '')); },
                isEmoji: ch => ch === emoji,
                load: () => Promise.resolve(null)
            }
        }
    };
    sandbox.global = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(
        extractFunction('offscreenLiveResourceKeys') + '\n' +
        extractFunction('offscreenScanObjectEmoji') + '\n' +
        extractFunction('offscreenScanEmoji') + '\n' +
        extractFunction('offscreenWantEmoji') + '\n' +
        'this.__api = { offscreenLiveResourceKeys };',
        sandbox
    );
    const keys = sandbox.__api.offscreenLiveResourceKeys();
    assert.deepStrictEqual(Array.from(keys.image), ['i1', 'i2'], 'усі шари, не лише видимий/статичний');
    assert.deepStrictEqual(Array.from(keys.poster), ['v1']);
    assert.deepStrictEqual(Array.from(keys.emoji), ['😀'], 'емодзі дедупліковані');
    const afterFirst = scans;
    sandbox.__api.offscreenLiveResourceKeys();
    assert.strictEqual(scans, afterFirst, 'незмінні тексти не скануються повторно');
    layers[0].objects = layers[0].objects.filter(o => o.id !== 'i1');
    layers[1].objects = layers[1].objects.filter(o => o.id !== 'e1');
    const keys2 = sandbox.__api.offscreenLiveResourceKeys();
    assert.deepStrictEqual(Array.from(keys2.image), ['i2'], 'видалена картинка зникає з живих ключів');
    assert.deepStrictEqual(Array.from(keys2.poster), ['v1'], 'відео лишається');
});

test('offscreenPruneWorkerResources: шле resourcesPrune, чистить wanted, лише коли R2 активний', () => {
    const posted = [];
    const sandbox = {
        console, Math, JSON, Number, String, Array, Object, Set, Map, WeakMap,
        state: { layers: [{ visible: true, objects: [
            { id: 'i1', type: 'image' },
            { id: 't1', type: 'text', text: '😀' }
        ] }] },
        offscreenEmojiWanted: new Set(['😀', '👻']),
        offscreenEmojiScanMemo: new WeakMap(),
        offscreenActive: () => true,
        offscreenWorker: { postMessage: msg => posted.push(msg) },
        window: { WBEmoji: { splitGraphemes: t => Array.from(String(t || '')), isEmoji: ch => ch === '😀', load: () => Promise.resolve(null) } }
    };
    sandbox.global = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(
        extractFunction('offscreenPruneWorkerResources') + '\n' +
        extractFunction('offscreenLiveResourceKeys') + '\n' +
        extractFunction('offscreenScanObjectEmoji') + '\n' +
        extractFunction('offscreenScanEmoji') + '\n' +
        extractFunction('offscreenWantEmoji') + '\n' +
        'this.__api = { offscreenPruneWorkerResources };',
        sandbox
    );
    sandbox.__api.offscreenPruneWorkerResources();
    assert.strictEqual(posted.length, 1);
    assert.strictEqual(posted[0].type, 'resourcesPrune');
    assert.deepStrictEqual(Array.from(posted[0].keep.image), ['i1']);
    assert.deepStrictEqual(Array.from(posted[0].keep.emoji), ['😀']);
    assert.ok(sandbox.offscreenEmojiWanted.has('😀'), 'живий кластер лишається');
    assert.strictEqual(sandbox.offscreenEmojiWanted.has('👻'), false, 'мертвий кластер прибрано з wanted (немає evict→push циклу)');
    sandbox.offscreenActive = () => false;
    sandbox.__api.offscreenPruneWorkerResources();
    assert.strictEqual(posted.length, 1, 'неактивний R2 — нічого не шле');
});

test('offscreenResourceStillLive: image/poster за об\'єктом у шарах, emoji — за wanted', () => {
    const sandbox = {
        console, Math, JSON, Number, String, Array, Object, Set, Map, WeakMap,
        state: { layers: [
            { visible: true, objects: [{ id: 'i1', type: 'image' }] },
            { visible: false, objects: [{ id: 'v1', type: 'video' }] }
        ] },
        offscreenEmojiWanted: new Set(['😀'])
    };
    sandbox.global = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(
        extractFunction('offscreenResourceStillLive') + '\n' +
        'this.__api = { offscreenResourceStillLive };',
        sandbox
    );
    assert.strictEqual(sandbox.__api.offscreenResourceStillLive('image', 'i1'), true);
    assert.strictEqual(sandbox.__api.offscreenResourceStillLive('image', 'deleted'), false);
    assert.strictEqual(sandbox.__api.offscreenResourceStillLive('poster', 'v1'), true, 'прихований шар теж живий');
    assert.strictEqual(sandbox.__api.offscreenResourceStillLive('poster', 'deleted'), false);
    assert.strictEqual(sandbox.__api.offscreenResourceStillLive('emoji', '😀'), true);
    assert.strictEqual(sandbox.__api.offscreenResourceStillLive('emoji', '👻'), false);
});

test('offscreenHandleMessage resourceEvicted: скидає offscreenPushed* і планує один re-push', () => {
    const pushCalls = [];
    const timers = [];
    const sandbox = {
        console, Math, JSON, Number, String, Array, Object, Set, Map,
        offscreenPushedImages: new Map([['i1', {}]]),
        offscreenPushedPosters: new Map([['v1', {}]]),
        offscreenPushedEmoji: new Map([['😀', {}]]),
        offscreenAssetPushTimer: 0,
        tileCache: { id: 'cache' },
        offscreenActive: () => true,
        offscreenPushAssets: cache => pushCalls.push(cache),
        offscreenHandleBuilt: () => {},
        offscreenFail: () => {},
        setTimeout: fn => { timers.push(fn); return 9; }
    };
    sandbox.global = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(
        extractFunction('offscreenHandleMessage') + '\n' +
        extractFunction('scheduleOffscreenAssetPush') + '\n' +
        'this.__api = { offscreenHandleMessage };',
        sandbox
    );
    sandbox.__api.offscreenHandleMessage({ data: { type: 'resourceEvicted', kind: 'image', key: 'i1' } });
    sandbox.__api.offscreenHandleMessage({ data: { type: 'resourceEvicted', kind: 'poster', key: 'v1' } });
    sandbox.__api.offscreenHandleMessage({ data: { type: 'resourceEvicted', kind: 'emoji', key: '😀' } });
    assert.strictEqual(sandbox.offscreenPushedImages.has('i1'), false, 'image скинуто');
    assert.strictEqual(sandbox.offscreenPushedPosters.has('v1'), false, 'poster скинуто');
    assert.strictEqual(sandbox.offscreenPushedEmoji.has('😀'), false, 'emoji скинуто');
    assert.strictEqual(timers.length, 1, 're-push заплановано один раз на пачку');
    timers[0]();
    assert.strictEqual(pushCalls.length, 1);
    assert.strictEqual(pushCalls[0], sandbox.tileCache);
    sandbox.offscreenAssetPushTimer = 0;
    sandbox.offscreenActive = () => false;
    sandbox.__api.offscreenHandleMessage({ data: { type: 'resourceEvicted', kind: 'image', key: 'x' } });
    timers[1]();
    assert.strictEqual(pushCalls.length, 1, 'неактивний R2 — re-push не виконується');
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
    // Head передав переклади (init/i18n → WB_I18N_STRINGS): t() повертає
    // перекладений шаблон і інтерполює {var}, як i18n.js у head.
    selfStub.WB_I18N_STRINGS = {
        'видео': 'відео',
        'video.defaultName': 'Відео',
        'Сторінка {n}': 'Page {n}'
    };
    assert.strictEqual(sb.__t('видео'), 'відео');
    assert.strictEqual(sb.__t('video.defaultName'), 'Відео');
    assert.strictEqual(sb.__t('Сторінка {n}', { n: 2 }), 'Page 2');
    assert.strictEqual(sb.__tr('видео'), 'відео');
    assert.strictEqual(sb.__t('рад'), 'рад', 'невідомий ключ лишається ключем, як у head');
});

test('offscreenI18nStrings: key → переклад поточної мови; без WB_I18N_DICT — {}', () => {
    const sb = {
        t: key => ({ 'видео': 'відео', 'video.defaultName': 'Відео' })[key] || key,
        WB_I18N_DICT: { 'видео': {}, 'video.defaultName': {}, 'рад': {} }
    };
    sb.window = sb;
    vm.createContext(sb);
    vm.runInContext(extractFunction('offscreenI18nStrings') + '\nthis.__api = { offscreenI18nStrings };', sb);
    const map = sb.__api.offscreenI18nStrings();
    assert.strictEqual(map['видео'], 'відео');
    assert.strictEqual(map['video.defaultName'], 'Відео');
    assert.strictEqual(map['рад'], 'рад');
    sb.WB_I18N_DICT = undefined;
    assert.strictEqual(Object.keys(sb.__api.offscreenI18nStrings()).length, 0, 'без словника — порожня таблиця');
});

test('offscreenEnsureWorker: init несе strings, протокол воркера приймає i18n/strings', () => {
    const ensureSource = extractFunction('offscreenEnsureWorker');
    assert.ok(ensureSource.includes('strings: offscreenI18nStrings()'), 'init передає таблицю перекладів');
    assert.ok(ensureSource.includes('uiFontStack') && ensureSource.includes('monoFontStack'), 'init передає UI-стек шрифтів');
    const protocol = extractFunction('offscreenWorkerProtocol');
    assert.ok(protocol.includes("data.type === 'i18n'"), 'протокол приймає i18n');
    assert.ok(protocol.includes('window.WB_I18N_STRINGS = data.strings'), 'strings застосовуються у воркері');
    assert.ok(appSource.includes("window.addEventListener('wb:languagechange'") && appSource.includes("type: 'i18n'"), 'зміна мови оновлює воркер');
    assert.ok(appSource.includes("scheduleStaticAssetRefresh('language')"), 'зміна мови інвалідує canvas-кеш (R1/R2/legacy)');
});

/** Стаби воркер-навколища для node-прогону бандлу. */
function makeWorkerStubs(options) {
    const missingPropysy = !!(options && options.missingPropysy);
    const posted = [];
    const drawCalls = [];
    const faces = [];
    const fakeCtx2d = new Proxy({ imageSmoothingEnabled: true }, {
        get(target, prop) {
            if (prop === 'measureText') return (...args) => { drawCalls.push({ prop: 'measureText', args }); return { width: 10 }; };
            if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return () => ({ addColorStop() {} });
            if (prop === 'canvas') return { width: 512, height: 512 };
            if (prop in target) return target[prop];
            if (typeof prop === 'string') return (...args) => { drawCalls.push({ prop, args }); };
            return undefined;
        },
        set(target, prop, value) { target[prop] = value; if (prop === 'font') drawCalls.push({ prop: 'set:font', value }); return true; }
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
        FontFace: class { constructor(family, buffer, descriptors) { this.family = family; this.buffer = buffer; this.descriptors = descriptors || {}; } load() { return Promise.resolve(); } },
        indexedDB: { open: () => ({ addEventListener() {}, setResult() {} }) },
        fetch: url => {
            const href = String(url);
            const isPropysy = href.includes('Propysy-Regular.otf');
            if (missingPropysy && isPropysy) {
                return Promise.resolve({
                    ok: false, status: 404,
                    arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
                    text: () => Promise.resolve('')
                });
            }
            return Promise.resolve({
                ok: true, status: 200,
                arrayBuffer: () => Promise.resolve(new ArrayBuffer(isPropysy ? 16 : 8)),
                text: () => Promise.resolve('')
            });
        },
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
        fonts: { add(face) { faces.push(face); }, check: () => true, load: () => Promise.resolve([]) },
        __posted: posted,
        __drawCalls: drawCalls,
        __bitmaps: bitmaps,
        __faces: faces,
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
    const UI_STACK = '"e-Ukraine", "Inter", sans-serif';
    await sandbox.__self.onmessage({ data: {
        type: 'init', baseUrl: 'http://localhost:47846/', lang: 'uk',
        strings: { 'видео': 'відео', 'video.defaultName': 'Відео' },
        uiFontStack: UI_STACK, monoFontStack: '"JetBrains Mono", monospace',
        handwritingFont: null, renderScale: 1
    } });
    const ready = sandbox.__posted.find(m => m.type === 'ready');
    assert.ok(ready, 'init → ready');
    assert.strictEqual(ready.propysyFallback, false, 'файл Propysy є — фолбек не потрібен');
    const propysyFace = sandbox.__faces.find(f => f.family === 'Propysy');
    assert.ok(propysyFace && propysyFace.buffer.byteLength === 16, 'Propysy завантажено з файлу');
    // UI-шрифты из typography.css: e-Ukraine ×3, Inter ×2, Golos Text ×2, JetBrains Mono ×2
    const uiFamilies = sandbox.__faces.map(f => f.family).filter(f => f !== 'Propysy' && f !== 'Marck Script');
    assert.strictEqual(uiFamilies.filter(f => f === 'e-Ukraine').length, 3, 'e-Ukraine 3 начертания');
    assert.strictEqual(uiFamilies.filter(f => f === 'Inter').length, 2, 'Inter cyr+lat');
    assert.strictEqual(uiFamilies.filter(f => f === 'Golos Text').length, 2, 'Golos Text cyr+lat');
    assert.strictEqual(uiFamilies.filter(f => f === 'JetBrains Mono').length, 2, 'JetBrains Mono cyr+lat');
    assert.ok(sandbox.__faces.some(f => f.family === 'Inter' && f.descriptors.unicodeRange && f.descriptors.unicodeRange.includes('U+0400')), 'Inter з unicode-range кирилиці');
    assert.ok(sandbox.__faces.some(f => f.family === 'Golos Text' && f.descriptors.unicodeRange && f.descriptors.unicodeRange.includes('U+0400')), 'Golos Text з unicode-range кирилиці');
    assert.ok(sandbox.__faces.some(f => f.family === 'JetBrains Mono' && f.descriptors.weight === '100 800'), 'JetBrains Mono weight 100 800');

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

    // Відео-об'єкт: підписи на canvas малюються перекладеними (t() у воркері
    // читає WB_I18N_STRINGS з init), а не сирими ключами 'видео'/'video.defaultName'.
    const videoItem = {
        id: 'v1', type: 'video', provider: 'file', fileName: '', fileSize: 0,
        x: 20, y: 20, width: 220, height: 120, poster: null
    };
    sandbox.__drawCalls.length = 0;
    await sandbox.__self.onmessage({ data: {
        type: 'build', reqId: 4, mode: 'tile', cellKey: 'c0r0', col: 0, row: 0,
        revision: 1, scale: 2, ratio: 1, layerKey: 'l', pageKey: 'p', selectionKey: 's',
        renderScale: 1, lang: 'uk', camera: { x: 0, y: 0, zoom: 1 },
        state: stateSnapshot, items: [videoItem], rects: null, budgetMs: null
    } });
    const built4 = sandbox.__posted.find(m => m.type === 'built' && m.reqId === 4);
    assert.ok(built4 && built4.ok, 'build video (uk) → built ' + JSON.stringify(sandbox.__posted.filter(m => m.type === 'error')));
    const textsUk = sandbox.__drawCalls.filter(c => c.prop === 'fillText').map(c => c.args[0]);
    assert.ok(textsUk.includes('ВІДЕО'), 'бейдж відео українською: ' + JSON.stringify(textsUk));
    assert.ok(textsUk.some(t => String(t).includes('Відео')), 'підпис відео українською: ' + JSON.stringify(textsUk));
    assert.ok(sandbox.__drawCalls.some(c => c.prop === 'set:font' && String(c.value).includes(UI_STACK)), 'canvas-підписи на UI-стеку з head');

    // i18n-повідомлення (зміна мови): наступна збірка малює вже англійською
    // і новим UI-стеком (en → Inter).
    const EN_STACK = '"Inter", "Segoe UI", sans-serif';
    sandbox.__drawCalls.length = 0;
    await sandbox.__self.onmessage({ data: {
        type: 'i18n', lang: 'en',
        strings: { 'видео': 'video', 'video.defaultName': 'Video' },
        uiFontStack: EN_STACK, monoFontStack: '"JetBrains Mono", monospace'
    } });
    sandbox.__drawCalls.length = 0;
    await sandbox.__self.onmessage({ data: {
        type: 'build', reqId: 5, mode: 'tile', cellKey: 'c0r0', col: 0, row: 0,
        revision: 1, scale: 2, ratio: 1, layerKey: 'l', pageKey: 'p', selectionKey: 's',
        renderScale: 1, lang: 'en', camera: { x: 0, y: 0, zoom: 1 },
        state: stateSnapshot, items: [videoItem], rects: null, budgetMs: null
    } });
    const built5 = sandbox.__posted.find(m => m.type === 'built' && m.reqId === 5);
    assert.ok(built5 && built5.ok, 'build video (en) → built');
    const textsEn = sandbox.__drawCalls.filter(c => c.prop === 'fillText').map(c => c.args[0]);
    assert.ok(textsEn.includes('VIDEO'), 'бейдж відео англійською: ' + JSON.stringify(textsEn));
    assert.ok(textsEn.some(t => String(t).includes('Video')), 'підпис відео англійською: ' + JSON.stringify(textsEn));
    assert.ok(sandbox.__drawCalls.some(c => c.prop === 'set:font' && String(c.value).includes('"Inter"')), 'i18n оновлює UI-стек воркера');

    // error-шлях: build з items=[null] → drawObject(null) кидає → error message
    // (протокол ловить і повідомляє; воркер не вмирає)
    await sandbox.__self.onmessage({ data: { type: 'build', reqId: 3, mode: 'tile', cellKey: 'x', col: 0, row: 0, revision: 1, scale: 2, ratio: 1, state: {}, items: [null] } });
    const errMsg = sandbox.__posted.find(m => m.type === 'error' && m.reqId === 3);
    assert.ok(errMsg, 'помилка build → error message');
}

testAsync('воркер-бандл: smoke-прогін у node (init→ready, resource→register, build→built)', runBundleSmoke);

testAsync('воркер-бандл: resourcesPrune закриває зайві bitmap і шле resourceEvicted; заміна resource закриває старий', async () => {
    const bundle = makeBundle();
    const sandbox = makeWorkerStubs();
    vm.runInContext(bundle, sandbox);
    await sandbox.__self.onmessage({ data: {
        type: 'init', baseUrl: 'http://localhost:47846/', lang: 'uk', strings: {},
        handwritingFont: null, renderScale: 1
    } });
    const makeBmp = width => ({ width, height: width, complete: true, closed: false, close() { this.closed = true; } });
    const img1 = makeBmp(10);
    const poster = makeBmp(20);
    const emoji = makeBmp(30);
    await sandbox.__self.onmessage({ data: { type: 'resource', kind: 'image', key: 'i1', bitmap: img1 } });
    await sandbox.__self.onmessage({ data: { type: 'resource', kind: 'poster', key: 'v1', bitmap: poster } });
    await sandbox.__self.onmessage({ data: { type: 'resource', kind: 'emoji', key: '😀', bitmap: emoji } });
    sandbox.__posted.length = 0;
    await sandbox.__self.onmessage({ data: {
        type: 'resourcesPrune', keep: { image: ['i1'], poster: [], emoji: ['😀'] }
    } });
    assert.strictEqual(poster.closed, true, 'зайвий постер закрито');
    assert.strictEqual(img1.closed, false, 'жива картинка лишилась');
    assert.strictEqual(emoji.closed, false, 'живе емодзі лишилось');
    const evicted = sandbox.__posted.filter(m => m.type === 'resourceEvicted');
    assert.strictEqual(evicted.length, 1, 'одне resourceEvicted');
    assert.deepStrictEqual({ kind: evicted[0].kind, key: evicted[0].key }, { kind: 'poster', key: 'v1' });
    assert.strictEqual(sandbox.__posted.some(m => m.type === 'error'), false, 'без error');

    const img2 = makeBmp(11);
    await sandbox.__self.onmessage({ data: { type: 'resource', kind: 'image', key: 'i1', bitmap: img2 } });
    assert.strictEqual(img1.closed, true, 'старий bitmap закрито при заміні ключа');
    assert.strictEqual(img2.closed, false, 'новий bitmap живий');

    sandbox.__posted.length = 0;
    await sandbox.__self.onmessage({ data: {
        type: 'resourcesPrune', keep: { image: [], poster: [], emoji: [] }
    } });
    assert.strictEqual(img2.closed, true, 'порожній keep звільняє картинку');
    assert.strictEqual(emoji.closed, true, 'порожній keep звільняє емодзі');
    const evicted2 = sandbox.__posted.filter(m => m.type === 'resourceEvicted');
    assert.strictEqual(evicted2.length, 2, 'два resourceEvicted на решту ресурсів');
    assert.strictEqual(sandbox.__posted.some(m => m.type === 'error'), false, 'unregister емодзі без падіння');
});

testAsync('воркер-бандл: без Propysy-Regular.otf (реліз) — ready, Marck Script під обома сімействами', async () => {
    const bundle = makeBundle();
    const sandbox = makeWorkerStubs({ missingPropysy: true });
    vm.runInContext(bundle, sandbox);
    await sandbox.__self.onmessage({ data: {
        type: 'init', baseUrl: 'http://localhost:47846/', lang: 'uk', strings: {},
        handwritingFont: null, renderScale: 1
    } });
    const ready = sandbox.__posted.find(m => m.type === 'ready');
    assert.ok(ready, 'init без файлу Propysy → ready (не error)');
    assert.strictEqual(ready.propysyFallback, true, 'ready повідомляє про фолбек');
    assert.strictEqual(sandbox.__posted.some(m => m.type === 'error'), false, 'без error-повідомлення');
    const propysyFace = sandbox.__faces.find(f => f.family === 'Propysy');
    const marckFace = sandbox.__faces.find(f => f.family === 'Marck Script');
    assert.ok(propysyFace && marckFace, 'обидва сімейства зареєстровані');
    assert.strictEqual(propysyFace.buffer.byteLength, 8, 'Propysy = буфер Marck Script (як CSS-фолбек head)');
    assert.strictEqual(marckFace.buffer.byteLength, 8);
});

test('offscreenFontSourceMismatch: head реально малює Propysy + фолбек воркера → true', () => {
    const widths = { stack: 10, marck: 20, propysy: 10 };
    const sb = {
        window: { __KALLISTO_HANDWRITING_FONT__: null },
        offscreenWorkerPropysyFallback: true,
        offscreenHeadPropysyShadowFailed: false,
        HANDWRITING_FONT_STACK: 'Propysy, "Marck Script", cursive',
        handwritingFontsReady: () => true,
        document: {
            createElement: () => ({
                getContext: () => ({
                    _font: '',
                    set font(v) { this._font = v; },
                    measureText() {
                        if (this._font.includes('Propysy') && this._font.includes('Marck Script')) return { width: widths.stack };
                        if (this._font.includes('Marck Script')) return { width: widths.marck };
                        return { width: widths.propysy };
                    }
                })
            })
        }
    };
    vm.createContext(sb);
    vm.runInContext(extractFunction('offscreenFontSourceMismatch') + '\nthis.__api = { offscreenFontSourceMismatch };', sb);
    assert.strictEqual(sb.__api.offscreenFontSourceMismatch(), true, 'head на Propysy, воркер на Marck → розбіжність');
    widths.stack = 20; // head-стек без Propysy упал на Marck Script
    assert.strictEqual(sb.__api.offscreenFontSourceMismatch(), false, 'head теж на Marck Script — збігається');
    widths.stack = 10;
    sb.offscreenWorkerPropysyFallback = false;
    assert.strictEqual(sb.__api.offscreenFontSourceMismatch(), false, 'воркер має файл, head-тінь із файлу активна');
    sb.offscreenHeadPropysyShadowFailed = true;
    assert.strictEqual(sb.__api.offscreenFontSourceMismatch(), true,
        'воркер має файл, а head не зміг підняти тінь — джерело не уніфіковано → R1');
    sb.offscreenHeadPropysyShadowFailed = false;
    sb.offscreenWorkerPropysyFallback = true;
    sb.window.__KALLISTO_HANDWRITING_FONT__ = 'marck';
    assert.strictEqual(sb.__api.offscreenFontSourceMismatch(), false, 'примусовий marck — обидва на Marck');
    sb.window.__KALLISTO_HANDWRITING_FONT__ = 'propysy';
    assert.strictEqual(sb.__api.offscreenFontSourceMismatch(), true, 'примусовий propysy у head + фолбек воркера');
    sb.handwritingFontsReady = () => false;
    assert.strictEqual(sb.__api.offscreenFontSourceMismatch(), false, 'шрифти ще вантажаться — перевірка пізніше');
});

// ---------- 2c. R2: head Propysy з того самого файлу, що й воркер ----------

function makeShadowSandbox(options) {
    const sandbox = {
        console, Math, JSON, Number, String, Array, Object, Promise, URL,
        offscreenRendererEnabled: !!options.enabled,
        window: { location: { href: 'http://localhost:47846/index.html?renderer=offscreen' } },
        document: {
            fonts: {
                added: [], removed: [],
                add(face) { this.added.push(face); },
                delete(face) { this.removed.push(face); }
            }
        },
        fetchCalls: [],
        fetch(url) {
            sandbox.fetchCalls.push(String(url));
            return options.fetch(sandbox.fetchCalls[sandbox.fetchCalls.length - 1]);
        },
        resetCalls: 0,
        resetHandwritingFontProfile() { sandbox.resetCalls++; },
        failedCalls: [],
        offscreenFail(reason) { sandbox.failedCalls.push(reason); },
        offscreenWorkerReady: !!options.workerReady,
        offscreenFontSourceMismatch: options.mismatch || (() => false)
    };
    sandbox.FontFace = class FakeFontFace {
        constructor(family, buffer) { this.family = family; this.buffer = buffer; this.loaded = false; }
        load() { this.loaded = true; return Promise.resolve(this); }
    };
    sandbox.global = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(
        'let offscreenHeadPropysyFace = null;\n' +
        'let offscreenHeadPropysyShadowPromise = null;\n' +
        'let offscreenHeadPropysyShadowFailed = false;\n' +
        extractFunction('ensureOffscreenHeadPropysyShadow') + '\n' +
        extractFunction('releaseOffscreenHeadPropysyShadow') + '\n' +
        'this.__api = { ensureOffscreenHeadPropysyShadow, releaseOffscreenHeadPropysyShadow, shadowFailed: () => offscreenHeadPropysyShadowFailed };',
        sandbox
    );
    return sandbox;
}

testAsync('R2 head Propysy: файл FontFace перекриває CSS local(), прапорець OFF — без fetch', async () => {
    // Прапорець R2 вимкнений: нічого не вантажимо і не чіпаємо document.fonts.
    const off = makeShadowSandbox({ enabled: false, fetch: () => { throw new Error('не має викликатись'); } });
    assert.strictEqual(await off.__api.ensureOffscreenHeadPropysyShadow(), false);
    assert.strictEqual(off.fetchCalls.length, 0, 'без ?renderer=offscreen fetch не робиться');
    assert.strictEqual(off.__api.shadowFailed(), false, 'OFF: shadowFailed не встановлюється');

    // Прапорець ON, файл є: той самий URL, що вантажить воркер; FontFace('Propysy') додається.
    const on = makeShadowSandbox({
        enabled: true,
        fetch: () => Promise.resolve({ ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(16)) })
    });
    const first = on.__api.ensureOffscreenHeadPropysyShadow();
    const second = on.__api.ensureOffscreenHeadPropysyShadow();
    assert.strictEqual(first, second, 'повторний виклик повертає той самий проміс');
    assert.strictEqual(await first, true);
    assert.deepStrictEqual(on.fetchCalls, ['http://localhost:47846/fonts/Propysy-Regular.otf']);
    assert.strictEqual(on.document.fonts.added.length, 1, 'FontFace додано в document.fonts');
    assert.strictEqual(on.document.fonts.added[0].family, 'Propysy');
    assert.strictEqual(on.document.fonts.added[0].buffer.byteLength, 16);
    assert.strictEqual(on.resetCalls, 1, 'профіль рукописного шрифта скинуто');
    assert.strictEqual(on.__api.shadowFailed(), false, 'успішна тінь: shadowFailed=false');
    assert.strictEqual(on.__api.releaseOffscreenHeadPropysyShadow(), true);
    assert.strictEqual(on.document.fonts.removed.length, 1, 'fallback прибирає перекриття');
    assert.strictEqual(on.__api.releaseOffscreenHeadPropysyShadow(), false, 'повторний release — no-op');

    // Реліз без файлу (404) / мережева помилка: тихо false, CSS-фолбек лишається.
    for (const fetchImpl of [
        () => Promise.resolve({ ok: false, status: 404 }),
        () => Promise.reject(new Error('offline'))
    ]) {
        const noFile = makeShadowSandbox({ enabled: true, fetch: fetchImpl });
        assert.strictEqual(await noFile.__api.ensureOffscreenHeadPropysyShadow(), false);
        assert.strictEqual(noFile.document.fonts.added.length, 0, 'без файлу FontFace не додається');
        assert.strictEqual(noFile.__api.shadowFailed(), true, 'помилка fetch → shadowFailed=true');
        assert.strictEqual(noFile.__api.releaseOffscreenHeadPropysyShadow(), false);
    }

    // Тінь упала після ready воркера з файлом → одразу offscreenFail (R1), не чекаючи кадру.
    const lateFail = makeShadowSandbox({
        enabled: true, workerReady: true, mismatch: () => true,
        fetch: () => Promise.resolve({ ok: false, status: 404 })
    });
    assert.strictEqual(await lateFail.__api.ensureOffscreenHeadPropysyShadow(), false);
    assert.strictEqual(lateFail.failedCalls.length, 1, 'ready+файл+тінь не вдалася → offscreenFail');
    assert.ok(/Propysy/.test(lateFail.failedCalls[0]));

    // Воркер ще не готовий — offscreenFail не викликаємо, це зробить guard на ready.
    const earlyFail = makeShadowSandbox({
        enabled: true, workerReady: false, mismatch: () => true,
        fetch: () => Promise.resolve({ ok: false, status: 404 })
    });
    assert.strictEqual(await earlyFail.__api.ensureOffscreenHeadPropysyShadow(), false);
    assert.strictEqual(earlyFail.__api.shadowFailed(), true);
    assert.strictEqual(earlyFail.failedCalls.length, 0, 'до ready — без offscreenFail');
});

test('source guard: R2 head бере Propysy з файлу, а прапорець OFF — без змін', () => {
    assert.ok(appSource.includes("new URL('fonts/Propysy-Regular.otf', new URL('.', window.location.href))"),
        'head вантажить той самий файл Propysy, що й workerLoadFonts');
    assert.ok(/let offscreenHeadPropysyFace = null;/.test(appSource));
    assert.ok(/releaseOffscreenHeadPropysyShadow\(\)/.test(extractFunction('offscreenFail')),
        'fallback R2→R1 прибирає head-перекриття шрифту');
});

test('offscreenBuildStep: невідповідність джерела шрифту — offscreenFail, запит не надіслано', () => {
    const sandbox = makeBuildSandbox();
    sandbox.offscreenFontSourceMismatch = () => true;
    const cache = { buildQueue: [makeQueueTile('a')], offscreenPendingResources: 0 };
    assert.strictEqual(sandbox.__api.offscreenBuildStep(cache), false);
    assert.strictEqual(sandbox.__failed, true, 'спрацював fallback R1');
    assert.strictEqual(sandbox.__posted.length, 0, 'жодного запиту на збірку воркером');
});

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
