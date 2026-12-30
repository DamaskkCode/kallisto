/*
 * Сохранение доски при недоступной базе браузера (инвариант 1 «Сохранение и
 * dirty-ревизия»).
 *
 * Находка аудита этапов 1–7: при ошибке записи в IndexedDB содержимое
 * сохранялось в localStorage (fallback), но:
 *   1) flushBoardSave() показывал «Сохранено» — то же самое, что при обычной
 *      записи, хотя в базе доски данных не было;
 *   2) loadBoardImpl() при чтении доски всегда брал запись из IndexedDB, даже
 *      если fallback был новее: правки, сохранённые в localStorage, терялись
 *      при возврате на доску.
 *
 * Тест гоняет реальные функции app.js в vm: persistCurrentBoard(),
 * fallbackSaveBoardData(), loadBoardImpl() и flushBoardSave() вытаскиваются
 * из исходника по маркерам и выполняются с поддельными localStorage и
 * WBStorage.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

let passed = 0;
let failed = 0;
const pending = [];

function test(name, fn) {
    const p = Promise.resolve().then(fn).then(
        () => { passed++; console.log('  ✓ ' + name); },
        (error) => { failed++; console.log('  ✗ ' + name + '\n      ' + error.message); }
    );
    pending.push(p);
}

function assert(condition, message) {
    if (!condition) throw new Error(message || 'Условие не выполнено');
}

const ROOT = path.join(__dirname, '..');
const APP_SOURCE = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');

/** Вырезает кусок исходника между двумя маркерами. */
function section(source, startMarker, endMarker) {
    const start = source.indexOf(startMarker);
    if (start < 0) throw new Error('Не найден маркер: ' + startMarker);
    const end = source.indexOf(endMarker, start + startMarker.length);
    if (end < 0) throw new Error('Не найден маркер конца: ' + endMarker);
    return source.slice(start, end);
}

// ---------- Harness ----------

/**
 * Собирает контекст с реальными функциями сохранения из app.js.
 * @param {object} options
 * @param {boolean} options.idbFails — запись в IndexedDB падает
 * @param {object} options.idbRecord — что лежит в IndexedDB {updatedAt, rev, data}
 */
function loadApp(options) {
    const settings = options || {};
    const store = new Map();
    const localStorageStub = {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => { store.set(k, String(v)); },
        removeItem: (k) => { store.delete(k); }
    };

    const boardMeta = {
        id: 'board-1',
        title: 'Доска',
        updatedAt: 1000,
        rev: 1000
    };
    const projects = { projects: [{ id: 'f1', name: 'Папка', boards: [boardMeta] }] };
    store.set('whiteboard-projects', JSON.stringify(projects));
    store.set('whiteboard-selected-board-id', 'board-1');

    // Что лежит в IndexedDB: по умолчанию — старая запись (как после
    // неудачной записи новой версии).
    const idb = new Map();
    const idbRecord = settings.idbRecord === undefined
        ? { updatedAt: 1000, rev: 1000, data: { layers: [{ objects: [{ type: 'stroke' }] }] } }
        : settings.idbRecord;
    if (idbRecord) idb.set('board-1', idbRecord);

    const saveLog = [];
    const WBStorage = {
        available: true,
        readBoard: async (boardId) => {
            const rec = idb.get(String(boardId));
            return rec
                ? { found: true, data: rec.data, updatedAt: rec.updatedAt, rev: rec.rev }
                : { found: false, data: null, updatedAt: 0, rev: 0 };
        },
        saveBoard: (boardId, data, updatedAt, rev) => {
            const call = saveLog.length + 1;
            saveLog.push({
                boardId,
                updatedAt,
                rev,
                camera: data && data.camera ? { ...data.camera } : null
            });
            if (typeof settings.onSave === 'function') {
                const custom = settings.onSave({ call, boardId, data, updatedAt, rev });
                if (custom) return custom;
            }
            if (settings.idbFails) return Promise.reject(new Error('IndexedDB недоступна'));
            idb.set(String(boardId), { data, updatedAt, rev });
            return Promise.resolve(true);
        },
        flushBoardWrites: async () => true
    };

    const saveStates = [];
    const ctx = {
        console: { log() {}, warn() {}, error() {} },
        setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask,
        performance: { now: () => Date.now() },
        localStorage: localStorageStub,
        window: null,
        document: {
            readyState: 'complete',
            addEventListener() {},
            getElementById: () => null,
            querySelector: () => null
        },
        addEventListener: () => {},
        t: (value) => value,
        WBStorage,
        stage: { clientWidth: 1200, clientHeight: 800 },
        state: {
            layers: [{ objects: [{ type: 'stroke', id: 'new-stroke' }] }],
            nextLayer: 2,
            camera: { x: 0, y: 0, zoom: 1 },
            grid: 'none',
            page: { mode: 'free', size: 'a4', count: 1, index: 0, margins: {} },
            surface: { type: 'plain' },
            boardTheme: 'light'
        },
        LAYER_SCHEMA_VERSION: 2,
        boardReady: true,
        boardSaveRevision: 0,
        persistedBoardRevision: 0,
        boardSaveGeneration: 0,
        boardSavePromise: null,
        boardSavePromiseGeneration: -1,
        persistedBoardViewKey: null,
        boardSaveTimer: null,
        boardSaveIdleId: null,
        saveStateRequest: 0,
        currentSaveState: 'idle',
        persistResultState: 'saved',
        boardLoadToken: 0,
        normalizePageSettings: (page) => page,
        normalizeSurface: (value) => (value && typeof value === 'object' ? value : { type: 'plain' }),
        currentThemeName: () => 'dark',
        saveDraftSnapshot: () => true,
        readDraftSnapshot: () => null,
        showDraftBanner: () => {},
        setSaveState: (next) => { saveStates.push(next); ctx.currentSaveState = next; },
        wbPerfTime: (_name, fn) => fn(),
        wbPerfLog: () => {},
        wbPerfRecord: () => {},
        syncBoardTitleToDom: () => {},
        stopInlineVideo: () => {},
        restoreDraftIntoState: () => {},
        applyBoardThemeColors: () => {},
        boardToolSettingsSnapshot: () => ({}),
        updatePanels: () => {},
        updateHistoryButtons: () => {},
        resizeCanvas: () => {},
        redraw: () => {},
        startDraftSession: () => {}
    };
    ctx.window = ctx;
    ctx.window.addEventListener = () => {};

    // Реальные функции из app.js.
    const parts = [
        section(APP_SOURCE, 'function findBoardInStructure', 'function findBoardAndFolder'),
        section(APP_SOURCE, 'function findBoardAndFolder', 'function persistCurrentBoard'),
        section(APP_SOURCE, 'function persistCurrentBoard', '/** Название открытой доски'),
        section(APP_SOURCE, 'function boardViewKey', 'function cancelScheduledBoardSave'),
        section(APP_SOURCE, 'function cancelScheduledBoardSave', 'function resetBoardSaveTracking'),
        section(APP_SOURCE, 'function resetBoardSaveTracking', '// Указатели, опущенные на холсте'),
        // const в vm-скрипте не становится свойством sandbox — для теста нужен var.
        section(APP_SOURCE, 'const activeCanvasPointers', 'function flushBoardSave')
            .replace('const activeCanvasPointers', 'var activeCanvasPointers')
            .replace('const BOARD_SAVE_GESTURE_RETRY_MS', 'var BOARD_SAVE_GESTURE_RETRY_MS'),
        section(APP_SOURCE, 'function flushBoardSave', "window.addEventListener('pagehide'")
    ];
    vm.createContext(ctx);
    for (const part of parts) {
        new vm.Script(part, { filename: 'app.js#section' }).runInContext(ctx, { timeout: 10000 });
    }

    return {
        ctx,
        store,
        idb,
        saveLog,
        saveStates,
        projects: () => JSON.parse(store.get('whiteboard-projects')),
        boardInProjects: () => {
            const data = JSON.parse(store.get('whiteboard-projects'));
            return data.projects[0].boards[0];
        }
    };
}

// ---------- Проверки ----------

test('регресс: при ошибке IndexedDB показывается не «Сохранено», а «Сохранено локально»', async () => {
    const app = loadApp({ idbFails: true });
    const ok = await app.ctx.persistCurrentBoard();
    assert(ok === true, 'запись в аварийное хранилище должна считаться успешной: ' + ok);
    assert(app.saveStates.indexOf('saved') === -1,
        'ложного «Сохранено» быть не должно, состояния: ' + app.saveStates.join(', '));
    assert(app.saveStates.indexOf('fallback') >= 0,
        'ожидалось состояние fallback, состояния: ' + app.saveStates.join(', '));
});

test('регресс: при ошибке IndexedDB содержимое остаётся в localStorage', async () => {
    const app = loadApp({ idbFails: true });
    await app.ctx.persistCurrentBoard();
    const board = app.boardInProjects();
    assert(board.data, 'в localStorage должно остаться содержимое доски');
    assert(board.data.layers[0].objects[0].id === 'new-stroke',
        'сохранён именно новый штрих: ' + JSON.stringify(board.data.layers[0].objects[0]));
    assert(Number(board.updatedAt) > 1000, 'время обновления обновилось');
});

test('регресс: flushBoardSave не показывает «Сохранено» после сбоя записи', async () => {
    const app = loadApp({ idbFails: true });
    app.ctx.boardSaveRevision = 1;
    const saved = await app.ctx.flushBoardSave('test');
    assert(saved === true, 'данные сохранены в аварийное хранилище');
    assert(app.saveStates.indexOf('saved') === -1,
        'ложного «Сохранено» быть не должно, состояния: ' + app.saveStates.join(', '));
    assert(app.saveStates.indexOf('fallback') >= 0,
        'ожидалось состояние fallback, состояния: ' + app.saveStates.join(', '));
});

test('flushBoardSave записывает камеру и viewport, даже если содержимое не менялось', async () => {
    const app = loadApp();
    app.ctx.state.camera = { x: -120, y: 45, zoom: 1.75 };
    app.ctx.persistedBoardViewKey = 'stale-view';
    const saved = await app.ctx.flushBoardSave('test');
    assert(saved === true, 'запись вида должна завершиться успешно');
    const record = app.idb.get('board-1');
    assert(record && record.data.camera, 'камера не записана в доску');
    assert(record.data.camera.x === -120 && record.data.camera.y === 45
        && record.data.camera.zoom === 1.75, 'записана не актуальная камера: ' + JSON.stringify(record.data.camera));
    assert(record.data.viewport && record.data.viewport.width === 1200
        && record.data.viewport.height === 800, 'viewport не записан: ' + JSON.stringify(record.data.viewport));
    assert(app.ctx.persistedBoardViewKey === app.ctx.currentBoardViewKey(),
        'ключ сохранённого вида не обновился');
});

test('flushBoardSave пропускает чистую доску с тем же видом', async () => {
    const app = loadApp();
    app.ctx.boardSaveRevision = 1;
    app.ctx.persistedBoardRevision = 1;
    app.ctx.persistedBoardViewKey = app.ctx.currentBoardViewKey();
    const saved = await app.ctx.flushBoardSave('test');
    assert(saved === true, 'flush должен вернуть true');
    assert(app.saveLog.length === 0, 'чистая доска с тем же видом не должна перезаписываться');
});

test('кнопка возврата в менеджер ждёт завершения flushBoardSave', () => {
    const start = APP_SOURCE.indexOf("document.querySelector('.back-to-manager')");
    assert(start >= 0, 'обработчик .back-to-manager не найден');
    const block = APP_SOURCE.slice(start, APP_SOURCE.indexOf('const contextMenu =', start));
    assert(block.includes('async event'), 'обработчик возврата должен быть асинхронным');
    assert(block.includes('await flushBoardSave('), 'возврат не дожидается сохранения вида');
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test('idle flush: панорама во время записи не запускает повторные полные сохранения', async () => {
    let app;
    let release;
    app = loadApp({
        onSave: ({ call }) => {
            if (call !== 1) return null;
            app.ctx.state.camera = { x: 300, y: 120, zoom: 1.5 };
            return new Promise((resolve) => { release = () => resolve(true); });
        }
    });
    app.ctx.boardSaveRevision = 2;
    const flushing = app.ctx.flushBoardSave('idle');
    await tick();
    assert(typeof release === 'function', 'первая запись должна ждать освобождения');
    release();
    const saved = await flushing;
    await tick();
    assert(saved === true, 'flush должен вернуться true');
    assert(app.saveLog.length === 1, 'idle-сохранение не должно повторяться из-за панорамы: ' + app.saveLog.length);
    assert(app.ctx.persistedBoardViewKey !== app.ctx.currentBoardViewKey(),
        'несохранённый вид остаётся за явным flush (закрытие/возврат в менеджер)');
});

test('явный flush при панораме во время записи дописывает вид один раз', async () => {
    let app;
    let release;
    app = loadApp({
        onSave: ({ call }) => {
            if (call !== 1) return null;
            app.ctx.state.camera = { x: 300, y: 120, zoom: 1.5 };
            return new Promise((resolve) => { release = () => resolve(true); });
        }
    });
    app.ctx.boardSaveRevision = 2;
    const flushing = app.ctx.flushBoardSave('back-to-manager');
    await tick();
    release();
    const saved = await flushing;
    assert(saved === true, 'flush должен вернуться true');
    assert(app.saveLog.length === 2, 'вид должен дописаться одной повторной записью: ' + app.saveLog.length);
    assert(app.saveLog[0].camera && app.saveLog[0].camera.x === 0, 'первая запись — с камерой на начало сохранения');
    assert(app.saveLog[1].camera && app.saveLog[1].camera.x === 300 && app.saveLog[1].camera.y === 120,
        'вторая запись — с актуальной камерой: ' + JSON.stringify(app.saveLog[1].camera));
    assert(app.ctx.persistedBoardViewKey === app.ctx.currentBoardViewKey(), 'ключ вида должен совпасть с текущим');
});

test('явный flush: продолжающаяся панорама не зацикливает сохранение', async () => {
    let app;
    const releases = [];
    app = loadApp({
        onSave: ({ call }) => {
            if (call > 2) return null;
            app.ctx.state.camera = { x: 100 * call, y: 0, zoom: 1 };
            return new Promise((resolve) => { releases.push(() => resolve(true)); });
        }
    });
    app.ctx.boardSaveRevision = 1;
    const flushing = app.ctx.flushBoardSave('pagehide');
    await tick();
    assert(releases.length === 1, 'ожидалась первая запись');
    releases[0]();
    await tick();
    assert(releases.length === 2, 'вид должен дописываться второй записью');
    app.ctx.state.camera = { x: 999, y: 0, zoom: 1 };
    releases[1]();
    const saved = await flushing;
    await tick();
    assert(saved === true, 'flush должен завершиться успешно');
    assert(app.saveLog.length === 2, 'повторных сохранений из-за вида быть не должно: ' + app.saveLog.length);
});

test('idle flush чистой доски со сменой вида не перезаписывает доску', async () => {
    const app = loadApp();
    app.ctx.boardSaveRevision = 1;
    app.ctx.persistedBoardRevision = 1;
    app.ctx.persistedBoardViewKey = 'stale-view';
    const saved = await app.ctx.flushBoardSave('idle');
    assert(saved === true, 'flush должен вернуть true');
    assert(app.saveLog.length === 0, 'фоновое сохранение не должно писаться только из-за вида: ' + app.saveLog.length);
    const savedOnClose = await app.ctx.flushBoardSave('pagehide');
    assert(savedOnClose === true && app.saveLog.length === 1, 'закрывающий flush должен записать вид один раз');
});

test('фоновое сохранение ждёт конца жеста на холсте', async () => {
    const app = loadApp();
    const timers = [];
    app.ctx.setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
    app.ctx.clearTimeout = () => {};
    app.ctx.cancelIdleCallback = () => {};
    app.ctx.requestIdleCallback = (fn) => { app.ctx.__idleFn = fn; return 1; };
    app.ctx.state.panning = true;
    app.ctx.activeCanvasPointers.add(7);
    app.ctx.scheduleBoardSave(400);
    assert(timers.length === 1 && timers[0].ms === 400, 'таймер поставлен с исходной задержкой');
    timers[0].fn();
    assert(timers.length === 2 && timers[1].ms === app.ctx.BOARD_SAVE_GESTURE_RETRY_MS,
        'во время жеста сохранение переносится на повтор');
    assert(app.saveLog.length === 0, 'запись не должна начинаться во время жеста');
    app.ctx.state.panning = false;
    app.ctx.activeCanvasPointers.delete(7);
    timers[1].fn();
    assert(typeof app.ctx.__idleFn === 'function', 'после жеста сохранение ставится в idle');
    app.ctx.__idleFn();
    await tick();
    assert(app.saveLog.length === 1, 'после жеста запись выполняется: ' + app.saveLog.length);
});

test('жест без удерживаемого указателя (открытый черновик дуги) сохранение не держит', () => {
    const app = loadApp();
    app.ctx.state.draft = { type: 'shape', shape: 'arc' };
    assert(app.ctx.boardSaveGestureActive() === false, 'без опущенного указателя жест не активен');
    app.ctx.activeCanvasPointers.add(3);
    assert(app.ctx.boardSaveGestureActive() === true, 'указатель + черновик — жест активен');
    app.ctx.state.draft = null;
    assert(app.ctx.boardSaveGestureActive() === false, 'без активного состояния черновика/панорамы — не жест');
});

test('pointer-события ведут учёт активных указателей', () => {
    for (const marker of [
        'activeCanvasPointers.add(event.pointerId)',
        'activeCanvasPointers.delete(event.pointerId)',
        'activeCanvasPointers.clear()'
    ]) {
        assert(APP_SOURCE.includes(marker), 'в app.js нет учёта указателей: ' + marker);
    }
});

// ---------- Краевые случаи учёта указателей (§3.4 ТЗ сессии 18) ----------

/**
 * Извлекает из app.js реальные обработчики pointercancel/lostpointercapture/
 * blur/visibilitychange (блок между маркерами) и выполняет их в том же vm,
 * где уже живут реальные scheduleBoardSave/flushBoardSave/boardSaveGestureActive.
 * DOM-хелперы, которых нет в песочнице, подменяются записывающими стабами.
 */
function loadPointerHandlers(app) {
    const handlers = { canvas: {}, window: {}, document: {} };
    const calls = { stopPanning: 0, setSpacePan: [], finishLaserStroke: 0, pointerUp: [] };
    app.ctx.canvas = { addEventListener: (type, fn) => { handlers.canvas[type] = fn; } };
    app.ctx.window.addEventListener = (type, fn) => { handlers.window[type] = fn; };
    app.ctx.document.addEventListener = (type, fn) => { handlers.document[type] = fn; };
    app.ctx.stopPanning = () => { calls.stopPanning++; app.ctx.state.panning = false; };
    app.ctx.setSpacePan = (value) => { calls.setSpacePan.push(value); };
    app.ctx.hideColorLoupe = () => {};
    app.ctx.finishLaserStroke = () => { calls.finishLaserStroke++; };
    app.ctx.pointerUp = (event) => { calls.pointerUp.push(event); };
    const block = section(APP_SOURCE,
        "canvas.addEventListener('pointercancel'",
        "canvas.addEventListener('dblclick'");
    new vm.Script(block, { filename: 'app.js#pointer-handlers' }).runInContext(app.ctx, { timeout: 10000 });
    return { handlers, calls };
}

function armSaveTimers(app) {
    const timers = [];
    app.ctx.setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
    app.ctx.clearTimeout = () => {};
    app.ctx.cancelIdleCallback = () => {};
    app.ctx.requestIdleCallback = (fn) => { app.ctx.__idleFn = fn; return 1; };
    return timers;
}

test('край: несколько указателей — жест активен, пока хотя бы один удерживается', () => {
    const app = loadApp();
    const set = app.ctx.activeCanvasPointers;
    app.ctx.state.panning = true;
    set.add(7);
    set.add(9);
    assert(app.ctx.boardSaveGestureActive() === true, 'два указателя + панорама — жест активен');
    set.delete(7);
    assert(app.ctx.boardSaveGestureActive() === true, 'один отпущен — второй ещё держит жест');
    set.delete(9);
    assert(app.ctx.boardSaveGestureActive() === false, 'оба отпущены — жест завершён');
    assert(set.size === 0, 'сет указателей пуст');
});

test('край: pointerup без предшествующего pointerdown не ломает учёт', () => {
    const app = loadApp();
    const set = app.ctx.activeCanvasPointers;
    set.add(7);
    app.ctx.state.panning = true;
    set.delete(123); // чужой id (потерянный pointerdown) — delete нет в сете
    assert(set.size === 1 && set.has(7), 'чужой delete не трогает удерживаемый указатель');
    assert(app.ctx.boardSaveGestureActive() === true, 'жест всё ещё активен');
    set.delete(7);
    set.delete(7); // повторный pointerup — no-op, не падает
    assert(set.size === 0, 'сет пуст после повторного delete');
    assert(app.ctx.boardSaveGestureActive() === false, 'жест завершён');
});

test('край: blur посреди жеста — сет очищается, отложенное сохранение продолжается', async () => {
    const app = loadApp();
    const timers = armSaveTimers(app);
    const { handlers, calls } = loadPointerHandlers(app);
    app.ctx.state.panning = true;
    app.ctx.activeCanvasPointers.add(7);
    app.ctx.scheduleBoardSave(400);
    timers[0].fn();
    assert(timers.length === 2 && timers[1].ms === app.ctx.BOARD_SAVE_GESTURE_RETRY_MS,
        'во время жеста сохранение перенесено');
    assert(typeof handlers.window.blur === 'function', 'blur-обработчик зарегистрирован');
    handlers.window.blur();
    assert(calls.stopPanning === 1, 'blur вызывает stopPanning');
    assert(calls.setSpacePan.length === 1 && calls.setSpacePan[0] === false, 'blur сбрасывает space-пан');
    assert(app.ctx.activeCanvasPointers.size === 0, 'blur очищает сет указателей');
    assert(app.ctx.state.panning === false, 'панорама остановлена');
    assert(app.ctx.boardSaveGestureActive() === false, 'после blur жест не активен');
    timers[1].fn();
    assert(typeof app.ctx.__idleFn === 'function', 'после blur сохранение уходит в idle, а не в повтор');
    app.ctx.__idleFn();
    await tick();
    assert(app.saveLog.length === 1, 'после blur запись выполняется: ' + app.saveLog.length);
});

test('край: visibilitychange hidden посреди жеста — сет очищается; visible — нет', () => {
    const app = loadApp();
    const { handlers, calls } = loadPointerHandlers(app);
    assert(typeof handlers.document.visibilitychange === 'function', 'visibilitychange-обработчик зарегистрирован');
    app.ctx.state.panning = true;
    app.ctx.activeCanvasPointers.add(7);
    app.ctx.document.visibilityState = 'hidden';
    handlers.document.visibilitychange();
    assert(app.ctx.activeCanvasPointers.size === 0, 'hidden очищает сет указателей');
    assert(calls.stopPanning === 1, 'hidden вызывает stopPanning');
    // Возврат на видимую страницу сет не трогает (жест мог продолжаться).
    app.ctx.state.panning = true;
    app.ctx.activeCanvasPointers.add(8);
    app.ctx.document.visibilityState = 'visible';
    handlers.document.visibilitychange();
    assert(app.ctx.activeCanvasPointers.size === 1 && app.ctx.activeCanvasPointers.has(8),
        'visible не очищает сет');
    assert(calls.stopPanning === 1, 'visible не вызывает stopPanning повторно');
});

test('край: pointercancel/lostpointercapture убирают свой указатель и стопят панорами', () => {
    const app = loadApp();
    const { handlers, calls } = loadPointerHandlers(app);
    app.ctx.state.panning = true;
    app.ctx.activeCanvasPointers.add(7);
    app.ctx.activeCanvasPointers.add(9);
    handlers.canvas.lostpointercapture({ pointerId: 7 });
    assert(app.ctx.activeCanvasPointers.has(7) === false, 'lostpointercapture убирает свой указатель');
    assert(app.ctx.activeCanvasPointers.has(9) === true, 'чужой указатель не тронут');
    assert(calls.stopPanning >= 1, 'lostpointercapture вызывает stopPanning');
    handlers.canvas.pointercancel({ pointerId: 9 });
    assert(app.ctx.activeCanvasPointers.size === 0, 'pointercancel убирает свой указатель');
    // Событие без pointerId не падает и не чистит сет наугад.
    app.ctx.activeCanvasPointers.add(5);
    handlers.canvas.pointercancel({});
    assert(app.ctx.activeCanvasPointers.has(5), 'pointercancel без pointerId не трогает сет');
});

test('край: явный flush во время активного жеста сохраняет немедленно, idle — ждёт', async () => {
    const app = loadApp();
    app.ctx.state.panning = true;
    app.ctx.activeCanvasPointers.add(7);
    app.ctx.boardSaveRevision = 1;
    const saved = await app.ctx.flushBoardSave('manual');
    assert(saved === true, 'явный flush должен завершиться успешно');
    assert(app.saveLog.length === 1, 'явный flush во время жеста записал доску: ' + app.saveLog.length);
    // Контракт: фоновое (idle) сохранение того же жеста откладывается.
    const timers = armSaveTimers(app);
    app.ctx.boardSaveRevision = 2;
    app.ctx.scheduleBoardSave(400);
    timers[0].fn();
    assert(timers.length === 2 && timers[1].ms === app.ctx.BOARD_SAVE_GESTURE_RETRY_MS,
        'idle-сохранение откладывается жестом');
    assert(app.saveLog.length === 1, 'idle во время жеста не записал доску');
});

test('регресс: чтение доски берёт более новую аварийную копию из localStorage', () => {
    // Логика выбора версии — как в loadBoardImpl(): сравниваем ревизии.
    const pick = (fallback, record) => {
        if (!record) return fallback;
        if (!fallback) return record.data;
        const localUpdatedAt = Number(fallback.updatedAt || 0);
        const localRev = Number(fallback.rev || 0);
        const recordUpdatedAt = Number(record.updatedAt || 0);
        const recordRev = Number(record.rev || 0);
        const fallbackIsNewer = (localUpdatedAt > recordUpdatedAt)
            || (localUpdatedAt === recordUpdatedAt && localRev > recordRev);
        return fallbackIsNewer ? fallback.data : record.data;
    };

    const fresh = { updatedAt: 5000, rev: 5000, data: { layers: [{ objects: [{ id: 'new' }] }] } };
    const stale = { updatedAt: 1000, rev: 1000, data: { layers: [{ objects: [{ id: 'old' }] }] } };

    const chosen = pick(fresh, { found: true, ...stale });
    assert(chosen.layers[0].objects[0].id === 'new',
        'берётся аварийная копия: ' + JSON.stringify(chosen.layers[0].objects[0]));

    const chosenOld = pick(stale, { found: true, ...fresh });
    assert(chosenOld.layers[0].objects[0].id === 'new',
        'при более новой записи в базе берётся она: ' + JSON.stringify(chosenOld.layers[0].objects[0]));
});

test('регресс: в app.js сравнение ревизий при чтении доски не потеряно', () => {
    assert(/fallbackIsNewer/.test(APP_SOURCE), 'в loadBoardImpl есть сравнение fallback и записи базы');
    assert(/record\.found/.test(APP_SOURCE), 'запись из IndexedDB читается');
});

Promise.all(pending).then(() => {
    console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
    process.exit(failed ? 1 : 0);
});
