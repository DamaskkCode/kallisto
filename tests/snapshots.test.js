/*
 * Снимки досок (Этап 5): CRUD в хранилище storage.js. Тест гоняет реальную
 * storage.js в vm с фейковым IndexedDB (whiteboard-storage), который умеет
 * магазин `snapshots` с составным ключом [boardId, seq] и индексом по boardId,
 * а также `boards` — для sanity saveBoard/readBoard.
 *
 * Проверяем: запись, список (новые первые), чтение с содержимым, удаление,
 * прораживание до N, отказ при пустом boardId.
 */
'use strict';

const fs = require('fs');
const vm = require('vm');
const path = require('path');

let passed = 0;
let failed = 0;
const tests = [];

function test(name, fn) {
    tests.push({ name, fn });
}
function assert(condition, message) {
    if (!condition) throw new Error(message || 'Условие не выполнено');
}

const STORAGE_PATH = path.join(__dirname, '..', 'storage.js');

// ---------- Фейковый IndexedDB (whiteboard-storage) ----------
function keyJoin(key) {
    return Array.isArray(key) ? key.map((k) => (k == null ? '' : String(k))).join('\u0000') : String(key);
}

function makeStore(keyPath) {
    const map = new Map();
    const indexes = new Map(); // name -> field
    return {
        map,
        keyPath,
        indexNames: { contains: (n) => indexes.has(n) },
        put(value, key) {
            map.set(keyOf(value, key, keyPath), value);
            return { result: value };
        },
        get(key) {
            const rec = map.get(keyJoin(key)) || null;
            const req = { result: rec, error: null, onsuccess: null, onerror: null };
            queueMicrotask(() => { if (req.onsuccess) req.onsuccess(); });
            return req;
        },
        delete(key) {
            map.delete(keyJoin(key));
            return {};
        },
        getAll(query) {
            const recs = [...map.values()].filter((r) => {
                if (query === undefined) return true;
                return String(r.boardId) === String(query);
            });
            const req = { result: recs, error: null, onsuccess: null, onerror: null };
            queueMicrotask(() => { if (req.onsuccess) req.onsuccess(); });
            return req;
        },
        createIndex(name, field) { indexes.set(name, field); return { name }; },
        index(name) {
            return {
                getAll(id) {
                    const req = {
                        result: [...map.values()].filter((r) => String(r.boardId) === String(id)),
                        error: null, onsuccess: null, onerror: null
                    };
                    queueMicrotask(() => { if (req.onsuccess) req.onsuccess(); });
                    return req;
                }
            };
        }
    };
}
function keyOf(value, key, keyPath) {
    if (key !== undefined && key !== null) return key;
    if (!keyPath) return undefined;
    return Array.isArray(keyPath) ? keyPath.map((k) => (value && value[k])).join('\u0000') : (value && value[keyPath]);
}

function makeStorageDb() {
    const baseStores = new Map();
    baseStores.set('boards', makeStore('key'));
    baseStores.set('snapshots', makeStore(['boardId', 'seq']));
    const db = {
        objectStoreNames: { contains: (n) => baseStores.has(n) },
        createObjectStore(name, opts) {
            if (!baseStores.has(name)) baseStores.set(name, makeStore(opts && opts.keyPath));
            return baseStores.get(name);
        },
        transaction(name, _mode) {
            const tx = { oncomplete: null, onerror: null, onabort: null, _done: false };
            function finish() {
                if (tx._done) return;
                tx._done = true;
                queueMicrotask(() => { if (tx.oncomplete) tx.oncomplete(); });
            }
            tx.objectStore = (n) => {
                const def = baseStores.get(n);
                const map = def.map;
                return {
                    put(value, key) {
                        map.set(keyOf(value, key, def.keyPath), value);
                        finish();
                        return { result: value };
                    },
                    get(key) {
                        const rec = map.get(keyJoin(key)) || null;
                        const req = { result: rec, error: null, onsuccess: null, onerror: null };
                        queueMicrotask(() => { if (req.onsuccess) req.onsuccess(); });
                        finish();
                        return req;
                    },
                    delete(key) {
                        map.delete(keyJoin(key));
                        finish();
                        return {};
                    },
                    getAll(query) {
                        const recs = [...map.values()].filter((r) => {
                            if (query === undefined) return true;
                            return String(r.boardId) === String(query);
                        });
                        const req = { result: recs, error: null, onsuccess: null, onerror: null };
                        queueMicrotask(() => { if (req.onsuccess) req.onsuccess(); });
                        finish();
                        return req;
                    },
                    createIndex(name, field) { def.indexes.set(name, field); return { name }; },
                    index(name) {
                        return {
                            getAll(id) {
                                const req = {
                                    result: [...map.values()].filter((r) => String(r.boardId) === String(id)),
                                    error: null, onsuccess: null, onerror: null
                                };
                                queueMicrotask(() => { if (req.onsuccess) req.onsuccess(); });
                                finish();
                                return req;
                            }
                        };
                    },
                    indexNames: { contains: (n) => def.indexes.has(n) }
                };
            };
            return tx;
        }
    };
    return {
        open(_name, _version) {
            const req = { result: db, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
            // Запускаем после того, как storage.js повесит обработчики.
            queueMicrotask(() => {
                if (req.onupgradeneeded) req.onupgradeneeded();
                if (req.onsuccess) req.onsuccess();
                else if (req.onerror) req.onerror();
            });
            return req;
        }
    };
}

function loadStorage() {
    const ctx = {
        console: { log() {}, warn() {}, error() {} },
        setTimeout, clearTimeout, queueMicrotask,
        Storage: class {},
        indexedDB: makeStorageDb(),
        localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
        window: null,
        WBPerf: null
    };
    ctx.window = ctx;
    const src = fs.readFileSync(STORAGE_PATH, 'utf8');
    vm.createContext(ctx);
    new vm.Script(src, { filename: 'storage.js' }).runInContext(ctx, { timeout: 10000 });
    return ctx;
}

// ---------- Утилиты ----------
async function tick(n) { for (let i = 0; i < n; i++) await Promise.resolve(); }

function boardData(objects) {
    return {
        layers: [{ id: 'L1', objects: objects || [] }],
        layerSchemaVersion: 1,
        nextLayer: 2,
        camera: { x: 100, y: 100, zoom: 1 },
        grid: 'line',
        page: { mode: 'document', size: 'A4', count: 1, index: 0, margins: true },
        inkTheme: 'dark',
        inkReversed: false
    };
}

// ---------- Тесты ----------

test('saveSnapshot кладёт снимок, listSnapshots возвращает новые первыми', async () => {
    const ctx = loadStorage();
    const WB = ctx.WBStorage;

    assert(typeof WB.saveSnapshot === 'function', 'saveSnapshot на месте');
    assert(typeof WB.listSnapshots === 'function', 'listSnapshots на месте');

    await WB.saveSnapshot('b1', boardData([{ type: 'pen' }]), { reason: 'daily', title: 'А' });
    await tick(3);
    await WB.saveSnapshot('b1', boardData([{ type: 'pen' }, { type: 'shape' }]), { reason: 'destructive', title: 'А' });
    await tick(3);

    const list = await WB.listSnapshots('b1');
    assert(list.length === 2, 'два снимка: ' + list.length);
    assert(list[0].reason === 'destructive', 'первый — новый (destructive)');
    assert(list[1].reason === 'daily', 'второй — старый (daily)');
    assert(list.every((s) => s.thumbnail === null || typeof s.thumbnail === 'string'), 'превью — строка или null');
});

test('readSnapshot возвращает содержимое доски по boardId+seq', async () => {
    const ctx = loadStorage();
    const WB = ctx.WBStorage;

    const saved = await WB.saveSnapshot('b2', boardData([{ type: 'text', text: 'привет' }]), { reason: 'daily' });
    await tick(3);
    const read = await WB.readSnapshot('b2', saved.seq);
    assert(read && read.data, 'снимок прочитался');
    assert(read.data.layers[0].objects[0].text === 'привет', 'текст объекта на месте');
    assert(read.meta && read.meta.reason === 'daily', 'мета сохранена');
});

test('pruneSnapshots держит не больше N, удаляя старые', async () => {
    const ctx = loadStorage();
    const WB = ctx.WBStorage;

    for (let i = 0; i < 5; i++) {
        await WB.saveSnapshot('b3', boardData([{ type: 'pen' }]), { reason: 'daily', seq: i });
        await tick(2);
    }
    let list = await WB.listSnapshots('b3');
    assert(list.length === 5, 'было 5: ' + list.length);
    const removed = await WB.pruneSnapshots('b3', 2);
    await tick(3);
    list = await WB.listSnapshots('b3');
    assert(list.length === 2, 'осталось 2: ' + list.length);
    assert(removed === 3, 'удалено 3: ' + removed);
    assert(list[0].reason === 'daily', 'остались новые');
});

test('deleteSnapshot убирает один снимок', async () => {
    const ctx = loadStorage();
    const WB = ctx.WBStorage;

    const a = await WB.saveSnapshot('b4', boardData([]), {});
    await tick(2);
    const b = await WB.saveSnapshot('b4', boardData([]), {});
    await tick(2);
    assert((await WB.listSnapshots('b4')).length === 2, 'было 2');
    await WB.deleteSnapshot('b4', a.seq);
    await tick(3);
    const list = await WB.listSnapshots('b4');
    assert(list.length === 1 && list[0].seq === b.seq, 'остался только b');
});

test('снимки разных досок изолированы', async () => {
    const ctx = loadStorage();
    const WB = ctx.WBStorage;

    await WB.saveSnapshot('x', boardData([]), {});
    await tick(2);
    await WB.saveSnapshot('y', boardData([]), {});
    await tick(2);
    assert((await WB.listSnapshots('x')).length === 1, 'x — один снимок');
    assert((await WB.listSnapshots('y')).length === 1, 'y — один снимок');
});

test('отказ при пустом boardId', async () => {
    const ctx = loadStorage();
    const WB = ctx.WBStorage;

    assert((await WB.saveSnapshot('', boardData([]), {})) === null, 'saveSnapshot(null) → null');
    assert(Array.isArray(await WB.listSnapshots('')), 'listSnapshots(null) → []');
    assert((await WB.readSnapshot('', 1)) === null, 'readSnapshot(null) → null');
    assert((await WB.pruneSnapshots('', 3)) === 0, 'pruneSnapshots(null) → 0');
});

async function run() {
    for (const t of tests) {
        try {
            await t.fn();
            passed++;
            console.log('  \u2713 ' + t.name);
        } catch (error) {
            failed++;
            console.log('  \u2717 ' + t.name + '\n      ' + error.message);
        }
    }
    console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
    if (failed) process.exit(1);
}
run();
