/*
 * Инкрементальный импорт из папки Folders:
 *  1) доска, которую мы же выгрузили и с тех пор не меняли, повторно НЕ читается
 *     с диска и НЕ уходит в слияние (файлы бывают по 7–27 МБ);
 *  2) если на диске более свежая ревизия, файл читается и сливается;
 *  3) новый файл, которого нет в локальном оглавлении, читается всегда;
 *  4) если файл новее состояния папки (правили руками/другой программой) —
 *     читается, а не пропускается;
 *  5) если содержимого доски нет в IndexedDB, файл читается для дозаполнения.
 *
 * Логика прогоняется через реальный local-backup-core.js в vm: fake-транспорт
 * KallistoHost.backupFS (как desktop), fake-localStorage и ProjectManager.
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

// ---------- Fake-файловая система ----------
function makeFS() {
    const files = new Map(); // path -> { text, mtime }
    const dirs = new Set(['ROOT']);
    const readTextLog = [];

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
        async rootExists() { return true; },
        async openDir(dir, name, create) {
            const target = dir + '/' + name;
            if (create) ensureDir(target);
            else if (!dirs.has(target)) throw new Error('ENOENT ' + target);
            return target;
        },
        async readText(dir, name) {
            const p = dir + '/' + name;
            readTextLog.push(p);
            return files.has(p) ? files.get(p).text : null;
        },
        async writeText(dir, name, text) {
            ensureDir(dir);
            files.set(dir + '/' + name, { text: String(text), mtime: Date.now() });
            return true;
        },
        async readBinary() { return null; },
        async writeBinary() { return true; },
        async stat(dir, name) {
            const p = dir + '/' + name;
            if (files.has(p)) return { size: Buffer.byteLength(files.get(p).text), mtimeMs: files.get(p).mtime };
            if (dirs.has(p)) return { size: 0, isDirectory: true };
            return null;
        },
        async listEntries(dir) {
            const prefix = dir + '/';
            const out = [];
            const seenDirs = new Set();
            for (const [p, file] of files) {
                if (!p.startsWith(prefix)) continue;
                const rest = p.slice(prefix.length);
                if (rest.indexOf('/') !== -1) {
                    const name = rest.slice(0, rest.indexOf('/'));
                    if (!seenDirs.has(name)) { seenDirs.add(name); out.push({ kind: 'directory', name }); }
                    continue;
                }
                out.push({
                    kind: 'file',
                    name: rest,
                    size: Buffer.byteLength(file.text),
                    lastModified: file.mtime
                });
            }
            return out;
        },
        async listNames(dir) {
            return new Set((await fsapi.listEntries(dir)).map((entry) => entry.name));
        },
        async removeEntry() { return true; },
        async removeDir() { return true; }
    };

    function put(path, text, mtime) {
        const parent = splitEntry(path).dir;
        ensureDir(parent ? 'ROOT/' + parent : 'ROOT');
        files.set('ROOT/' + path, { text, mtime });
    }

    return { fsapi, readTextLog, put };
}

// ---------- Окружение ----------
function loadCore({ fsapi, projects, boardExists = true, boardData = new Map() }) {
    const storage = new Map();
    storage.set('whiteboard-projects', JSON.stringify(projects));

    class StorageStub {
        getItem(key) { return storage.has(key) ? storage.get(key) : null; }
        setItem(key, value) { storage.set(key, String(value)); }
        removeItem(key) { storage.delete(key); }
    }

    const mergeLog = [];

    const WBStorage = {
        available: true,
        boardExists: async (boardId) => (typeof boardExists === 'function' ? boardExists(boardId) : boardExists),
        readBoard: async (boardId) => ({ found: boardData.has(boardId), data: boardData.get(boardId) || null }),
        async flushBoardWrites() {}
    };

    const ctx = {
        console: { log() {}, warn() {}, error() {} },
        setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask,
        requestIdleCallback: (cb) => setTimeout(() => cb({ timeout: () => {} }), 0),
        performance: { now: () => Date.now() },
        location: { protocol: 'app', origin: 'app://kallisto' },
        localStorage: new StorageStub(),
        Storage: StorageStub,
        indexedDB: { open() { throw new Error('нет IndexedDB в тесте'); } },
        Blob: class {},
        window: null,
        document: {
            readyState: 'complete',
            addEventListener() {},
            getElementById() { return null; },
            visibilityState: 'visible'
        },
        addEventListener: () => {},
        t: (s) => s,
        tr: (s) => s,
        WBStorage,
        ProjectManager: {
            async mergeImported(entries) {
                mergeLog.push(entries.map((entry) => entry.boardId));
                return { added: 0, updated: entries.length, skipped: 0, folders: 0 };
            }
        },
        KallistoHost: {
            isDesktop: true,
            async getSetting() { return null; },
            async setSetting() {},
            backupFS: async (p) => {
                const op = p.op;
                if (op === 'resolveRoot') return fsapi.resolveRoot();
                if (op === 'rootExists') return fsapi.rootExists();
                if (op === 'readText') { const e = splitEntry(p.entry); return fsapi.readText(e.dir, e.name); }
                if (op === 'writeText') { const e = splitEntry(p.entry); return fsapi.writeText(e.dir, e.name, p.text); }
                if (op === 'readBinary') return null;
                if (op === 'writeBinary') return true;
                if (op === 'stat') { const e = splitEntry(p.entry); return fsapi.stat(e.dir, e.name); }
                if (op === 'listEntries') return fsapi.listEntries(p.dir);
                if (op === 'openDir') return fsapi.openDir(p.dir, p.name, p.create === 1);
                if (op === 'listNames') return fsapi.listNames(p.dir);
                if (op === 'removeEntry') return true;
                if (op === 'removeDir') return true;
                return undefined;
            }
        }
    };
    ctx.window = ctx;

    const src = fs.readFileSync(CORE_PATH, 'utf8');
    vm.createContext(ctx);
    new vm.Script(src, { filename: 'local-backup-core.js' }).runInContext(ctx, { timeout: 10000 });
    return { ctx, mergeLog };
}

function splitEntry(entry) {
    const slash = String(entry).lastIndexOf('/');
    return { dir: slash === -1 ? '' : entry.slice(0, slash), name: slash === -1 ? entry : entry.slice(slash + 1) };
}

function projectsWith(board) {
    return {
        projects: [{
            id: 'f1',
            name: 'Проекты',
            boards: [board]
        }]
    };
}

function boardJson(id, title) {
    return JSON.stringify({
        format: 'whiteboard-board',
        version: 1,
        folder: { id: 'f1', name: 'Проекты', dir: 'Проекты' },
        board: { id, title, updatedAt: 1000, rev: 1000 },
        data: { layers: [{ id: 1, objects: [{ id: 'o1', type: 'stroke' }] }] }
    });
}

function stateJson({ path, boardId, rev, updatedAt, exportedAt }) {
    const boards = {};
    boards[boardId] = { path, updatedAt, rev, bytes: 1, media: [] };
    return JSON.stringify({
        format: 'whiteboard-local-backup',
        version: 1,
        schema: 5,
        installId: 'ins-test',
        exportedAt: new Date(exportedAt).toISOString(),
        dirs: ['Проекты'],
        files: [path],
        boards,
        media: {}
    });
}

const T0 = 1700000000000;
const BOARD_PATH = 'Проекты/Доска.json';

// ---------- Тесты ----------

test('неизменившаяся доска не читается с диска повторно', async () => {
    const { fsapi, readTextLog, put } = makeFS();
    put(BOARD_PATH, boardJson('b1', 'Доска'), T0);
    put('_backup-state.json', stateJson({
        path: BOARD_PATH, boardId: 'b1', rev: 1000, updatedAt: 1000, exportedAt: T0 + 1000
    }), T0 + 1000);
    const { ctx, mergeLog } = loadCore({ fsapi, projects: projectsWith({ id: 'b1', title: 'Доска', updatedAt: 1000, rev: 1000 }) });

    const result = await ctx.LocalBackup.pullFromDisk('ROOT');

    const reads = readTextLog.filter((p) => p.endsWith('Доска.json'));
    assert(reads.length === 0, 'файл доски не читался, чтений: ' + reads.length);
    assert(mergeLog.length === 0, 'слияние не вызывалось');
    assert(result.diskPaths.get('b1') === BOARD_PATH, 'путь доски учтён для уборки переименований');
});

test('более свежая ревизия на диске — файл читается и сливается', async () => {
    const { fsapi, readTextLog, put } = makeFS();
    put(BOARD_PATH, boardJson('b1', 'Доска'), T0);
    put('_backup-state.json', stateJson({
        path: BOARD_PATH, boardId: 'b1', rev: 2000, updatedAt: 2000, exportedAt: T0 + 1000
    }), T0 + 1000);
    const { ctx, mergeLog } = loadCore({ fsapi, projects: projectsWith({ id: 'b1', title: 'Доска', updatedAt: 1000, rev: 1000 }) });

    await ctx.LocalBackup.pullFromDisk('ROOT');

    const reads = readTextLog.filter((p) => p.endsWith('Доска.json'));
    assert(reads.length === 1, 'файл прочитан один раз, чтений: ' + reads.length);
    assert(mergeLog.length === 1 && mergeLog[0][0] === 'b1', 'доска ушла в слияние');
});

test('новый файл без локальной доски читается даже при свежем состоянии', async () => {
    const { fsapi, readTextLog, put } = makeFS();
    put('Проекты/Новая.json', boardJson('b-new', 'Новая'), T0);
    put('_backup-state.json', stateJson({
        path: 'Проекты/Новая.json', boardId: 'b-new', rev: 1000, updatedAt: 1000, exportedAt: T0 + 1000
    }), T0 + 1000);
    const { ctx, mergeLog } = loadCore({ fsapi, projects: projectsWith({ id: 'b1', title: 'Доска', updatedAt: 1000, rev: 1000 }) });

    await ctx.LocalBackup.pullFromDisk('ROOT');

    const reads = readTextLog.filter((p) => p.endsWith('Новая.json'));
    assert(reads.length === 1, 'новый файл прочитан, чтений: ' + reads.length);
    assert(mergeLog.length === 1 && mergeLog[0][0] === 'b-new', 'новая доска ушла в слияние');
});

test('файл новее состояния папки читается (правили руками)', async () => {
    const { fsapi, readTextLog, put } = makeFS();
    put(BOARD_PATH, boardJson('b1', 'Доска'), T0 + 60 * 1000);
    put('_backup-state.json', stateJson({
        path: BOARD_PATH, boardId: 'b1', rev: 1000, updatedAt: 1000, exportedAt: T0 + 1000
    }), T0 + 1000);
    const { ctx, mergeLog } = loadCore({ fsapi, projects: projectsWith({ id: 'b1', title: 'Доска', updatedAt: 1000, rev: 1000 }) });

    await ctx.LocalBackup.pullFromDisk('ROOT');

    const reads = readTextLog.filter((p) => p.endsWith('Доска.json'));
    assert(reads.length === 1, 'изменённый файл прочитан, чтений: ' + reads.length);
    assert(mergeLog.length === 1, 'доска ушла в слияние');
});

test('нет содержимого в базе — файл читается для восстановления', async () => {
    const { fsapi, readTextLog, put } = makeFS();
    put(BOARD_PATH, boardJson('b1', 'Доска'), T0);
    put('_backup-state.json', stateJson({
        path: BOARD_PATH, boardId: 'b1', rev: 1000, updatedAt: 1000, exportedAt: T0 + 1000
    }), T0 + 1000);
    const { ctx, mergeLog } = loadCore({
        fsapi,
        projects: projectsWith({ id: 'b1', title: 'Доска', updatedAt: 1000, rev: 1000 }),
        boardExists: false
    });

    await ctx.LocalBackup.pullFromDisk('ROOT');

    const reads = readTextLog.filter((p) => p.endsWith('Доска.json'));
    assert(reads.length === 1, 'файл прочитан, чтений: ' + reads.length);
    assert(mergeLog.length === 1, 'доска ушла в слияние для дозаполнения');
});

Promise.all(pending).then(() => {
    console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
    process.exit(failed ? 1 : 0);
});
