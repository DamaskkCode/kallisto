/*
 * Зеркало медиа в браузерной версии (Этап 7.1) — путь, который никем не был
 * покрыт: tests/media-mirror.test.js работает в режиме Electron, а переезд с
 * браузерной версии на Kallisto держится именно на том, что браузер пишет
 * `media/` в папку Folders.
 *
 * Тест поднимает настоящий local-backup-core.js в vm с поддельным File System
 * Access API (как в Chrome/Edge) и поддельным IndexedDB, проходит путь целиком:
 * выбор папки → проверка доступа → импорт из папки → выгрузка доски и медиа.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const CORE_PATH = path.join(__dirname, '..', 'local-backup-core.js');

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

// ---------- Поддельный File System Access API ----------
function makeBrowserFS() {
    // Узел дерева: папка или файл. Пути — как в браузере: '/' + 'name'.
    function dirNode(name, dirPath) {
        return { kind: 'directory', name, path: dirPath, children: new Map(), bytes: null };
    }
    function fileNode(name, filePath) {
        return { kind: 'file', name, path: filePath, children: null, bytes: new Uint8Array(0) };
    }

    const root = dirNode('Проект', '');

    function notFound(name) {
        const error = new Error('Не найдено: ' + name);
        error.name = 'NotFoundError';
        return error;
    }
    function typeMismatch(name) {
        const error = new Error('Не папка: ' + name);
        error.name = 'TypeMismatchError';
        return error;
    }

    function dirHandle(node) {
        return {
            kind: 'directory',
            name: node.name,
            async queryPermission() { return 'granted'; },
            async requestPermission() { return 'granted'; },
            async getDirectoryHandle(name, opts) {
                let child = node.children.get(name);
                if (!child) {
                    if (!opts || opts.create !== true) throw notFound(name);
                    child = dirNode(name, node.path + '/' + name);
                    node.children.set(name, child);
                }
                if (child.kind !== 'directory') throw typeMismatch(name);
                return dirHandle(child);
            },
            async getFileHandle(name, opts) {
                let child = node.children.get(name);
                if (!child) {
                    if (!opts || opts.create !== true) throw notFound(name);
                    child = fileNode(name, node.path + '/' + name);
                    node.children.set(name, child);
                }
                if (child.kind !== 'file') throw typeMismatch(name);
                return fileHandle(child);
            },
            async removeEntry(name, opts) {
                const child = node.children.get(name);
                if (!child) throw notFound(name);
                if (child.kind === 'directory' && !(opts && opts.recursive)) throw typeMismatch(name);
                node.children.delete(name);
            },
            async *keys() { for (const key of [...node.children.keys()]) yield key; },
            async *values() {
                for (const child of [...node.children.values()]) {
                    yield child.kind === 'directory' ? dirHandle(child) : fileHandle(child);
                }
            }
        };
    }

    function fileHandle(node) {
        return {
            kind: 'file',
            name: node.name,
            async getFile() {
                const bytes = node.bytes || new Uint8Array(0);
                return {
                    name: node.name,
                    size: bytes.length,
                    async text() { return Buffer.from(bytes).toString('utf8'); },
                    async arrayBuffer() {
                        const copy = new Uint8Array(bytes.length);
                        copy.set(bytes);
                        return copy.buffer;
                    }
                };
            },
            async createWritable() {
                let buffer = new Uint8Array(0);
                return {
                    async write(data) {
                        const chunk = data instanceof Uint8Array
                            ? data
                            : new Uint8Array(typeof data === 'string' ? Buffer.from(data, 'utf8') : data);
                        const next = new Uint8Array(buffer.length + chunk.length);
                        next.set(buffer, 0);
                        next.set(chunk, buffer.length);
                        buffer = next;
                    },
                    async close() { node.bytes = buffer; },
                    async abort() { buffer = new Uint8Array(0); }
                };
            }
        };
    }

    // Путь узла по его полному пути.
    function find(fullPath) {
        const parts = fullPath.split('/').filter(Boolean);
        let node = root;
        for (const part of parts) {
            const child = node.children.get(part);
            if (!child) return null;
            node = child;
        }
        return node;
    }

    // Разбор дерева — для диагностики провала.
    function dump(node, prefix) {
        const lines = [];
        for (const child of node.children.values()) {
            if (child.kind === 'directory') {
                lines.push(prefix + child.name + '/');
                lines.push(...dump(child, prefix + '  '));
            } else {
                lines.push(prefix + child.name + ' (' + (child.bytes ? child.bytes.length : 0) + ' байт)');
            }
        }
        return lines;
    }

    return { rootHandle: dirHandle(root), find, dump: () => dump(root, '').join('\n') };
}

// ---------- Поддельный IndexedDB ----------
function makeFakeIdb(stores) {
    // stores: Map<dbName, Map<storeName, Map<key, value>>>
    function dbFor(name) {
        if (!stores.has(name)) stores.set(name, new Map());
        return stores.get(name);
    }
    function storeFor(dbName, storeName) {
        const db = dbFor(dbName);
        if (!db.has(storeName)) db.set(storeName, new Map());
        return db.get(storeName);
    }
    return {
        open(name) {
            const request = {
                result: null,
                error: null,
                onsuccess: null,
                onerror: null,
                onupgradeneeded: null
            };
            const db = {
                objectStoreNames: {
                    contains(storeName) { return dbFor(name).has(storeName); }
                },
                createObjectStore(storeName) { storeFor(name, storeName); },
                transaction(storeName) {
                    const tx = { oncomplete: null, onerror: null, onabort: null };
                    const store = storeFor(name, storeName);
                    const api = {
                        get(key) {
                            const req = { result: store.get(String(key)), error: null, onsuccess: null, onerror: null };
                            queueMicrotask(() => { if (req.onsuccess) req.onsuccess(); });
                            return req;
                        },
                        put(value, key) {
                            store.set(String(key), value);
                            const req = { result: key, error: null, onsuccess: null, onerror: null };
                            queueMicrotask(() => { if (req.onsuccess) req.onsuccess(); });
                            return req;
                        },
                        delete(key) {
                            store.delete(String(key));
                            const req = { result: undefined, error: null, onsuccess: null, onerror: null };
                            queueMicrotask(() => { if (req.onsuccess) req.onsuccess(); });
                            return req;
                        }
                    };
                    return { objectStore() { return api; }, oncomplete: tx.oncomplete, onerror: tx.onerror, onabort: tx.onabort };
                }
            };
            request.result = db;
            queueMicrotask(() => {
                if (request.onupgradeneeded) request.onupgradeneeded();
                if (request.onsuccess) request.onsuccess();
            });
            return request;
        }
    };
}

// ---------- Harness ----------
function loadBrowserCore({ fsapi, mediaRecords, projects }) {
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
    const localStorage = new StorageStub();

    // whiteboard-media: запись медиа, как в приложении.
    const mediaStore = new Map();
    for (const [id, record] of mediaRecords) mediaStore.set(String(id), record);

    const idb = makeFakeIdb(new Map([['whiteboard-media', new Map([['media', mediaStore]])]]));

    const ctx = {
        console: { log() {}, warn() {}, error() {} },
        setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask,
        requestIdleCallback: (cb) => setTimeout(() => cb({ timeout: () => {} }), 0),
        CustomEvent: class { constructor(n, init) { this.type = n; if (init) Object.assign(this, init); } },
        performance: { now: () => Date.now() },
        Blob,
        location: { protocol: 'http:', origin: 'http://127.0.0.1:47832' },
        localStorage,
        Storage: StorageStub,
        indexedDB: idb,
        isSecureContext: true,
        showDirectoryPicker: async () => fsapi.rootHandle,
        window: null,
        document: {
            readyState: 'complete',
            addEventListener() {},
            getElementById() { return null; },
            hasFocus() { return true; },
            visibilityState: 'visible'
        },
        addEventListener: () => {},
        t: (s) => s,
        tr: (s) => s,
        WBI18N: { locale: () => 'ru-RU' },
        WBStorage: { available: false, ready: Promise.resolve(), async flushBoardWrites() {} },
        ProjectManager: {
            loadFromStorage() { return projects; },
            saveToStorage() {},
            async mergeImported() { return { added: 0, updated: 0, skipped: 0, folders: 0 }; }
        }
    };
    ctx.window = ctx;

    const src = fs.readFileSync(CORE_PATH, 'utf8');
    vm.createContext(ctx);
    new vm.Script(src, { filename: 'local-backup-core.js' }).runInContext(ctx, { timeout: 10000 });
    return ctx;
}

function makeProjects() {
    return {
        projects: [{
            id: 'f1',
            name: 'Мои доски',
            boards: [{
                id: 'b1',
                title: 'Доска с видео',
                updatedAt: 1700000000000,
                rev: 1,
                data: {
                    format: 'whiteboard-board',
                    layers: [{
                        id: 1,
                        objects: [{ id: 'o1', type: 'video', provider: 'file', mediaId: 'clip-1' }]
                    }]
                }
            }]
        }]
    };
}

const VIDEO_BYTES = new Uint8Array(Buffer.from('FAKE-MP4-BYTES-FOR-MIRROR-TEST'));

function mediaRecord(id, type, bytes) {
    return {
        id,
        name: id + '.mp4',
        type,
        size: bytes.length,
        blob: {
            async arrayBuffer() {
                const copy = new Uint8Array(bytes.length);
                copy.set(bytes);
                return copy.buffer;
            }
        }
    };
}

// ---------- Проверки ----------

// Даём init() дочитать сохранённую папку: в реальном браузере пользователь
// жмёт «Подключить папку» уже после загрузки страницы.
function settle() { return new Promise((resolve) => setTimeout(resolve, 20)); }

test('браузер пишет media/ в папку Folders — без этого переезд теряет видео', async () => {
    const fsapi = makeBrowserFS();
    const projects = makeProjects();
    const ctx = loadBrowserCore({
        fsapi,
        mediaRecords: new Map([['clip-1', mediaRecord('clip-1', 'video/mp4', VIDEO_BYTES)]]),
        projects
    });

    await settle();
    await ctx.LocalBackup.connect();

    const media = fsapi.find('/Folders/media/clip-1.mp4');
    assert.ok(media, 'файл media/clip-1.mp4 создан в зеркале; дерево:\n' + fsapi.dump()
        + '\nстатус: ' + JSON.stringify(ctx.LocalBackup.getStatus()));
    assert.strictEqual(media.bytes.length, VIDEO_BYTES.length, 'размер совпадает с исходным');
    assert.strictEqual(Buffer.compare(Buffer.from(media.bytes), Buffer.from(VIDEO_BYTES)), 0,
        'байты совпадают с исходным файлом');
});

test('браузер пишет доску в Folders рядом с медиа', async () => {
    const fsapi = makeBrowserFS();
    const ctx = loadBrowserCore({
        fsapi,
        mediaRecords: new Map([['clip-1', mediaRecord('clip-1', 'video/mp4', VIDEO_BYTES)]]),
        projects: makeProjects()
    });

    await settle();
    await ctx.LocalBackup.connect();

    const boardDir = fsapi.find('/Folders/Мои доски');
    assert.ok(boardDir, 'папка проекта создана в зеркале');
    const files = [...boardDir.children.values()];
    assert.strictEqual(files.length, 1, 'файл доски один');
    const board = JSON.parse(Buffer.from(files[0].bytes).toString('utf8'));
    assert.strictEqual(board.format, 'whiteboard-board', 'формат файла доски');
});

test('состояние зеркала в браузере содержит учёт media (STATE_SCHEMA 5)', async () => {
    const fsapi = makeBrowserFS();
    const ctx = loadBrowserCore({
        fsapi,
        mediaRecords: new Map([['clip-1', mediaRecord('clip-1', 'video/mp4', VIDEO_BYTES)]]),
        projects: makeProjects()
    });

    await settle();
    await ctx.LocalBackup.connect();

    const state = fsapi.find('/Folders/_backup-state.json');
    assert.ok(state, 'файл состояния зеркала создан');
    const parsed = JSON.parse(Buffer.from(state.bytes).toString('utf8'));
    assert.strictEqual(parsed.schema, 5, 'схема состояния: ' + parsed.schema);
    assert.ok(parsed.media && Object.keys(parsed.media).length === 1,
        'в состоянии учтено медиа: ' + JSON.stringify(parsed.media));
});

test('повторный проход не переписывает медиа (большое видео не гоняется по кругу)', async () => {
    const fsapi = makeBrowserFS();
    const ctx = loadBrowserCore({
        fsapi,
        mediaRecords: new Map([['clip-1', mediaRecord('clip-1', 'video/mp4', VIDEO_BYTES)]]),
        projects: makeProjects()
    });

    await settle();
    await ctx.LocalBackup.connect();
    const first = fsapi.find('/Folders/media/clip-1.mp4');
    const firstBytes = Buffer.from(first.bytes);

    // Второй проход с теми же данными: файл не должен переписываться.
    first.bytes = new Uint8Array(0);
    await ctx.LocalBackup.exportNow();

    const second = fsapi.find('/Folders/media/clip-1.mp4');
    assert.ok(second, 'файл медиа на месте после второго прохода');
    assert.strictEqual(second.bytes.length, 0,
        'файл не переписан на втором проходе (байты прежние)');
    assert.ok(firstBytes.length > 0, 'первый проход действительно записал файл');
});

test('гонка: подключение сразу после загрузки страницы не теряется', async () => {
    // Без settle(): connect() вызывается, пока init() читает сохранённую папку
    // из IndexedDB. Старый код присваивал rootHandle = await loadSavedHandle()
    // и затирал папку, выбранную пользователем.
    const fsapi = makeBrowserFS();
    const ctx = loadBrowserCore({
        fsapi,
        mediaRecords: new Map([['clip-1', mediaRecord('clip-1', 'video/mp4', VIDEO_BYTES)]]),
        projects: makeProjects()
    });

    await ctx.LocalBackup.connect();

    const media = fsapi.find('/Folders/media/clip-1.mp4');
    assert.ok(media, 'подключение не потеряно, медиа записано; дерево:\n' + fsapi.dump()
        + '\nстатус: ' + JSON.stringify(ctx.LocalBackup.getStatus()));
});

Promise.all(pending).then(() => {
    console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
    // Зеркало запускает таймер синхронизации раз в 30 с — он держит цикл событий,
    // поэтому процесс завершаем явно.
    process.exit(failed ? 1 : 0);
});
