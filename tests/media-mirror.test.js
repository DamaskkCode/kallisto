/*
 * Зеркало медиа (Этап 3.3, только Electron):
 *   1) запись один раз по mediaId — на втором проходе без изменений файл не
 *      переписывается (большие видео не гоняются по кругу);
 *   2) при изменении размера медиа файл переписывается;
 *   3) сборщик мусора: брошенный файл, на который больше не ссылается ни одна доска,
 *      удаляется только после 30 дней; свежий брошенный файл держится.
 *
 * Логика прогоняется через реальный local-backup-core.js в vm: fake-файловая
 * система (transport.backupFS), fake-IndexedDB whiteboard-media и fake
 * WBStorage. Тест вызывает LocalBackup.mirrorToDisk(folders, force) — тот самый
 * путь, что идёт из runExport.
 */
'use strict';

const fs = require('fs');
const vm = require('vm');
const path = require('path');

let passed = 0;
let failed = 0;
const pending = [];

function test(name, fn) {
    let result;
    try { result = fn(); }
    catch (error) {
        failed++;
        console.log('  \u2717 ' + name + '\n      ' + error.message);
        return;
    }
    if (result && typeof result.then === 'function') {
        pending.push(result.then(() => {
            passed++;
            console.log('  \u2713 ' + name);
        }, (error) => {
            failed++;
            console.log('  \u2717 ' + name + '\n      ' + error.message);
        }));
    } else {
        passed++;
        console.log('  \u2713 ' + name);
    }
}

function assert(condition, message) {
    if (!condition) throw new Error(message || 'Условие не выполнено');
}

const CORE_PATH = path.join(__dirname, '..', 'local-backup-core.js');

// ---------- Fake in-memory filesystem ----------
function makeFS() {
    const files = new Map();   // path -> Uint8Array
    const dirs = new Set(['ROOT']);
    const writeBinaryLog = []; // [{ path, size }]

    function ensureDir(p) {
        if (dirs.has(p)) return;
        dirs.add(p);
        const parts = String(p).split('/');
        let acc = '';
        for (let i = 0; i < parts.length - 1; i++) {
            acc = acc ? acc + '/' + parts[i] : parts[i];
            if (!dirs.has(acc)) dirs.add(acc);
        }
    }
    function splitEntry(entry) {
        const slash = String(entry).lastIndexOf('/');
        return { dir: slash === -1 ? '' : entry.slice(0, slash), name: slash === -1 ? entry : entry.slice(slash + 1) };
    }

    const fsapi = {
        async resolveRoot() { return 'ROOT'; },
        async rootExists() { return dirs.has('ROOT'); },
        async openDir(dir, name, create) {
            const target = dir + '/' + name;
            if (create) ensureDir(target);
            else if (!dirs.has(target)) throw new Error('ENOENT ' + target);
            return target;
        },
        async readText(dir, name) {
            const p = dir + '/' + name;
            return files.has(p) ? Buffer.from(files.get(p)).toString('utf8') : null;
        },
        async writeText(dir, name, text) {
            ensureDir(dir);
            files.set(dir + '/' + name, new Uint8Array(Buffer.from(text, 'utf8')));
            return true;
        },
        async readBinary(dir, name) {
            const p = dir + '/' + name;
            return files.has(p) ? files.get(p) : null;
        },
        async writeBinary(dir, name, bytes) {
            ensureDir(dir);
            const p = dir + '/' + name;
            writeBinaryLog.push({ path: p, size: bytes.length });
            files.set(p, new Uint8Array(bytes));
            return true;
        },
        async stat(dir, name) {
            const p = dir + '/' + name;
            if (files.has(p)) return { isDirectory: () => false, size: files.get(p).length };
            if (dirs.has(p)) return { isDirectory: () => true, size: 0 };
            return null;
        },
        async listEntries(dir) {
            const prefix = dir === 'ROOT' ? '' : (dir + '/');
            const fileNames = new Set();
            const subDirs = new Set();
            for (const p of files.keys()) {
                if (!p.startsWith(prefix)) continue;
                const rest = p.slice(prefix.length);
                const slash = rest.indexOf('/');
                if (slash === -1) fileNames.add(rest);
                else subDirs.add(prefix + rest.slice(0, slash));
            }
            for (const d of dirs) {
                if (d === 'ROOT' || !d.startsWith(prefix)) continue;
                const rest = d.slice(prefix.length);
                if (rest.indexOf('/') === -1) subDirs.add(d);
            }
            const out = [];
            for (const n of fileNames) out.push({ kind: 'file', name: n });
            for (const n of subDirs) {
                const rest = n.slice(prefix.length);
                out.push({ kind: 'dir', name: rest.indexOf('/') === -1 ? rest : rest.slice(0, rest.indexOf('/')) });
            }
            return out;
        },
        async listNames(dir) {
            const entries = await fsapi.listEntries(dir);
            return new Set(entries.map((e) => e.name));
        },
        async removeEntry(dir, name) {
            const p = dir + '/' + name;
            if (files.has(p)) { files.delete(p); return true; }
            return false;
        },
        async removeDir(dir, name) {
            dirs.delete(dir + '/' + name);
            return true;
        }
    };
    return { fsapi, files, dirs, writeBinaryLog };
}

// ---------- Fake IndexedDB (whiteboard-media) ----------
function makeMediaDb(records) {
    // records: Map(mediaId) -> { id, type, size, blob: { arrayBuffer } }
    const store = records;
    const db = {
        transaction() {
            return {
                objectStore() {
                    return {
                        get: function get(mediaId) {
                            const rec = store.get(String(mediaId)) || null;
                            const request = { result: rec, error: null, onsuccess: null, onerror: null };
                            queueMicrotask(() => {
                                if (request.onsuccess) request.onsuccess();
                                else if (request.onerror) request.onerror();
                            });
                            return request;
                        }
                    };
                }
            };
        }
    };
    return {
        open() {
            const request = { result: db, error: null, onsuccess: null, onerror: null };
            queueMicrotask(() => { if (request.onsuccess) request.onsuccess(); });
            return request;
        }
    };
}

// ---------- Harness ----------
function loadCore({ fsapi, mediaRecords, boardData }) {
    const localStorageStore = new Map();
    const localStorageStub = {
        getItem: (k) => (localStorageStore.has(k) ? localStorageStore.get(k) : null),
        setItem: (k, v) => { localStorageStore.set(k, String(v)); },
        removeItem: (k) => { localStorageStore.delete(k); }
    };

    const KallistoHost = {
        isDesktop: true,
        backupFS: async (p) => {
            switch (p.op) {
                case 'resolveRoot': return fsapi.resolveRoot();
                case 'rootExists': return fsapi.rootExists();
                case 'readText': { const { dir, name } = splitEntry(p.entry); return fsapi.readText(dir, name); }
                case 'writeText': { const { dir, name } = splitEntry(p.entry); return fsapi.writeText(dir, name, p.text); }
                case 'readBinary': { const { dir, name } = splitEntry(p.entry); return fsapi.readBinary(dir, name); }
                case 'writeBinary': { const { dir, name } = splitEntry(p.entry); return fsapi.writeBinary(dir, name, p.bytes); }
                case 'stat': { const { dir, name } = splitEntry(p.entry); return fsapi.stat(dir, name); }
                case 'listEntries': return fsapi.listEntries(p.dir);
                case 'openDir': return fsapi.openDir(p.dir, p.name, !!p.create);
                case 'removeEntry': { const { dir, name } = splitEntry(p.entry); return fsapi.removeEntry(dir, name); }
                case 'removeDir': return fsapi.removeDir(p.dir, p.name, !!p.recursive);
                case 'listNames': return fsapi.listNames(p.dir);
            }
            return undefined;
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
        location: { protocol: 'app', origin: 'app://kallisto' },
        localStorage: localStorageStub,
        indexedDB: makeMediaDb(mediaRecords),
        Storage: class {},
        window: null,
        document: { readyState: 'complete', addEventListener() {}, getElementById() { return null; } },
        addEventListener: () => {},
        t: (s) => s,
        WBStorage,
        KallistoHost
    };
    ctx.window = ctx;

    const src = fs.readFileSync(CORE_PATH, 'utf8');
    vm.createContext(ctx);
    new vm.Script(src, { filename: 'local-backup-core.js' }).runInContext(ctx, { timeout: 10000 });
    return ctx;
}

function splitEntry(entry) {
    const slash = String(entry).lastIndexOf('/');
    return { dir: slash === -1 ? '' : entry.slice(0, slash), name: slash === -1 ? entry : entry.slice(slash + 1) };
}

function boardWith(mediaIds) {
    const objects = mediaIds.map((mediaId) => ({ type: 'image', mediaId }));
    return { layers: [{ objects }] };
}

function mediaRecord(id, text) {
    const bytes = new Uint8Array(Buffer.from(text));
    return { id, type: 'image/png', size: bytes.length, blob: { arrayBuffer: async () => bytes.buffer } };
}

const DAY = 24 * 60 * 60 * 1000;

// ---------- Tests ----------
test('запись медиа один раз: второй проход не переписывает файл', () => {
    const mediaRecords = new Map([['img-1', mediaRecord('img-1', 'HELLO-WORLD')]]);
    const boardData = new Map([['board-1', boardWith(['img-1'])]]);
    const { fsapi, writeBinaryLog } = makeFS();
    const ctx = loadCore({ fsapi, mediaRecords, boardData });

    const folders = [{ id: 'f1', name: 'Проекты', boards: [{ id: 'board-1', title: 'Доска', rev: 1, updatedAt: 1000 }] }];

    return ctx.LocalBackup.mirrorToDisk(folders, false, {}).then(() => {
        const before = writeBinaryLog.filter((e) => e.path.endsWith('/media/img-1.png')).length;
        assert(before === 1, 'медиа записано один раз, ожидалось 1 запись, было ' + before);

        return ctx.LocalBackup.mirrorToDisk(folders, false, {}).then(() => {
            const after = writeBinaryLog.filter((e) => e.path.endsWith('/media/img-1.png')).length;
            assert(after === 1, 'на втором проходе файл НЕ переписывается, записей = ' + after);
        });
    });
});

test('изменение размера медиа: файл переписывается', () => {
    const mediaRecords = new Map([['img-1', mediaRecord('img-1', 'SMALL')]]);
    const boardData = new Map([['board-1', boardWith(['img-1'])]]);
    const { fsapi, writeBinaryLog } = makeFS();
    const ctx = loadCore({ fsapi, mediaRecords, boardData });

    const base = [{ id: 'f1', name: 'Проекты', boards: [{ id: 'board-1', title: 'Доска', rev: 1, updatedAt: 1000 }] }];

    return ctx.LocalBackup.mirrorToDisk(base, false, {}).then(() => {
        // Меняем содержимое медиа (размер) и ревизию доски, чтобы она перезаписалась.
        mediaRecords.set('img-1', mediaRecord('img-1', 'A-MUCH-LARGER-IMAGE-PAYLOAD'));
        boardData.set('board-1', boardWith(['img-1']));
        base[0].boards[0].rev = 2;

        return ctx.LocalBackup.mirrorToDisk(base, false, {}).then(() => {
            const log = writeBinaryLog.filter((e) => e.path.endsWith('/media/img-1.png'));
            assert(log.length === 2, 'файл переписан при изменении размера, записей = ' + log.length);
            const last = log[log.length - 1];
            assert(last.size === 27, 'в файле новые байты, размер = ' + last.size);
        });
    });
});

test('сборщик мусора удаляет брошенный файл старше 30 дней', () => {
    const mediaRecords = new Map([['img-1', mediaRecord('img-1', 'DATA')]]);
    const boardData = new Map([['board-1', boardWith(['img-1'])]]);
    const { fsapi, files } = makeFS();
    const ctx = loadCore({ fsapi, mediaRecords, boardData });

    const withMedia = [{ id: 'f1', name: 'Проекты', boards: [{ id: 'board-1', title: 'Доска', rev: 1, updatedAt: 1000 }] }];
    const noMedia = [{ id: 'f1', name: 'Проекты', boards: [{ id: 'board-1', title: 'Доска', rev: 2, updatedAt: 2000 }] }];

    return ctx.LocalBackup.mirrorToDisk(withMedia, false, {}).then(() => {
        assert(files.has('ROOT/media/img-1.png'), 'медиа присутствует до чистки');

        // Ставим метку состояния: последняя ссылка 31 день назад.
        const statePath = 'ROOT/_backup-state.json';
        const state = JSON.parse(Buffer.from(files.get(statePath)).toString('utf8'));
        state.media['img-1.png'].lastReferencedAt = Date.now() - 31 * DAY;
        files.set(statePath, new Uint8Array(Buffer.from(JSON.stringify(state), 'utf8')));

        // Доска больше не ссылается на медиа: содержимое в IndexedDB пустое,
        // ревизия растёт -> перезапись, mediaIds из data = [].
        boardData.set('board-1', boardWith([]));
        return ctx.LocalBackup.mirrorToDisk(noMedia, false, {}).then(() => {
            assert(!files.has('ROOT/media/img-1.png'), 'брошенный файл старше 30 дней удалён');
        });
    });
});

function run() {
    test('регресс: брошенный файл, записанный другой машиной, не удаляется', () => {
        // Состояние папки от чужой установки: installId другой, файл учтён
        // там, но наша машина его не использует и удалять не должна.
        const mediaRecords = new Map([['img-1', mediaRecord('img-1', 'DATA')]]);
        const boardData = new Map([['board-1', boardWith(['img-1'])]]);
        const { fsapi, files } = makeFS();
        const ctx = loadCore({ fsapi, mediaRecords, boardData });

        const withMedia = [{ id: 'f1', name: 'Проекты', boards: [{ id: 'board-1', title: 'Доска', rev: 1, updatedAt: 1000 }] }];
        const noMedia = [{ id: 'f1', name: 'Проекты', boards: [{ id: 'board-1', title: 'Доска', rev: 2, updatedAt: 2000 }] }];

        return ctx.LocalBackup.mirrorToDisk(withMedia, false, {}).then(() => {
            const statePath = 'ROOT/_backup-state.json';
            const state = JSON.parse(Buffer.from(files.get(statePath)).toString('utf8'));
            // Чужое состояние: другой installId и файл без владельца.
            state.installId = 'other-machine';
            state.media['img-1.png'].lastReferencedAt = Date.now() - 31 * DAY;
            delete state.media['img-1.png'].owner;
            files.set(statePath, new Uint8Array(Buffer.from(JSON.stringify(state), 'utf8')));

            boardData.set('board-1', boardWith([]));
            return ctx.LocalBackup.mirrorToDisk(noMedia, false, {}).then(() => {
                assert(files.has('ROOT/media/img-1.png'),
                    'файл из чужого состояния не должен удаляться');
            });
        });
    });

    test('регресс: файл, записанный нами, удаляется по обратному отсчёту', () => {
        // Тот же сценарий, но состояние наше: файл должен уйти.
        const mediaRecords = new Map([['img-1', mediaRecord('img-1', 'DATA')]]);
        const boardData = new Map([['board-1', boardWith(['img-1'])]]);
        const { fsapi, files } = makeFS();
        const ctx = loadCore({ fsapi, mediaRecords, boardData });

        const withMedia = [{ id: 'f1', name: 'Проекты', boards: [{ id: 'board-1', title: 'Доска', rev: 1, updatedAt: 1000 }] }];
        const noMedia = [{ id: 'f1', name: 'Проекты', boards: [{ id: 'board-1', title: 'Доска', rev: 2, updatedAt: 2000 }] }];

        return ctx.LocalBackup.mirrorToDisk(withMedia, false, {}).then(() => {
            const statePath = 'ROOT/_backup-state.json';
            const state = JSON.parse(Buffer.from(files.get(statePath)).toString('utf8'));
            state.media['img-1.png'].lastReferencedAt = Date.now() - 31 * DAY;
            files.set(statePath, new Uint8Array(Buffer.from(JSON.stringify(state), 'utf8')));

            boardData.set('board-1', boardWith([]));
            return ctx.LocalBackup.mirrorToDisk(noMedia, false, {}).then(() => {
                assert(!files.has('ROOT/media/img-1.png'),
                    'наш брошенный файл старше 30 дней должен удаляться');
            });
        });
    });

    test('свежий брошенный файл (< 30 дней) держится', () => {
        const mediaRecords = new Map([['img-1', mediaRecord('img-1', 'DATA')]]);
        const boardData = new Map([['board-1', boardWith(['img-1'])]]);
        const { fsapi, files } = makeFS();
        const ctx = loadCore({ fsapi, mediaRecords, boardData });

        const withMedia = [{ id: 'f1', name: 'Проекты', boards: [{ id: 'board-1', title: 'Доска', rev: 1, updatedAt: 1000 }] }];
        const noMedia = [{ id: 'f1', name: 'Проекты', boards: [{ id: 'board-1', title: 'Доска', rev: 2, updatedAt: 2000 }] }];

        return ctx.LocalBackup.mirrorToDisk(withMedia, false, {}).then(() => {
            const statePath = 'ROOT/_backup-state.json';
            const state = JSON.parse(Buffer.from(files.get(statePath)).toString('utf8'));
            // Свежая метка: 5 дней назад.
            state.media['img-1.png'].lastReferencedAt = Date.now() - 5 * DAY;
            files.set(statePath, new Uint8Array(Buffer.from(JSON.stringify(state), 'utf8')));
            return ctx.LocalBackup.mirrorToDisk(noMedia, false, {}).then(() => {
                assert(files.has('ROOT/media/img-1.png'), 'свежий брошенный файл удерживается, но не чистится');
            });
        });
    });
    Promise.all(pending).then(() => {
        console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
        if (failed > 0) process.exit(1);
    });
}

run();
