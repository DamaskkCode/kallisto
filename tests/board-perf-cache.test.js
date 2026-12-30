/*
 * Производительность доски: кеширование крупного выделения и дешёвая история.
 *
 * Тесты вырезают настоящие функции из app.js и гоняют их в vm с подменёнными
 * зависимостями (кеш, история, DOM), поэтому проверяют реальный код, а не копию.
 *
 * Покрывается:
 *   1) режим «крупное выделение остаётся в статическом кеше» — состав кеша,
 *      ключ выделения, точечная инвалидация;
 *   2) числовой хеш содержимого объекта вместо JSON.stringify;
 *   3) порционное прореживание штрихов в простое.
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

function makeSandbox() {
    const sandbox = {
        console, Math, JSON, Number, String, Boolean, Array, Object, Set, Map, WeakSet, WeakMap,
        Infinity, NaN, isFinite, isNaN, performance
    };
    sandbox.global = sandbox;
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    return sandbox;
}

const sandbox = makeSandbox();

sandbox.state = { layers: [], selectedIds: new Set(), dragMode: null, textEdit: null, draft: null };
sandbox.isStaticCacheValid = true;
sandbox.staticCacheBounds = { x: -100, y: -100, width: 2000, height: 2000 };
sandbox.staticCacheIds = new Set();
sandbox.staticCacheObjectBounds = new Map();
sandbox.objectBoundsMemo = new WeakMap();
sandbox.objectBoundsEpoch = 0;
sandbox.strokeSimplifyMemo = new WeakMap();
sandbox.simplifiedStrokeObjects = new WeakSet();
sandbox.dirtyRects = [];
sandbox.queueStaticCacheDirty = (bounds) => { if (bounds) sandbox.dirtyRects.push(bounds); };
sandbox.getExportObjectBounds = () => null;
sandbox.getStaticCacheObjectBounds = object => sandbox.getExportObjectBounds(object);
sandbox.state.page = { mode: 'free' };
sandbox.state.camera = { x: 0, y: 0, zoom: 1 };
sandbox.canvas = { width: 1000, height: 800 };
sandbox.renderScale = 1;
sandbox.isZoomAnimating = false;
sandbox.pageRegionActive = false;
sandbox.deferredCacheBuild = null;
sandbox.staticCacheDirtyRects = [];
sandbox.staticCacheOffset = () => ({ x: 0, y: 0 });
sandbox.staticCacheCoversScreen = () => true;
sandbox.isStaticCacheFresh = () => true;
sandbox.$ = () => ({ hidden: true });
sandbox.staticCacheSelectionKey = '';
sandbox.staticCacheObjectCount = 0;

const EXPORTED = [
    'selectionCacheMode', 'selectionInStaticCache', 'staticSelectionKey',
    'staticObjectCount', 'collectStaticObjects', 'invalidateSelectionCacheRects',
    'partialRedrawRegion',
    'staticObjectHash', 'hashStaticValue', 'hashStaticNumber', 'hashStaticString',
    'thinStrokePointsPass', 'invalidateObjectBounds', 'simplifyStrokePoints'
];

const script = [
    extractConst('LARGE_SELECTION_CACHE_THRESHOLD'),
    extractConst('STATIC_HASH_MAX_DEPTH'),
    extractConst('STATIC_HASH_FRACTION_SCALE'),
    EXPORTED.map(extractFunction).join('\n\n')
].join('\n');
vm.runInContext(script + '\nthis.__api = { ' + EXPORTED.join(', ') + ' };', sandbox);
const api = sandbox.__api;

function makeObjects(count, prefix = 'o') {
    return Array.from({ length: count }, (_, index) => ({ id: `${prefix}${index}`, type: 'stroke', points: [{ x: index, y: 0 }, { x: index + 1, y: 1 }], width: 2 }));
}

function setBoard(objects) {
    sandbox.state.layers = [{ id: 'l1', name: 'L1', visible: true, objects }];
    sandbox.staticCacheIds = new Set(objects.map(object => object.id));
    sandbox.staticCacheObjectBounds = new Map(objects.map(object => [object.id, { x: 0, y: 0, width: 10, height: 10 }]));
    sandbox.dirtyRects.length = 0;
}

// ---------- 1. Крупное выделение ----------

console.log('large selection stays in the static cache');

test('спокойное выделение кешируется в z-порядке при любом размере, пустое и во время жеста — overlay', () => {
    const objects = makeObjects(200);
    setBoard(objects);
    sandbox.state.selectedIds = new Set();
    assert.strictEqual(api.selectionCacheMode(), 'overlay', 'пустое выделение не требует отдельного режима');
    sandbox.state.selectedIds = new Set(objects.slice(0, 10).map(object => object.id));
    assert.strictEqual(api.selectionCacheMode(), 'cached', 'небольшое спокойное выделение остаётся в кеше на своём слое');
    sandbox.state.dragMode = { kind: 'move' };
    assert.strictEqual(api.selectionCacheMode(), 'overlay', 'во время перемещения выделение рисуется поверх кеша');
    sandbox.state.dragMode = null;
    sandbox.state.selectedIds = new Set(objects.slice(0, 65).map(object => object.id));
    assert.strictEqual(api.selectionCacheMode(), 'cached');
    sandbox.state.selectedIds = new Set(objects.map(object => object.id));
    assert.strictEqual(api.selectionCacheMode(), 'cached');
});

test('перетаскивание, ресайз и правка текста возвращают режим overlay', () => {
    const objects = makeObjects(100);
    setBoard(objects);
    sandbox.state.selectedIds = new Set(objects.map(object => object.id));
    for (const kind of ['move', 'resize', 'rotate', 'vertex', 'erase']) {
        sandbox.state.dragMode = { kind };
        assert.strictEqual(api.selectionCacheMode(), 'overlay', `kind=${kind} должен отключать кеш выделения`);
    }
    // Лассо, бокс-выделение и рисование новые объекты не двигают.
    for (const kind of ['lasso', 'boxSelect', 'draw']) {
        sandbox.state.dragMode = { kind };
        assert.strictEqual(api.selectionCacheMode(), 'cached', `kind=${kind} не должен отключать кеш`);
    }
    sandbox.state.dragMode = null;
    sandbox.state.textEdit = { id: 'o1' };
    assert.strictEqual(api.selectionCacheMode(), 'overlay');
    sandbox.state.textEdit = null;
    assert.strictEqual(api.selectionCacheMode(), 'cached');
});

test('в режиме cached выделенные объекты входят в кеш, в overlay — нет', () => {
    const objects = makeObjects(100);
    setBoard(objects);
    sandbox.state.selectedIds = new Set(objects.slice(0, 80).map(object => object.id));

    const cachedList = api.collectStaticObjects();
    assert.strictEqual(cachedList.length, 100, 'в cached кеш должны попасть все объекты');
    assert.strictEqual(api.staticObjectCount(), 100);

    // Малое выделение в спокое тоже cached (сохраняет z-порядок шарів).
    sandbox.state.selectedIds = new Set(objects.slice(0, 20).map(object => object.id));
    assert.strictEqual(api.collectStaticObjects().length, 100, 'малое спокойное выделение остаётся в кеше');
    assert.strictEqual(api.staticObjectCount(), 100);
    // А во время движения — overlay, без выделенных в кеше.
    sandbox.state.dragMode = { kind: 'move' };
    const overlayList = api.collectStaticObjects();
    assert.strictEqual(overlayList.length, 80, 'в overlay кеш без выделенных');
    assert.strictEqual(api.staticObjectCount(), 80);
    assert.ok(!overlayList.some(object => sandbox.state.selectedIds.has(object.id)));
    sandbox.state.dragMode = null;
});

test('выделенная нижняя картинка не выпадает из z-порядка слоёв в спокое', () => {
    const image = { id: 'img', type: 'image', x: 0, y: 0, width: 100, height: 100 };
    const line = { id: 'line', type: 'line', points: [{ x: 0, y: 0 }, { x: 100, y: 100 }], width: 3 };
    sandbox.state.layers = [
        { id: 'bottom', visible: true, objects: [image] },
        { id: 'top', visible: true, objects: [line] }
    ];
    sandbox.state.selectedIds = new Set(['img']);
    sandbox.state.dragMode = null;
    sandbox.state.textEdit = null;
    assert.strictEqual(api.selectionCacheMode(), 'cached');
    const ordered = api.collectStaticObjects().map(object => object.id).join(',');
    assert.strictEqual(ordered, 'img,line', 'картинка нижнего слоя рисуется раньше линии верхнего');
});

test('частковий кадр не береться, поки склад кеша не синхронізовано', () => {
    const objects = makeObjects(4);
    setBoard(objects);
    sandbox.state.dragMode = { kind: 'move' };
    sandbox.state.selectedIds = new Set(['o0']);
    sandbox.staticCacheSelectionKey = '#cached-selection';
    sandbox.staticCacheObjectCount = 4;
    sandbox.staticCacheBounds = { x: -100, y: -100, width: 2000, height: 2000 };
    const dirty = { x: 0, y: 0, width: 10, height: 10 };
    assert.strictEqual(api.partialRedrawRegion(dirty), null,
        'смена ключа выделения (cached → overlay) требует полного кадра');
    sandbox.staticCacheSelectionKey = api.staticSelectionKey();
    sandbox.staticCacheObjectCount = 3;
    const region = api.partialRedrawRegion(dirty);
    assert.ok(region && region.width > 0, 'после синхронизации частичный кадр снова разрешён');
    sandbox.state.dragMode = null;
    sandbox.state.selectedIds = new Set();
});

test('ключ выделения в cached — короткая константа, в overlay — список id', () => {
    const objects = makeObjects(200);
    setBoard(objects);
    sandbox.state.selectedIds = new Set(objects.map(object => object.id));
    const cachedKey = api.staticSelectionKey();
    assert.ok(cachedKey.length < 32, 'в cached ключ не должен содержать тысячи id, длина ' + cachedKey.length);
    assert.strictEqual(cachedKey, api.staticSelectionKey(), 'ключ должен быть стабильным');

    sandbox.state.selectedIds = new Set(objects.slice(0, 3).map(object => object.id));
    sandbox.state.dragMode = { kind: 'move' };
    const overlayKey = api.staticSelectionKey();
    assert.ok(overlayKey.includes('o0') && overlayKey.includes('o2'), 'в overlay ключ перечисляет id: ' + overlayKey);
    assert.notStrictEqual(cachedKey, overlayKey, 'смена режима обязана менять ключ (иначе кеш не пересоберётся)');
    sandbox.state.dragMode = null;
});

test('точечная инвалидация: большое выделение — весь кеш, малое — его прямоугольники', () => {
    const objects = makeObjects(100);
    setBoard(objects);
    sandbox.state.selectedIds = new Set(objects.map(object => object.id));
    api.invalidateSelectionCacheRects();
    assert.strictEqual(sandbox.dirtyRects.length, 1, 'должен быть один прямоугольник (весь кеш)');
    assert.strictEqual(sandbox.dirtyRects[0], sandbox.staticCacheBounds);

    sandbox.dirtyRects.length = 0;
    sandbox.state.selectedIds = new Set(objects.slice(0, 5).map(object => object.id));
    sandbox.getExportObjectBounds = object => ({ x: object.id.length, y: 0, width: 4, height: 4 });
    api.invalidateSelectionCacheRects();
    assert.strictEqual(sandbox.dirtyRects.length, 10, 'по два прямоугольника (старые и новые) на каждый выделенный объект');
    assert.ok(!sandbox.dirtyRects.includes(sandbox.staticCacheBounds), 'малое выделение не должно перерисовывать весь кеш');

    sandbox.dirtyRects.length = 0;
    sandbox.state.dragMode = { kind: 'move' };
    api.invalidateSelectionCacheRects();
    assert.strictEqual(sandbox.dirtyRects.length, 0, 'в overlay кеш не трогаем');
    sandbox.state.dragMode = null;
});

test('инвалидация не срабатывает, если выделенного нет в кеше', () => {
    const objects = makeObjects(100);
    setBoard(objects);
    sandbox.staticCacheIds = new Set();
    sandbox.state.selectedIds = new Set(objects.map(object => object.id));
    api.invalidateSelectionCacheRects();
    assert.strictEqual(sandbox.dirtyRects.length, 0);
});

test('source guard: виділені об’єкти малюються окремо лише поза режимом cached', () => {
    assert.ok(/if \(!cacheDrawn \|\| !selectionInStaticCache\(\)\)/.test(appSource),
        'redrawImpl должен пропускать отдельный рендер выделения в режиме cached');
    assert.ok(/if \(!selectionInStaticCache\(\) \|\| !staticCacheCanvas\.width/.test(appSource),
        'paintPartialRedraw должен вести себя так же');
    // Мутації властивостей виділення обов'язково позначають кеш.
    const handlers = {
        'line-style-option': appSource.indexOf("$$('.line-style-option').forEach(option => {")
    };
    for (const [name, at] of Object.entries(handlers)) {
        assert.ok(at > 0, `не найден обработчик ${name}`);
        assert.ok(appSource.slice(at, at + 2500).includes('invalidateSelectionCacheRects()'),
            `обработчик ${name} должен помечать кеш выделения`);
    }
    // Толщина фигур и линий — через общий поповер толщины (как у кисти):
    // триггеры подключены, а мутацию ширины помечает applyNewThickness.
    assert.ok(appSource.includes("setupThicknessTrigger($('#thickness-trigger-shape'))"),
        'триггер толщины фигур подключён к общему поповеру');
    assert.ok(appSource.includes("setupThicknessTrigger($('#thickness-trigger-line'))"),
        'триггер толщины линий подключён к общему поповеру');
    assert.ok(extractFunction('applyNewThickness').includes('invalidateSelectionCacheRects()'),
        'applyNewThickness должен помечать кеш выделения');
    // тіло перевіряється повністю: ранні гілки (напр. маршрутизація
    // контролів мультивыделения через applyCommonParameter) добавляють
    // коментарі перед першим invalidateSelectionCacheRects().
    assert.ok(extractFunction('applyColorSelection').includes('invalidateSelectionCacheRects()'),
        'applyColorSelection должен помечать кеш выделения');
});

// ---------- 2. Хеш содержимого ----------

console.log('\nstatic object hash');

function stroke(overrides = {}) {
    return {
        id: 's1', type: 'stroke', color: '#111111', width: 3,
        points: [{ x: 0, y: 0 }, { x: 1.5, y: 2.25 }, { x: 3, y: 0 }],
        ...overrides
    };
}

test('одинаковые объекты дают одинаковый хеш, изменённые — разный', () => {
    const base = stroke();
    const clone = JSON.parse(JSON.stringify(base));
    assert.strictEqual(api.staticObjectHash(base), api.staticObjectHash(clone));

    assert.notStrictEqual(api.staticObjectHash(base), api.staticObjectHash(stroke({ color: '#ff0000' })), 'цвет');
    assert.notStrictEqual(api.staticObjectHash(base), api.staticObjectHash(stroke({ width: 4 })), 'толщина');
    assert.notStrictEqual(api.staticObjectHash(base), api.staticObjectHash(stroke({ id: 's2' })), 'id');
    assert.notStrictEqual(
        api.staticObjectHash(base),
        api.staticObjectHash(stroke({ points: [{ x: 0, y: 0 }, { x: 1.5, y: 2.5 }, { x: 3, y: 0 }] })),
        'сдвиг точки'
    );
    assert.notStrictEqual(
        api.staticObjectHash(base),
        api.staticObjectHash(stroke({ points: [{ x: 0, y: 0 }, { x: 1.5, y: 2.25 }] })),
        'число точек'
    );
});

test('дробная часть точки влияет на хеш (квантование не съедает геометрию)', () => {
    const a = stroke({ points: [{ x: 0, y: 0 }, { x: 1.0001, y: 0 }] });
    const b = stroke({ points: [{ x: 0, y: 0 }, { x: 1.0002, y: 0 }] });
    assert.notStrictEqual(api.staticObjectHash(a), api.staticObjectHash(b));
});

test('вложенные поля и массивы участвуют в хеше', () => {
    const base = { id: 'g1', type: 'graph', functions: [{ expression: 'sin(x)', color: '#2563eb' }] };
    const other = { id: 'g1', type: 'graph', functions: [{ expression: 'cos(x)', color: '#2563eb' }] };
    assert.notStrictEqual(api.staticObjectHash(base), api.staticObjectHash(other));
    assert.strictEqual(api.staticObjectHash(base), api.staticObjectHash(JSON.parse(JSON.stringify(base))));
});

test('source guard: хеш больше не сериализует объект целиком', () => {
    const body = extractFunction('staticObjectHash');
    assert.ok(!body.includes('JSON.stringify'), 'staticObjectHash не должен звать JSON.stringify');
    assert.ok(body.includes('hashStaticValue'), 'staticObjectHash должен идти числовым обходом');
    const walker = extractFunction('hashStaticValue');
    assert.ok(walker.includes("key === 'points'"), 'точки должны обходиться без Object.keys() на каждую');
});

// ---------- 3. Прореживание в простое ----------

console.log('\nidle stroke thinning');

function longStroke(id, count = 64, radius = 10) {
    // Окружность: RDP реально убирает примерно половину точек (но не больше
    // 3/4 — иначе simplifyStrokePoints вернёт исходный массив).
    const points = [];
    for (let index = 0; index < count; index++) {
        const angle = (index / count) * Math.PI * 2;
        points.push({ x: Math.cos(angle) * radius, y: Math.sin(angle) * radius });
    }
    return { id, type: 'stroke', width: 2, points };
}

test('прореживание проходит по штрихам и не трогает остальные типы', () => {
    const strokes = [longStroke('s1'), longStroke('s2')];
    const text = { id: 't1', type: 'text', text: 'a' };
    sandbox.state.layers = [{ id: 'l', visible: true, objects: [...strokes, text] }];
    sandbox.simplifiedStrokeObjects = new WeakSet();
    sandbox.staticCacheIds = new Set(['s1', 's2']);
    sandbox.staticCacheObjectBounds = new Map();
    sandbox.getExportObjectBounds = (object) => ({ x: 0, y: 0, width: object.points.length, height: 2 });
    sandbox.dirtyRects.length = 0;

    const more = api.thinStrokePointsPass();
    assert.strictEqual(more, false, 'вся доска обойдена');
    assert.ok(strokes.every(stroke => stroke.points.length < 60), 'штрихи должны проредиться');
    assert.strictEqual(text.points, undefined, 'текст не трогаем');
    assert.ok(sandbox.dirtyRects.length > 0, 'изменённые штрихи помечают кеш');
});

test('повторный проход ничего не делает (каждый объект — один раз)', () => {
    sandbox.dirtyRects.length = 0;
    const more = api.thinStrokePointsPass();
    assert.strictEqual(more, false);
    assert.strictEqual(sandbox.dirtyRects.length, 0, 'второй проход не должен помечать кеш');
});

test('новый штрих помечен и не меняется после рисования', () => {
    const stroke = longStroke('fresh');
    const originalPoints = stroke.points;
    sandbox.state.layers = [{ id: 'l', visible: true, objects: [stroke] }];
    sandbox.simplifiedStrokeObjects = new WeakSet();
    sandbox.simplifiedStrokeObjects.add(stroke);
    sandbox.staticCacheIds = new Set(['fresh']);
    sandbox.dirtyRects.length = 0;
    const more = api.thinStrokePointsPass();
    assert.strictEqual(more, false);
    assert.strictEqual(stroke.points, originalPoints, 'точки нового штриха не должны подменяться');
    assert.strictEqual(sandbox.dirtyRects.length, 0, 'кеш не должен перерисовываться');
});

test('source guard: новый штрих помечается в pointerUp', () => {
    const body = extractFunction('pointerUp');
    assert.ok(body.includes('simplifiedStrokeObjects.add(finishedStroke)'),
        'завершённый штрих должен помечаться, чтобы не прореживаться в простое');
});

test('лимит обрывает проход и просит продолжения', () => {
    sandbox.state.layers = [{ id: 'l', visible: true, objects: [longStroke('a'), longStroke('b'), longStroke('c')] }];
    sandbox.simplifiedStrokeObjects = new WeakSet();
    sandbox.staticCacheIds = new Set();
    sandbox.dirtyRects.length = 0;

    assert.strictEqual(api.thinStrokePointsPass(2), true, 'после лимита работа остаётся');
    assert.strictEqual(sandbox.simplifiedStrokeObjects.has(sandbox.state.layers[0].objects[0]), true);
    assert.strictEqual(sandbox.simplifiedStrokeObjects.has(sandbox.state.layers[0].objects[2]), false);
    assert.strictEqual(api.thinStrokePointsPass(2), false, 'второй вызов добирает остаток');
    assert.strictEqual(sandbox.simplifiedStrokeObjects.has(sandbox.state.layers[0].objects[2]), true);
});

test('source guard: прореживание в remember переиспользует общий проход', () => {
    const remember = extractFunction('remember');
    assert.ok(remember.includes('thinStrokePointsPass()'), 'remember должен звать общий проход');
    assert.ok(!/simplifyStrokePoints\(object\.points, 0\.15\)/.test(remember),
        'дублирующей копии прореживания в remember быть не должно');
    const loadAt = appSource.indexOf('async function loadBoardImpl(');
    const thinAt = appSource.indexOf('scheduleIdleStrokeThinning();');
    assert.ok(loadAt > 0 && thinAt > loadAt, 'прореживание в простое ставится после загрузки доски');
    assert.ok(extractFunction('scheduleIdleStrokeThinning').includes('thinStrokePointsPass(300)'),
        'порция прореживания должна быть ограничена');
});

// ---------- 4. Подпись членства статического кеша ----------

console.log('static membership signature');

sandbox.boardContentRevision = 0;
sandbox.state.page = { mode: 'infinite', size: '', count: 1, index: 0, margins: false };

const SIG_EXPORTED = ['staticMembershipSignature', 'staticCacheLayerKeyValue', 'staticCachePageKeyValue'];
vm.runInContext(SIG_EXPORTED.map(extractFunction).join('\n\n')
    + '\nthis.__sig = { ' + SIG_EXPORTED.join(', ') + ' };', sandbox);
const sigApi = sandbox.__sig;

test('подпись меняется при ревизии, выделении, видимости/порядке слоёв, странице, черновике и числе объектов', () => {
    setBoard(makeObjects(3));
    sandbox.state.selectedIds = new Set();
    sandbox.state.dragMode = null;
    sandbox.state.textEdit = null;
    const base = sigApi.staticMembershipSignature();
    assert.strictEqual(sigApi.staticMembershipSignature(), base, 'неизменное состояние даёт ту же подпись');

    sandbox.boardContentRevision++;
    assert.notStrictEqual(sigApi.staticMembershipSignature(), base, 'boardContentRevision');
    sandbox.boardContentRevision--;

    sandbox.state.selectedIds = new Set(['o0']);
    assert.notStrictEqual(sigApi.staticMembershipSignature(), base, 'выделение');
    sandbox.state.dragMode = { kind: 'move' };
    assert.notStrictEqual(sigApi.staticMembershipSignature(), base, 'выделение во время жеста (overlay)');
    sandbox.state.dragMode = null;
    sandbox.state.selectedIds = new Set();

    sandbox.state.layers[0].visible = false;
    assert.notStrictEqual(sigApi.staticMembershipSignature(), base, 'видимость слоя');
    sandbox.state.layers[0].visible = true;

    const first = sandbox.state.layers[0];
    sandbox.state.layers = [{ id: 'l2', name: 'L2', visible: true, objects: [] }, first];
    assert.notStrictEqual(sigApi.staticMembershipSignature(), base, 'порядок слоёв');
    sandbox.state.layers = [first];

    sandbox.state.page.mode = 'document';
    assert.notStrictEqual(sigApi.staticMembershipSignature(), base, 'режим страницы');
    sandbox.state.page.mode = 'infinite';

    sandbox.state.draft = { id: 'd1', type: 'stroke', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] };
    assert.notStrictEqual(sigApi.staticMembershipSignature(), base, 'черновик');
    sandbox.state.draft = null;

    setBoard(makeObjects(4));
    assert.notStrictEqual(sigApi.staticMembershipSignature(), base, 'число объектов');
});

// ---------- зум-preview після зміни вмісту дошки ----------

test('drawZoomAnimationCaches: застарілий preview не показує старі позиції під час зуму', () => {
    const fn = extractFunction('drawZoomAnimationCaches');
    const rectFn = extractFunction('cacheScreenRect');
    const coversFn = extractFunction('cacheRectCoversScreen');
    const sb = makeSandbox();
    sb.renderScale = 1;
    sb.state = { camera: { x: 0, y: 0, zoom: 1 }, selectedIds: new Set() };
    sb.canvas = { width: 800, height: 600 };
    sb.boardContentRevision = 7;
    // Тайловий режим: єдиного бітмапа немає — точний кеш не покриває екран.
    sb.isStaticCacheValid = true;
    sb.staticCacheCanvas = { width: 0, height: 0 };
    sb.staticCacheBounds = null;
    sb.staticCacheScale = 0;
    sb.zoomPreviewReady = true;
    sb.zoomPreviewBounds = { x: -256, y: -256, width: 1312, height: 1112 };
    sb.zoomPreviewScale = 1;
    sb.zoomPreviewViewport = { width: 800, height: 600 };
    sb.zoomPreviewCanvas = { width: 1312, height: 1112 };
    sb.zoomPreviewContentRevision = 5; // preview збудований до останньої мутації
    sb.zoomAnimation = { targetZoom: 1.2 };
    const drawn = [];
    sb.drawCacheBitmap = (cacheCanvas) => { drawn.push(cacheCanvas); };
    sb.buildZoomPreview = () => true;
    vm.createContext(sb);
    vm.runInContext(`${rectFn}\n${coversFn}\n${fn}\n__draw = drawZoomAnimationCaches`, sb);

    assert.strictEqual(sb.__draw(), false, 'кадр йде в прямий рендер');
    assert.deepStrictEqual(drawn, [], 'застарілий preview не малюється');

    // Той самий preview після вирівнювання ревізії — знову показується.
    sb.zoomPreviewContentRevision = sb.boardContentRevision;
    drawn.length = 0;
    assert.strictEqual(sb.__draw(), true);
    assert.deepStrictEqual(drawn, [sb.zoomPreviewCanvas], 'свіжий preview малюється');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
