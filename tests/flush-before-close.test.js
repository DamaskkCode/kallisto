/*
 * Финальная выгрузка зеркала перед закрытием (Этап 3, ТЗ §5.5).
 *
 * Закрывает регресс: цепочка «main → preload → renderer → main» была разорвана
 * в трёх местах:
 *   1) в main было `win.webContent` вместо `win.webContents` — запрос уходил
 *      в undefined, приложение закрывалось сразу, ничего не выгрузив;
 *   2) main слал IPC-канал `host:flush-backup`, а renderer слушал DOM-событие
 *      с тем же именем — моста в preload не было;
 *   3) renderer никогда не отвечал `backup:flushed` — main ждал бы таймаут.
 *
 * Тест проверяет и код main/preload (статические стражи), и живое поведение
 * renderer: запрос доходит до ядра, ядро выгружает зеркало и отвечает.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const CORE_PATH = path.join(ROOT, 'local-backup-core.js');
const ELECTRON_DIR = path.join(ROOT, 'electron');
const mainSrc = fs.readFileSync(path.join(ELECTRON_DIR, 'main.js'), 'utf8');
const preloadSrc = fs.readFileSync(path.join(ELECTRON_DIR, 'preload.js'), 'utf8');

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
        async resolveRoot() {
            const dir = path.join(rootPath, 'Folders');
            fs.mkdirSync(dir, { recursive: true });
            return dir;
        },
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
            if (create === false) {
                if (!fs.existsSync(target)) return null;
                return target;
            }
            fs.mkdirSync(target, { recursive: true });
            return target;
        },
        async removeEntry(entry) {
            try { fs.rmSync(entry, { recursive: false, force: false }); } catch (error) { /* не критично */ }
            return true;
        },
        async removeDir(dir, name) {
            try { fs.rmSync(path.join(dir, name), { recursive: true, force: false }); } catch (error) { /* не критично */ }
            return true;
        }
    };
}

/**
 * Имитация передачи по IPC: структурный клон оставляет только обычные
 * свойства — методы вроде isDirectory() теряются.
 */
function overIpc(value) {
    if (!value || typeof value !== 'object') return value;
    if (Buffer.isBuffer(value)) return value;
    if (Array.isArray(value)) return value.map(overIpc);
    const out = {};
    for (const key of Object.keys(value)) {
        const item = value[key];
        if (typeof item === 'function') continue;
        out[key] = overIpc(item);
    }
    return out;
}

// ---------- Harness: настоящий renderer в vm ----------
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
    const state = { flushCallbacks: [], flushDoneCalls: 0, boardFlushCalls: 0, order: [] };

    const KallistoHost = {
        isDesktop: true,
        version: '1.0.1',
        async getSetting(name) { return hostSettings[name] == null ? null : hostSettings[name]; },
        async setSetting(name, value) { hostSettings[name] = value; },
        async pickFolder() { return rootPath; },
        // Мост main → renderer: main шлёт 'host:flush-backup', renderer отвечает.
        onFlushBackup(cb) {
            state.flushCallbacks.push(cb);
            return () => { state.flushCallbacks = state.flushCallbacks.filter((fn) => fn !== cb); };
        },
        flushBackupDone() { state.flushDoneCalls += 1; },
        backupFS: async (p) => {
            switch (p.op) {
                case 'resolveRoot': return fsapi.resolveRoot();
                case 'readText': return fsapi.readText(p.entry);
                case 'writeText': return fsapi.writeText(p.entry, p.text);
                case 'readBinary': return fsapi.readBinary(p.entry);
                case 'writeBinary': return fsapi.writeBinary(p.entry, p.bytes);
                // Контракт исправленного main.js: наружу уходит обычный объект
                // с флагами (методы fs.Stats по IPC не переживают). Сверху —
                // имитация IPC-сериализации.
                case 'stat': {
                    const stat = await fsapi.stat(p.entry);
                    if (!stat) return null;
                    return overIpc({
                        isDirectory: stat.isDirectory(),
                        isFile: stat.isFile(),
                        size: stat.size,
                        mtimeMs: stat.mtimeMs
                    });
                }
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
        WBStorage: {
            available: false,
            ready: Promise.resolve(),
            async flushBoardWrites() { state.order.push('idb'); }
        },
        // Страница холста: несохранённые правки доски дописываются перед выгрузкой.
        async flushBoardSave() { state.boardFlushCalls += 1; state.order.push('board'); },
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
    return { ctx, state, localStorageStore };
}

function makeProjects(title = 'Тестовая доска') {
    return {
        projects: [{
            id: 'f1',
            name: 'Мои доски',
            boards: [{
                id: 'b1',
                title,
                updatedAt: 1700000000000,
                rev: 1,
                data: { format: 'whiteboard-board', layers: [{ id: 1, objects: [] }] }
            }]
        }]
    };
}

function mirrorFiles(root) {
    const dir = path.join(root, 'Folders', 'Мои доски');
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir);
}

// ---------- Статические стражи цепочки ----------

test('main: запрос выгрузки уходит в webContents (без опечатки webContent)', () => {
    assert.ok(!/win\.webContent\b/.test(mainSrc), 'опечатка win.webContent убрана');
    assert.ok(/\.send\(\s*['"]host:flush-backup['"]/.test(mainSrc),
        'запрос host:flush-backup отправляется');
    const flushFn = mainSrc.slice(mainSrc.indexOf('function requestBackupFlush'));
    assert.ok(/win\.webContents/.test(flushFn), 'запрос уходит именно в webContents окна');
});

test('зеркало не уходит в «приостановлена», когда stat приходит по IPC', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kallisto-flush-'));
    const { ctx } = loadCore({ rootPath: root, projects: makeProjects() });

    await ctx.LocalBackup.connect();
    const status = ctx.LocalBackup.getStatus();
    assert.strictEqual(status.state, 'active',
        'статус зеркала: ' + status.state + (status.message ? ' (' + status.message + ')' : ''));
    assert.ok(mirrorFiles(root).length > 0, 'в зеркале появились файлы');
});

test('main: stat возвращает обычный объект, а не fs.Stats (методы не переживают IPC)', () => {
    const statCase = mainSrc.slice(mainSrc.indexOf("case 'stat'"));
    const block = statCase.slice(0, statCase.indexOf("case 'listEntries'"));
    assert.ok(!/return fs\.statSync/.test(block), 'fs.Stats наружу не отдаётся');
    assert.ok(/isDirectory:\s*stat\.isDirectory\(\)/.test(block), 'isDirectory передаётся флагом');
    assert.ok(/isFile:\s*stat\.isFile\(\)/.test(block), 'isFile передаётся флагом');
    assert.ok(/size:\s*stat\.size/.test(block), 'размер передаётся числом');
});

test('старый контракт stat (fs.Stats через IPC) ломал бы зеркало', () => {
    // Проверяем сами правила сериализации: если бы main отдавал fs.Stats,
    // метод isDirectory() по IPC исчез, и renderer обязан это учесть.
    const stat = fs.statSync(__filename);
    const broken = overIpc(stat);
    assert.strictEqual(typeof broken.isDirectory, 'undefined', 'метод теряется при передаче по IPC');
    assert.ok(!('isDirectory' in broken), 'флага isDirectory у fs.Stats тоже нет');
});

test('renderer: папка зеркала распознаётся и по флагу, и по методу', () => {
    const coreSrc = fs.readFileSync(CORE_PATH, 'utf8');
    assert.ok(/function isDirectoryStat/.test(coreSrc), 'есть общая проверка «это папка»');
    assert.ok(/stat\.isDirectory === true/.test(coreSrc), 'принимается и флаг из IPC');
    assert.ok(/typeof stat\.isDirectory === 'function'/.test(coreSrc), 'принимается и метод браузера');
    assert.ok(/return isDirectoryStat\(stat\)/.test(coreSrc), 'rootExists использует общую проверку');
});

test('main: ждёт подтверждения backup:flushed и только потом закрывает окно', () => {
    assert.ok(/ipcMain\.on\(\s*['"]backup:flushed['"]/.test(mainSrc), 'обработчик backup:flushed есть');
    assert.ok(/requestBackupFlush/.test(mainSrc), 'есть функция ожидания выгрузки');
    const closeBlock = mainSrc.slice(mainSrc.indexOf("win.on('close'"));
    assert.ok(/event\.preventDefault\(\)/.test(closeBlock), 'закрытие откладывается до выгрузки');
});

test('preload: пробрасывает host:flush-backup в renderer и отправляет backup:flushed', () => {
    assert.ok(/ipcRenderer\.on\(\s*['"]host:flush-backup['"]/.test(preloadSrc),
        'preload слушает host:flush-backup');
    assert.ok(/ipcRenderer\.send\(\s*['"]backup:flushed['"]/.test(preloadSrc),
        'preload отправляет backup:flushed');
    assert.ok(/onFlushBackup\s*:/.test(preloadSrc), 'в KallistoHost есть onFlushBackup');
    assert.ok(/flushBackupDone\s*:/.test(preloadSrc), 'в KallistoHost есть flushBackupDone');
});

test('renderer: ядро подписывается на хост и отвечает после выгрузки', () => {
    const coreSrc = fs.readFileSync(CORE_PATH, 'utf8');
    assert.ok(/onFlushBackup/.test(coreSrc), 'ядро подписано на запрос выгрузки');
    assert.ok(/flushBackupDone/.test(coreSrc), 'ядро отвечает flushBackupDone');
});

// ---------- Живое поведение ----------

test('запрос выгрузки доходит до ядра и ядро отвечает подтверждением', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kallisto-flush-'));
    const { ctx, state } = loadCore({ rootPath: root, projects: makeProjects() });

    assert.ok(state.flushCallbacks.length === 1, 'ядро подписалось на запрос выгрузки хоста');

    await ctx.LocalBackup.connect();
    assert.strictEqual(state.flushDoneCalls, 0, 'до запроса подтверждения нет');

    state.flushCallbacks[0]();
    await new Promise((resolve) => setTimeout(resolve, 300));

    assert.strictEqual(state.flushDoneCalls, 1, 'после выгрузки renderer отвечает backup:flushed');
});

test('перед выгрузкой дописываются несохранённые правки доски', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kallisto-flush-'));
    const { ctx, state } = loadCore({ rootPath: root, projects: makeProjects() });

    await ctx.LocalBackup.connect();
    state.order.length = 0;
    state.flushCallbacks[0]();
    await new Promise((resolve) => setTimeout(resolve, 300));

    assert.strictEqual(state.boardFlushCalls, 1, 'flushBoardSave вызван один раз');
    assert.ok(state.order.indexOf('board') < state.order.indexOf('idb'),
        'правки доски дописываются раньше очереди IndexedDB');
});

test('финальная выгрузка кладёт в зеркало последние изменения', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kallisto-flush-'));
    const { ctx, state, localStorageStore } = loadCore({ rootPath: root, projects: makeProjects() });

    await ctx.LocalBackup.connect();
    assert.strictEqual(mirrorFiles(root).length, 1, 'первая выгрузка создала файл доски');

    // Правка после первой выгрузки: новое имя и новая ревизия.
    const projects = makeProjects('Доска после правки');
    projects.projects[0].boards[0].updatedAt = 1700000009999;
    projects.projects[0].boards[0].rev = 2;
    localStorageStore.set('whiteboard-projects', JSON.stringify(projects));

    state.flushCallbacks[0]();
    await new Promise((resolve) => setTimeout(resolve, 400));

    const files = mirrorFiles(root);
    assert.strictEqual(files.length, 1, 'файл доски один: ' + files.join(', '));
    const board = JSON.parse(fs.readFileSync(path.join(root, 'Folders', 'Мои доски', files[0]), 'utf8'));
    assert.strictEqual(board.board.title, 'Доска после правки', 'в зеркале свежая версия доски');
    assert.strictEqual(board.board.rev, 2, 'в зеркале свежая ревизия');
});

Promise.all(pending).then(() => {
    console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
    process.exit(failed ? 1 : 0);
});
