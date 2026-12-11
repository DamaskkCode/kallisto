/*
 * Архив .wbpack (Этап 4): buildArchiveFiles собирает файлы в память,
 * importArchive разбирает и сливает. Транспорт к папке (FSAA/IPC) не нужен —
 * медиа и доски читаются напрямую из IndexedDB / WBStorage, поэтому тест гоняет
 * реальную local-backup-core.js в vm с фейковыми localStorage, IndexedDB
 * (whiteboard-media) и ProjectManager (имитация mergeImported).
 *
 * Проверяем: структуру архива, отказ при несовместимой схеме и формате, круг
 * «собрал → импортировал» (доски добавились, медиа записались), настройки.
 */
'use strict';

const fs = require('fs');
const vm = require('vm');
const path = require('path');

let passed = 0;
let failed = 0;
const pending = [];

function test(name, fn) {
    try { fn(); passed++; console.log('  \u2713 ' + name); }
    catch (error) { failed++; console.log('  \u2717 ' + name + '\n      ' + error.message); }
}

function assert(condition, message) {
    if (!condition) throw new Error(message || 'Условие не выполнено');
}

const CORE_PATH = path.join(__dirname, '..', 'local-backup-core.js');
const DAY = 24 * 60 * 60 * 1000;

// ---------- Fake IndexedDB (whiteboard-media): get + put ----------
function makeMediaDb(records) {
    const store = records; // Map(mediaId) -> record
    const db = {
        transaction(_name, _mode) {
            const tx = { oncomplete: null, onerror: null, onabort: null };
            tx.objectStore = () => ({
                get(id) {
                    const rec = store.get(String(id)) || null;
                    const req = { result: rec, error: null, onsuccess: null, onerror: null };
                    queueMicrotask(() => { if (req.onsuccess) req.onsuccess(); else if (req.onerror) req.onerror(); });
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

// ---------- Fake ProjectManager: имитация mergeImported ----------
function makeProjectManager(projects, importedData) {
    return {
        projects: JSON.parse(JSON.stringify(projects)),
        loadFromStorage() { return this.projects; },
        saveToStorage() {},
        async mergeImported(entries) {
            const report = { added: 0, updated: 0, skipped: 0, folders: 0 };
            const localIds = new Set();
            for (const folder of this.projects.projects || []) {
                for (const board of folder.boards || []) localIds.add(String(board.id));
            }
            const target = this.projects.projects[0] || (this.projects.projects[0] = { id: 'f0', name: 'Папка', boards: [] });
            for (const entry of entries) {
                const board = entry.board || {};
                const id = String(board.id || '');
                if (!id) { report.skipped++; continue; }
                const upd = Math.max(Number(board.updatedAtMs) || 0, Number(board.rev) || 0);
                if (!localIds.has(id)) {
                    report.added++;
                    localIds.add(id);
                    target.boards.push({ id, title: board.title || '', updatedAt: upd, rev: upd });
                    if (entry.data) importedData.set(id, entry.data);
                } else {
                    report.skipped++;
                }
            }
            return report;
        }
    };
}

// ---------- Harness: собираем контекст vm ----------
function loadCore({ projects, boardData, mediaRecords, projectManager }) {
    const localStorageStore = new Map();
    localStorageStore.set('whiteboard-projects', JSON.stringify(projects));
    const localStorageStub = {
        getItem: (k) => (localStorageStore.has(k) ? localStorageStore.get(k) : null),
        setItem: (k, v) => { localStorageStore.set(k, String(v)); },
        removeItem: (k) => { localStorageStore.delete(k); }
    };

    const settingsStore = new Map([['theme', 'dark'], ['language', 'ru'], ['interfaceScale', 3]]);
    const KallistoHost = {
        isDesktop: true,
        getSetting: async (key) => (settingsStore.has(key) ? settingsStore.get(key) : null),
        setSetting: async (key, value) => { settingsStore.set(key, value); },
        // для handleExportArchive/handleImportArchive (не используются в этих тестах)
        archiveChooseSave: async () => null,
        archiveChooseOpen: async () => null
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
        localStorage: localStorageStub,
        indexedDB: makeMediaDb(mediaRecords),
        // Storage с рабочим prototype — локальный читается и Storage.prototype.getItem,
        // и прямой localStorage.getItem (local-backup-core использует оба пути).
        Storage: class {
            getItem(k) { return localStorageStore.has(k) ? localStorageStore.get(k) : null; }
            setItem(k, v) { localStorageStore.set(k, String(v)); }
            removeItem(k) { localStorageStore.delete(k); }
            key(i) { return i < localStorageStore.size ? [...localStorageStore.keys()][i] : null; }
            get length() { return localStorageStore.size; }
            clear() { localStorageStore.clear(); }
        },
        window: null,
        document: { readyState: 'complete', addEventListener() {}, getElementById() { return null; } },
        addEventListener: () => {},
        t: (s) => s,
        WBStorage,
        ProjectManager: projectManager,
        KallistoHost
    };
    ctx.window = ctx;

    const src = fs.readFileSync(CORE_PATH, 'utf8');
    vm.createContext(ctx);
    new vm.Script(src, { filename: 'local-backup-core.js' }).runInContext(ctx, { timeout: 10000 });
    return ctx;
}

function boardWith(mediaIds) {
    const objects = (mediaIds || []).map((mediaId) => ({ type: 'image', mediaId }));
    return { layers: objects.length ? [{ objects }] : [] };
}

function mediaRecord(id, text, type) {
    const bytes = new Uint8Array(Buffer.from(text));
    return { id, type: type || 'image/png', size: bytes.length, blob: { arrayBuffer: async () => bytes.buffer } };
}

function filesByName(archive) {
    const out = {};
    for (const file of archive.files) out[file.name] = file;
    return out;
}

// ---------- Источники данных для «экспорта» ----------
function sourceState() {
    const projects = {
        projects: [
            { id: 'f1', name: 'Работа', boards: [
                { id: 'board-1', title: 'План', rev: 10, updatedAt: 1000 },
                { id: 'board-2', title: 'Заметка', rev: 5, updatedAt: 500 }
            ]}
        ]
    };
    const boardData = new Map([
        ['board-1', boardWith(['img-1', 'img-2'])],
        ['board-2', boardWith([])]
    ]);
    const mediaRecords = new Map([
        ['img-1', mediaRecord('img-1', 'PNGBYTES-AAA')],
        ['img-2', mediaRecord('img-2', 'PNGBYTES-BBB', 'image/jpeg')]
    ]);
    return { projects, boardData, mediaRecords };
}

// ---------- Тесты ----------

test('buildArchiveFiles: есть манифест, projects, доски, медиа и настройки', async () => {
    const state = sourceState();
    const ctx = loadCore(state);
    const archive = await ctx.LocalBackup.buildArchiveFiles();

    assert(archive.format === 'whiteboard-archive', 'формат архива верен');
    assert(archive.schema === 1, 'версия схемы архива = 1');

    const byName = filesByName(archive);
    assert(!!byName['manifest.json'], 'есть manifest.json');
    assert(!!byName['projects.json'], 'есть projects.json');
    assert(!!byName['settings.json'], 'есть settings.json');
    assert(!!byName['boards/board-1.json'], 'есть board-1.json');
    assert(!!byName['boards/board-2.json'], 'есть board-2.json');

    const manifest = JSON.parse(new TextDecoder().decode(byName['manifest.json'].data));
    assert(manifest.format === 'whiteboard-archive', 'манифест: формат');
    assert(manifest.schema === 1, 'манифест: схема');
    assert(manifest.boards === 2, 'манифест: 2 доски, было ' + manifest.boards);
    assert(manifest.folders === 1, 'манифест: 1 папка');
    assert(!!manifest.media['img-1.png'], 'манифест: метаданные медиа img-1.png');
    assert(manifest.media['img-1.png'].type === 'image/png', 'манифест: тип img-1.png');
    assert(manifest.media['img-2.png'] === undefined, 'img-2 хранится под .jpg (тип image/jpeg)');

    const settings = JSON.parse(new TextDecoder().decode(byName['settings.json'].data));
    assert(settings.theme === 'dark' && settings.language === 'ru' && settings.interfaceScale === 3, 'настройки без путей перенесены');
});

test('buildArchiveFiles: имя медиа-файла = <mediaId>.<ext> из MIME', async () => {
    const state = sourceState();
    const ctx = loadCore(state);
    const byName = filesByName(await ctx.LocalBackup.buildArchiveFiles());
    assert(!!byName['media/img-1.png'], 'png сохранён как img-1.png');
    assert(!!byName['media/img-2.jpg'], 'jpeg сохранён как img-2.jpg (не .png)');
});

test('importArchive: отказ при несовместимой схеме', async () => {
    const state = sourceState();
    const ctx = loadCore(state);
    const archive = await ctx.LocalBackup.buildArchiveFiles();
    archive.schema = 999;
    let threw = false;
    try { await ctx.LocalBackup.importArchive(archive); }
    catch (error) { threw = true; assert(/совместим/i.test(error.message), 'ошибка про схему: ' + error.message); }
    assert(threw, 'импорт архива с чужой схемой должен упасть');
});

test('importArchive: отказ при неверном формате', async () => {
    const ctx = loadCore(sourceState());
    let threw = false;
    try { await ctx.LocalBackup.importArchive({ format: 'something-else', files: [] }); }
    catch (error) { threw = true; assert(/формат/i.test(error.message), 'ошибка про формат: ' + error.message); }
    assert(threw, 'импорт чужого формата должен упасть');
});

test('круг «собрал → импортировал»: доски добавились, медиа записались', async () => {
    // 1. Собираем архив из исходного состояния.
    const src = sourceState();
    const srcCtx = loadCore(src);
    const archive = await srcCtx.LocalBackup.buildArchiveFiles();

    // 2. Целевое состояние: пустое (как чужая машина), своя IndexedDB-медиа.
    const importedData = new Map();
    const targetMedia = new Map();
    const targetProjects = { projects: [] };
    const targetPm = makeProjectManager(targetProjects, importedData);
    const ctx = loadCore({ projects: targetProjects, boardData: new Map(), mediaRecords: targetMedia, projectManager: targetPm });

    const report = await ctx.LocalBackup.importArchive(archive);
    assert(report.added === 2, 'импорт добавил 2 доски, было ' + report.added);
    assert(report.skipped === 0, 'ничего не пропущено, пропущено ' + report.skipped);
    assert(report.media === 2, 'импорт записал 2 медиа, записано ' + report.media);

    // Доски реально попали в оглавление и в IndexedDB-содержимое.
    const folder = targetPm.projects.projects[0];
    assert(folder.boards.length === 2, 'в папке 2 доски после импорта');
    assert(importedData.has('board-1'), 'содержимое board-1 импортировано в storage');
    assert(Array.isArray(importedData.get('board-1').layers), 'содержимое board-1 — с слоями');

    // Медиа записаны в whiteboard-media с правильным типом.
    assert(targetMedia.has('img-1'), 'img-1 записан в whiteboard-media');
    assert(targetMedia.get('img-1').type === 'image/png', 'тип img-1 восстановлен как png');
    assert(targetMedia.has('img-2'), 'img-2 записан в whiteboard-media');
    assert(targetMedia.get('img-2').type === 'image/jpeg', 'тип img-2 восстановлен как jpeg');
});

test('импорт дважды: вторая прохода не добавляет доски заново', async () => {
    const src = sourceState();
    const srcCtx = loadCore(src);
    const archive = await srcCtx.LocalBackup.buildArchiveFiles();

    const importedData = new Map();
    const targetMedia = new Map();
    const targetPm = makeProjectManager({ projects: [] }, importedData);
    const ctx = loadCore({ projects: { projects: [] }, boardData: new Map(), mediaRecords: targetMedia, projectManager: targetPm });

    const first = await ctx.LocalBackup.importArchive(archive);
    const second = await ctx.LocalBackup.importArchive(archive);
    assert(first.added === 2, 'первый импорт: 2 добавлено');
    assert(second.added === 0, 'второй импорт: 0 добавлено (уже есть)');
    assert(second.skipped === 2, 'второй импорт: 2 пропущено');
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
if (failed > 0) process.exit(1);
