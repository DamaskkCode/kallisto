/*
 * Импорт архива .wbpack через меню (Этап 4) — путь, который не работа��.
 *
 * main-процесс отдаёт только распакованные файлы ({ files }), а ядро ждёт
 * объект с format/schema/manifest. Тест повторяет именно то, что делает
 * main: отдаёт { files } без format и schema, и проверяет, что импорт
 * доходит до конца, а чужой архив отвергается.
 */
'use strict';

const fs = require('fs');
const vm = require('vm');
const path = require('path');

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

const CORE_PATH = path.join(__dirname, '..', 'local-backup-core.js');

// ---------- Fake IndexedDB (whiteboard-media): get + put ----------
function makeMediaDb(records) {
    const store = records;
    const db = {
        transaction() {
            const tx = { oncomplete: null, onerror: null, onabort: null };
            tx.objectStore = () => ({
                get(id) {
                    const rec = store.get(String(id)) || null;
                    const req = { result: rec, error: null, onsuccess: null, onerror: null };
                    queueMicrotask(() => { if (req.onsuccess) req.onsuccess(); });
                    return req;
                },
                put(value, id) {
                    store.set(String(id), value);
                    queueMicrotask(() => { if (tx.oncomplete) tx.oncomplete(); });
                    return { result: value };
                }
            });
            return tx;
        }
    };
    return {
        open() {
            const req = { result: db, error: null, onsuccess: null, onerror: null };
            queueMicrotask(() => { if (req.onsuccess) req.onsuccess(); });
            return req;
        }
    };
}

function makeProjectManager(projects, calls) {
    return {
        projects: JSON.parse(JSON.stringify(projects)),
        loadFromStorage() { return this.projects; },
        saveToStorage() {},
        async mergeImported(entries) {
            calls.push(entries);
            const report = { added: 0, updated: 0, skipped: 0, folders: 0 };
            const target = this.projects.projects[0]
                || (this.projects.projects[0] = { id: 'f0', name: 'Папка', boards: [] });
            for (const entry of entries) {
                const board = entry.board || {};
                const id = String(board.id || '');
                if (!id) { report.skipped++; continue; }
                report.added++;
                target.boards.push({ id, title: board.title || '', updatedAt: 1, rev: 1 });
            }
            return report;
        }
    };
}

// ---------- Harness ----------
function loadCore({ projects, boardData, mediaRecords, calls, archiveFiles }) {
    const localStorageStore = new Map();
    localStorageStore.set('whiteboard-projects', JSON.stringify(projects));

    class StorageStub {
        getItem(k) { return localStorageStore.has(k) ? localStorageStore.get(k) : null; }
        setItem(k, v) { localStorageStore.set(k, String(v)); }
        removeItem(k) { localStorageStore.delete(k); }
        key(i) { return i < localStorageStore.size ? [...localStorageStore.keys()][i] : null; }
        get length() { return localStorageStore.size; }
        clear() { localStorageStore.clear(); }
    }

    let hostMessageHandler = null;
    const KallistoHost = {
        isDesktop: true,
        getSetting: async () => null,
        setSetting: async () => {},
        // Ровно как main.js: только распакованные файлы, без format/schema.
        importArchive: async () => (archiveFiles ? { files: archiveFiles } : null),
        onHostMessage(cb) {
            hostMessageHandler = cb;
            return () => { hostMessageHandler = null; };
        }
    };

    const WBStorage = {
        available: true,
        readBoard: async (boardId) => {
            const data = boardData.get(String(boardId));
            return { found: Boolean(data), data: data || null };
        }
    };

    const ctx = {
        console: { log() {}, warn() {}, error() {} },
        setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask,
        requestIdleCallback: (cb) => setTimeout(() => cb({ timeout: () => {} }), 0),
        CustomEvent: class { constructor(n, init) { this.type = n; if (init) Object.assign(this, init); } },
        performance: { now: () => Date.now() },
        Blob, TextDecoder, TextEncoder,
        location: { protocol: 'app', origin: 'app://kallisto' },
        localStorage: new StorageStub(),
        indexedDB: makeMediaDb(mediaRecords),
        Storage: StorageStub,
        window: null,
        document: { readyState: 'complete', addEventListener() {}, getElementById() { return null; } },
        addEventListener: () => {},
        t: (s) => s,
        WBI18N: { locale: () => 'ru-RU' },
        WBStorage,
        ProjectManager: makeProjectManager(projects, calls),
        KallistoHost
    };
    ctx.window = ctx;

    const src = fs.readFileSync(CORE_PATH, 'utf8');
    vm.createContext(ctx);
    new vm.Script(src, { filename: 'local-backup-core.js' }).runInContext(ctx, { timeout: 10000 });
    return { ctx, sendMenu: (action) => { if (hostMessageHandler) hostMessageHandler({ action }); } };
}

function waitFor(predicate, timeout = 3000) {
    return new Promise((resolve, reject) => {
        const started = Date.now();
        const tick = () => {
            if (predicate()) { resolve(); return; }
            if (Date.now() - started > timeout) { reject(new Error('не дождались условия')); return; }
            setTimeout(tick, 10);
        };
        tick();
    });
}

function mediaRecord(id, text, type) {
    const bytes = new Uint8Array(Buffer.from(text));
    return { id, type: type || 'image/png', size: bytes.length, blob: { arrayBuffer: async () => bytes.buffer } };
}

// ---------- Проверки ----------

test('импорт .wbpack через меню: доски и медиа доходят до проекта', async () => {
    // Собираем настоящий архив сборщиком ядра.
    const sourceMedia = new Map([['pic-1', mediaRecord('pic-1', 'PNG-BYTES')]]);
    const sourceCalls = [];
    const sourceBoardData = new Map([['board-1', { layers: [{ objects: [{ type: 'image', mediaId: 'pic-1' }] }] }]]);
    const sourceProjects = {
        projects: [{ id: 'f1', name: 'Работа', boards: [{ id: 'board-1', title: 'План', rev: 10, updatedAt: 1000 }] }]
    };
    const source = loadCore({ projects: sourceProjects, boardData: sourceBoardData, mediaRecords: sourceMedia, calls: sourceCalls });
    const archive = await source.ctx.LocalBackup.buildArchiveFiles();
    assert(archive.files.length > 0, 'архив собран');

    // Целевое приложение: main отдаёт только { files }.
    const targetMedia = new Map();
    const targetCalls = [];
    const target = loadCore({
        projects: { projects: [] },
        boardData: new Map(),
        mediaRecords: targetMedia,
        calls: targetCalls,
        archiveFiles: archive.files
    });

    target.sendMenu('import-archive');
    await waitFor(() => targetCalls.length > 0);

    assert(targetCalls[0].length === 1, 'доска из архива слита: ' + targetCalls[0].length);
    assert(String(targetCalls[0][0].board.id) === 'board-1', 'id доски: ' + targetCalls[0][0].board.id);
    assert(targetMedia.has('pic-1'), 'медиа из архива записано в whiteboard-media');
});

test('регресс: архив без manifest.json отвергается, а не импортируется молча', async () => {
    const targetMedia = new Map();
    const targetCalls = [];
    const target = loadCore({
        projects: { projects: [] },
        boardData: new Map(),
        mediaRecords: targetMedia,
        calls: targetCalls,
        archiveFiles: [{ name: 'boards/board-1.json', data: new Uint8Array(Buffer.from('{}')) }]
    });

    let status = null;
    target.ctx.LocalBackup.onStatusChange((next) => { status = next; });
    target.sendMenu('import-archive');
    await waitFor(() => status && status.state === 'error');

    assert(targetCalls.length === 0, 'ничего не импортировано');
    assert(String(status.message || '').indexOf('manifest') >= 0,
        'причина понятна: ' + status.message);
});

test('регресс: архив чужого формата отвергается по схеме', async () => {
    const targetMedia = new Map();
    const targetCalls = [];
    const foreign = [{
        name: 'manifest.json',
        data: new Uint8Array(Buffer.from(JSON.stringify({ format: 'чужой-формат', schema: 99 })))
    }];
    const target = loadCore({
        projects: { projects: [] },
        boardData: new Map(),
        mediaRecords: targetMedia,
        calls: targetCalls,
        archiveFiles: foreign
    });

    let status = null;
    target.ctx.LocalBackup.onStatusChange((next) => { status = next; });
    target.sendMenu('import-archive');
    await waitFor(() => status && status.state === 'error');

    assert(targetCalls.length === 0, 'ничего не импортировано');
    assert(String(status.message || '').length > 0, 'причина сообщена: ' + status.message);
});

Promise.all(pending).then(() => {
    console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
    process.exit(failed ? 1 : 0);
});
