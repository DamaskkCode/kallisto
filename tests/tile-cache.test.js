/*
 * R1: тайловий статичний кеш (?cache=tiles).
 *
 * Тесты вырезают настоящие функции из app.js и гоняют их в vm с подменёнными
 * зависимостями (полотно, камера, document), поэтому проверяют реальный код,
 * а не копию.
 *
 * Покрывается:
 *   1) флаг ?cache=tiles / localStorage (чистая функция, default off);
 *   2) чистая математика сітки: params, розміри, cell-діапазони (peretyn/дотик/
 *      negativo/zero), цілі екранні позиції, алгебраїчна парність з повним
 *      полотном (0-diff), LRU-витіснення, умови жорсткої інвалідації;
 *   3) життєвий цикл tileCacheFrame у vm: порожня дошка, збірка тайлів у фоні,
 *      композиція, часткове покриття (готові тайли + прямий догін відсутніх
 *      ячеек), dirty-інвалідація локальних тайлів, видалення об'єкта,
 *      масштабина зміна, зовнішня інвалідація, нульовий масштаб.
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

function extractConst(name) {
    const match = appSource.match(new RegExp(`const ${name} = [^;]+;`));
    assert.ok(match, `константа ${name} не найдена в app.js`);
    return match[0];
}

// ---------- Sandbox ----------

const CONSTS = [
    'TILE_CACHE_CSS_SIZE', 'TILE_CACHE_BLEED_PX', 'TILE_CACHE_MEMORY_BUDGET',
    'TILE_CACHE_SYNC_BUDGET_MS', 'TILE_CACHE_BUILD_BUDGET_MS', 'TILE_CACHE_SYNC_MAX_TILES',
    'STATIC_CACHE_MARGIN_CSS', 'STATIC_CACHE_DIRTY_PAD_CSS', 'LARGE_SELECTION_CACHE_THRESHOLD'
];

const FUNCTIONS = [
    'tileCacheFlagEnabled', 'tileCachePixelsEqual', 'tileCacheResamplingIsStable',
    'tileCacheParams', 'tileCacheRasterSize', 'tileCacheScreenBudgetExceeded',
    'tileCacheCellWorldRect', 'tileCacheCellsForRect',
    'tileCacheCellKey', 'tileCacheKey', 'tileCacheScreenPos', 'tileCacheEvictSelection',
    'tileCacheNeedsHardReset', 'tileCacheScreenComplete',
    'tileCacheCreate', 'tileCacheDestroy', 'tileCacheHardReset', 'tileCacheSeedMembership',
    'syncTileCacheMembership', 'tileCacheConsumeDirtyRects', 'tileCacheRequired',
    'tileCacheMakeTile', 'tileCacheEnqueueRequired', 'tileCacheTileItems', 'renderTileCacheTile',
    'tileCacheFlushTile', 'mergeStaticCacheDirtyRects', 'unionWorldRects',
    'scheduleTileCacheBuildStep', 'stepTileCacheBuild', 'tileCacheAfterBuildStep',
    'tileCacheComposite', 'tileCacheEvict', 'tileCacheFrame', 'drawTileCacheMissingCells',
    'objectVisibleInWorldRect', 'queueStaticCacheDirty',
    'selectionCacheMode', 'selectionInStaticCache', 'staticSelectionKey', 'staticObjectCount',
    'collectStaticObjects', 'staticCacheLayerKeyValue', 'staticCachePageKeyValue',
    'staticMembershipSignature', 'staticMembershipSyncDue', 'cachedObjectBounds'
];

function makeFakeCtx(recorder) {
    const ctx = {
        imageSmoothingEnabled: true,
        globalCompositeOperation: 'source-over',
        setTransform() {}, clearRect() {}, save() {}, restore() {},
        beginPath() {}, rect(x, y, width, height) {
            if (recorder) recorder.clipRects.push({ x, y, width, height });
        }, clip() {}, fillRect() {},
        drawImage(source, x, y) {
            if (recorder) recorder.drawImageCalls.push({ source, x, y });
        }
    };
    return ctx;
}

function makeFakeCanvas() {
    const canvas = { width: 0, height: 0 };
    canvas.getContext = () => makeFakeCtx(null);
    return canvas;
}

function makeSandbox() {
    const drawnIds = [];
    const mainRecorder = { drawImageCalls: [], clipRects: [] };
    const mainCtx = makeFakeCtx(mainRecorder);
    const sandbox = {
        console, Math, JSON, Number, String, Boolean, Array, Object, Set, Map, WeakSet, WeakMap,
        Infinity, NaN, isFinite, isNaN, performance, URLSearchParams,
        // Стан дошки (мінімум для витягнутих функцій)
        state: {
            camera: { x: 0, y: 0, zoom: 1 },
            layers: [{ id: 'l1', name: 'L1', visible: true, objects: [] }],
            selectedIds: new Set(),
            dragMode: null, textEdit: null, draft: null,
            page: { mode: 'free' }
        },
        canvas: { width: 1000, height: 800 },
        ctx: mainCtx,
        renderScale: 1,
        boardContentRevision: 0,
        isStaticCacheValid: false,
        isRenderingStaticCache: false,
        staticCacheCanvas: { width: 0, height: 0 },
        staticCacheBounds: null,
        staticCacheOrigin: { x: 0, y: 0 },
        staticCacheCamera: { x: 0, y: 0 },
        staticCacheScale: 0,
        staticCacheViewport: { width: 0, height: 0 },
        staticCacheSelectionKey: '',
        staticCacheObjectCount: -1,
        staticCacheIds: new Set(),
        staticCacheObjectBounds: new Map(),
        objectBoundsMemo: new WeakMap(),
        objectBoundsEpoch: 0,
        staticCacheDirtyRects: [],
        staticCacheLastStrips: [],
        staticCacheLayerOrderKey: '',
        staticCachePageKey: '',
        lastStaticMembershipSignature: null,
        staticMembershipSyncedDraftId: null,
        tileCache: null,
        tileCacheBroken: false,
        tileCacheMissingCells: null,
        tileCacheResamplingStable: null,
        // R2-шіми (флаг вимкн.): tileCacheFrame/stepTileCacheBuild/tileCacheDestroy
        // тепер посилаються на офскрин-функції — у R1-тестах вони інертні
        // (offscreenActive()=false → весь R2-код пропускається).
        offscreenRendererEnabled: false,
        offscreenBroken: false,
        offscreenWorkerReady: false,
        offscreenWorker: null,
        offscreenAssetsPushed: true,
        offscreenInflight: new Map(),
        offscreenEnsureWorker() {},
        offscreenActive() { return false; },
        offscreenPushAssets() {},
        offscreenBuildStep() { return false; },
        document: { createElement: () => makeFakeCanvas() },
        rafQueue: [],
        requestAnimationFrame(fn) { sandbox.rafQueue.push(fn); return sandbox.rafQueue.length; },
        cancelAnimationFrame() {},
        wbPerfTime: (name, fn) => fn(),
        redraw() {},
        drawObject(object) { drawnIds.push(object.id); },
        staticCacheRenderObject: object => object,
        getStaticCacheObjectBounds(object) {
            const memo = sandbox.__boundsByObject;
            return memo && memo.has(object) ? memo.get(object) : null;
        },
        __boundsByObject: new Map(),
        __drawnIds: drawnIds,
        __mainRecorder: mainRecorder
    };
    sandbox.global = sandbox;
    sandbox.window = sandbox;
    vm.createContext(sandbox);

    const script = [
        CONSTS.map(extractConst).join('\n'),
        FUNCTIONS.map(extractFunction).join('\n\n')
    ].join('\n');
    vm.runInContext(script + '\nthis.__api = { ' + FUNCTIONS.join(', ') + ' };', sandbox);
    return sandbox;
}

const sandbox = makeSandbox();
const api = sandbox.__api;

function setObject(id, x, y, width, height) {
    const object = { id, type: 'stroke', points: [{ x, y }, { x: x + width, y: y + height }], width: 2 };
    sandbox.__boundsByObject.set(object, { x, y, width, height });
    return object;
}

function setObjects(objects) {
    sandbox.state.layers[0].objects = objects;
}

function makeTile(fakeBytes, lastUsed, cellKey) {
    return {
        cellKey: cellKey || `t${lastUsed}`,
        bytes: fakeBytes,
        lastUsed,
        canvas: makeFakeCanvas(),
        build: null,
        queued: false,
        dirty: false,
        complete: true
    };
}

// ---------- 1. Флаг ----------

test('tileCacheFlagEnabled: default-on, ?cache=tiles вмикає, ?cache=legacy/off вимикає', () => {
    assert.strictEqual(api.tileCacheFlagEnabled('?cache=tiles', null), true);
    assert.strictEqual(api.tileCacheFlagEnabled('?cache=strips', null), false);
    assert.strictEqual(api.tileCacheFlagEnabled('', null), true, 'без параметра — default-on');
    assert.strictEqual(api.tileCacheFlagEnabled('?cache=tiles&x=1', null), true);
    assert.strictEqual(api.tileCacheFlagEnabled('?cache=legacy', null), false);
    assert.strictEqual(api.tileCacheFlagEnabled('?cache=off', null), false);
});

test('tileCacheFlagEnabled: localStorage opt-out \'0\', \'1\' — явно ввімкнути, порожньо — default-on', () => {
    const storage = { getItem: key => (key === 'kallisto.cache.tiles' ? '1' : null) };
    assert.strictEqual(api.tileCacheFlagEnabled('', storage), true);
    const empty = { getItem: () => null };
    assert.strictEqual(api.tileCacheFlagEnabled('', empty), true);
    const zero = { getItem: () => '0' };
    assert.strictEqual(api.tileCacheFlagEnabled('', zero), false);
    assert.strictEqual(api.tileCacheFlagEnabled('?cache=legacy', zero), false);
});

test('tileCacheFlagEnabled: сховище, що кидає — default-on без падіння (opt-out через URL)', () => {
    const throwing = { getItem() { throw new Error('denied'); } };
    assert.strictEqual(api.tileCacheFlagEnabled('?bogus', throwing), true);
    assert.strictEqual(api.tileCacheFlagEnabled('?cache=tiles', throwing), true);
    assert.strictEqual(api.tileCacheFlagEnabled('?cache=legacy', throwing), false);
});

test('tileCachePixelsEqual: null/різна довжина/один байт', () => {
    assert.strictEqual(api.tileCachePixelsEqual(new Uint8ClampedArray([1, 2, 3, 4]), new Uint8ClampedArray([1, 2, 3, 4])), true);
    assert.strictEqual(api.tileCachePixelsEqual(new Uint8ClampedArray([1, 2, 3, 4]), new Uint8ClampedArray([1, 2, 3, 5])), false);
    assert.strictEqual(api.tileCachePixelsEqual(new Uint8ClampedArray([1, 2]), new Uint8ClampedArray([1, 2, 3])), false);
    assert.strictEqual(api.tileCachePixelsEqual(null, new Uint8ClampedArray([1])), false);
    assert.strictEqual(api.tileCachePixelsEqual(new Uint8ClampedArray([1]), null), false);
});

test('tileCacheResamplingIsStable: GPU-результат (однакові пікселі) → true, проба один раз', () => {
    const prevDoc = sandbox.document;
    const prevStable = sandbox.tileCacheResamplingStable;
    let samples = 0;
    const fakeCanvas = () => ({
        width: 0, height: 0,
        getContext() {
            return {
                createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
                putImageData() {}, setTransform() {}, drawImage() {},
                getImageData: () => { samples++; return { data: new Uint8ClampedArray([10, 20, 30, 255]) }; }
            };
        }
    });
    try {
        sandbox.document = { createElement: fakeCanvas };
        sandbox.tileCacheResamplingStable = null;
        const first = api.tileCacheResamplingIsStable();
        const second = api.tileCacheResamplingIsStable();
        assert.strictEqual(first, true);
        assert.strictEqual(second, true);
        assert.strictEqual(samples, 2, 'два зразки (offset 4 і 36) лише за першого виклику');
    } finally {
        sandbox.document = prevDoc;
        sandbox.tileCacheResamplingStable = prevStable;
    }
});

test('tileCacheResamplingIsStable: програмний ресемплинг (пікселі різняться) → false + warn один раз', () => {
    const prevDoc = sandbox.document;
    const prevStable = sandbox.tileCacheResamplingStable;
    const prevConsole = sandbox.console;
    const warnings = [];
    let samples = 0;
    const fakeCanvas = () => ({
        width: 0, height: 0,
        getContext() {
            return {
                createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
                putImageData() {}, setTransform() {}, drawImage() {},
                getImageData: () => {
                    samples++;
                    const data = samples === 1 ? [10, 20, 30, 255] : [10, 20, 31, 255];
                    return { data: new Uint8ClampedArray(data) };
                }
            };
        }
    });
    try {
        sandbox.console = { warn: (...args) => warnings.push(args.join(' ')) };
        sandbox.document = { createElement: fakeCanvas };
        sandbox.tileCacheResamplingStable = null;
        assert.strictEqual(api.tileCacheResamplingIsStable(), false);
        assert.strictEqual(api.tileCacheResamplingIsStable(), false);
        assert.strictEqual(samples, 2, 'повторний виклик береться з кешу');
        assert.strictEqual(warnings.length, 1, 'warn один раз');
        assert.ok(warnings[0].includes('[tileCache]'));
    } finally {
        sandbox.document = prevDoc;
        sandbox.tileCacheResamplingStable = prevStable;
        sandbox.console = prevConsole;
    }
});

test('redrawImpl: тайловий шлях вмикається лише за стабільного ресемплингу (fallback на старий кеш)', () => {
    assert.ok(appSource.includes('else if (tileCacheEnabled && !tileCacheBroken && !tileCacheOverBudget && tileCacheResamplingIsStable())'),
        'умова гілки R1 у redrawImpl має містити пробу tileCacheResamplingIsStable() і перевірку бюджету');
    assert.ok(appSource.includes('tileCacheScreenBudgetExceeded(scale, ratio, canvas.width, canvas.height)'),
        'redrawImpl має викликати tileCacheScreenBudgetExceeded для поточного полотна');
    assert.ok(appSource.includes('if (tileCacheOverBudget && tileCache) {'),
        'при переході за бюджет тайловий кеш має звільнятися');
    assert.ok(appSource.includes('tileCacheDestroy(tileCache);'),
        'звільнення кеша викликає tileCacheDestroy');
});

// ---------- 2. Чиста математика сітки ----------

test('tileCacheParams: цілі значення та ділення на нуль виключено', () => {
    const params = api.tileCacheParams(2, 1);
    assert.strictEqual(params.tileDevice, 512);
    assert.strictEqual(params.tileWorld, 256);
    assert.strictEqual(params.bleedDevice, 4);
    assert.strictEqual(params.bleedWorld, 2);

    const zeroScale = api.tileCacheParams(0, 1);
    assert.ok(Number.isFinite(zeroScale.tileWorld), 'scale=0 → tileWorld скінченний');
    assert.ok(zeroScale.tileWorld > 0);
    const zeroRatio = api.tileCacheParams(1, 0);
    assert.ok(Number.isFinite(zeroRatio.tileDevice));
    assert.ok(zeroRatio.tileDevice >= 64);
    const negative = api.tileCacheParams(-3, -1);
    assert.ok(Number.isFinite(negative.tileWorld) && negative.tileWorld > 0);
});

test('tileCacheScreenBudgetExceeded: 8K×2 не вміщується, 4K×2/DPR1 вміщуються', () => {
    // 8K×2 (7504×3950 @2x): верхня межа 9×5 = 45 тайлів × 4.06 MiB = 182.8 MiB > 160 MiB.
    assert.strictEqual(api.tileCacheScreenBudgetExceeded(1, 2, 7504, 3950), true);
    // 4K×2 (3664×1790 @2x): 5×3 = 15 тайлів × 4.06 MiB = 60.9 MiB < 160 MiB.
    assert.strictEqual(api.tileCacheScreenBudgetExceeded(1, 2, 3664, 1790), false);
    // 8K×1 (3840×2160 @1x): тайл 512, 9×6 = 54 × 1.03 MiB = 55.7 MiB < 160 MiB.
    assert.strictEqual(api.tileCacheScreenBudgetExceeded(1, 1, 3840, 2160), false);
    // Нульові/некоректні розміри — не перевищення (без падіння).
    assert.strictEqual(api.tileCacheScreenBudgetExceeded(1, 2, 0, 0), false);
    assert.strictEqual(api.tileCacheScreenBudgetExceeded(0, 0, 100, 100), false);
});

test('tileCacheRasterSize: ячейка + bleed з обох боків', () => {
    const params = api.tileCacheParams(1, 1);
    assert.strictEqual(api.tileCacheRasterSize(params), params.tileDevice + 8);
});

test('tileCacheCellsForRect: повне входження, перетин, дотик, negatives, zero', () => {
    const params = api.tileCacheParams(1, 1); // tileWorld = 512
    const cellsOf = rect => {
        const cells = api.tileCacheCellsForRect(rect, params);
        return cells && { col0: cells.col0, col1: cells.col1, row0: cells.row0, row1: cells.row1 };
    };
    // Всередині однієї ячейки
    assert.deepStrictEqual(cellsOf({ x: 10, y: 10, width: 20, height: 20 }),
        { col0: 0, col1: 0, row0: 0, row1: 0 });
    // Перетинає чотири ячейки
    assert.deepStrictEqual(cellsOf({ x: 400, y: 400, width: 300, height: 300 }),
        { col0: 0, col1: 1, row0: 0, row1: 1 });
    // Рівно на межі ячейки (x=512) — права межа входить у наступну ячейку
    assert.deepStrictEqual(cellsOf({ x: 512, y: 0, width: 1, height: 1 }),
        { col0: 1, col1: 1, row0: 0, row1: 0 });
    // Від'ємні координати: floor працює коректно
    assert.deepStrictEqual(cellsOf({ x: -600, y: -100, width: 50, height: 50 }),
        { col0: -2, col1: -2, row0: -1, row1: -1 });
    // Direct hit на межу: rect що закінчується рівно на 512 — входить у cell 1
    assert.deepStrictEqual(cellsOf({ x: 0, y: 0, width: 512, height: 512 }),
        { col0: 0, col1: 1, row0: 0, row1: 1 });
    // Порожні/некоректні вхідні — null
    assert.strictEqual(api.tileCacheCellsForRect(null, params), null);
    assert.strictEqual(api.tileCacheCellsForRect({ x: 0, y: 0, width: 0, height: 0 }, params), null);
    assert.strictEqual(api.tileCacheCellsForRect({ x: 0, y: 0, width: -5, height: -5 }, params), null);
    assert.strictEqual(api.tileCacheCellsForRect({ x: 0, y: 0, width: 10, height: 10 }, { tileWorld: 0 }), null);
    // NaN/Infinity (камера з нульовим масштабом) — null, а не «порожній true»
    assert.strictEqual(api.tileCacheCellsForRect({ x: NaN, y: 0, width: 100, height: 100 }, params), null);
    assert.strictEqual(api.tileCacheCellsForRect({ x: 0, y: 0, width: Infinity, height: 100 }, params), null);
});

test('tileCacheKey: кожен компонент ключа змінює ключ (інвалідація за ТЗ)', () => {
    const params = api.tileCacheParams(1, 1);
    const base = api.tileCacheKey(3, 4, params, 2, 10, 'sel', 'layers', 'page');
    assert.notStrictEqual(base, api.tileCacheKey(4, 4, params, 2, 10, 'sel', 'layers', 'page'));
    assert.notStrictEqual(base, api.tileCacheKey(3, 5, params, 2, 10, 'sel', 'layers', 'page'));
    assert.notStrictEqual(base, api.tileCacheKey(3, 4, params, 3, 10, 'sel', 'layers', 'page'));
    assert.notStrictEqual(base, api.tileCacheKey(3, 4, params, 2, 11, 'sel', 'layers', 'page'));
    assert.notStrictEqual(base, api.tileCacheKey(3, 4, params, 2, 10, 'sel2', 'layers', 'page'));
    assert.notStrictEqual(base, api.tileCacheKey(3, 4, params, 2, 10, 'sel', 'layers2', 'page'));
    assert.notStrictEqual(base, api.tileCacheKey(3, 4, params, 2, 10, 'sel', 'layers', 'page2'));
    assert.strictEqual(base, api.tileCacheKey(3, 4, params, 2, 10, 'sel', 'layers', 'page'));
});

test('tileCacheScreenPos: цілі позиції + алгебраїчна парність з повним полотном (0-diff)', () => {
    const scale = 2;         // zoom × renderScale
    const ratio = 1.5;       // renderScale
    const params = api.tileCacheParams(scale, ratio);
    const camX = 100;        // ratio*camX = 150 — ціле (камера у спокої, snap)
    const camY = -40;        // ratio*camY = -60 — ціле

    const pos = api.tileCacheScreenPos(3, -2, params, ratio, camX, camY);
    assert.strictEqual(pos.x, 3 * params.tileDevice + 150);
    assert.strictEqual(pos.y, -2 * params.tileDevice - 60);
    assert.ok(Number.isInteger(pos.x) && Number.isInteger(pos.y));

    // Парність: для довільної світової точки w у ячейці (col,row)
    // повне полотно:  screenX = w*scale + ratio*camX
    // тайли:          bitmapX = w*scale + (bleed - col*tileDevice)
    //                 compositeX = screenPos.x - bleed + bitmapX
    // обидві мають збігатися точно (кожен піксель — рівно один тайл).
    for (const w of [0, 1.37, 255.9, 256, 511.99, 512, 1023.5]) {
        for (const col of [0, 1, 7, -3]) {
            const cellLeft = col * params.tileWorld;
            if (w < cellLeft || w >= cellLeft + params.tileWorld) continue;
            const fullCanvasX = w * scale + ratio * camX;
            const bitmapX = w * scale + (params.bleedDevice - col * params.tileDevice);
            const cellPos = api.tileCacheScreenPos(col, 0, params, ratio, camX, camY);
            const tileCompositeX = cellPos.x - params.bleedDevice + bitmapX;
            assert.ok(Math.abs(fullCanvasX - tileCompositeX) < 1e-9,
                `parity w=${w} col=${col}: ${fullCanvasX} vs ${tileCompositeX}`);
            // І точка справді потрапляє в кліп-прямокутник своєї ячейки
            assert.ok(tileCompositeX >= cellPos.x - 1e-9 && tileCompositeX < cellPos.x + params.tileDevice + 1e-9);
        }
    }
});

test('tileCacheEvictSelection: LRU — бюджет, черга, keepKeys', () => {
    const tiles = [
        makeTile(40, 5, 'a'), makeTile(40, 1, 'b'), makeTile(40, 3, 'c')
    ];
    // 120 > 30 → витісняємо найдавніші (b:1, потім c:3); a в keepKeys — тримаємо
    const evicted = [...api.tileCacheEvictSelection(tiles, 30, new Set(['a']))].map(t => t.cellKey);
    assert.deepStrictEqual(evicted, ['b', 'c']);
    // У бюджет — нічого
    assert.deepStrictEqual([...api.tileCacheEvictSelection([makeTile(40, 1, 'a')], 100, new Set())], []);
    // Усе protected — нічого не витісняється (навіть при перевищені бюджету)
    const all = [makeTile(60, 1, 'a'), makeTile(60, 2, 'b')];
    assert.deepStrictEqual([...api.tileCacheEvictSelection(all, 50, new Set(['a', 'b']))], []);
});

test('tileCacheNeedsHardReset: ключі та зовнішня інвалідація', () => {
    const cache = { scale: 2, ratio: 1, layerKey: 'l', pageKey: 'p', wasComplete: true };
    assert.strictEqual(api.tileCacheNeedsHardReset(cache, 2, 1, 'l', 'p', true), false);
    assert.strictEqual(api.tileCacheNeedsHardReset(null, 2, 1, 'l', 'p', true), true);
    assert.strictEqual(api.tileCacheNeedsHardReset(cache, 3, 1, 'l', 'p', true), true, 'scale');
    assert.strictEqual(api.tileCacheNeedsHardReset(cache, 2, 2, 'l', 'p', true), true, 'ratio');
    assert.strictEqual(api.tileCacheNeedsHardReset(cache, 2, 1, 'l2', 'p', true), true, 'layerKey');
    assert.strictEqual(api.tileCacheNeedsHardReset(cache, 2, 1, 'l', 'p2', true), true, 'pageKey');
    // Інваріанта: valid=false у тайловому режимі = лише зовнішня інвалідація
    assert.strictEqual(api.tileCacheNeedsHardReset(cache, 2, 1, 'l', 'p', false), true);
    // Неповне покриття саме собою (valid=true) — НЕ жорстке скидання
    const incomplete = { scale: 2, ratio: 1, layerKey: 'l', pageKey: 'p', wasComplete: false };
    assert.strictEqual(api.tileCacheNeedsHardReset(incomplete, 2, 1, 'l', 'p', true), false);
});

test('tileCacheScreenComplete: наявність і свіжість ячейок', () => {
    const params = api.tileCacheParams(1, 1);
    const cells = { col0: 0, col1: 1, row0: 0, row1: 0 };
    const key = (col, row) => api.tileCacheCellKey(col, row, params, 1);
    const cache = { params, scale: 1, tiles: new Map() };
    assert.strictEqual(api.tileCacheScreenComplete(cache, cells), false, 'порожній кеш');
    cache.tiles.set(key(0, 0), { complete: true, dirty: false });
    cache.tiles.set(key(1, 0), { complete: true, dirty: false });
    assert.strictEqual(api.tileCacheScreenComplete(cache, cells), true);
    cache.tiles.get(key(1, 0)).dirty = true;
    assert.strictEqual(api.tileCacheScreenComplete(cache, cells), false, 'брудний тайл');
    cache.tiles.get(key(1, 0)).dirty = false;
    cache.tiles.get(key(1, 0)).complete = false;
    assert.strictEqual(api.tileCacheScreenComplete(cache, cells), false, 'незавершеный тайл');
    assert.strictEqual(api.tileCacheScreenComplete(cache, null), false);
});

// ---------- 2b. tileCacheTileItems (спільне ядро клу R1/R2) ----------

test('tileCacheTileItems: кліп ячейка+bleed+допуск; об\'єкти без меж лишаються', () => {
    sandbox.state.camera = { x: 0, y: 0, zoom: 1 };
    const params = api.tileCacheParams(1, 1); // tileWorld=512, bleedWorld=4
    const cache = { params, scale: 1 };
    const tile = { cellKey: 'c', col: 0, row: 0, worldX: 0, worldY: 0 };
    // expanded = [-36, 548] (bleed 4 + cullPadding 32/zoom=32)
    const inside = setObject('in', 100, 100, 10, 10);
    const edge = setObject('edge', 540, 540, 20, 20);   // x=540 <= 548 — всередині
    const outside = setObject('out', 700, 0, 10, 10);  // x=700 > 548 — зовні
    const noBounds = { id: 'nobounds', type: 'stroke', points: [] }; // без меж — завжди
    const leftEdge = setObject('left', -30, -30, 10, 10);  // x+w=-20 >= -36 — всередині
    const farLeft = setObject('farleft', -60, 0, 10, 10);  // x+w=-50 < -36 — зовні
    setObjects([inside, edge, outside, noBounds, leftEdge, farLeft]);
    const ids = api.tileCacheTileItems(cache, tile).map(o => o.id);
    assert.ok(ids.includes('in'), 'об\'єкт в ячейці');
    assert.ok(ids.includes('edge'), 'об\'єкт на межі ячейки+bleed+допуск');
    assert.ok(ids.includes('nobounds'), 'об\'єкт без меж не відсіюється');
    assert.ok(ids.includes('left'), 'об\'єкт ліворуч від ячейки в допуску');
    assert.ok(!ids.includes('out'), 'далеко праворуч — відсічено');
    assert.ok(!ids.includes('farleft'), 'далеко ліворуч — відсічено');
});

test('tileCacheTileItems: cull-допуск залежить від zoom (32/zoom)', () => {
    const params = api.tileCacheParams(1, 1);
    const cache = { params, scale: 1 };
    const tile = { cellKey: 'c', col: 0, row: 0, worldX: 0, worldY: 0 };
    // zoom=2 → cullPadding=16 → expanded = [-20, 532]
    sandbox.state.camera = { x: 0, y: 0, zoom: 2 };
    const near = setObject('near', 520, 520, 10, 10);  // x=520 <= 532 — всередині
    const mid = setObject('mid', 540, 540, 5, 5);     // x=540 > 532 — при zoom=2 вже зовні
    setObjects([near, mid]);
    const ids = api.tileCacheTileItems(cache, tile).map(o => o.id);
    assert.ok(ids.includes('near'));
    assert.ok(!ids.includes('mid'), 'тот самий об\'єкт при меншому допуску відсіюється');
    // При zoom=1 той самий mid потрапляє в список (допуск 32)
    sandbox.state.camera = { x: 0, y: 0, zoom: 1 };
    const ids2 = api.tileCacheTileItems(cache, tile).map(o => o.id);
    assert.ok(ids2.includes('mid'));
});

test('tileCacheTileItems: межі об\'єктів беруться з memo (cachedObjectBounds)', () => {
    sandbox.state.camera = { x: 0, y: 0, zoom: 1 };
    const params = api.tileCacheParams(1, 1);
    const cache = { params, scale: 1 };
    const tileA = { cellKey: 'a', col: 0, row: 0, worldX: 0, worldY: 0 };
    const tileB = { cellKey: 'b', col: 1, row: 0, worldX: 512, worldY: 0 };
    sandbox.objectBoundsMemo = new WeakMap();
    sandbox.objectBoundsEpoch++;
    const o1 = setObject('m1', 10, 10, 20, 20);
    const o2 = setObject('m2', 520, 10, 20, 20);
    setObjects([o1, o2]);
    const orig = sandbox.getStaticCacheObjectBounds;
    let calls = 0;
    sandbox.getStaticCacheObjectBounds = object => { calls++; return orig(object); };
    try {
        api.tileCacheTileItems(cache, tileA);
        assert.strictEqual(calls, 2, 'перший прохід рахує межі всіх об\'єктів');
        api.tileCacheTileItems(cache, tileB);
        assert.strictEqual(calls, 2, 'другий тайл у тій самій епосі — з memo, без перерахунку');
        sandbox.objectBoundsEpoch++;
        api.tileCacheTileItems(cache, tileB);
        assert.strictEqual(calls, 4, 'нова епоха (invalidateAllObjectBounds) скидає memo');
    } finally {
        sandbox.getStaticCacheObjectBounds = orig;
    }
});

// ---------- 3. Життєвий цикл tileCacheFrame (vm-інтеграція) ----------

function resetSandboxState() {
    sandbox.state.camera = { x: 0, y: 0, zoom: 1 };
    sandbox.state.selectedIds = new Set();
    sandbox.state.dragMode = null;
    sandbox.state.textEdit = null;
    sandbox.state.draft = null;
    sandbox.state.page = { mode: 'free' };
    sandbox.state.layers = [{ id: 'l1', name: 'L1', visible: true, objects: [] }];
    sandbox.canvas.width = 1000;
    sandbox.canvas.height = 800;
    sandbox.renderScale = 1;
    sandbox.boardContentRevision = 0;
    sandbox.isStaticCacheValid = false;
    sandbox.staticCacheBounds = null;
    sandbox.staticCacheScale = 0;
    sandbox.staticCacheObjectCount = -1;
    sandbox.staticCacheIds = new Set();
    sandbox.staticCacheObjectBounds = new Map();
    sandbox.staticCacheDirtyRects = [];
    sandbox.staticCacheLastStrips = [];
    sandbox.lastStaticMembershipSignature = null;
    sandbox.staticMembershipSyncedDraftId = null;
    sandbox.tileCache = null;
    sandbox.tileCacheBroken = false;
    sandbox.tileCacheMissingCells = null;
    sandbox.__boundsByObject = new Map();
    sandbox.objectBoundsMemo = new WeakMap();
    sandbox.objectBoundsEpoch++;
    sandbox.__drawnIds.length = 0;
    sandbox.__mainRecorder.drawImageCalls.length = 0;
    sandbox.__mainRecorder.clipRects.length = 0;
    sandbox.rafQueue.length = 0;
}

function drainBuilds(cache) {
    let guard = 0;
    while (cache.buildQueue.length && guard++ < 1000) {
        api.renderTileCacheTile(cache, cache.buildQueue[0], null);
    }
}

test('tileCacheFrame: порожня дошка — кеш не створюється, рендер прямий', () => {
    resetSandboxState();
    setObjects([]);
    const result = api.tileCacheFrame(1, '');
    assert.strictEqual(result, false);
    assert.strictEqual(sandbox.tileCache.complete, true);
    assert.strictEqual(sandbox.tileCache.tiles.size, 0);
    assert.strictEqual(sandbox.__drawnIds.length, 0);
});

test('tileCacheFrame: збірка у фоні → композиція; drawObject рівно один раз на тайл-растр', () => {
    resetSandboxState();
    const o1 = setObject('o1', 10, 10, 20, 20);
    const o2 = setObject('o2', 520, 520, 20, 20);
    setObjects([o1, o2]);

    // Кадр 1: тайлів немає —黑了 постановка в чергу, екран ще не покритий
    const first = api.tileCacheFrame(1, '');
    assert.strictEqual(first, false, 'перший кадр — добудова');
    assert.strictEqual(sandbox.tileCacheMissingCells, null, 'без жодного готового тайла — старий шлях (preview/прямий)');
    const cache = sandbox.tileCache;
    // Екран 1000×800 при zoom=1: ячейки 0..1 × 0..1 = 4; запас 256 → -1..2 × -1..2 = 16
    assert.strictEqual(cache.tiles.size, 16, '16 тайлів (екран + запас)');
    assert.strictEqual(cache.buildQueue.length, 16);
    assert.strictEqual(sandbox.isStaticCacheValid, true, 'інваріанта: valid=true під час добудови');

    drainBuilds(cache);
    assert.strictEqual(cache.buildQueue.length, 0);
    // o1 (10..30) потрапляє в cul-раstri ячейок (-1..0)×(-1..0) = 4;
    // o2 (520..540) — ячейок (0..1)×(0..1) = 4. Разом 8 викликів drawObject.
    assert.strictEqual(sandbox.__drawnIds.filter(id => id === 'o1').length, 4);
    assert.strictEqual(sandbox.__drawnIds.filter(id => id === 'o2').length, 4);

    // Кадр 2: екран покритий — композиція з тайлів
    const second = api.tileCacheFrame(1, '');
    assert.strictEqual(second, true, 'другий кадр — композиція');
    assert.strictEqual(cache.complete, true);
    assert.strictEqual(cache.wasComplete, true);
    // 4 ячейки екрана → 4 drawImage
    assert.strictEqual(sandbox.__mainRecorder.drawImageCalls.length, 4);
    // Позиції композиції — цілі
    for (const call of sandbox.__mainRecorder.drawImageCalls) {
        assert.ok(Number.isInteger(call.x) && Number.isInteger(call.y), 'цілі позиції тайлів');
    }
});

test('tileCacheFrame: часткове покриття — композиція готових тайлів + прямий догін лише відсутніх ячеек', () => {
    resetSandboxState();
    const o1 = setObject('o1', 10, 10, 20, 20);
    const o2 = setObject('o2', 600, 600, 20, 20); // поза cell(0,0) навіть із cull-допуском 32
    setObjects([o1, o2]);
    api.tileCacheFrame(1, '');
    const cache = sandbox.tileCache;
    drainBuilds(cache);
    assert.strictEqual(api.tileCacheFrame(1, ''), true);

    // Прибираємо один тайл екрана: решта три готові, (0,0) у черзі збірки.
    const key00 = api.tileCacheCellKey(0, 0, cache.params, cache.scale);
    cache.tiles.delete(key00);
    sandbox.__mainRecorder.drawImageCalls.length = 0;
    sandbox.__mainRecorder.clipRects.length = 0;
    sandbox.__drawnIds.length = 0;
    const result = api.tileCacheFrame(1, '');
    assert.strictEqual(result, false, 'покриття неповне — добудова у фоні');
    assert.strictEqual(cache.complete, false);
    assert.deepStrictEqual(Array.from(sandbox.tileCacheMissingCells, cell => `${cell.col},${cell.row}`), ['0,0']);
    assert.strictEqual(sandbox.__mainRecorder.drawImageCalls.length, 3, 'три готові тайли екрана скомпоновані');
    assert.strictEqual(cache.tiles.has(key00), true, 'відсутній тайл лишився у черзі (LRU не витіснив)');

    // Прямий догін: кліп лише по відсутній ячейці (0..512, 0..512) і лише
    // об'єкти, що її перетинають (o1), без o2 поза нею (з cull-допуском).
    api.drawTileCacheMissingCells(1);
    assert.deepStrictEqual(sandbox.__drawnIds, ['o1']);
    assert.deepStrictEqual(sandbox.__mainRecorder.clipRects, [{ x: 0, y: 0, width: 512, height: 512 }]);
    assert.strictEqual(sandbox.isRenderingStaticCache, false, 'прапорець рендера кеша скинутий після догону');
});

test('renderTileCacheTile: бюджет кроку включає відбір items (перевірка до першого об\'єкта)', () => {
    resetSandboxState();
    const o1 = setObject('o1', 10, 10, 20, 20);
    setObjects([o1]);
    const first = api.tileCacheFrame(1, '');
    assert.strictEqual(first, false);
    const cache = sandbox.tileCache;
    const tile = cache.buildQueue[0];
    assert.strictEqual(tile.cellKey, api.tileCacheCellKey(0, 0, cache.params, cache.scale));
    const done = api.renderTileCacheTile(cache, tile, 0);
    assert.strictEqual(done, false, 'бюджет 0 — крок нічого не домалював');
    assert.strictEqual(sandbox.__drawnIds.length, 0, 'жоден об\'єкт не намальований понад бюджет');
    assert.ok(tile.build && tile.build.active && tile.build.index === 0, 'build лишився активним із тими самими items');
    assert.strictEqual(api.renderTileCacheTile(cache, tile, null), true, 'наступний крок без бюджету завершує тайл');
    assert.ok(sandbox.__drawnIds.includes('o1'));
});

test('tileCacheFrame: екран покритий, але тайл запасу в черзі — фоновий крок планується', () => {
    resetSandboxState();
    const o1 = setObject('o1', 10, 10, 20, 20);
    setObjects([o1]);
    api.tileCacheFrame(1, '');
    const cache = sandbox.tileCache;
    drainBuilds(cache);
    // Виконуємо запланований rAF (черга вже порожня) — скидає cache.frameId.
    while (sandbox.rafQueue.length) sandbox.rafQueue.shift()();
    assert.strictEqual(api.tileCacheFrame(1, ''), true, 'екран покритий');
    assert.strictEqual(cache.buildQueue.length, 0);
    assert.strictEqual(sandbox.rafQueue.length, 0);
    // Прибираємо тайл запасу (поза екраном): він знову потрапляє в чергу,
    // але екран лишається покритим — фоновий крок усе одно має плануватися.
    const marginKey = api.tileCacheCellKey(-1, -1, cache.params, cache.scale);
    const marginTile = cache.tiles.get(marginKey);
    assert.ok(marginTile, 'тайл запасу (-1,-1) існує');
    cache.tiles.delete(marginKey);
    const again = api.tileCacheFrame(1, '');
    assert.strictEqual(again, true, 'екран і далі покритий тайлами');
    assert.strictEqual(cache.buildQueue.length, 1, 'тайл запасу в черзі');
    assert.strictEqual(sandbox.rafQueue.length, 1, 'запланований фоновий крок');
    const step = sandbox.rafQueue.shift();
    sandbox.rafQueue.length = 0;
    step();
    assert.strictEqual(cache.buildQueue.length, 0, 'тайл запасу добудований фоновим кроком');
    assert.strictEqual(cache.tiles.get(marginKey).complete, true);
});

test('tileCacheFrame: dirty-прямокутник перебудовує лише тайли, що його перетинають', () => {
    resetSandboxState();
    const o1 = setObject('o1', 10, 10, 20, 20);
    const o2 = setObject('o2', 520, 520, 20, 20);
    setObjects([o1, o2]);
    api.tileCacheFrame(1, '');
    const cache = sandbox.tileCache;
    drainBuilds(cache);
    assert.strictEqual(api.tileCacheFrame(1, ''), true);

    // Локальна зміна навколо o1: revision++, dirty-rect.
    sandbox.__drawnIds.length = 0;
    api.queueStaticCacheDirty(sandbox.__boundsByObject.get(o1));
    assert.ok(sandbox.boardContentRevision > 0, 'revision зростає');
    const third = api.tileCacheFrame(1, '');
    assert.strictEqual(third, true, 'мала перебудова — синхронно, екран знову покритий');
    // Брудним став лише тайл ячейки (0,0) (rect 8..32 цілком усередині) —
    // синхронна гілка робить КЛІП-перемальовування його dirty-rect (як
    // flushStaticCacheDirty старого шляху), а не повну перебудову раstra:
    // o1 перетинає rect — домальовано; o2 далеко від rect — його пікселі в
    // кліпі відсутні й решта раstra тайла не чіпається.
    const tile00 = cache.tiles.get(api.tileCacheCellKey(0, 0, cache.params, cache.scale));
    assert.strictEqual(tile00.dirty, false);
    assert.strictEqual(tile00.complete, true);
    assert.ok(sandbox.__drawnIds.includes('o1'), 'o1 перемальовано');
    assert.strictEqual(sandbox.__drawnIds.length, 1, 'локальний кліп одного тайла');
});

test('tileCacheConsumeDirtyRects: доставляє ВСІ rectи в кожен перетятий тайл (не лише перший)', () => {
    resetSandboxState();
    const o1 = setObject('o1', 10, 10, 20, 20);
    const o2 = setObject('o2', 100, 10, 20, 20);
    const o3 = setObject('o3', 200, 10, 20, 20);
    setObjects([o1, o2, o3]);
    api.tileCacheFrame(1, '');
    const cache = sandbox.tileCache;
    drainBuilds(cache);
    assert.strictEqual(api.tileCacheFrame(1, ''), true);
    const tile = cache.tiles.get(api.tileCacheCellKey(0, 0, cache.params, cache.scale));
    assert.ok(tile && tile.complete, 'тайл (0,0) побудовано');
    // Три об'єкти в одному тайлі (як група штрихів після перетягування): кожен
    // ставить свій dirty-rect; усі три мають потрапити в pendingRects тайла,
    // інакше синхронний flush перемалює лише перший, решта зникне.
    for (const object of [o1, o2, o3]) api.queueStaticCacheDirty(sandbox.__boundsByObject.get(object));
    const touched = api.tileCacheConsumeDirtyRects(cache);
    assert.strictEqual(touched.length, 1, 'тайл у touched рівно один раз');
    assert.strictEqual(tile.pendingRects.length, 3, 'усі 3 dirty-прямокутники збережено на тайлі');
});

test('tileCacheFlushTile: перекриття домальовує сусіда усередині кліпу', () => {
    resetSandboxState();
    const o1 = setObject('o1', 10, 10, 20, 20);
    const o3 = setObject('o3', 15, 15, 20, 20); // перекриває o1
    setObjects([o1, o3]);
    api.tileCacheFrame(1, '');
    const cache = sandbox.tileCache;
    drainBuilds(cache);
    assert.strictEqual(api.tileCacheFrame(1, ''), true);

    // Видаляємо o1: кліп-перемальовування має очистити його область і
    // домальовувати o3, який перетинає той самий dirty-rect.
    setObjects([o3]);
    sandbox.__drawnIds.length = 0;
    assert.strictEqual(api.tileCacheFrame(1, ''), true);
    assert.ok(sandbox.__drawnIds.includes('o3'), 'o3 домальовано усередині кліпу');
    assert.ok(!sandbox.__drawnIds.includes('o1'), 'o1 не малюється');
    const tile00 = cache.tiles.get(api.tileCacheCellKey(0, 0, cache.params, cache.scale));
    assert.strictEqual(tile00.dirty, false);
    assert.strictEqual(tile00.complete, true);
});

test("tileCacheFrame: видалення об'єкта — тайли інвалідізуються через membership sync", () => {
    resetSandboxState();
    const o1 = setObject('o1', 10, 10, 20, 20);
    const o2 = setObject('o2', 520, 520, 20, 20);
    setObjects([o1, o2]);
    api.tileCacheFrame(1, '');
    const cache = sandbox.tileCache;
    drainBuilds(cache);
    assert.strictEqual(api.tileCacheFrame(1, ''), true);

    // Прибираємо o1 з дошки: membership sync позначає брудним його тайл;
    // синхронна гілка робить кліп-перемальовування: область o1 очищається,
    // домальовується лише те, що перетинає dirty-rect (o2 далеко — не чіпається).
    setObjects([o2]);
    sandbox.__drawnIds.length = 0;
    const next = api.tileCacheFrame(1, '');
    assert.strictEqual(next, true, 'локальна перебудова — синхронно');
    assert.ok(!sandbox.__drawnIds.includes('o1'), 'o1 більше не малюється');
    assert.strictEqual(sandbox.__drawnIds.length, 0, 'нічого перетинає dirty-rect o1');
    assert.strictEqual(sandbox.staticCacheIds.has('o1'), false);
    const tile00 = cache.tiles.get(api.tileCacheCellKey(0, 0, cache.params, cache.scale));
    assert.strictEqual(tile00.dirty, false);
    assert.strictEqual(tile00.complete, true);
});

test('tileCacheFrame: зміна масштабу — жорстке скидання сітки', () => {
    resetSandboxState();
    setObjects([setObject('o1', 10, 10, 20, 20)]);
    api.tileCacheFrame(1, '');
    const cache = sandbox.tileCache;
    drainBuilds(cache);
    api.tileCacheFrame(1, '');
    assert.strictEqual(cache.complete, true);

    // Zoom 2 → інший scale → повна перебудова
    sandbox.state.camera.zoom = 2;
    const result = api.tileCacheFrame(2, '');
    assert.strictEqual(result, false, 'після зміни масштабу — добудова');
    assert.strictEqual(cache.scale, 2);
    assert.strictEqual(cache.complete, false);
    assert.ok(cache.tiles.size > 0, 'сітка перестворена');
});

test('tileCacheFrame: зовнішня інвалідація (valid=false) — жорстке скидання', () => {
    resetSandboxState();
    setObjects([setObject('o1', 10, 10, 20, 20)]);
    api.tileCacheFrame(1, '');
    const cache = sandbox.tileCache;
    drainBuilds(cache);
    api.tileCacheFrame(1, '');
    assert.strictEqual(cache.complete, true);

    // Зовнішній код (undo/ресурс/завантаження дошки) гасить valid:
    sandbox.isStaticCacheValid = false;
    const result = api.tileCacheFrame(1, '');
    assert.strictEqual(result, false, 'зовнішня інвалідація → повна перебудова');
    assert.strictEqual(cache.complete, false);
});

test('tileCacheFrame: нульовий масштаб камери — без падіння, без хибної композиції', () => {
    resetSandboxState();
    setObjects([setObject('o1', 10, 10, 20, 20)]);
    sandbox.state.camera.zoom = 0;
    let result;
    assert.doesNotThrow(() => { result = api.tileCacheFrame(0, ''); });
    assert.strictEqual(result, false);
    assert.strictEqual(sandbox.__mainRecorder.drawImageCalls.length, 0, 'порожню композицію не показуємо');
});

test("tileCacheFrame: масова зміна (>24 нових об'єктів) — один dirty-rect на всю сітку", () => {
    resetSandboxState();
    setObjects([setObject('o1', 10, 10, 20, 20)]);
    api.tileCacheFrame(1, '');
    const cache = sandbox.tileCache;
    drainBuilds(cache);
    api.tileCacheFrame(1, '');
    assert.strictEqual(cache.complete, true);

    // Додаємо 30 об'єктів одночасно (наприклад, зняття виділення з усієї дошки)
    const added = [];
    for (let index = 0; index < 30; index++) added.push(setObject(`n${index}`, index * 10, index * 10, 5, 5));
    setObjects([setObject('o1', 10, 10, 20, 20), ...added]);
    const result = api.tileCacheFrame(1, '');
    assert.strictEqual(result, false, 'масова зміна — фонова перебудова');
    // Усі наявні тайли брудні (один rect на всю staticCacheBounds)
    let dirtyCount = 0;
    for (const tile of cache.tiles.values()) if (tile.dirty) dirtyCount++;
    assert.ok(dirtyCount >= 12, `брудних тайлів >= 12 (є ${dirtyCount})`);
});

test('tileCacheEnqueueRequired: екран понад бюджет — тайли запасу не створюються (8K×2 churn)', () => {
    const params = api.tileCacheParams(1, 2); // DPR2: тайл 1024 + bleed, raster 1032
    const tileBytes = api.tileCacheRasterSize(params) ** 2 * 4;
    assert.strictEqual(tileBytes, 4260096, 'один тайл DPR2 = 4.06 MiB');
    const makeCache = () => ({
        params,
        scale: 1,
        selectionKey: '',
        layerKey: '',
        pageKey: '',
        frameCounter: 0,
        tiles: new Map(),
        buildQueue: [],
        bytes: 0
    });
    // 8K×2: 9×5 = 45 видимих тайлів = 182.8 MiB > 160 MiB бюджету; запас 54.
    const screen = { col0: 0, col1: 8, row0: 0, row1: 4 };
    const expanded = { col0: -1, col1: 9, row0: -1, row1: 5 };
    const overCache = makeCache();
    api.tileCacheEnqueueRequired(overCache, { cells: screen, expandedCells: expanded });
    assert.strictEqual(overCache.tiles.size, 45, 'створені лише тайли екрана');
    assert.strictEqual(overCache.buildQueue.length, 45);
    assert.strictEqual(overCache.tiles.has(api.tileCacheCellKey(-1, -1, params, 1)), false, 'запас не створений');
    assert.strictEqual(overCache.tiles.has(api.tileCacheCellKey(9, 5, params, 1)), false);
    // Екран у бюджеті — запас, як і раніше, ставиться в чергу.
    const fitCache = makeCache();
    api.tileCacheEnqueueRequired(fitCache, {
        cells: { col0: 0, col1: 1, row0: 0, row1: 1 },
        expandedCells: { col0: -1, col1: 2, row0: -1, row1: 2 }
    });
    assert.strictEqual(fitCache.tiles.size, 16, 'екран 4 + запас 12');
    assert.strictEqual(fitCache.buildQueue.length, 16);
});

test("tileCacheFrame: WBPerf-подібний підрахунок пам'яті — bytes = сума тайлів", () => {
    resetSandboxState();
    setObjects([setObject('o1', 10, 10, 20, 20)]);
    api.tileCacheFrame(1, '');
    const cache = sandbox.tileCache;
    let expected = 0;
    for (const tile of cache.tiles.values()) expected += tile.bytes;
    assert.strictEqual(cache.bytes, expected);
    const params = cache.params;
    const tileSize = api.tileCacheRasterSize(params);
    assert.strictEqual(cache.tiles.values().next().value.bytes, tileSize * tileSize * 4);
});

// ---------- Final ----------

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
