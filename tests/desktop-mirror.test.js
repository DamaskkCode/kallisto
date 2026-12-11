/*
 * Desktop-зеркало Folders на настоящем диске (Этап 3 + правка этапа 7).
 * Тест повторяет цепочку main-процесса (electron/main.js, backup:fs) и рендерера
 * (local-backup-core.js) на реальной файловой системе: выбор папки → проверка
 * существования зеркала → первая выгрузка доски.
 *
 * Закрывает регресс: в Electron подпапка `Folders` внутри выбранного корня
 * проекта не создавалась, а проверка существования зеркала идёт до первой
 * записи — на чистой машине зеркало навсегда оставалось в статусе
 * «приостановлена» и ничего не выгружало.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const CORE_PATH = path.join(__dirname, '..', 'local-backup-core.js');
const { ensureMirrorDir } = require('../electron/mirror-path.js');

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

// ---------- Транспорт main-процесса на настоящем диске ----------
function makeDesktopFS(rootPath) {
    return {
        async resolveRoot() { return ensureMirrorDir(rootPath); },
        async readText(entry) {
            try { return fs.readFileSync(entry, 'utf8'); } catch (error) { return null; }
        },
        async writeText(entry, text) {
            fs.mkdirSync(path.dirname(entry), { recursive: true });
            fs.writeFileSync(entry, text, 'utf8');
            return true;
        },
        async readBinary(entry) {
            try { return fs.readFileSync(entry); } catch (error) { return null; }
        },
        async writeBinary(entry, bytes) {
            fs.mkdirSync(path.dirname(entry), { recursive: true });
            fs.writeFileSync(entry, Buffer.from(bytes));
            return true;
        },
        async stat(entry) {
            try { return fs.statSync(entry); } catch (error) { return null; }
        },
        async listEntries(dir) {
            const out = [];
            let entries;
            try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (error) { return out; }
            for (const d of entries) {
                if (d.isDirectory()) out.push({ kind: 'directory', name: d.name });
                else if (d.isFile()) out.push({ kind: 'file', name: d.name });
            }
            return out;
        },
        async openDir(dir, name, create) {
            const target = path.join(dir, name);
            fs.mkdirSync(target, { recursive: create !== false });
            return target;
        },
        async removeEntry(entry) {
            try { fs.rmSync(entry, { recursive: false, force: false }); } catch (error) { /* не критично */ }
            return true;
        },
        async removeDir(dir, name, recursive) {
            try { fs.rmSync(path.join(dir, name), { recursive: true, force: false }); } catch (error) { /* не критично */ }
            return true;
        }
    };
}

// ---------- Harness ----------
function loadCore({ rootPath, projects }) {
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

    const fsapi = makeDesktopFS(rootPath);
    const hostSettings = {};
    const KallistoHost = {
        isDesktop: true,
        version: '1.0.1',
        async getSetting(name) { return hostSettings[name] == null ? null : hostSettings[name]; },
        async setSetting(name, value) { hostSettings[name] = value; },
        async pickFolder() { return rootPath; },
        backupFS: async (p) => {
            switch (p.op) {
                case 'resolveRoot': return fsapi.resolveRoot();
                case 'readText': return fsapi.readText(p.entry);
                case 'writeText': return fsapi.writeText(p.entry, p.text);
                case 'readBinary': return fsapi.readBinary(p.entry);
                case 'writeBinary': return fsapi.writeBinary(p.entry, p.bytes);
                case 'stat': return fsapi.stat(p.entry);
                case 'listEntries': return fsapi.listEntries(p.dir);
                case 'openDir': return fsapi.openDir(p.dir, p.name, !!p.create);
                case 'removeEntry': return fsapi.removeEntry(p.entry);
                case 'removeDir': return fsapi.removeDir(p.dir, p.name, !!p.recursive);
            }
            return undefined;
        }
    };

    const ctx = {
        console: { log() {}, warn() {}, error() {} },
        setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask,
        requestIdleCallback: (cb) => setTimeout(() => cb({ timeout: () => {} }), 0),
        CustomEvent: class { constructor(n, init) { this.type = n; if (init) Object.assign(this, init); } },
        performance: { now: () => Date.now() },
        Blob,
        location: { protocol: 'app', origin: 'app://kallisto' },
        localStorage,
        Storage: StorageStub,
        indexedDB: {
            open() {
                const req = { result: null, error: null, onsuccess: null, onerror: null };
                queueMicrotask(() => { if (req.onsuccess) req.onsuccess(); });
                return req;
            }
        },
        window: null,
        document: { readyState: 'complete', addEventListener() {}, getElementById() { return null; } },
        addEventListener: () => {},
        t: (s) => s,
        WBI18N: { locale: () => 'ru-RU' },
        WBStorage: { available: false, ready: Promise.resolve(), async flushBoardWrites() {} },
        ProjectManager: {
            loadFromStorage() { return projects; },
            saveToStorage() {},
            async mergeImported() { return { added: 0, updated: 0, skipped: 0, folders: 0 }; }
        },
        KallistoHost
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
                title: 'Тестовая доска',
                updatedAt: 1700000000000,
                rev: 1,
                data: { format: 'whiteboard-board', layers: [{ id: 1, objects: [] }] }
            }]
        }]
    };
}

// ---------- Проверки ----------

test('регресс: на чистой папке зеркало стартует, а не уходит в «приостановлена»', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kallisto-desktop-'));
    const ctx = loadCore({ rootPath: root, projects: makeProjects() });

    assert.ok(!fs.existsSync(path.join(root, 'Folders')), 'до подключения папки Folders нет');

    await ctx.LocalBackup.connect();

    const status = ctx.LocalBackup.getStatus();
    assert.strictEqual(status.state, 'active',
        'статус зеркала: ' + status.state + (status.message ? ' (' + status.message + ')' : ''));
    assert.ok(fs.existsSync(path.join(root, 'Folders')), 'папка Folders создана');
});

test('зеркало на чистой папке: доска выгружена, состояние записано', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kallisto-desktop-'));
    const ctx = loadCore({ rootPath: root, projects: makeProjects() });

    await ctx.LocalBackup.connect();

    const mirror = path.join(root, 'Folders');
    const boardDir = path.join(mirror, 'Мои доски');
    assert.ok(fs.existsSync(boardDir), 'папка проекта создана в зеркале');
    const files = fs.readdirSync(boardDir);
    assert.strictEqual(files.length, 1, 'файл доски один: ' + files.join(', '));
    const board = JSON.parse(fs.readFileSync(path.join(boardDir, files[0]), 'utf8'));
    assert.strictEqual(board.format, 'whiteboard-board', 'формат файла доски');
    assert.ok(fs.existsSync(path.join(mirror, '_backup-state.json')), 'файл состояния зеркала создан');
});

test('повторное подключение к той же папке не ломает зеркало', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kallisto-desktop-'));
    const ctx = loadCore({ rootPath: root, projects: makeProjects() });

    await ctx.LocalBackup.connect();
    await ctx.LocalBackup.connect();

    const status = ctx.LocalBackup.getStatus();
    assert.strictEqual(status.state, 'active', 'статус после повтора: ' + status.state);
    const boardDir = path.join(root, 'Folders', 'Мои доски');
    assert.strictEqual(fs.readdirSync(boardDir).length, 1, 'файл доски не задублирован');
});

Promise.all(pending).then(() => {
    console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
    // Зеркало запускает настоящий таймер синхронизации раз в 30 с — он держит
    // цикл событий живым, поэтому процесс завершаем явно.
    process.exit(failed ? 1 : 0);
});
