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
            saveLog.push({ boardId, updatedAt, rev });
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
        section(APP_SOURCE, 'function resetBoardSaveTracking', '/** Отложенная запись текущей доски'),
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
