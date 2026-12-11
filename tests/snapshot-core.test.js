/*
 * Снимки досок (Этап 5): оркестрация в local-backup-core.js — takeSnapshot,
 * listSnapshots, restoreSnapshot, прораживание до 14. Тест гоняет реальную
 * local-backup-core.js в vm с фейковым WBStorage (в памяти, как storage.js),
 * поэтому транспорт в IndexedDB здесь не нужен.
 *
 * Проверяем: запись + возврат seq, прораживание до MAX_SNAPSHOTS, порядок
 * (новые первые), чтение с содержимым, отказ при пустом boardId/данных/хранилище.
 */
'use strict';

const fs = require('fs');
const vm = require('vm');
const path = require('path');

let passed = 0;
let failed = 0;
const tests = [];

function test(name, fn) { tests.push({ name, fn }); }
function assert(condition, message) {
    if (!condition) throw new Error(message || 'Условие не выполнено');
}

const CORE_PATH = path.join(__dirname, '..', 'local-backup-core.js');

// ---------- Фейковый WBStorage: в памяти, повторяет интерфейс storage.js ----------
function makeWBStorage() {
    const store = new Map(); // 'boardId\u0000seq' -> record
    let seqCounter = 0;
    const keyOf = (boardId, seq) => boardId + '\u0000' + seq;
    return {
        available: true,
        async saveSnapshot(boardId, data, meta) {
            const ts = Date.now();
            const seq = Math.max(ts, seqCounter + 1); seqCounter = seq;
            const record = { boardId, seq, ts, format: 'whiteboard-snapshot', data: data || {}, meta: meta || {} };
            store.set(keyOf(boardId, seq), record);
            return { boardId, seq, ts };
        },
        async listSnapshots(boardId) {
            const out = [];
            for (const r of store.values()) {
                if (r.boardId !== boardId) continue;
                out.push({
                    seq: r.seq, ts: r.ts,
                    reason: r.meta.reason || '', title: r.meta.title || '',
                    objectCount: Number(r.meta.objectCount) || 0,
                    thumbnail: r.meta.thumbnail || null
                });
            }
            out.sort((a, b) => b.seq - a.seq);
            return out;
        },
        async readSnapshot(boardId, seq) {
            const r = store.get(keyOf(boardId, seq));
            if (!r) return null;
            return {
                seq: r.seq, ts: r.ts,
                reason: r.meta.reason || '', title: r.meta.title || '',
                objectCount: Number(r.meta.objectCount) || 0,
                thumbnail: r.meta.thumbnail || null,
                data: r.data, meta: r.meta
            };
        },
        async deleteSnapshot(boardId, seq) { return store.delete(keyOf(boardId, seq)); },
        async pruneSnapshots(boardId, max) {
            const all = await this.listSnapshots(boardId);
            let n = 0;
            for (let i = max; i < all.length; i++) { if (await this.deleteSnapshot(boardId, all[i].seq)) n++; }
            return n;
        }
    };
}

function boardData(objects) {
    return { layers: [{ id: 'L1', objects: objects || [] }], nextLayer: 2, page: { mode: 'document', size: 'A4', count: 1 } };
}

function loadCore(wb) {
    const ctx = {
        console: { log() {}, warn() {}, error() {} },
        setTimeout, clearTimeout, queueMicrotask,
        CustomEvent: class { constructor(n, init) { this.type = n; if (init) Object.assign(this, init); } },
        location: { protocol: 'app', origin: 'app://kallisto' },
        localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
        indexedDB: { open() { return { onsuccess: null, onerror: null, onupgradeneeded: null }; } },
        Storage: class {},
        document: { readyState: 'complete', addEventListener() {}, getElementById() { return null; } },
        addEventListener: () => {},
        t: (s) => s,
        WBStorage: wb,
        window: null
    };
    ctx.window = ctx;
    const src = fs.readFileSync(CORE_PATH, 'utf8');
    vm.createContext(ctx);
    new vm.Script(src, { filename: 'local-backup-core.js' }).runInContext(ctx, { timeout: 10000 });
    return ctx;
}

async function run() {
    for (const t of tests) {
        try { await t.fn(); passed++; console.log('  \u2713 ' + t.name); }
        catch (error) { failed++; console.log('  \u2717 ' + t.name + '\n      ' + error.message); }
    }
    console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
    if (failed) process.exit(1);
}

// ---------- Тесты ----------

test('takeSnapshot сохраняет снимок и возвращает seq', async () => {
    const ctx = loadCore(makeWBStorage());
    const LB = ctx.LocalBackup;
    assert(typeof LB.takeSnapshot === 'function', 'takeSnapshot на месте');
    const saved = await LB.takeSnapshot({ boardId: 'b1', data: boardData([{ type: 'pen' }]), meta: { reason: 'daily', title: 'А' } });
    assert(saved && typeof saved.seq === 'number', 'возвратил seq: ' + JSON.stringify(saved));
    const list = await LB.listSnapshots('b1');
    assert(list.length === 1, 'один снимок: ' + list.length);
    assert(list[0].reason === 'daily' && list[0].title === 'А', 'мета перенесена');
});

test('прораживает до 14, удаляя самые старые', async () => {
    const ctx = loadCore(makeWBStorage());
    const LB = ctx.LocalBackup;
    for (let i = 0; i < 16; i++) {
        await LB.takeSnapshot({ boardId: 'b2', data: boardData([{ type: 'pen' }]), meta: { reason: 'daily' } });
    }
    const list = await LB.listSnapshots('b2');
    assert(list.length === 14, 'осталось 14: ' + list.length);
    assert(list[0].seq > list[13].seq, 'первый — самый новый');
});

test('listSnapshots возвращает от новых к старым', async () => {
    const ctx = loadCore(makeWBStorage());
    const LB = ctx.LocalBackup;
    for (let i = 0; i < 3; i++) await LB.takeSnapshot({ boardId: 'b3', data: boardData([]), meta: { reason: 'daily' } });
    const list = await LB.listSnapshots('b3');
    assert(list.length === 3, 'три снимка');
    for (let i = 0; i < list.length - 1; i++) assert(list[i].seq >= list[i + 1].seq, 'порядок не возрастает');
});

test('restoreSnapshot возвращает содержимой и мета', async () => {
    const ctx = loadCore(makeWBStorage());
    const LB = ctx.LocalBackup;
    await LB.takeSnapshot({ boardId: 'b4', data: boardData([{ type: 'text', text: 'x' }]), meta: { reason: 'destructive' } });
    const list = await LB.listSnapshots('b4');
    const restored = await LB.restoreSnapshot('b4', list[0].seq);
    assert(restored && restored.data, 'снимок прочитался');
    assert(restored.data.layers[0].objects[0].text === 'x', 'объект на месте');
    assert(restored.meta.reason === 'destructive', 'мета на месте');
});

test('отказ при пустом boardId и без данных', async () => {
    const ctx = loadCore(makeWBStorage());
    const LB = ctx.LocalBackup;
    assert((await LB.takeSnapshot({ boardId: '', data: boardData([]) })) === null, 'пустой boardId → null');
    assert((await LB.takeSnapshot({ boardId: 'b' })) === null, 'без данных → null');
    assert(Array.isArray(await LB.listSnapshots('')), 'listSnapshots(null) → []');
    assert((await LB.restoreSnapshot('', 1)) === null, 'restoreSnapshot(null) → null');
});

test('отказ, если нет WBStorage', async () => {
    const ctx = loadCore(null);
    const LB = ctx.LocalBackup;
    assert((await LB.takeSnapshot({ boardId: 'b', data: boardData([]) })) === null, 'takeSnapshot без WBStorage → null');
    assert(Array.isArray(await LB.listSnapshots('b')), 'listSnapshots без WBStorage → []');
    assert((await LB.restoreSnapshot('b', 1)) === null, 'restoreSnapshot без WBStorage → null');
});

run();
